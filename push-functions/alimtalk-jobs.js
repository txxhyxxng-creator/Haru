'use strict';

const { createHash } = require('node:crypto');
const { isScheduled } = require('./schedule');
const { project } = require('./study');
const { phones } = require('./alimtalk-phone');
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
  if (snapshot.get('deleting') || !phone.get('number')) return null;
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
  return { state, entries, records, phone: phone.data() };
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
async function syncReminders(db, uid, from = Math.floor(Date.now() / minute) * minute) {
  return db.runTransaction(async tx => {
    const ref = indexRef(db, uid);
    const snapshot = await tx.get(ref);
    const data = await loadSchedule(db, uid, target => tx.get(target));
    let runAt = Infinity;
    if (data) {
      for (const record of data.entries.values()) runAt = Math.min(runAt, nextReminder(data.state, record, Math.max(from, data.phone.verifiedAt)));
    }
    if (!Number.isFinite(runAt)) {
      if (snapshot.exists) tx.delete(ref);
    } else if (snapshot.get('runAt') !== runAt) tx.set(ref, { type: 'reminder', uid, runAt });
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
async function deliverOnce(db, config, templateId, variables, phone, key, log, send) {
  const ref = db.collection(deliveries).doc(hash(key));
  const claimed = await db.runTransaction(async tx => {
    if ((await tx.get(ref)).exists) return false;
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
    if (record && clock.test(record.entry.remindAt || '') && job.runAt >= data.phone.verifiedAt && now - job.runAt < 15 * minute) {
      await deliverOnce(db, config, config.assignmentTemplateId, {
        '#{관리자닉네임}': job.adminNickname || '하루 관리자',
        '#{계획종류}': kinds[job.kind], '#{계획명}': planTitle(record, data), '#{일정}': assignmentDate(job.kind, record.entry)
      }, data.phone.number, ['assignment', job.uid, job.kind, job.id], log, send);
    }
    await doc.ref.delete();
    return;
  }
  if (!config.reminderTemplateId || job.type !== 'reminder') return;
  const current = Math.floor(now / minute) * minute;
  const data = await loadSchedule(db, job.uid, ref => ref.get());
  if (data) {
    for (const record of data.entries.values()) {
      const due = nextReminder(data.state, record, Math.max(job.runAt, current - 4 * minute, data.phone.verifiedAt));
      if (due > current) continue;
      const date = koreaDate(due);
      await deliverOnce(db, config, config.reminderTemplateId, {
        '#{계획명}': planTitle(record, data), '#{일정}': dateLabel(date), '#{시간}': record.entry.remindAt
      }, data.phone.number, ['reminder', job.uid, record.kind, record.entry.id, date], log, send);
    }
  }
  await syncReminders(db, job.uid, current + minute);
}
async function dispatchDue(db, config, log, time = Date.now()) {
  if (!config?.assignmentTemplateId || !config?.reminderTemplateId) return;
  const pending = await db.collection(queue).where('runAt', '<=', time).orderBy('runAt').limit(120).get();
  for (let i = 0; i < pending.docs.length; i += 12) {
    const results = await Promise.allSettled(pending.docs.slice(i, i + 12).map(doc => dispatchJob(db, config, doc, time, log)));
    if (results.some(result => result.status === 'rejected')) log('Alimtalk queue processing failed');
  }
}

module.exports = { queue, addAssignment, syncReminders, nextReminder, dispatchJob, dispatchDue };
