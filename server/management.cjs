'use strict';

const { AsyncLocalStorage } = require('node:async_hooks');
const { createHash, timingSafeEqual } = require('node:crypto');
const { plannerAdmin, plannerMember, HttpsError } = require('../push-functions/admin');
const { dispatchDue } = require('../push-functions/alimtalk-jobs');
const { settings: solapiSettings } = require('../push-functions/solapi');

const projectId = 'haru-99ebe';
const audience = '//iam.googleapis.com/projects/212667844635/locations/global/workloadIdentityPools/haru-vercel/providers/';
const issuers = new Map([['https://oidc.vercel.com/bar-tail', 'vercel-team'], ['https://oidc.vercel.com', 'vercel-global']]);
const contexts = new AsyncLocalStorage();
const clients = new Map();
const statusCodes = { 'invalid-argument': 400, unauthenticated: 401, 'permission-denied': 403, 'not-found': 404, aborted: 409,
  'failed-precondition': 400, 'resource-exhausted': 429, unavailable: 503 };

function servicesFor(assertion) {
  let provider;
  try { provider = issuers.get(JSON.parse(Buffer.from(assertion.split('.')[1], 'base64url')).iss); }
  catch { throw new HttpsError('unavailable', '운영 서버를 연결할 수 없어요.'); }
  if (!provider) throw new HttpsError('unavailable', '운영 서버를 연결할 수 없어요.');
  if (!clients.has(provider)) {
    const { initializeApp } = require('firebase-admin/app');
    const { getAuth } = require('firebase-admin/auth');
    const { Firestore, FieldValue } = require('@google-cloud/firestore');
    const { GoogleAuth, IdentityPoolClient } = require('google-auth-library');
    // Select the provider by issuer. Google validates the signature, subject, audience and deployment environment.
    const exchange = new IdentityPoolClient({
      audience: audience + provider,
      subject_token_type: 'urn:ietf:params:oauth:token-type:jwt',
      token_url: 'https://sts.googleapis.com/v1/token',
      scopes: ['https://www.googleapis.com/auth/cloud-platform'],
      subject_token_supplier: { getSubjectToken: async () => contexts.getStore() }
    });
    const cloudAuth = new GoogleAuth({ authClient: exchange, projectId });
    const db = new Firestore({ auth: cloudAuth, projectId, preferRest: true });
    const authClient = getAuth(initializeApp({ projectId, credential: {
      async getAccessToken() {
        const { token } = await exchange.getAccessToken();
        const expires = exchange.credentials.expiry_date;
        return { access_token: token, expires_in: Math.max(1, Math.floor((expires - Date.now()) / 1000)) };
      }
    } }, provider));
    clients.set(provider, { authClient, db, now: FieldValue.serverTimestamp });
  }
  return clients.get(provider);
}

function createHandler(getServices) {
  return async function management(request) {
    const reply = (status, body, extra) => Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store', ...extra } });
    if (request.method !== 'POST') {
      return reply(405, { error: { code: 'invalid-argument', message: 'POST 요청만 지원해요.' } }, { Allow: 'POST' });
    }
    try {
      const bearer = /^Bearer ([^\s]+)$/.exec(request.headers.get('authorization') || '');
      if (!bearer) throw new HttpsError('unauthenticated', '먼저 로그인해 주세요.');
      const body = await request.json();
      if (!body || (body.scope !== 'plannerAdmin' && body.scope !== 'plannerMember')) {
        throw new HttpsError('invalid-argument', '관리 요청을 확인해 주세요.');
      }
      const assertion = request.headers.get('x-vercel-oidc-token');
      const result = await contexts.run(assertion, async () => {
        const services = getServices(assertion);
        const token = await services.authClient.verifyIdToken(bearer[1]).catch(error => {
          if (error.code?.startsWith('auth/')) throw new HttpsError('unauthenticated', '다시 로그인해 주세요.');
          throw error;
        });
        const run = body.scope === 'plannerAdmin' ? plannerAdmin : plannerMember;
        return run({ auth: { uid: token.uid, token }, data: body.data }, services);
      });
      return reply(200, { result });
    } catch (error) {
      if (error instanceof HttpsError) return reply(statusCodes[error.code] || 500, { error: { code: error.code, message: error.message } });
      if (error instanceof SyntaxError) return reply(400, { error: { code: 'invalid-argument', message: '요청을 확인해 주세요.' } });
      console.error('Haru management request failed:', error.code || error.name);
      return reply(500, { error: { code: 'internal', message: '운영 서버 요청을 처리하지 못했어요.' } });
    }
  };
}

function createAlimtalkCron(getServices) {
  return async function alimtalkCron(request) {
    const reply = (status, headers) => new Response(null, { status, headers: { 'Cache-Control': 'no-store', ...headers } });
    if (request.method !== 'POST') return reply(405, { Allow: 'POST' });
    const key = process.env.HARU_ALIMTALK_CRON_SECRET;
    const bearer = /^Bearer ([^\s]+)$/.exec(request.headers.get('authorization') || '');
    const digest = value => createHash('sha256').update(value).digest();
    if (!key || !bearer || !timingSafeEqual(digest(bearer[1]), digest(key))) return reply(401);

    const config = solapiSettings();
    if (!config?.assignmentTemplateId || !config?.reminderTemplateId) return reply(503);
    try {
      const assertion = request.headers.get('x-vercel-oidc-token');
      await contexts.run(assertion, () => {
        const { db, deliverAlimtalk } = getServices(assertion);
        return dispatchDue(db, config, console.warn, Date.now(), deliverAlimtalk);
      });
      return reply(204);
    } catch (error) {
      console.error('Haru Alimtalk cron failed:', error.code || error.name);
      return reply(500);
    }
  };
}

function verifyProductionAccess(assertion) {
  return contexts.run(assertion, async () => {
    const { authClient, db } = servicesFor(assertion);
    await Promise.all([authClient.listUsers(1), db.collection('plannerNotices').limit(1).select().get()]);
  });
}

module.exports = {
  handleManagement: createHandler(servicesFor),
  handleAlimtalkCron: createAlimtalkCron(servicesFor),
  createHandler, createAlimtalkCron, verifyProductionAccess
};
