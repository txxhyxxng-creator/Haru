'use strict';

const { createHash } = require('node:crypto');
const { isScheduled } = require('./schedule');
const { project } = require('./study');
const { phones, attempts } = require('./alimtalk-phone');
const { changes, scheduleAlertStart } = require('./alimtalk-changes');
const { sendAlimtalk } = require('./solapi');

const queue = 'plannerAlimtalkQueue';
const deliveries = 'plannerAlimtalkDeliveries';
const minute = 60_000;
const day = 86_400_000;
const koreaOffset = 9 * 60 * minute;
const scheduleKinds = ['plan', 'todo', 'routine'];
const kinds = { plan: '학습 계획', todo: '생활 계획', routine: '루틴' };
const isoDate = /^\d{4}-\d{2}-\d{2}$/;
const clock = /^([01]\d|2[0-3]):[0-5]\d$/;
const reminderGrace = 4 * minute;

function hash(values) {
  return createHash('sha256').update(JSON.stringify(values)).digest('hex');
}
function indexRef(db, uid) {
  return db.collection(queue).doc('r_' + uid);
}
function addAssignment(tx, db, uid, kind, id, adminNickname, now = Date.now()) {
  const ref = db.collection(queue).doc('a_' + hash([uid, kind, id]));
  const nickname = Array.from(adminNickname.replace(/\s+/g, ' ').trim()).slice(0, 24).join('');
  tx.set(ref, { type: 'assignment', uid, kind, id, adminNickname: nickname, runAt: now, purgeAt: new Date(now + day) });
}
function readState(data) {
  try { return JSON.parse(data?.json || '{}') || {}; } catch { return {}; }
}
async function loadSchedule(db, uid, reader) {
  const user = db.collection('users').doc(uid);
  const [snapshot, phone] = await Promise.all([reader(user), reader(db.collection(phones).doc(uid))]);
  const from = scheduleAlertStart(snapshot.data());
  if (!snapshot.exists || snapshot.get('deleting') || !phone.get('number') || !Number.isFinite(from)) return null;
  const managed = await reader(user.collection('adminSchedule'));
  const state = readState(snapshot.data());
  const entries = new Map();
  const put = (kind, entry) => {
    if (scheduleKinds.includes(kind) && typeof entry?.id === 'string') entries.set(kind + '_' + entry.id, { kind, entry });
  };
  for (const entry of Array.isArray(state.items) ? state.items : []) put(entry?.type, entry);
  for (const entry of Array.isArray(state.plans) ? state.plans : []) put('plan', entry);
  const records = Object.create(null);
  for (const doc of managed.docs) {
    const record = doc.data();
    records[doc.id] = record;
    if (scheduleKinds.includes(record.kind)) {
      if (record.removed) entries.delete(doc.id);
      else put(record.kind, record.entry);
    }
  }
  return { state, entries, records, phone: phone.data(), notBefore: Math.max(from, phone.get('verifiedAt')) };
}
function koreaDate(time) {
  return new Date(time + koreaOffset).toISOString().slice(0, 10);
}
function at(date, time) {
  return isoDate.test(date || '') && clock.test(time || '') ? Date.parse(date + 'T' + time + ':00+09:00') : NaN;
}
function completed(state, kind, entry, date) {
  return kind === 'plan' ? Boolean(entry.done) : Boolean(state.done?.[date]?.[entry.id]);
}
function nextReminder(state, record, from) {
  const { kind, entry } = record;
  if (!clock.test(entry.remindAt || '')) return Infinity;
  if (kind !== 'routine') {
    const time = at(entry.date, entry.remindAt);
    return time >= from && !completed(state, kind, entry, entry.date) ? time : Infinity;
  }
  const start = at(entry.startDate, entry.remindAt);
  if (!Number.isFinite(start)) return Infinity;
  let checked = Math.max(start, at(koreaDate(from), entry.remindAt));
  if (checked < from) checked += day;
  const max = Object.keys(state.done || {}).length + 1;
  if (entry.repeat === 'interval' && Number.isInteger(entry.interval) && entry.interval > 0) {
    const remainder = ((checked - start) / day) % entry.interval;
    if (remainder) checked += (entry.interval - remainder) * day;
    for (let i = 0; i < max; i++, checked += entry.interval * day) {
      if (!completed(state, kind, entry, koreaDate(checked))) return checked;
    }
  } else if (Array.isArray(entry.days) && entry.days.some(value => Number.isInteger(value) && value >= 0 && value < 7)) {
    for (let i = 0; i < max * 7; i++, checked += day) {
      const date = koreaDate(checked);
      if (isScheduled(entry, date) && !completed(state, kind, entry, date)) return checked;
    }
  }
  return Infinity;
}
async function syncReminders(db, uid, from, marker) {
  return db.runTransaction(async tx => {
    if (marker && !(await tx.get(marker)).exists) return;
    const ref = indexRef(db, uid);
    const snapshot = await tx.get(ref);
    const data = await loadSchedule(db, uid, target => tx.get(target));
    let runAt = Infinity;
    if (data) {
      for (const record of data.entries.values()) runAt = Math.min(runAt, nextReminder(data.state, record, Math.max(from, data.notBefore)));
    }
    if (!Number.isFinite(runAt)) {
      if (snapshot.exists) tx.delete(ref);
    } else if (snapshot.get('runAt') !== runAt) tx.set(ref, { type: 'reminder', uid, runAt });
    if (marker) tx.delete(marker);
  });
}
function dateLabel(date) {
  return typeof date === 'string' && isoDate.test(date) ? date.replace(/-/g, '.') : '등록된 일정';
}
function assignmentDate(kind, entry) {
  if (kind === 'routine') return dateLabel(entry.startDate) + '부터 반복';
  return dateLabel(entry.date) + (entry.endDate > entry.date ? ' ~ ' + dateLabel(entry.endDate) : '');
}
function planTitle(record, data) {
  const { kind, entry } = record;
  if (kind !== 'plan') return String(entry.title || kinds[kind]).replace(/\s+/g, ' ').trim().slice(0, 120);
  const catalog = project(data.state, data.records);
  const subject = catalog.subjects.find(item => item.id === entry.subjectId) || catalog.archivedSubjects.get(entry.subjectId);
  const name = subject?.name || entry.subjectName || kinds.plan;
  const progress = entry.text || (entry.from === undefined ? entry.n : [entry.from, entry.to].filter(Boolean).join('~'));
  return (name + (progress ? ' · ' + progress : '')).replace(/\s+/g, ' ').trim().slice(0, 120);
}
async function deliverOnce(db, config, templateId, variables, phone, key, scheduledAt, log, send) {
  const ref = db.collection(deliveries).doc(hash(key));
  const account = db.collection('users').doc(key[1]);
  const claimed = await db.runTransaction(async tx => {
    const [delivery, user] = await Promise.all([tx.get(ref), tx.get(account)]);
    if (delivery.exists || !user.exists || user.get('deleting') || scheduledAt < scheduleAlertStart(user.data())) return false;
    tx.create(ref, { status: 'sending', purgeAt: new Date(Date.now() + 7 * day) });
    return true;
  });
  if (!claimed) return;
  let messageId;
  try {
    messageId = await send(config, phone, templateId, variables);
  } catch {
    log('Alimtalk delivery could not be confirmed', { type: key[0] });
  }
  await ref.update(messageId ? { status: 'accepted', messageId } : { status: 'unconfirmed' });
}
async function dispatchJob(db, config, doc, now, log, send = sendAlimtalk) {
  const job = doc.data();
  if (job.type === 'assignment') {
    if (!config.assignmentTemplateId) return;
    const data = await loadSchedule(db, job.uid, ref => ref.get());
    const record = data?.entries.get(job.kind + '_' + job.id);
    if (record && clock.test(record.entry.remindAt || '') && job.runAt >= data.notBefore && now - job.runAt < 15 * minute) {
      await deliverOnce(db, config, config.assignmentTemplateId, {
        '#{관리자닉네임}': job.adminNickname || '하루 관리자',
        '#{계획종류}': kinds[job.kind], '#{계획명}': planTitle(record, data), '#{일정}': assignmentDate(job.kind, record.entry)
      }, data.phone.number, ['assignment', job.uid, job.kind, job.id], job.runAt, log, send);
    }
    await doc.ref.delete();
    return;
  }
  if (!config.reminderTemplateId || job.type !== 'reminder') return;
  const current = Math.floor(now / minute) * minute;
  const data = await loadSchedule(db, job.uid, ref => ref.get());
  if (data) {
    for (const record of data.entries.values()) {
      const due = nextReminder(data.state, record, Math.max(job.runAt, current - reminderGrace, data.notBefore));
      if (due > current) continue;
      const date = koreaDate(due);
      await deliverOnce(db, config, config.reminderTemplateId, {
        '#{계획명}': planTitle(record, data), '#{일정}': dateLabel(date), '#{시간}': record.entry.remindAt
      }, data.phone.number, ['reminder', job.uid, record.kind, record.entry.id, date], due, log, send);
    }
  }
  await syncReminders(db, job.uid, current + minute);
}
async function processBatch(docs, action) {
  let succeeded = true;
  for (let i = 0; i < docs.length; i += 12) {
    const results = await Promise.allSettled(docs.slice(i, i + 12).map(action));
    if (results.some(result => result.status === 'rejected')) succeeded = false;
  }
  return succeeded;
}

function claimPoll(db, time) {
  const ref = db.collection('plannerAlimtalkWorker').doc('poll');
  const slot = Math.floor(time / minute);
  return db.runTransaction(async tx => {
    const previous = await tx.get(ref);
    if (previous.get('slot') >= slot || previous.get('lockedUntil') > time) return null;
    tx.set(ref, { slot, lockedUntil: time + 55_000 }, { merge: true });
    return { ref, initialized: previous.get('initialized'), lastPhoneUid: previous.get('lastPhoneUid') };
  });
}

async function indexExistingPhones(db, poll, from) {
  if (poll.initialized) return true;
  let query = db.collection(phones).orderBy('__name__').limit(120);
  if (poll.lastPhoneUid) query = query.startAfter(poll.lastPhoneUid);
  const results = await query.get();
  const indexed = await processBatch(results.docs, doc => syncReminders(db, doc.id, from));
  if (indexed) {
    await poll.ref.update({ initialized: results.size < 120, lastPhoneUid: results.docs.at(-1)?.id || '' });
  }
  return indexed;
}

function pruneExpired(db, time) {
  return Promise.all([attempts, queue, deliveries].map(collection => db.runTransaction(async tx => {
    const expired = await tx.get(db.collection(collection).where('purgeAt', '<=', new Date(time)).limit(120));
    for (const doc of expired.docs) tx.delete(doc.ref);
  })));
}

async function dispatchDue(db, config, log, time = Date.now(), send = sendAlimtalk) {
  if (!config?.assignmentTemplateId || !config?.reminderTemplateId) return;
  const poll = await claimPoll(db, time);
  if (!poll) return;
  const current = Math.floor(time / minute) * minute;
  const from = current - reminderGrace;
  const initialized = await indexExistingPhones(db, poll, from);
  const changed = await db.collection(changes).orderBy('updatedAt').limit(120).get();
  const indexed = await processBatch(changed.docs, doc => syncReminders(db, doc.id, from, doc.ref));
  const pending = await db.collection(queue).where('runAt', '<=', time).orderBy('runAt').limit(120).get();
  const dispatched = await processBatch(pending.docs, doc => dispatchJob(db, config, doc, time, log, send));
  if (new Date(time).getUTCMinutes() === 0) await pruneExpired(db, time);
  if (!initialized || !indexed || !dispatched) throw new Error('Alimtalk queue processing failed');
}

module.exports = { queue, addAssignment, syncReminders, nextReminder, dispatchJob, dispatchDue };
