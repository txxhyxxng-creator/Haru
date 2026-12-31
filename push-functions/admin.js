'use strict';

const { createHash, randomUUID } = require('node:crypto');
const { dayNumber } = require('./schedule');
const { project: studyCatalog, isCatalogKind } = require('./study');
const { phones, phoneAction } = require('./alimtalk-phone');
const { addAssignment } = require('./alimtalk-jobs');
const { markAlimtalkChange, scheduleAlertStart } = require('./alimtalk-changes');
const { settings: solapiSettings } = require('./solapi');

const collections = { schedule: 'adminSchedule', notices: 'plannerNotices', audit: 'plannerAdminAudit', memberViews: 'plannerMemberViews' };
const noticePhotos = 'photos';
const noticeSnoozes = 'noticeSnoozes';
const dayMs = 24 * 60 * 60 * 1000;
const maxNoticePhotos = 3;
const maxNoticePhotoBytes = 450 * 1024;
const kinds = ['plan', 'todo', 'routine'];
const basicUnits = new Map([['lecture', '인터넷 강의'], ['page', '페이지'], ['chapter', '단원'],
  ['problem', '문제 수'], ['round', '회독 수']]);
const studyRecordKinds = ['category', 'subject', 'unit'];
const icons = ['walk', 'dumbbell', 'drop', 'pill', 'subjects', 'sun', 'moon', 'leaf', 'broom', 'meal', 'clock'];
const colors = ['blue', 'sky', 'mint', 'violet', 'pink', 'peach', 'yellow'];
const stateLists = ['categories', 'subjects', 'customUnits', 'items', 'plans', 'reviews', 'timetable', 'blockPalette'];
const memberFields = [...stateLists, 'done', 'weekStart', 'calendarView', 'calendarLayout', 'studyTime', 'taskOrder', 'routineOrder', 'subjectOrder'];
const memberViewMs = 30 * 60 * 1000;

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
function nicknameOf(data) {
  const { nickname } = stateOf(data);
  return typeof nickname === 'string' ? nickname.trim() : '';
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
async function listMembers(search, cursor, authClient, db) {
  const term = typeof search === 'string' ? search.slice(0, 128).trim().toLowerCase() : '';
  let page = typeof cursor === 'string' && cursor.length && cursor.length <= 3000 ? cursor : undefined;
  let members = [];
  for (let i = 0; i < (term ? 5 : 1); i++) {
    const result = await authClient.listUsers(50, page);
    const refs = result.users.map(user => db.collection('users').doc(user.uid));
    const profiles = refs.length ? await db.getAll(...refs, { fieldMask: ['json'] }) : [];
    const nicknames = new Map(profiles.map(profile => [profile.id, nicknameOf(profile.data())]));
    members = result.users.map(user => ({ ...accountInfo(user), nickname: nicknames.get(user.uid) || '' }))
      .filter(member => !term || [member.nickname, member.uid, member.email, member.name]
      .some(value => value.toLowerCase().includes(term)));
    page = result.pageToken;
    if (members.length || !page) break;
  }
  return { members, next: page || '' };
}
function safeEntry(kind, entry) {
  const fields = kind === 'plan' ? ['date', 'endDate', 'subjectId', 'subjectName', 'unit', 'text', 'from', 'to', 'n', 'done', 'remindAt'] :
    ['date', 'endDate', 'startDate', 'title', 'type', 'days', 'repeat', 'interval', 'remindAt', 'routineIcon', 'todoIcon', 'color'];
  const copy = { id: entry.id };
  fields.forEach(key => { if (entry[key] !== undefined) copy[key] = entry[key]; });
  return copy;
}
function catalogQuery(account) {
  return account.collection(collections.schedule).where('kind', 'in', studyRecordKinds);
}
function catalogRecords(snapshot) {
  const records = Object.create(null);
  snapshot.forEach(doc => {
    const record = doc.data();
    if (studyRecordKinds.includes(record.kind)) records[doc.id] = record;
  });
  return records;
}
function describeCatalogEntry(entry) {
  const copy = { id: entry.id, name: entry.name, memberCanEdit: entry.managed ? entry.editable : true,
    version: entry.managed ? entry.version : snapshotVersion(entry) };
  for (const field of ['categoryId', 'unit', 'color', 'total']) {
    if (entry[field] !== undefined) copy[field] = entry[field];
  }
  return copy;
}
async function memberCalendar(db, uid, authClient) {
  const member = await loadMember(uid, authClient);
  const ref = db.collection('users').doc(member.uid);
  const [account, adjustments] = await Promise.all([ref.get(), ref.collection(collections.schedule).get()]);
  const data = account.data();
  assertAccount(data);
  const state = stateOf(data);
  const catalog = studyCatalog(state, catalogRecords(adjustments));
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
    if (!kinds.includes(record.kind)) return;
    if (record.removed) records.delete(doc.id);
    else records.set(doc.id, record);
  });
  const entries = Array.from(records.values()).map(record => {
    if (record.kind !== 'plan') return record;
    const archived = catalog.archivedSubjects.get(record.entry.subjectId);
    return archived ? { ...record, entry: { ...record.entry, subjectName: archived.name } } : record;
  });
  return {
    member: { ...accountInfo(member), nickname: nicknameOf(data) },
    categories: catalog.categories.map(describeCatalogEntry),
    subjects: catalog.subjects.map(describeCatalogEntry),
    units: catalog.units.map(({ id, name }) => ({ id, name })),
    weekStart: state.weekStart === 1 ? 1 : 0,
    done: state.done && typeof state.done === 'object' ? state.done : {},
    entries
  };
}
function resolveUnit(tx, account, catalog, input, existing) {
  if (input.unit !== 'custom') {
    const { unit } = input;
    if (!basicUnits.has(unit) && !catalog.units.some(item => item.id === unit) && !(unit && existing?.unit === unit)) {
      invalid('진도 단위를 선택해 주세요.');
    }
    return { id: unit };
  }
  const name = string(input.unitName, 20, '단위 이름을 1~20자로 입력해 주세요.');
  for (const [id, label] of basicUnits) {
    if (label === name) return { id };
  }
  const normalized = name.toLowerCase();
  const known = catalog.units.find(item => item.name.toLowerCase() === normalized);
  if (known) return { id: known.id };
  const id = 'unit-managed-' + snapshotVersion(normalized).slice(0, 24);
  const customUnit = { kind: 'unit', entry: { id, name } };
  tx.set(account.collection(collections.schedule).doc('unit_' + id), customUnit);
  return { id, customUnit };
}
function scheduleEntry(kind, input, existing, id, catalog) {
  const data = input || {};
  const entry = { id };
  if (typeof data.remindAt === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(data.remindAt)) entry.remindAt = data.remindAt;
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
    let subject = catalog.subjects.find(item => item.id === data.subjectId);
    if (!subject && existing?.subjectId === data.subjectId) subject = catalog.archivedSubjects.get(data.subjectId);
    if (!subject && (!existing || (data.subjectId && data.subjectId !== existing.subjectId))) {
      invalid('학습 카테고리에서 등록한 과목을 선택해 주세요.');
    }
    entry.subjectId = subject?.id || existing?.subjectId || '';
    entry.subjectName = subject?.name || string(data.subjectName || existing?.subjectName, 60, '과목명을 입력해 주세요.');
    entry.unit = data.unit;
    entry.text = string(data.text, 100, '진도 내용을 입력해 주세요.');
    entry.done = !!existing?.done;
  } else {
    entry.type = kind;
    entry.title = string(data.title, 60, '일정 제목을 입력해 주세요.');
    const field = kind === 'todo' ? 'todoIcon' : 'routineIcon';
    if (icons.includes(data[field])) entry[field] = data[field];
    if (kind === 'todo' && (colors.includes(data.color) || /^#[a-f0-9]{6}$/i.test(data.color))) entry.color = data.color;
  }
  return entry;
}
function audit(tx, db, actor, data, now) {
  tx.create(db.collection(collections.audit).doc(), { ...data, actor, at: now() });
}
async function changeStudy(db, uid, actor, data, operator, now, viewRef) {
  const { kind, operation } = data;
  if (!isCatalogKind(kind) || !['create', 'edit', 'remove'].includes(operation)) invalid('학습 카테고리 작업을 확인해 주세요.');
  const id = identifier(data.id);
  const account = db.collection('users').doc(identifier(uid));
  const ref = account.collection(collections.schedule).doc(`${kind}_${id}`);
  return db.runTransaction(async tx => {
    if (viewRef) checkMemberView(await tx.get(viewRef), actor);
    const [accountSnap, adjustments] = await Promise.all([tx.get(account), tx.get(catalogQuery(account))]);
    assertAccount(accountSnap.data());
    const state = stateOf(accountSnap.data());
    const records = catalogRecords(adjustments);
    const previous = records[ref.id];
    const creating = operation === 'create';
    if (!operator && (creating || !previous?.memberCanEdit)) {
      throw new HttpsError('permission-denied', '관리자만 이 항목을 수정하거나 삭제할 수 있어요.');
    }
    if (creating && previous?.creationId && previous.creationId === data.creationId) return previous;
    const catalog = studyCatalog(state, records);
    const category = kind === 'category';
    const items = category ? catalog.categories : catalog.subjects;
    const existing = items.find(entry => entry.id === id);
    if (creating ? (previous || existing) : !existing) {
      throw new HttpsError('failed-precondition', '항목이 바뀌었어요. 목록을 다시 열어 주세요.');
    }
    const currentVersion = previous?.version || snapshotVersion(existing);
    const versionMatches = viewRef && !previous && operation === 'remove' ?
      data.baseVersion === memberFieldVersion(state[category ? 'categories' : 'subjects']) : data.version === currentVersion;
    if (!creating && !versionMatches) {
      throw new HttpsError('aborted', '다른 곳에서 변경됐어요. 목록에서 다시 열어 주세요.');
    }
    const removed = operation === 'remove';
    const { managed, editable, version, ...entry } = existing || { id };
    let customUnit;
    if (removed) {
      if (!operator && category && catalog.subjects.some(subject => subject.categoryId === id)) {
        throw new HttpsError('failed-precondition', '카테고리의 과목을 먼저 옮기거나 삭제해 주세요.');
      }
    } else {
      const input = data.entry || {};
      entry.name = string(input.name, category ? 30 : 40, category ? '카테고리 이름을 입력해 주세요.' : '과목명을 입력해 주세요.');
      if (category) entry.scope = 'study';
      else {
        entry.categoryId = identifier(input.categoryId);
        if (!catalog.categories.some(item => item.id === entry.categoryId)) invalid('사용할 학습 카테고리를 선택해 주세요.');
        const unit = resolveUnit(tx, account, catalog, input, existing);
        entry.unit = unit.id;
        customUnit = unit.customUnit;
        if (input.total !== undefined) {
          if (!Number.isSafeInteger(input.total) || input.total < 0) invalid('전체 분량은 0 이상의 정수로 입력해 주세요.');
          entry.total = input.total;
        }
        if (input.color === '') delete entry.color;
        else {
          if (!colors.includes(input.color) && !(typeof input.color === 'string' && /^#[a-f0-9]{6}$/i.test(input.color))) invalid('과목 색상을 확인해 주세요.');
          entry.color = input.color;
        }
      }
      if (items.some(item => item.id !== id && item.name === entry.name && (category || item.categoryId === entry.categoryId))) {
        invalid(category ? '이미 사용 중인 카테고리 이름이에요.' : '이 카테고리에 같은 과목명이 있어요.');
      }
    }
    const memberCanEdit = operator && !viewRef ? data.memberCanEdit === true : previous?.memberCanEdit ?? true;
    const record = { kind, entry, memberCanEdit, removed, version: snapshotVersion([previous?.version || '', entry, memberCanEdit, removed]) };
    if (creating) record.creationId = identifier(data.creationId);
    if (previous?.creationId) record.creationId = previous.creationId;
    tx.set(ref, record);
    if (operator) audit(tx, db, actor, { target: uid, kind, entryId: id, entryName: entry.name, operation, memberView: !!viewRef }, now);
    return customUnit ? { ...record, customUnit } : record;
  });
}
async function changeSchedule(db, uid, actor, data, operator, now, viewRef) {
  if (!kinds.includes(data.kind) || !['create', 'edit', 'remove', 'complete'].includes(data.operation)) invalid('일정 작업을 확인해 주세요.');
  const { kind, operation } = data;
  const account = db.collection('users').doc(identifier(uid));
  const id = identifier(data.id);
  const ref = account.collection(collections.schedule).doc(`${kind}_${id}`);
  if (!operator && operation === 'create') throw new HttpsError('permission-denied', '배정된 일정만 변경할 수 있어요.');
  return db.runTransaction(async tx => {
    if (viewRef) checkMemberView(await tx.get(viewRef), actor);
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
      if ((operator && !viewRef) || !previous || kind !== 'plan' || typeof data.done !== 'boolean') invalid('완료 상태를 확인해 주세요.');
      const record = { ...previous, entry: { ...existing, done: data.done } };
      tx.set(ref, record);
      markAlimtalkChange(tx, db, uid);
      if (viewRef) audit(tx, db, actor, { target: uid, kind, entryId: id, operation, memberView: true }, now);
      return record;
    }
    if (!operator && !previous.memberCanEdit) throw new HttpsError('permission-denied', '완료 체크만 허용된 일정이에요.');
    if (operation !== 'create' && data.version !== (previous?.version || snapshotVersion(existing))) {
      throw new HttpsError('aborted', '다른 곳에서 일정이 바뀌었어요. 다시 열어 주세요.');
    }
    const source = previous?.source || (existing ? 'member' : 'admin');
    const memberCanEdit = source === 'member' || (operator && !viewRef ? data.memberCanEdit === true : previous.memberCanEdit);
    const requested = operation === 'create' && operator && data.sendAssignmentNotice === true;
    const notify = requested && Number.isFinite(scheduleAlertStart(accountSnap.data())) &&
      (await tx.get(db.collection(phones).doc(uid))).exists;
    const adminNickname = notify ? nicknameOf((await tx.get(db.collection('users').doc(actor))).data()) : '';
    let catalog, customUnit;
    let input = data.entry || {};
    if (kind === 'plan' && operation !== 'remove') {
      catalog = studyCatalog(state, catalogRecords(await tx.get(catalogQuery(account))));
      const unit = resolveUnit(tx, account, catalog, input, existing);
      input = { ...input, unit: unit.id };
      customUnit = unit.customUnit;
    }
    const entry = operation === 'remove' ? { id } : scheduleEntry(kind, input, existing, id, catalog);
    const record = { kind, source, entry, memberCanEdit, version: snapshotVersion([previous?.version || '', entry, memberCanEdit]),
      removed: operation === 'remove', updatedAt: Date.now() };
    if (operation === 'create') record.creationId = identifier(data.creationId);
    tx.set(ref, record);
    markAlimtalkChange(tx, db, uid);
    if (notify) addAssignment(tx, db, uid, kind, id, adminNickname);
    const assignmentNotice = requested ? (notify ? 'queued' : 'skipped') : '';
    if (operator) audit(tx, db, actor, { target: uid, kind, entryId: id, operation, memberView: !!viewRef,
      ...(assignmentNotice && { assignmentNotice }) }, now);
    return { ...record, ...(customUnit && { customUnit }), ...(assignmentNotice && { assignmentNotice }) };
  });
}

function checkMemberView(snapshot, actor) {
  const view = snapshot.data();
  if (!view || view.actor !== actor || view.expiresAt <= Date.now()) {
    throw new HttpsError('failed-precondition', '회원 화면 이용 시간이 끝났어요. 관리자 패널에서 다시 열어 주세요.');
  }
  return view;
}
function memberFieldVersion(value) { return snapshotVersion([value]); }
function safeMemberField(field, value) {
  const object = value && typeof value === 'object' && !Array.isArray(value);
  if (field === 'timetable') {
    const time = /^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/;
    return Array.isArray(value) && value.every(entry => entry && typeof entry.id === 'string' &&
      typeof entry.title === 'string' && entry.title.trim() && entry.title.length <= 80 &&
      Number.isInteger(entry.day) && entry.day >= 0 && entry.day <= 6 &&
      typeof entry.start === 'string' && typeof entry.end === 'string' &&
      time.test(entry.start) && time.test(entry.end) && entry.start < entry.end);
  }
  if (stateLists.includes(field)) return Array.isArray(value) && value.every(entry => entry && typeof entry.id === 'string');
  if (field === 'routineOrder' || field === 'subjectOrder') return Array.isArray(value) && value.every(id => typeof id === 'string');
  if (field === 'weekStart') return value === 0 || value === 1;
  if (field === 'calendarView') return ['all', 'study', 'life'].includes(value);
  if (field === 'calendarLayout') return ['schedule', 'studyTime', 'week', 'month'].includes(value);
  if (field === 'studyTime') {
    const isDuration = ms => Number.isSafeInteger(ms) && ms >= 0;
    const timer = value?.timer;
    return object && value.days && typeof value.days === 'object' && !Array.isArray(value.days) &&
      Object.entries(value.days).every(([day, ms]) => /^\d{4}-\d{2}-\d{2}$/.test(day) && isDuration(ms)) &&
      (timer === null || (timer && isDuration(timer.elapsed) && (timer.runningSince === null || isDuration(timer.runningSince))));
  }
  return object;
}
async function openMemberView(db, member, actor, now) {
  const account = db.collection('users').doc(member.uid);
  const ref = db.collection(collections.memberViews).doc(randomUUID());
  return db.runTransaction(async tx => {
    const [snapshot, records] = await Promise.all([tx.get(account), tx.get(account.collection(collections.schedule))]);
    const data = snapshot.data();
    assertAccount(data);
    const state = stateOf(data), editable = {}, versions = {};
    for (const field of memberFields) {
      if (state[field] !== undefined) editable[field] = state[field];
      versions[field] = memberFieldVersion(state[field]);
    }
    if (state.showCalendarLife === false) editable.showCalendarLife = false;
    const expiresAt = Date.now() + memberViewMs;
    tx.create(ref, { actor, target: member.uid, expiresAt });
    audit(tx, db, actor, { target: member.uid, kind: 'memberView', entryId: ref.id, operation: 'open' }, now);
    return { name: nicknameOf(data) || '닉네임 미등록', session: ref.id, expiresAt, state: editable, versions,
      records: Object.fromEntries(records.docs.map(doc => [doc.id, doc.data()])) };
  });
}
async function saveMemberView(db, ref, actor, changes, assignmentNotices, now) {
  if (!changes || typeof changes !== 'object' || Array.isArray(changes)) invalid('저장할 항목을 확인해 주세요.');
  const fields = Object.keys(changes);
  if (!fields.length || fields.some(field => !memberFields.includes(field) || !safeMemberField(field, changes[field]?.value))) {
    invalid('하루 데이터와 앱 설정만 저장할 수 있어요.');
  }
  const requested = new Set(array(assignmentNotices));
  return db.runTransaction(async tx => {
    const view = checkMemberView(await tx.get(ref), actor);
    const account = db.collection('users').doc(view.target);
    const doc = (await tx.get(account)).data();
    assertAccount(doc);
    const state = stateOf(doc), versions = {}, saved = [], added = [];
    for (const field of fields) {
      const value = changes[field].value;
      const currentVersion = memberFieldVersion(state[field]);
      versions[field] = memberFieldVersion(value);
      if (versions[field] === currentVersion) continue;
      if (changes[field].version !== currentVersion) {
        throw new HttpsError('aborted', '다른 곳에서 같은 항목을 변경했어요. 회원 화면을 다시 열어 주세요.');
      }
      if (requested.size && (field === 'plans' || field === 'items')) {
        const known = new Set(array(state[field]).map(entry => entry?.id));
        for (const entry of value) {
          const kind = field === 'plans' ? 'plan' : entry.type;
          if (requested.has(entry.id) && !known.has(entry.id) && kinds.includes(kind)) added.push({ kind, id: entry.id });
        }
      }
      state[field] = value;
      saved.push(field);
    }
    if (!saved.length) return { versions };
    const updatedAt = Math.max(Date.now(), (Number(doc?.updatedAt) || 0) + 1);
    const json = JSON.stringify({ ...state, v: state.v || 1, updatedAt });
    if (Buffer.byteLength(json) > 1000000) invalid('저장 공간을 초과했어요.');
    const notify = added.length && Number.isFinite(scheduleAlertStart(doc)) && (await tx.get(db.collection(phones).doc(view.target))).exists;
    const adminNickname = notify ? nicknameOf((await tx.get(db.collection('users').doc(actor))).data()) : '';
    tx.set(account, { json, updatedAt }, { merge: true });
    if (saved.some(field => field === 'plans' || field === 'items' || field === 'done')) markAlimtalkChange(tx, db, view.target);
    if (notify) for (const entry of added) addAssignment(tx, db, view.target, entry.kind, entry.id, adminNickname);
    const assignmentNotice = added.length ? (notify ? 'queued' : 'skipped') : '';
    audit(tx, db, actor, { target: view.target, kind: 'memberView', entryId: ref.id, operation: 'save', fields: saved,
      ...(assignmentNotice && { assignmentNotice }) }, now);
    return { versions, ...(assignmentNotice && { assignmentNotice }) };
  });
}
async function closeMemberView(db, ref, actor, now) {
  return db.runTransaction(async tx => {
    const snapshot = await tx.get(ref), view = snapshot.data();
    if (!view || view.actor !== actor) return { closed: true };
    tx.delete(ref);
    audit(tx, db, actor, { target: view.target, kind: 'memberView', entryId: ref.id, operation: 'close' }, now);
    return { closed: true };
  });
}
async function editInMemberView(db, ref, actor, change, now) {
  const { target } = checkMemberView(await ref.get(), actor);
  if (change?.action === 'schedule' && ['edit', 'remove', 'complete'].includes(change.operation)) {
    return changeSchedule(db, target, actor, change, true, now, ref);
  }
  if (change?.action === 'study' && ['edit', 'remove'].includes(change.operation)) {
    return changeStudy(db, target, actor, change, true, now, ref);
  }
  invalid('회원 화면에서 변경할 일정을 확인해 주세요.');
}

function canReadNotice(notice, uid) {
  return notice?.published === true && (notice.audience === 'all' || array(notice.recipients).includes(uid));
}
function snoozeRef(db, uid) {
  return db.collection('users').doc(uid).collection(noticeSnoozes).doc('popup');
}
function noticeForMember(doc, snoozed, now) {
  const data = doc.data();
  return { id: doc.id, title: data.title, body: data.body, publishedAt: data.publishedAt,
    hasPhotos: array(data.photos).length > 0, showOnOpen: data.popup === true && !(snoozed[doc.id] > now) };
}
async function memberNotices(db, uid) {
  const collection = db.collection(collections.notices);
  const [publicNotices, selectedNotices, preferences] = await Promise.all([
    collection.orderBy('publicAt', 'desc').limit(50).get(), collection.where('recipients', 'array-contains', uid).get(), snoozeRef(db, uid).get()
  ]);
  const snoozed = preferences.get('until') || {};
  const now = Date.now();
  return publicNotices.docs.concat(selectedNotices.docs).filter(doc => canReadNotice(doc.data(), uid))
    .map(doc => noticeForMember(doc, snoozed, now)).sort((a, b) => b.publishedAt - a.publishedAt).slice(0, 50);
}
async function readNoticePhotos(db, id, uid, operator) {
  const ref = db.collection(collections.notices).doc(identifier(id));
  return db.runTransaction(async tx => {
    const notice = (await tx.get(ref)).data();
    if (!notice || (!operator && !canReadNotice(notice, uid))) throw new HttpsError('not-found', '공지를 찾을 수 없어요.');
    const photos = array(notice.photos);
    if (!photos.length) return [];
    const docs = await tx.getAll(...photos.map(photo => ref.collection(noticePhotos).doc(photo)));
    const byId = new Map(docs.map(doc => [doc.id, doc.get('jpeg')]));
    return photos.filter(id => Buffer.isBuffer(byId.get(id))).map(id => ({ id, jpeg: byId.get(id).toString('base64') }));
  }, { readOnly: true });
}
async function snoozeNotice(db, id, uid) {
  const notice = db.collection(collections.notices).doc(identifier(id));
  const prefs = snoozeRef(db, uid);
  return db.runTransaction(async tx => {
    const [snapshot, account, saved] = await Promise.all([tx.get(notice), tx.get(prefs.parent.parent), tx.get(prefs)]);
    assertAccount(account.data());
    if (!canReadNotice(snapshot.data(), uid) || snapshot.get('popup') !== true) throw new HttpsError('not-found', '팝업 공지를 찾을 수 없어요.');
    const now = Date.now();
    const active = Object.fromEntries(Object.entries(saved.get('until') || {}).filter(([, time]) => time > now));
    const until = { ...active, [id]: now + dayMs };
    tx.set(prefs, { until });
    return { until: until[id] };
  });
}
function preparePhotos(input) {
  if (input === undefined) return;
  if (!Array.isArray(input) || input.length > maxNoticePhotos) invalid('사진은 최대 3장까지 첨부할 수 있어요.');
  const photos = input.map(photo => {
    const id = identifier(photo?.id);
    if (photo.jpeg === undefined) return { id };
    const jpeg = photo.jpeg;
    if (typeof jpeg !== 'string' || jpeg.length > Math.ceil(maxNoticePhotoBytes / 3) * 4 ||
      jpeg.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(jpeg)) invalid('사진 크기나 형식을 확인해 주세요.');
    const bytes = Buffer.from(jpeg, 'base64');
    if (bytes.length < 5 || bytes.length > maxNoticePhotoBytes || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff ||
      bytes.at(-2) !== 0xff || bytes.at(-1) !== 0xd9) invalid('사진을 다시 선택해 주세요.');
    return { id, bytes };
  });
  if (new Set(photos.map(photo => photo.id)).size !== photos.length) invalid('같은 사진을 중복해서 첨부할 수 없어요.');
  return photos;
}
async function writeNotice(db, actor, data, now) {
  const ref = db.collection(collections.notices).doc(identifier(data.id));
  if (!['save', 'unpublish', 'remove'].includes(data.operation)) invalid('공지 작업을 확인해 주세요.');
  let fields;
  let photos;
  if (data.operation === 'save') {
    const audience = data.audience;
    if (audience !== 'all' && audience !== 'selected') invalid('공지 대상을 선택해 주세요.');
    const recipients = audience === 'selected' ? [...new Set(array(data.recipients).map(identifier))] : [];
    if (audience === 'selected' && (!recipients.length || recipients.length > 1000)) invalid('공지 받을 회원을 선택해 주세요.');
    const body = typeof data.body === 'string' ? data.body.trim() : '';
    if (body.length > 5000) invalid('공지 내용은 5,000자까지 입력할 수 있어요.');
    fields = { audience, recipients, title: string(data.title, 100, '공지 제목을 입력해 주세요.'),
      body, published: data.published === true };
    photos = preparePhotos(data.photos);
  }
  return db.runTransaction(async tx => {
    const previous = (await tx.get(ref)).data();
    if ((previous?.version || '') !== data.version || (!previous && data.operation !== 'save')) {
      throw new HttpsError('aborted', '공지가 바뀌었어요. 다시 불러와 주세요.');
    }
    const before = array(previous?.photos);
    const next = data.operation === 'remove' ? [] : photos ? photos.map(photo => photo.id) : before;
    if (fields && !fields.body && !next.length) invalid('공지 내용을 입력하거나 사진을 첨부해 주세요.');
    if (photos) photos.forEach(photo => {
      if (photo.bytes) tx.set(ref.collection(noticePhotos).doc(photo.id), { jpeg: photo.bytes });
      else if (!before.includes(photo.id)) invalid('첨부 사진을 찾을 수 없어요. 다시 선택해 주세요.');
    });
    before.filter(id => !next.includes(id)).forEach(id => tx.delete(ref.collection(noticePhotos).doc(id)));
    if (data.operation === 'remove') tx.delete(ref);
    else {
      const notice = { ...(fields || { ...previous, published: false }), updatedAt: Date.now() };
      notice.popup = typeof data.popup === 'boolean' && data.operation === 'save' ? data.popup : previous?.popup === true;
      notice.photos = next;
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
    case 'members': return listMembers(data.search, data.cursor, authClient, db);
    case 'calendar': return memberCalendar(db, data.uid, authClient);
    case 'openMemberView': return openMemberView(db, await loadMember(data.uid, authClient), actor, now);
    case 'saveMemberView': case 'editInMemberView': case 'closeMemberView': {
      const ref = db.collection(collections.memberViews).doc(identifier(data.session));
      if (data.action === 'saveMemberView') return saveMemberView(db, ref, actor, data.changes, data.assignmentNotices, now);
      if (data.action === 'closeMemberView') return closeMemberView(db, ref, actor, now);
      return editInMemberView(db, ref, actor, data.change, now);
    }
    case 'study': {
      const member = await loadMember(data.uid, authClient);
      return changeStudy(db, member.uid, actor, data, true, now);
    }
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
    case 'noticePhotos': return readNoticePhotos(db, data.id, actor, true);
    default: invalid('관리 작업을 확인해 주세요.');
  }
}

async function plannerMember(request, { db, authClient, solapi = solapiSettings(), deliverAlimtalk }) {
  if (!request.auth) throw new HttpsError('unauthenticated', '먼저 로그인해 주세요.');
  const uid = request.auth.uid;
  const data = request.data || {};
  if (data.action === 'resetAlimtalkPhone') await checkOperator(request.auth, authClient);
  if (['alimtalkPhoneStatus', 'sendAlimtalkCode', 'verifyAlimtalkCode', 'releaseAlimtalkPhone', 'resetAlimtalkPhone'].includes(data.action)) {
    return phoneAction(db, uid, data, solapi, (code, message) => new HttpsError(code, message), deliverAlimtalk, request.auth.token?.auth_time);
  }
  if (data.action === 'notices') return memberNotices(db, uid);
  if (data.action === 'noticePhotos') return readNoticePhotos(db, data.id, uid, false);
  if (data.action === 'snoozeNotice') return snoozeNotice(db, data.id, uid);
  if (data.action === 'schedule') return changeSchedule(db, uid, uid, data, false);
  if (data.action === 'study') return changeStudy(db, uid, uid, data, false);
  invalid('요청을 확인해 주세요.');
}

module.exports = { plannerAdmin, plannerMember, HttpsError };
