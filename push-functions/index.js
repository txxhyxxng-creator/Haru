'use strict';

const { initializeApp } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');
const { FieldValue, getFirestore } = require('firebase-admin/firestore');
const { defineJsonSecret } = require('firebase-functions/params');
const { onSchedule } = require('firebase-functions/v2/scheduler');
const { HttpsError, onCall } = require('firebase-functions/v2/https');
const { warn } = require('firebase-functions/logger');
const webPush = require('web-push');
const { dueReminders, validSubscription } = require('./reminders');
const { scheduleAlertStart } = require('./alimtalk-changes');
const admin = require('./admin');

initializeApp();
const db = getFirestore();
const services = { db, authClient: getAuth(), now: FieldValue.serverTimestamp };

function callable(handler) {
  return onCall(async request => {
    try { return await handler(request, services); }
    catch (error) {
      if (error instanceof admin.HttpsError) throw new HttpsError(error.code, error.message);
      throw error;
    }
  });
}
exports.plannerAdmin = callable(admin.plannerAdmin);
exports.plannerMember = callable(admin.plannerMember);
const vapid = defineJsonSecret('PLANNER_VAPID');
const day = 86400000;

async function claim(ref, tag, endpoint) {
  return db.runTransaction(async tx => {
    const snap = await tx.get(ref);
    const data = snap.data();
    if (data?.subscription?.endpoint !== endpoint) return false;
    const now = Date.now();
    const sent = Object.fromEntries(Object.entries(data.sent || {}).filter(([, time]) => now - time < day));
    if (sent[tag]) return false;
    sent[tag] = now;
    tx.update(ref, { sent });
    return true;
  });
}

async function deliver(ref, device, reminder, vapidDetails) {
  const { tag, title } = reminder;
  if (!await claim(ref, tag, device.subscription.endpoint)) return true;
  try {
    await webPush.sendNotification(device.subscription, JSON.stringify({ title, tag }), {
      vapidDetails, TTL: 300, timeout: 6000, urgency: 'high', topic: tag
    });
    return true;
  } catch (error) {
    if (error.statusCode === 404 || error.statusCode === 410) {
      await ref.delete();
      return false;
    }
    await ref.update({ [`sent.${tag}`]: FieldValue.delete() }).catch(() => {});
    warn('Planner notification delivery failed', { status: error.statusCode || 'network' });
    return true;
  }
}

exports.sendPlannerReminders = onSchedule({
  schedule: '* * * * *', timeZone: 'UTC', maxInstances: 1, secrets: [vapid]
}, async event => {
  const time = Date.parse(event.scheduleTime);
  if (!Number.isFinite(time) || Math.abs(Date.now() - time) > 300000) return;
  const { uid, ...vapidDetails } = vapid.value();
  if (typeof uid !== 'string' || !uid || uid.includes('/')) throw new Error('PLANNER_VAPID.uid is required');
  const user = db.collection('users').doc(uid);
  const devices = await user.collection('plannerPushDevices').get();
  if (devices.empty) return;
  const userDoc = await user.get();
  const alertsStart = scheduleAlertStart(userDoc.data());
  if (!Number.isFinite(alertsStart)) return;
  let state;
  try { state = JSON.parse(userDoc.get('json') || '{}') || {}; }
  catch { return; }
  for (const doc of devices.docs) {
    const device = doc.data();
    if (!validSubscription(device.subscription)) continue;
    for (const reminder of dueReminders(state, device, time, alertsStart)) {
      if (!await deliver(doc.ref, device, reminder, vapidDetails)) break;
    }
  }
});
