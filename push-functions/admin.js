'use strict';

const { createHash } = require('node:crypto');
const { dayNumber } = require('./schedule');

const collections = { schedule: 'adminSchedule', notices: 'plannerNotices', audit: 'plannerAdminAudit' };
const kinds = ['plan', 'todo', 'routine'];
const basicUnits = ['lecture', 'page', 'chapter', 'problem', 'round'];
const icons = ['walk', 'dumbbell', 'drop', 'pill', 'subjects', 'sun', 'moon', 'leaf', 'broom', 'meal', 'clock'];
const colors = ['blue', 'sky', 'mint', 'violet', 'pink', 'peach', 'yellow'];

class HttpsError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

function invalid(message) { throw new HttpsError('invalid-argument', message); }
function identifier(value) {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(value)) invalid('잘못된 식별자예요.');
  return value;
}
function string(value, limit, message) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text || text.length > limit) invalid(message);
  return text;
}
function date(value) {
  const timestamp = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? dayNumber(value) * 86400000 : NaN;
  if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0, 10) !== value) {
    invalid('날짜를 확인해 주세요.');
  }
  return value;
}
function stateOf(data) {
  try {
    const parsed = JSON.parse(data?.json || '{}');
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch { return {}; }
}
function array(value) { return Array.isArray(value) ? value : []; }
function assertAccount(data) {
  if (data?.deleting) throw new HttpsError('failed-precondition', '탈퇴한 회원의 일정은 열 수 없어요.');
}
function snapshotVersion(record) {
  return createHash('sha256').update(JSON.stringify(record)).digest('hex');
}
function recordFor(state, kind, id) {
  return array(kind === 'plan' ? state.plans : state.items).find(item => item?.id === id && (kind === 'plan' || item.type === kind));
}
function accountInfo(user) {
  return { uid: user.uid, name: user.displayName || '', email: user.email || '',
    providers: user.providerData.map(provider => provider.providerId),
    lastLogin: user.metadata.lastSignInTime || '', createdAt: user.metadata.creationTime || '', disabled: user.disabled };
}
async function checkOperator(auth, authClient) {
  if (!auth) throw new HttpsError('unauthenticated', '먼저 로그인해 주세요.');
  if (auth.token.haruAdmin !== true) throw new HttpsError('permission-denied', '관리자 전용 화면이에요.');
  const operator = await authClient.getUser(auth.uid).catch(error => {
    if (error.code === 'auth/user-not-found') throw new HttpsError('permission-denied', '관리자 권한을 확인할 수 없어요.');
    throw error;
  });
  if (operator.disabled || operator.customClaims?.haruAdmin !== true) {
    throw new HttpsError('permission-denied', '관리자 권한을 확인할 수 없어요.');
  }
  return auth.uid;
}
async function loadMember(uid, authClient) {
  try { return await authClient.getUser(identifier(uid)); }
  catch (error) {
    if (error.code === 'auth/user-not-found') throw new HttpsError('not-found', '등록된 회원을 찾을 수 없어요.');
    throw error;
  }
}
async function listMembers(search, cursor, authClient) {
  const term = typeof search === 'string' ? search.slice(0, 128).trim().toLowerCase() : '';
  let page = typeof cursor === 'string' && cursor.length && cursor.length <= 3000 ? cursor : undefined;
  let members = [];
  for (let i = 0; i < (term ? 5 : 1); i++) {
    const result = await authClient.listUsers(50, page);
    members = result.users.map(accountInfo).filter(member => !term || [member.uid, member.email, member.name]
      .some(value => value.toLowerCase().includes(term)));
    page = result.pageToken;
    if (members.length || !page) break;
  }
  return { members, next: page || '' };
}
function safeEntry(kind, entry) {
  const fields = kind === 'plan' ? ['date', 'endDate', 'subjectId', 'subjectName', 'unit', 'text', 'from', 'to', 'n', 'done'] :
    ['date', 'endDate', 'startDate', 'title', 'type', 'days', 'repeat', 'interval', 'remindAt', 'routineIcon', 'todoIcon', 'color'];
  const copy = { id: entry.id };
  fields.forEach(key => { if (entry[key] !== undefined) copy[key] = entry[key]; });
  return copy;
}
async function memberCalendar(db, uid, authClient) {
  const member = await loadMember(uid, authClient);
  const ref = db.collection('users').doc(member.uid);
  const [account, adjustments] = await Promise.all([ref.get(), ref.collection(collections.schedule).get()]);
  const data = account.data();
  assertAccount(data);
  const state = stateOf(data);
  const records = new Map();
  const add = (kind, entry) => {
    if (entry?.id && kinds.includes(kind)) records.set(`${kind}_${entry.id}`, {
      kind, entry: safeEntry(kind, entry), version: snapshotVersion(entry), source: 'member', memberCanEdit: true
    });
  };
  array(state.plans).forEach(entry => add('plan', entry));
  array(state.items).forEach(entry => add(entry?.type, entry));
  adjustments.forEach(doc => {
    const record = doc.data();
    if (record.removed) records.delete(doc.id);
    else records.set(doc.id, record);
  });
  return {
    member: { ...accountInfo(member), nickname: typeof state.nickname === 'string' ? state.nickname : '' },
    subjects: array(state.subjects).filter(subject => subject?.id).map(({ id, name, unit, color }) => ({ id, name, unit, color: color || '' })),
    units: array(state.customUnits).filter(unit => unit?.id).map(({ id, name }) => ({ id, name })),
    weekStart: state.weekStart === 1 ? 1 : 0,
    done: state.done && typeof state.done === 'object' ? state.done : {},
    entries: Array.from(records.values())
  };
}
function scheduleEntry(kind, input, existing, state, id) {
  const data = input || {};
  const entry = { id };
  if (kind === 'routine') {
    entry.startDate = date(data.startDate);
    entry.days = [...new Set(array(data.days).filter(day => Number.isInteger(day) && day >= 0 && day <= 6))].sort();
    if (data.repeat === 'interval') {
      if (!Number.isInteger(data.interval) || data.interval < 1 || data.interval > 3650) invalid('반복 간격을 확인해 주세요.');
      entry.repeat = 'interval';
      entry.interval = data.interval;
    } else if (!entry.days.length) invalid('반복 요일을 선택해 주세요.');
  } else {
    entry.date = date(data.date);
    if (data.endDate) {
      const end = date(data.endDate);
      if (end < entry.date) invalid('종료일은 시작일 이후여야 해요.');
      if (end !== entry.date) entry.endDate = end;
    }
  }
  if (kind === 'plan') {
    const subject = array(state.subjects).find(item => item?.id === data.subjectId);
    entry.subjectId = subject ? subject.id : '';
    entry.subjectName = subject?.name || string(data.subjectName || existing?.subjectName, 60, '과목명을 입력해 주세요.');
    const known = basicUnits.includes(data.unit) || array(state.customUnits).some(item => item?.id === data.unit);
    if (!known) invalid('학습 단위를 선택해 주세요.');
    entry.unit = data.unit;
    entry.text = string(data.text, 100, '진도 내용을 입력해 주세요.');
    entry.done = !!existing?.done;
  } else {
    entry.type = kind;
    entry.title = string(data.title, 60, '일정 제목을 입력해 주세요.');
    if (typeof data.remindAt === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(data.remindAt)) entry.remindAt = data.remindAt;
    const field = kind === 'todo' ? 'todoIcon' : 'routineIcon';
    if (icons.includes(data[field])) entry[field] = data[field];
    if (kind === 'todo' && (colors.includes(data.color) || /^#[a-f0-9]{6}$/i.test(data.color))) entry.color = data.color;
  }
  return entry;
}
function audit(tx, db, actor, data, now) {
  tx.create(db.collection(collections.audit).doc(), { ...data, actor, at: now() });
}
async function changeSchedule(db, uid, actor, data, operator, now) {
  if (!kinds.includes(data.kind) || !['create', 'edit', 'remove', 'complete'].includes(data.operation)) invalid('일정 작업을 확인해 주세요.');
  const { kind, operation } = data;
  const account = db.collection('users').doc(identifier(uid));
  const id = identifier(data.id);
  const ref = account.collection(collections.schedule).doc(`${kind}_${id}`);
  if (!operator && operation === 'create') throw new HttpsError('permission-denied', '배정된 일정만 변경할 수 있어요.');
  return db.runTransaction(async tx => {
    const [accountSnap, entrySnap] = await Promise.all([tx.get(account), tx.get(ref)]);
    assertAccount(accountSnap.data());
    const previous = entrySnap.data();
    const state = stateOf(accountSnap.data());
    const existing = previous ? previous.entry : operator ? recordFor(state, kind, id) : undefined;
    if (operation === 'create' && previous?.creationId === data.creationId && data.creationId) return previous;
    if (previous?.removed || (operation === 'create' ? existing : !existing)) {
      throw new HttpsError('failed-precondition', '일정이 바뀌었어요. 다시 불러와 주세요.');
    }
    if (!operator && !previous) throw new HttpsError('permission-denied', '배정된 일정만 변경할 수 있어요.');
    if (operation === 'complete') {
      if (operator || kind !== 'plan' || typeof data.done !== 'boolean') invalid('완료 상태를 확인해 주세요.');
      const record = { ...previous, entry: { ...existing, done: data.done } };
      tx.set(ref, record);
      return record;
    }
    if (!operator && !previous.memberCanEdit) throw new HttpsError('permission-denied', '완료 체크만 허용된 일정이에요.');
    if (operation !== 'create' && data.version !== (previous?.version || snapshotVersion(existing))) {
      throw new HttpsError('aborted', '다른 곳에서 일정이 바뀌었어요. 다시 열어 주세요.');
    }
    const source = previous?.source || (existing ? 'member' : 'admin');
    const memberCanEdit = source === 'member' || (operator ? data.memberCanEdit === true : previous.memberCanEdit);
    const entry = operation === 'remove' ? { id } : scheduleEntry(kind, data.entry, existing, state, id);
    const record = { kind, source, entry, memberCanEdit, version: snapshotVersion([previous?.version || '', entry, memberCanEdit]),
      removed: operation === 'remove', updatedAt: Date.now() };
    if (operation === 'create') record.creationId = identifier(data.creationId);
    tx.set(ref, record);
    if (operator) audit(tx, db, actor, { target: uid, kind, entryId: id, operation }, now);
    return record;
  });
}

function noticeForMember(doc) {
  const data = doc.data();
  return { id: doc.id, title: data.title, body: data.body, publishedAt: data.publishedAt };
}
async function memberNotices(db, uid) {
  const collection = db.collection(collections.notices);
  const [publicNotices, selectedNotices] = await Promise.all([
    collection.orderBy('publicAt', 'desc').limit(50).get(), collection.where('recipients', 'array-contains', uid).get()
  ]);
  return publicNotices.docs.concat(selectedNotices.docs).filter(doc => doc.get('published') === true)
    .map(noticeForMember).sort((a, b) => b.publishedAt - a.publishedAt).slice(0, 50);
}
async function writeNotice(db, actor, data, now) {
  const ref = db.collection(collections.notices).doc(identifier(data.id));
  if (!['save', 'unpublish', 'remove'].includes(data.operation)) invalid('공지 작업을 확인해 주세요.');
  let fields;
  if (data.operation === 'save') {
    const audience = data.audience;
    if (audience !== 'all' && audience !== 'selected') invalid('공지 대상을 선택해 주세요.');
    const recipients = audience === 'selected' ? [...new Set(array(data.recipients).map(identifier))] : [];
    if (audience === 'selected' && (!recipients.length || recipients.length > 1000)) invalid('공지 받을 회원을 선택해 주세요.');
    fields = { audience, recipients, title: string(data.title, 100, '공지 제목을 입력해 주세요.'),
      body: string(data.body, 5000, '공지 내용을 입력해 주세요.'), published: data.published === true };
  }
  return db.runTransaction(async tx => {
    const previous = (await tx.get(ref)).data();
    if ((previous?.version || '') !== data.version || (!previous && data.operation !== 'save')) {
      throw new HttpsError('aborted', '공지가 바뀌었어요. 다시 불러와 주세요.');
    }
    if (data.operation === 'remove') tx.delete(ref);
    else {
      const notice = { ...(fields || { ...previous, published: false }), updatedAt: Date.now() };
      notice.publishedAt = notice.published ? previous?.published && previous.publishedAt || Date.now() : 0;
      if (notice.published && notice.audience === 'all') notice.publicAt = notice.publishedAt;
      else delete notice.publicAt;
      notice.version = snapshotVersion([previous?.version || '', notice]);
      tx.set(ref, notice);
    }
    audit(tx, db, actor, { kind: 'notice', entryId: ref.id, operation: data.operation }, now);
    return { ok: true };
  });
}

async function plannerAdmin(request, { db, authClient, now }) {
  const actor = await checkOperator(request.auth, authClient);
  const data = request.data || {};
  switch (data.action) {
    case 'members': return listMembers(data.search, data.cursor, authClient);
    case 'calendar': return memberCalendar(db, data.uid, authClient);
    case 'schedule': {
      const member = await loadMember(data.uid, authClient);
      return changeSchedule(db, member.uid, actor, data, true, now);
    }
    case 'notices': case 'audit': {
      const notices = data.action === 'notices';
      const collection = db.collection(notices ? collections.notices : collections.audit);
      let query = collection.orderBy(notices ? 'updatedAt' : 'at', 'desc').limit(50);
      if (data.cursor) {
        const cursor = await collection.doc(identifier(data.cursor)).get();
        if (cursor.exists) query = query.startAfter(cursor);
      }
      const snapshot = await query.get();
      return { rows: snapshot.docs.map(doc => notices ? { id: doc.id, ...doc.data() } : { id: doc.id, ...doc.data(), at: doc.get('at').toMillis() }),
        next: snapshot.size === 50 ? snapshot.docs[49].id : '' };
    }
    case 'notice': return writeNotice(db, actor, data, now);
    default: invalid('관리 작업을 확인해 주세요.');
  }
}

async function plannerMember(request, { db }) {
  if (!request.auth) throw new HttpsError('unauthenticated', '먼저 로그인해 주세요.');
  const uid = request.auth.uid;
  const data = request.data || {};
  if (data.action === 'notices') return memberNotices(db, uid);
  if (data.action === 'schedule') return changeSchedule(db, uid, uid, data, false);
  invalid('요청을 확인해 주세요.');
}

module.exports = { plannerAdmin, plannerMember, HttpsError };
