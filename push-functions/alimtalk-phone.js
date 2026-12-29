'use strict';

const { createHash, createHmac, randomInt, randomUUID, timingSafeEqual } = require('node:crypto');
const { sendAlimtalk } = require('./solapi');
const { markAlimtalkChange } = require('./alimtalk-changes');

const phones = 'plannerAlimtalkPhones';
const numberOwners = 'plannerAlimtalkNumberOwners';
const attempts = 'plannerAlimtalkPhoneAttempts';
const validity = 300_000;
const cooldown = 60_000;
const dailyLimit = 5;
const attemptLimit = 5;

function normalizeMobile(raw) {
  if (typeof raw !== 'string' || raw.length > 24) return '';
  const cleaned = raw.replace(/[\s-]/g, '').replace(/^\+8210/, '010');
  return /^010\d{8}$/.test(cleaned) ? cleaned : '';
}
function numberKey(number) {
  return createHash('sha256').update(number).digest('hex');
}
function digest(config, uid, requestId, code) {
  return createHmac('sha256', config.apiSecret).update(JSON.stringify(['haru-phone', uid, requestId, code])).digest('hex');
}
function quota(current, now, error) {
  const day = Math.floor((now + 32400000) / 86400000);
  const count = current?.day === day ? current.count : 0;
  if (now - (current?.lastAt || 0) < cooldown || count >= dailyLimit) {
    throw error('resource-exhausted', '인증번호 요청이 많아요. 잠시 후 다시 시도해 주세요.');
  }
  return { day, count: count + 1, lastAt: now, purgeAt: new Date(now + 2 * 86400000) };
}
function phoneStatus(config, phone, includeNumber) {
  const number = includeNumber ? normalizeMobile(phone?.number) : '';
  return {
    available: Boolean(config?.verificationTemplateId),
    requiredFrom: config?.verificationTemplateId && typeof config.requiredFrom === 'string' ? config.requiredFrom : '',
    number: phone?.number ? `010-****-${phone.number.slice(-4)}` : '',
    ...(includeNumber && { displayNumber: number ? `${number.slice(0, 3)}-${number.slice(3, 7)}-${number.slice(7)}` : '' }),
    verifiedAt: phone?.verifiedAt || 0
  };
}

function clearChallenge(tx, attempt, { day, count, lastAt, purgeAt }) {
  tx.set(attempt, { day, count, lastAt, purgeAt });
}

async function phoneAction(db, uid, data, config, error, deliver = sendAlimtalk, authTime) {
  const account = db.collection('users').doc(uid);
  const phone = db.collection(phones).doc(uid);
  const attempt = db.collection(attempts).doc('u_' + uid);
  function checkRecentLogin(linked, now) {
    if (linked.exists && !(now - authTime * 1000 < 10 * 60_000)) {
      throw error('unauthenticated', '번호를 변경하려면 먼저 다시 로그인해 주세요.');
    }
  }
  if (data.action === 'alimtalkPhoneStatus') return phoneStatus(config, (await phone.get()).data(), data.includeNumber === true);
  const reset = data.action === 'resetAlimtalkPhone';
  if (reset || data.action === 'releaseAlimtalkPhone') {
    await db.runTransaction(async tx => {
      const [profile, linked] = await Promise.all([tx.get(account), tx.get(phone)]);
      if (reset) {
        if (profile.get('deleting')) throw error('failed-precondition', '탈퇴 중인 계정이에요.');
        if (!linked.exists) return;
        checkRecentLogin(linked, Date.now());
        if (data.verifiedAt !== linked.get('verifiedAt')) {
          throw error('aborted', '인증된 번호가 변경됐어요. 새 번호를 확인해 주세요.');
        }
      } else if (!profile.get('deleting')) throw error('failed-precondition', '회원 탈퇴 상태를 확인해 주세요.');
      if (linked.exists) {
        const owner = db.collection(numberOwners).doc(linked.get('key'));
        const [occupied, pending] = await Promise.all([tx.get(owner), reset && tx.get(attempt)]);
        if (occupied.get('uid') === uid) tx.delete(owner);
        tx.delete(phone);
        markAlimtalkChange(tx, db, uid);
        if (pending?.exists) clearChallenge(tx, attempt, pending.data());
      }
      if (!reset) tx.delete(attempt);
    });
    return reset ? phoneStatus(config) : { released: true };
  }
  if (!config?.verificationTemplateId) throw error('unavailable', '카카오톡 휴대폰 인증을 준비 중이에요.');
  if (data.action === 'sendAlimtalkCode') {
    const number = normalizeMobile(data.phone);
    if (!number) throw error('invalid-argument', '휴대폰 번호를 010으로 시작하는 11자리로 입력해 주세요.');
    const key = numberKey(number);
    const owner = db.collection(numberOwners).doc(key);
    const phoneQuota = db.collection(attempts).doc('p_' + key);
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const requestId = randomUUID();
    const now = Date.now();
    await db.runTransaction(async tx => {
      const [profile, occupied, accountQuota, numberQuota, linked] = await Promise.all(
        [tx.get(account), tx.get(owner), tx.get(attempt), tx.get(phoneQuota), tx.get(phone)]);
      if (profile.get('deleting')) throw error('failed-precondition', '탈퇴 중인 계정이에요.');
      checkRecentLogin(linked, now);
      if (occupied.exists) {
        throw error('failed-precondition', occupied.get('uid') === uid ? '현재 인증된 번호와 같아요.' : '이미 다른 하루 계정에서 인증한 번호예요.');
      }
      tx.set(attempt, { ...quota(accountQuota.data(), now, error), requestId, number, key,
        digest: digest(config, uid, requestId, code), expiresAt: now + validity, misses: 0 });
      tx.set(phoneQuota, quota(numberQuota.data(), now, error));
    });
    try {
      await deliver(config, number, config.verificationTemplateId, { '#{인증번호}': code });
    } catch {
      throw error('unavailable', '인증번호 발송을 확인할 수 없어요. 잠시 후 다시 요청해 주세요.');
    }
    return { requestId, retryAfter: cooldown / 1000 };
  }

  if (typeof data.code !== 'string' || !/^\d{6}$/.test(data.code) || typeof data.requestId !== 'string') {
    throw error('invalid-argument', '인증번호 6자리를 입력해 주세요.');
  }
  const result = await db.runTransaction(async tx => {
    const [profile, pending, linked] = await Promise.all([tx.get(account), tx.get(attempt), tx.get(phone)]);
    const challenge = pending.data();
    if (profile.get('deleting')) throw error('failed-precondition', '탈퇴 중인 계정이에요.');
    checkRecentLogin(linked, Date.now());
    if (!challenge?.digest || challenge.requestId !== data.requestId || challenge.expiresAt <= Date.now() || challenge.misses >= attemptLimit) {
      return { error: '인증번호를 다시 받아 주세요.' };
    }
    const match = timingSafeEqual(Buffer.from(challenge.digest, 'hex'), Buffer.from(digest(config, uid, data.requestId, data.code), 'hex'));
    if (!match) {
      tx.update(attempt, { misses: challenge.misses + 1 });
      return { error: challenge.misses + 1 >= attemptLimit ? '입력 횟수를 초과했어요. 인증번호를 다시 받아 주세요.' : '인증번호가 맞지 않아요.' };
    }
    const owner = db.collection(numberOwners).doc(challenge.key);
    const old = linked.exists && linked.get('key') !== challenge.key ? db.collection(numberOwners).doc(linked.get('key')) : null;
    const [occupied, previous] = await Promise.all([tx.get(owner), old && tx.get(old)]);
    if (occupied.exists && occupied.get('uid') !== uid) return { error: '이미 다른 하루 계정에서 인증한 번호예요.' };
    if (previous?.get('uid') === uid) tx.delete(old);
    tx.set(owner, { uid });
    const verified = { number: challenge.number, key: challenge.key, verifiedAt: Date.now() };
    tx.set(phone, verified);
    markAlimtalkChange(tx, db, uid);
    clearChallenge(tx, attempt, challenge);
    return phoneStatus(config, verified, data.includeNumber === true);
  });
  if (result.error) throw error('failed-precondition', result.error);
  return result;
}

module.exports = { phones, attempts, phoneAction };
