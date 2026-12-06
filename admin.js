(function () {
  'use strict';

  var workspace;
  var labels = { plan: '학습 계획', todo: '생활 계획', routine: '루틴', notice: '공지', category: '학습 카테고리', subject: '과목' };
  var scheduleMarks = { plan: 'subjects', todo: 'task', routine: 'repeat' };
  var operations = { create: '추가', edit: '수정', remove: '삭제', save: '게시', unpublish: '게시 내림' };
  var photoLimit = 3;
  var photoBytes = 450 * 1024;

  function key() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 12);
  }

  function photoJPEG(file) {
    return new Promise(function (resolve, reject) {
      if (!file.size || file.size > 30 * 1024 * 1024 || file.type === 'image/svg+xml') {
        reject(new Error('30MB 이하의 사진을 선택해 주세요.')); return;
      }
      var url = URL.createObjectURL(file), image = new Image();
      function unreadable() { reject(new Error('사진을 열 수 없어요. JPG, PNG 또는 WebP 사진을 선택해 주세요.')); }
      image.onerror = function () { URL.revokeObjectURL(url); unreadable(); };
      image.onload = function () {
        URL.revokeObjectURL(url);
        try {
          var canvas = document.createElement('canvas'), context = canvas.getContext('2d');
          var longest = Math.max(image.naturalWidth, image.naturalHeight);
          for (var size = Math.min(1440, longest); size >= Math.min(280, longest); size = Math.floor(size * .75)) {
            canvas.width = Math.max(1, Math.round(image.naturalWidth * size / longest));
            canvas.height = Math.max(1, Math.round(image.naturalHeight * size / longest));
            context.fillStyle = '#fff'; context.fillRect(0, 0, canvas.width, canvas.height);
            context.drawImage(image, 0, 0, canvas.width, canvas.height);
            var jpeg = canvas.toDataURL('image/jpeg', .84).split(',')[1];
            if (jpeg && jpeg.length * 3 / 4 <= photoBytes) { resolve(jpeg); return; }
          }
        } catch (error) { unreadable(); return; }
        reject(new Error('첨부할 사진 크기를 줄이지 못했어요. 다른 사진을 선택해 주세요.'));
      };
      image.src = url;
    });
  }

  function mount(root, operator, api, helpers) {
    if (workspace && workspace.operator === operator && root.contains(workspace.element)) return;
    var state = { operator: operator, tab: 'members', memberView: 'calendar', date: helpers.today(), members: [], selected: '', query: '',
      next: '', calendar: null, notices: [], noticeNext: '', audit: [], auditNext: '', pending: '', issue: '', message: '', request: 0 };
    var studyEditor = null, collapsed = new Set();
    var icon = helpers.icon;
    var esc = helpers.esc;
    var dialog = null;
    var trigger = null;
    var recipientPicker, photoPicker;
    var units = helpers.units;
    var calendarUI = helpers.calendarUI;
    root.innerHTML = '<div class="admin-panel"></div>';
    var panel = root.firstElementChild;
    var main = panel.appendChild(document.createElement('div'));
    workspace = { operator: operator, element: panel };

    function memberName(member) { return member.nickname || '닉네임 미등록'; }
    function providerName(provider) { return provider === 'google.com' ? 'Google' : /^oidc\.kakao/.test(provider) ? '카카오' : '계정'; }
    function identity(member) { return member.providers.map(providerName).join(' · ') || '계정'; }
    function timeLabel(value) {
      var time = new Date(value);
      return value && Number.isFinite(time.getTime()) ? time.toLocaleString('ko-KR', { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: 'numeric' }) : '기록 없음';
    }
    function action(name, text, value, classes, mark) {
      return '<button type="button" class="' + (classes || 'btn') + '" data-admin="' + name + '"' +
        (value === undefined ? '' : ' data-value="' + esc(value) + '"') + '>' + (mark ? icon(mark) : '') + '<span>' + text + '</span></button>';
    }
    function problem(error) {
      return /^functions\/(aborted|failed-precondition|invalid-argument|permission-denied|not-found)$/.test(error.code || '') ?
        error.message : '연결을 확인한 뒤 다시 시도해 주세요.';
    }
    function request(payload) {
      return api(payload).catch(function (error) {
        if (error.code === 'functions/permission-denied' || error.code === 'functions/unauthenticated') {
          closeDialog(false);
          calendarUI.closeSheet();
          calendarUI.closeDay();
          state.members = []; state.calendar = null; state.notices = []; state.audit = [];
          main.innerHTML = '<div class="admin-access"><h1>관리자 패널</h1><p>관리자 권한을 확인할 수 없어요.</p><a href="/" class="btn">하루로 돌아가기</a></div>';
          state.denied = true;
        }
        throw error;
      });
    }
    function render() {
      if (!panel.isConnected || state.denied) return;
      var tabs = [['members', '회원', 'profile'], ['notices', '공지', 'bell'], ['audit', '변경 이력', 'clock']];
      var heading = '<header class="admin-header"><div><a class="admin-return" href="/">' + icon('left') + '하루로 돌아가기</a>' +
        '<h1 class="tab-title">관리자 패널</h1></div><img src="icons/icon-192.png" width="54" height="54" alt=""></header>';
      var nav = '<nav class="admin-nav" aria-label="관리자 메뉴">' + tabs.map(function (tab) {
        return '<button type="button" data-admin="tab" data-value="' + tab[0] + '"' + (state.tab === tab[0] ? ' aria-current="page"' : '') + '>' +
          icon(tab[2]) + '<span>' + tab[1] + '</span></button>';
      }).join('') + '</nav>';
      var status = state.issue ? '<p class="admin-alert" role="alert">' + esc(state.issue) + '</p>' :
        state.message ? '<p class="admin-status" role="status">' + esc(state.message) + '</p>' : '';
      main.innerHTML = heading + nav + status + (state.tab === 'members' ? membersView() : state.tab === 'notices' ? noticesView() : auditView());
      var palette = main.querySelector('.admin-study-form .subject-palette');
      if (palette) studyEditor.readColor = helpers.bindSubjectPalette(palette.closest('form'), state.calendar.subjects);
      if (state.tab === 'members' && state.calendar) calendarUI.refreshDay(state.date);
    }

    function membersView() {
      var rows = state.members.map(function (member) {
        var active = state.selected === member.uid;
        return '<button type="button" class="admin-member" data-admin="member" data-value="' + esc(member.uid) + '" aria-pressed="' + active + '">' +
          '<span class="section-mark">' + icon('profile') + '</span><span><strong>' + esc(memberName(member)) + '</strong><small>' +
          esc(member.email && member.email !== memberName(member) ? member.email : identity(member)) + '</small></span>' + icon('right') + '</button>';
      }).join('');
      var aside = '<aside class="admin-card admin-members"><h2>회원 목록</h2><form class="admin-search" data-admin-form="members">' +
        '<input type="search" name="search" maxlength="128" aria-label="회원 닉네임, 이메일, 계정 ID로 검색" placeholder="닉네임, 이메일 또는 계정 ID" value="' + esc(state.query) + '">' +
        '<button type="submit" class="btn">검색</button></form>' +
        '<div class="admin-member-list">' + (rows || '<p class="admin-empty">' + (state.pending === 'members' ? '회원을 불러오는 중이에요.' : '표시할 회원이 없어요.') + '</p>') + '</div>' +
        (state.next ? action('moreMembers', '회원 더 보기', undefined, 'btn admin-more') : '') + '</aside>';
      var detail = state.calendar ? memberDetail(state.calendar) : '<section class="admin-card admin-detail admin-placeholder"><span class="section-mark">' + icon('calendar') + '</span><p>' +
        (state.pending === 'calendar' ? '회원 일정을 불러오는 중이에요.' : '회원을 선택하면 일정이 표시돼요.') + '</p>' +
        (state.selected ? action('membersBack', '회원 목록', undefined, 'btn admin-mobile-back', 'left') : '') + '</section>';
      return '<div class="admin-workspace" data-selected="' + Boolean(state.selected) + '">' + aside + detail + '</div>';
    }
    function loadMembers(append) {
      var query = state.query, ticket = ++state.request;
      state.pending = 'members'; state.issue = '';
      if (!append) { state.members = []; state.next = ''; }
      render();
      request({ action: 'members', search: query, cursor: append ? state.next : '' }).then(function (result) {
        if (ticket !== state.request) return;
        state.members = state.members.concat(result.members); state.next = result.next;
        state.pending = ''; render();
      }).catch(function (error) { if (ticket === state.request) failed(error); });
    }
    function loadCalendar(uid, announce) {
      var ticket = ++state.request;
      if (state.selected !== uid) {
        state.calendar = null; studyEditor = null; collapsed.clear();
      }
      state.selected = uid; state.pending = 'calendar'; state.issue = ''; state.message = '';
      render();
      request({ action: 'calendar', uid: uid }).then(function (calendar) {
        if (ticket !== state.request) return;
        state.calendar = calendar; state.pending = '';
        if (announce) state.message = announce;
        render();
        var title = panel.querySelector(announce && state.memberView === 'study' ? '#admin-study-title' : '#admin-member-title');
        if (title) title.focus({ preventScroll: true });
      }).catch(function (error) { if (ticket === state.request) failed(error); });
    }
    function entriesOn(calendar, date) {
      return calendar.entries.filter(function (record) {
        var entry = record.entry;
        return record.kind === 'routine' ? PlannerSchedule.isScheduled(entry, date) : entry.date <= date && date <= helpers.planEnd(entry);
      });
    }
    function titleFor(record, calendar) {
      var entry = record.entry;
      if (record.kind !== 'plan') return entry.title || '';
      var subject = calendar.subjects.find(function (item) { return item.id === entry.subjectId; });
      return (subject ? subject.name : entry.subjectName || '학습') + ' · ' + helpers.planLabel(entry);
    }
    function entryDone(calendar, date, record) {
      var entry = record.entry, completionDate = record.kind === 'todo' ? entry.date : date;
      return record.kind === 'plan' ? entry.done : !!(calendar.done[completionDate] && calendar.done[completionDate][entry.id]);
    }
    function daySchedule(calendar, date, entries, dialogView) {
      if (!entries.length) return '<p class="admin-empty">이날은 일정이 없어요.</p>';
      return '<div class="admin-agenda">' + Object.keys(scheduleMarks).map(function (kind) {
        var group = entries.filter(function (record) { return record.kind === kind; });
        if (!group.length) return '';
        var mark = scheduleMarks[kind], headingId = 'admin-agenda-' + (dialogView ? 'day-' : '') + kind;
        var rows = group.map(function (record) {
          var entry = record.entry, done = entryDone(calendar, date, record);
          var meta = (done ? '완료' : '미완료') + (record.source === 'admin' ? ' · 관리자 배정' : '');
          return '<button type="button" class="admin-schedule-row" data-admin="editSchedule" data-value="' + esc(kind + ':' + entry.id) + '">' +
            '<span class="section-mark">' + icon(done ? 'check' : mark) + '</span><span><strong>' + esc(titleFor(record, calendar)) + '</strong><small>' + esc(meta) + '</small></span>' + icon('right') + '</button>';
        }).join('');
        return '<section class="admin-agenda-group" data-kind="' + kind + '" aria-labelledby="' + headingId + '"><h4 id="' + headingId + '">' +
          icon(mark) + esc(labels[kind]) + '</h4><div class="admin-schedule-list">' + rows + '</div></section>';
      }).join('') + '</div>';
    }
    function memberDetail(calendar) {
      var member = calendar.member;
      var account = '<div class="admin-account"><h2 id="admin-member-title" tabindex="-1">' + esc(memberName(member)) + '</h2><p>' +
        esc(identity(member)) + (member.email ? ' · ' + esc(member.email) : '') + '</p><dl><dt>최근 로그인</dt><dd>' + esc(timeLabel(member.lastLogin)) +
        '</dd><dt>가입일</dt><dd>' + esc(timeLabel(member.createdAt)) + '</dd></dl>' + (member.disabled ? '<p>사용 중지된 계정</p>' : '') + '</div>';
      var navigation = '<nav class="admin-member-nav" aria-label="회원 관리">' +
        [['calendar', '캘린더', 'calendar'], ['study', '학습 카테고리', 'layers']].map(function (tab) {
          return '<button type="button" data-admin="memberView" data-value="' + tab[0] + '" aria-pressed="' + (tab[0] === state.memberView) + '">' +
            icon(tab[2]) + '<span>' + tab[1] + '</span></button>';
        }).join('') + '</nav>';
      return '<section class="admin-card admin-detail">' + action('membersBack', '회원 목록', undefined, 'btn admin-mobile-back', 'left') +
        account + navigation + (state.memberView === 'study' ? studyView(calendar) : calendarView(calendar)) + '</section>';
    }
    function calendarView(calendar) {
      var first = helpers.monthStart(state.date);
      var last = helpers.addDays(helpers.monthStart(first, 1), -1);
      var start = helpers.addDays(first, -((helpers.parseYmd(first).getDay() - calendar.weekStart + 7) % 7));
      var end = helpers.addDays(last, (calendar.weekStart + 6 - helpers.parseYmd(last).getDay() + 7) % 7);
      var days = '';
      var headings = helpers.weekdays.map(function (_, index) {
        var day = (index + calendar.weekStart) % 7;
        return '<span data-weekday="' + day + '">' + helpers.weekdays[day] + '</span>';
      }).join('');
      for (var date = start; date <= end; date = helpers.addDays(date, 1)) {
        var current = helpers.parseYmd(date), count = entriesOn(calendar, date).length;
        var label = helpers.dateLabel(date) + (count ? ', 일정 ' + count + '개' : '');
        days += '<button type="button" class="admin-day' + (date < first || date > last ? ' outside' : '') + '" data-admin="date" data-date="' + date + '"' +
          ' data-weekday="' + current.getDay() + '" aria-label="' + esc(label) + '" aria-pressed="' + (date === state.date) + '"' +
          (date === helpers.today() ? ' aria-current="date"' : '') + '><span>' + current.getDate() + '</span>' + (count ? '<i aria-hidden="true"></i>' : '') + '</button>';
      }
      var monthTitle = first.slice(0, 4) + '년 ' + Number(first.slice(5, 7)) + '월';
      return '<div class="admin-calendar plan-calendar"><div class="admin-calendar-head"><div class="plan-prev">' +
        action('month', '이전 달', '-1', 'admin-month-button', 'left') + '</div><h3 aria-live="polite">' + monthTitle + '</h3>' +
        '<div class="plan-next"><button type="button" class="admin-month-button admin-calendar-add" data-admin="calendarAdd" aria-label="캘린더에서 일정 추가" aria-haspopup="dialog">' +
        icon('plus') + '</button>' + action('month', '다음 달', '1', 'admin-month-button', 'right') + '</div></div>' +
        '<div class="admin-weekdays" aria-hidden="true">' + headings + '</div><div class="admin-days">' + days + '</div></div>' +
        '<div class="admin-section-head"><h3>' + esc(helpers.dateLabel(state.date)) + '</h3>' +
        action('addSchedule', '일정 추가', undefined, 'btn primary', 'plus') + '</div>' + daySchedule(calendar, state.date, entriesOn(calendar, state.date));
    }

    function selectCalendarDate(date) {
      state.date = date;
      render();
      var selected = panel.querySelector('.admin-day[aria-pressed="true"]');
      if (selected) selected.focus({ preventScroll: true });
      return selected;
    }
    function openMemberDay(date, element, pointer) {
      var origin = element.getBoundingClientRect();
      selectCalendarDate(date);
      calendarUI.openDay(date, pointer, origin, {
        actions: action('dayAdd', '생활 계획 추가', 'todo', 'btn primary', 'plus') + action('dayAdd', '학습 계획 추가', 'plan', 'btn', 'subjects'),
        content: function (day) {
          var calendar = state.calendar, entries = entriesOn(calendar, day);
          return { entries: entries.length ? daySchedule(calendar, day, entries, true) : '',
            rate: { total: entries.length, done: entries.filter(function (entry) { return entryDone(calendar, day, entry); }).length } };
        },
        restoreFocus: function () {
          var day = panel.querySelector('.admin-day[aria-pressed="true"]');
          if (day) day.focus({ preventScroll: true });
        },
        onClick: function (event) {
          var control = event.target.closest('[data-admin]');
          if (!control) return;
          if (control.dataset.admin === 'dayAdd') openAssignment(control.dataset.value, { date: state.date }, control, event.detail > 0 || event.pointerType === 'touch');
          if (control.dataset.admin === 'editSchedule') {
            calendarUI.closeDay();
            editSchedule(control.dataset.value, panel.querySelector('.admin-day[aria-pressed="true"]'));
          }
        }
      });
    }
    function openScheduleMenu(draft, element, pointer) {
      var choices = calendarUI.entryMenu(!draft.endDate, function (kind) { return 'data-schedule-kind="' + kind + '"'; });
      var form = calendarUI.openSheet('일정 추가', calendarUI.dateChip(draft) + choices, null, null, null,
        { calendar: true, pointer: pointer, trigger: element });
      form.addEventListener('click', function (event) {
        var choice = event.target.closest('[data-schedule-kind]');
        if (choice) openAssignment(choice.dataset.scheduleKind, draft, element, event.detail > 0 || event.pointerType === 'touch');
      });
    }
    function openAssignment(kind, draft, element, pointer) {
      var calendar = state.calendar, member = calendar.member;
      if (kind === 'routine') {
        calendarUI.closeSheet();
        scheduleForm(null, kind, element, { startDate: draft.date });
        return;
      }
      if (kind === 'plan' && !calendar.subjects.length) {
        var empty = '<div class="admin-study-prompt"><p>이 회원의 과목을 먼저 등록해 주세요.</p>' +
          action('memberView', '학습 카테고리 열기', 'study', 'btn', 'layers') + '</div>';
        var form = calendarUI.openSheet('학습 계획 추가', empty, null, null, null, { calendar: true, pointer: pointer, trigger: element });
        form.querySelector('[data-admin]').addEventListener('click', function () {
          calendarUI.closeSheet();
          calendarUI.closeDay();
          showMemberView('study');
        });
        return;
      }
      var id = key(), creationId = key();
      calendarUI.openAssignment(kind, { date: draft.date, endDate: draft.endDate, pointer: pointer, trigger: element,
        assignment: {
          memberName: memberName(member), subjects: calendar.subjects, categories: calendar.categories, units: calendar.units,
          save: function (entry, memberCanEdit) {
            return request({ action: 'schedule', uid: member.uid, id: id, creationId: creationId, kind: kind, operation: 'create', entry: entry,
              memberCanEdit: memberCanEdit }).then(function () {
              if (panel.isConnected && state.selected === member.uid && state.tab === 'members') {
                state.date = entry.date;
                loadCalendar(member.uid, '일정을 추가했어요.');
              }
            });
          }
        }
      });
    }
    function showMemberView(view) {
      if (state.memberView === view && !dialog) return;
      closeDialog(false);
      studyEditor = null; state.memberView = view; state.message = ''; state.issue = '';
      render();
      panel.querySelector('.admin-member-nav [aria-pressed="true"]').focus({ preventScroll: true });
    }
    function editSchedule(value, element) {
      var record = state.calendar.entries.find(function (entry) { return entry.kind + ':' + entry.entry.id === value; });
      if (record) scheduleForm(record, record.kind, element);
    }

    function closeDialog(restore) {
      if (!dialog) return;
      var old = dialog;
      dialog = null; recipientPicker = null; photoPicker = null;
      old.close(); old.remove();
      if (restore && trigger && trigger.isConnected) trigger.focus({ preventScroll: true });
      trigger = null;
    }
    function openDialog(title, body, element) {
      closeDialog(false);
      trigger = element;
      dialog = document.createElement('dialog');
      dialog.className = 'admin-dialog'; dialog.setAttribute('aria-labelledby', 'admin-dialog-title');
      dialog.innerHTML = '<div class="admin-dialog-inner"><div class="admin-section-head"><h2 id="admin-dialog-title" tabindex="-1">' + esc(title) +
        '</h2><button type="button" class="x" data-admin="closeDialog" aria-label="닫기">' + icon('close') + '</button></div>' + body +
        '<p class="admin-alert" role="alert" data-admin-error hidden></p></div>';
      panel.appendChild(dialog);
      dialog.addEventListener('cancel', function (event) {
        event.preventDefault(); if (dialog.getAttribute('aria-busy') !== 'true') closeDialog(true);
      });
      dialog.showModal();
      dialog.querySelector('h2').focus({ preventScroll: true });
      return dialog;
    }
    function option(value, text, selected) {
      return '<option value="' + esc(value) + '"' + (value === selected ? ' selected' : '') + '>' + esc(text) + '</option>';
    }
    function input(name, label, value, type, max) {
      return '<label class="fld"><span>' + label + '</span><input name="' + name + '" type="' + (type || 'text') + '" value="' + esc(value || '') + '"' +
        (max ? ' maxlength="' + max + '"' : '') + '></label>';
    }
    function select(name, label, choices) {
      return '<label class="fld"><span>' + label + '</span><select name="' + name + '">' + choices + '</select></label>';
    }
    function studyUnitChoices(calendar, selected) {
      var ids = ['lecture', 'page', 'chapter'].concat(calendar.units.map(function (unit) { return unit.id; }));
      if (selected && ids.indexOf(selected) === -1) ids.push(selected);
      return ids.map(function (id) { return option(id, studyUnitName(calendar, id), selected); }).join('');
    }
    function studyUnitFields(calendar, label, selected) {
      return select('unit', label, studyUnitChoices(calendar, selected) + option('custom', '직접 추가', selected)) + helpers.unitNameField();
    }
    function studyUnitName(calendar, id) {
      var unit = units[id] || calendar.units.find(function (entry) { return entry.id === id; });
      return unit ? unit.name : id || '';
    }
    function subjectColor(value) {
      if (/^#[0-9a-f]{6}$/i.test(value || '')) return value;
      return (helpers.colors[value] || helpers.colors.blue).swatch;
    }
    function studyView(calendar) {
      if (studyEditor) return studyForm(calendar, studyEditor);
      var groups = calendar.categories.map(function (category) {
        return { category: category, subjects: calendar.subjects.filter(function (subject) { return subject.categoryId === category.id; }) };
      });
      var other = calendar.subjects.filter(function (subject) {
        return !calendar.categories.some(function (category) { return category.id === subject.categoryId; });
      });
      if (other.length) groups.push({ subjects: other });
      var rows = groups.map(function (group) {
        var category = group.category, id = category ? category.id : '';
        var expanded = !collapsed.has(id);
        var courses = group.subjects.map(function (subject) {
          var unit = studyUnitName(calendar, subject.unit);
          return '<button type="button" class="admin-schedule-row admin-course" data-admin="editStudySubject" data-value="' + esc(subject.id) + '"' +
            ' aria-label="' + esc((category ? category.name + ' · ' : '') + subject.name + ' 수정') + '">' +
            '<i class="admin-course-color" style="--course-color:' + subjectColor(subject.color) + '" aria-hidden="true"></i><span><strong>' +
            esc(subject.name) + '</strong><small>' + (unit ? esc(unit) + ' · ' : '') +
            (subject.memberCanEdit ? '회원 수정·삭제 허용' : '관리자만 수정·삭제') + '</small></span>' + icon('right') + '</button>';
        }).join('');
        var groupId = category ? 'admin-course-list-' + esc(id) : 'admin-uncategorized-course-list';
        return '<section class="admin-study-group"><div class="admin-study-group-head"><h4><button type="button" data-admin="foldStudy" data-value="' +
          esc(id) + '" aria-expanded="' + expanded + '" aria-controls="' + groupId + '">' + icon(expanded ? 'down' : 'right') +
          '<span>' + esc(category ? category.name : '미분류') + '</span></button></h4>' +
          (category ? '<div class="admin-study-tools"><button type="button" class="btn" data-admin="editStudyCategory" data-value="' +
          esc(id) + '" aria-label="' + esc(category.name + ' 수정') + '">수정</button>' +
          action('newStudySubject', '과목 추가', id, 'btn admin-study-add', 'plus') + '</div>' : '') +
          '</div><div id="' + groupId + '" class="admin-course-list"' + (expanded ? '' : ' hidden') + '>' +
          (courses || '<p class="admin-empty">등록된 과목이 없어요.</p>') + '</div></section>';
      }).join('');
      return '<div class="admin-section-head admin-study-head"><h3 id="admin-study-title" tabindex="-1">학습 카테고리</h3>' +
        action('newStudyCategory', '카테고리 추가', undefined, 'btn primary', 'plus') + '</div>' +
        (rows || '<p class="admin-empty">등록된 카테고리가 없어요.</p>');
    }
    function editStudy(kind, record, categoryId) {
      studyEditor = { kind: kind, record: record, categoryId: categoryId, id: record ? record.id : key(), creationId: key() };
      state.issue = ''; state.message = '';
      render();
      panel.querySelector('#admin-study-title').focus();
    }
    function studyForm(calendar, editor) {
      var subject = editor.kind === 'subject', record = editor.record, entry = record || {};
      var categoryId = entry.categoryId || editor.categoryId || '';
      var childCount = record && !subject ? calendar.subjects.filter(function (item) { return item.categoryId === record.id; }).length : 0;
      var form = '<form class="admin-study-form" data-admin-form="study"><div data-study-fields>' +
        input('name', subject ? '과목 이름' : '카테고리 이름', entry.name, 'text', subject ? 40 : 30);
      if (subject) {
        form += select('categoryId', '학습 카테고리', (calendar.categories.some(function (item) { return item.id === categoryId; }) ? '' :
          option('', '카테고리 선택', '')) + calendar.categories.map(function (item) { return option(item.id, item.name, categoryId); }).join('')) +
          '<div class="admin-study-fields"><div>' + studyUnitFields(calendar, '기본 진도 단위', entry.unit || 'lecture') + '</div>' +
          input('total', '전체 분량 (선택)', entry.total, 'number') + '</div>' +
          helpers.subjectColorField(record ? entry.color : helpers.colors.blue.swatch, '과목 색상');
      }
      form += '<label class="admin-check admin-study-permission"><input type="checkbox" name="memberCanEdit"' + (entry.memberCanEdit ? ' checked' : '') +
        '><span>회원 수정·삭제 허용</span></label><div class="admin-dialog-actions">' +
        (record ? action('askStudyRemoval', '삭제', undefined, 'btn danger', 'trash') : '') +
        action('closeStudy', '취소', undefined, 'btn admin-study-cancel') + '<button type="submit" class="btn primary">저장</button></div></div>';
      if (record) {
        form += '<div data-study-confirm hidden><h4 tabindex="-1">' + esc(record.name) + ' 항목을 삭제할까요?</h4><p>' +
          (childCount ? '이 카테고리의 과목 ' + childCount + '개도 새 계획을 작성할 때 선택할 수 없어요. ' : '') +
          '연결된 계획과 완료 기록은 캘린더에 남아요.</p><div class="admin-dialog-actions">' +
          action('cancelStudyRemoval', '취소', undefined, 'btn admin-study-cancel') +
          action('removeStudy', '삭제', undefined, 'btn danger', 'trash') + '</div></div>';
      }
      return '<div class="admin-section-head"><h3 id="admin-study-title" tabindex="-1">' + labels[editor.kind] + (record ? ' 수정' : ' 추가') + '</h3>' +
        action('closeStudy', '목록', undefined, 'btn', 'left') + '</div>' + form +
        '<p class="admin-alert" role="alert" data-study-error hidden></p></form>';
    }
    function saveStudy(form, remove) {
      var editor = studyEditor;
      if (!editor || editor.busy) return;
      var data = new FormData(form), record = editor.record, uid = state.calendar.member.uid;
      var error = form.querySelector('[data-study-error]');
      var entry = { name: data.get('name') };
      error.hidden = true;
      if (!remove && editor.kind === 'subject') {
        entry.categoryId = data.get('categoryId');
        entry.unit = data.get('unit');
        entry.unitName = data.get('unitName');
        entry.total = Number(data.get('total'));
        entry.color = editor.readColor();
        if (entry.color === null) return;
      }
      editor.busy = true; form.setAttribute('aria-busy', 'true');
      form.querySelectorAll('button').forEach(function (button) { button.disabled = true; });
      var operation = remove ? 'remove' : record ? 'edit' : 'create';
      request({ action: 'study', kind: editor.kind, operation: operation, uid: uid, id: editor.id, version: record ? record.version : '',
        creationId: editor.creationId, entry: entry, memberCanEdit: data.has('memberCanEdit') }).then(function () {
        if (studyEditor !== editor || state.selected !== uid || state.tab !== 'members') return;
        studyEditor = null;
        if (entry.categoryId) collapsed.delete(entry.categoryId);
        loadCalendar(uid, (editor.kind === 'subject' ? '과목을 ' : '카테고리를 ') + (remove ? '삭제했어요.' : '저장했어요.'));
      }).catch(function (reason) {
        if (studyEditor !== editor || !form.isConnected) return;
        editor.busy = false; form.removeAttribute('aria-busy');
        form.querySelectorAll('button').forEach(function (button) { button.disabled = false; });
        error.textContent = problem(reason); error.hidden = false;
      });
    }
    function iconChoices(selected) {
      return option('', '기본', selected) + Object.keys(helpers.itemIcons).map(function (id) { return option(id, helpers.itemIcons[id], selected); }).join('');
    }
    function colorChoices(selected) {
      var choices = option('', '기본', selected) + Object.keys(helpers.colors).map(function (id) { return option(id, helpers.colors[id].name, selected); }).join('');
      return selected && /^#[0-9a-f]{6}$/i.test(selected) ? choices + option(selected, '현재 지정 색상', selected) : choices;
    }
    function categoryName(calendar, subject) {
      if (!subject) return '';
      var category = (calendar.categories || []).find(function (entry) { return entry.id === subject.categoryId; });
      return category ? category.name : subject.categoryId === 'c1' ? '공부' : '미분류';
    }
    function subjectField(calendar, selected, entry) {
      var groups = (calendar.categories || []).map(function (category) { return { id: category.id, name: category.name, subjects: [] }; });
      var other = [];
      calendar.subjects.forEach(function (subject) {
        var group = groups.find(function (category) { return category.id === subject.categoryId; });
        if (group) group.subjects.push(subject);
        else other.push(subject);
      });
      var uncategorized = other.filter(function (subject) { return subject.categoryId !== 'c1'; });
      groups.push({ name: '공부', subjects: other.filter(function (subject) { return subject.categoryId === 'c1'; }) },
        { name: '미분류', subjects: uncategorized });
      var selectedId = selected ? selected.id : '', currentCategory = categoryName(calendar, selected);
      var choices = groups.map(function (group) {
        if (!group.subjects.length) return '';
        return '<optgroup label="' + esc(group.name) + '">' + group.subjects.map(function (subject) { return option(subject.id, subject.name, selectedId); }).join('') + '</optgroup>';
      }).join('');
      if (entry && !selected) {
        choices = option(entry.subjectId || '', entry.subjectName ? entry.subjectName + ' (기존 과목)' : '과목명 직접 입력', entry.subjectId || '') + choices;
      }
      return '<label class="fld admin-subject-field"><span class="admin-subject-label">과목 <small data-subject-category' + (currentCategory ? '' : ' hidden') + '>' +
        esc(currentCategory) + '</small></span><select name="subjectId">' + choices + '</select></label>';
    }
    function rangeText(first, last) {
      return first && last && first < last ? helpers.shortDate(first) + ' ~ ' + helpers.shortDate(last) : '';
    }
    function scheduleForm(record, kind, element, draft) {
      var calendar = state.calendar;
      if (!calendar) return;
      var entry = record ? record.entry : draft || {};
      var period = kind === 'routine' ? '' : rangeText(entry.date, entry.endDate);
      var selected = calendar.subjects.find(function (subject) { return subject.id === entry.subjectId; });
      var form = '<form data-admin-form="schedule" data-id="' + esc(entry.id || key()) + '" data-kind="' + kind + '" data-version="' + esc(record ? record.version : '') + '"' +
        (record ? ' data-exists="true"' : ' data-creation="' + key() + '"') +
        '><div class="admin-editor-context"><p class="admin-editor-member">' + esc(memberName(calendar.member)) + '</p>' +
        '<span class="admin-range-summary" data-range-summary' + (period ? '' : ' hidden') + '>' + icon('calendar') + '<span>' + esc(period) + '</span></span></div>';
      if (kind === 'plan') {
        form += subjectField(calendar, selected, entry) +
          '<div data-subject-name' + (selected || entry.subjectId ? ' hidden' : '') + '>' + input('subjectName', '과목명', entry.subjectName, 'text', 60) + '</div>';
        var selectedUnit = entry.unit || selected && selected.unit || 'lecture';
        form += studyUnitFields(calendar, '단위', selectedUnit) + input('text', '진도 내용', helpers.planLabel(entry), 'text', 100);
      } else form += input('title', '제목', entry.title, 'text', 60);
      if (kind === 'routine') {
        var days = entry.days || [0, 1, 2, 3, 4, 5, 6];
        form += input('startDate', '시작일', entry.startDate || entry.date || state.date, 'date') + select('repeat', '반복',
          option('weekly', '요일마다', entry.repeat || 'weekly') + option('interval', '일정 간격으로', entry.repeat || 'weekly')) +
          '<div class="admin-repeat-days" data-repeat="weekly"' + (entry.repeat === 'interval' ? ' hidden' : '') + '>' + helpers.weekdays.map(function (name, index) {
            return '<label><input type="checkbox" name="days" value="' + index + '"' + (days.indexOf(index) !== -1 ? ' checked' : '') + '><span>' + name + '</span></label>';
          }).join('') + '</div><div data-repeat="interval"' + (entry.repeat === 'interval' ? '' : ' hidden') + '>' +
          input('interval', '며칠에 한 번', entry.interval || 2, 'number') + '</div>';
      } else {
        form += '<div class="admin-date-fields">' + input('date', '시작일', entry.date || state.date, 'date') + input('endDate', '종료일 (선택)', entry.endDate, 'date') + '</div>';
      }
      if (kind !== 'plan') {
        var field = kind === 'routine' ? 'routineIcon' : 'todoIcon';
        form += '<div class="admin-date-fields">' + input('remindAt', '알림 시간 (선택)', entry.remindAt, 'time') + select(field, '아이콘', iconChoices(entry[field])) + '</div>';
        if (kind === 'todo') form += select('color', '색상', colorChoices(entry.color));
      }
      if (!record || record.source === 'admin') {
        form += '<label class="admin-check"><input type="checkbox" name="memberCanEdit"' + ((record || entry).memberCanEdit ? ' checked' : '') +
          '><span>회원이 일정 수정·삭제 가능</span></label>';
      }
      form += '<div class="admin-dialog-actions">' + (record ? action('removeSchedule', '삭제', undefined, 'btn danger', 'trash') : '') +
        '<button type="submit" class="btn primary">' + (record ? '변경 저장' : '일정 추가') + '</button></div></form>';
      openDialog(labels[kind] + (record ? ' 수정' : ' 추가'), form, element);
    }
    function saveSchedule(form, remove) {
      if (!state.calendar || dialog.getAttribute('aria-busy') === 'true') return;
      var data = new FormData(form), entry = {};
      if (!remove && form.dataset.kind === 'plan' && !data.has('subjectId')) return;
      ['date', 'endDate', 'startDate', 'subjectId', 'subjectName', 'unit', 'unitName', 'text', 'title', 'repeat', 'remindAt', 'routineIcon', 'todoIcon', 'color'].forEach(function (name) {
        if (data.has(name)) entry[name] = data.get(name);
      });
      entry.days = data.getAll('days').map(Number); entry.interval = Number(data.get('interval'));
      var exists = form.dataset.exists === 'true', member = state.calendar.member;
      var operation = remove ? 'remove' : exists ? 'edit' : 'create';
      if (remove && !window.confirm(memberName(member) + ' 회원의 일정을 삭제할까요?')) return;
      var payload = { action: 'schedule', id: form.dataset.id, uid: member.uid, kind: form.dataset.kind,
        operation: operation, version: form.dataset.version, creationId: form.dataset.creation || '', memberCanEdit: data.has('memberCanEdit'), entry: entry };
      submit(payload, function () {
        if (!remove) state.date = entry.startDate || entry.date;
        loadCalendar(member.uid, remove ? '일정을 삭제했어요.' : exists ? '일정을 수정했어요.' : '일정을 추가했어요.');
      });
    }

    function noticesView() {
      var rows = state.notices.map(function (notice) {
        var meta = (notice.audience === 'all' ? '전체 회원' : '선택한 회원 ' + notice.recipients.length + '명') + ' · ' + (notice.published ? '게시 중' : '게시 종료');
        if (notice.photos && notice.photos.length) meta += ' · 사진 ' + notice.photos.length + '장';
        if (notice.popup) meta += ' · 시작 팝업';
        return '<button type="button" class="admin-schedule-row" data-admin="editNotice" data-value="' + esc(notice.id) + '">' +
          '<span class="section-mark">' + icon('bell') + '</span><span><strong>' + esc(notice.title) + '</strong><small>' + esc(meta) + '</small></span>' + icon('right') + '</button>';
      }).join('');
      return '<section class="admin-card"><div class="admin-section-head"><h2>공지사항</h2>' + action('newNotice', '공지 작성', undefined, 'btn primary', 'plus') +
        '</div><div class="admin-schedule-list">' + (rows || '<p class="admin-empty">' + (state.pending === 'notices' ? '공지를 불러오는 중이에요.' : '작성한 공지가 없어요.') + '</p>') + '</div>' +
        (state.noticeNext ? action('moreNotices', '공지 더 보기', undefined, 'btn admin-more') : '') + '</section>';
    }
    function loadNotices(announce, append) {
      var ticket = ++state.request;
      state.pending = 'notices'; state.issue = ''; state.message = '';
      render();
      request({ action: 'notices', cursor: append ? state.noticeNext : '' }).then(function (result) {
        if (ticket !== state.request) return;
        state.notices = (append ? state.notices : []).concat(result.rows); state.noticeNext = result.next;
        state.pending = ''; state.message = announce || ''; render();
      }).catch(function (error) { if (ticket === state.request) failed(error); });
    }
    function noticeForm(notice, element) {
      var value = notice || { id: key(), audience: 'all', recipients: [], version: '' };
      openDialog(notice ? '공지 수정' : '공지 작성', '<form data-admin-form="notice" data-id="' + esc(value.id) + '" data-version="' + esc(value.version) + '">' +
        input('title', '제목', value.title, 'text', 100) + '<label class="fld"><span>내용</span><textarea name="body" maxlength="5000" rows="4">' + esc(value.body) + '</textarea></label>' +
        '<section class="admin-photo-field" aria-label="공지 사진"><div class="admin-photo-tools"><label class="btn admin-photo-button">' + icon('plus') +
        '<span>사진 첨부</span><input class="visually-hidden" type="file" name="noticePhotos" aria-label="사진 첨부" accept="image/*" multiple></label><span data-photo-count></span></div>' +
        '<div class="admin-photo-grid" data-photo-grid></div><p class="sm" data-photo-status role="status" hidden></p></section>' +
        '<label class="admin-check admin-notice-popup-check"><input type="checkbox" name="popup"' + (value.popup ? ' checked' : '') +
        '><span>앱을 열 때 팝업으로 표시</span></label>' +
        select('audience', '공지 대상', option('all', '전체 회원', value.audience) + option('selected', '선택한 회원', value.audience)) +
        '<div class="admin-recipients" data-recipients' + (value.audience === 'all' ? ' hidden' : '') + '><div class="admin-section-head"><strong data-recipient-count></strong></div>' +
        '<div class="admin-search"><input type="search" name="recipientSearch" aria-label="공지 받을 회원 검색" placeholder="닉네임, 이메일 또는 계정 ID">' + action('searchRecipients', '검색') + '</div>' +
        '<div data-recipient-results></div></div><div class="admin-dialog-actions">' +
        (notice && notice.published ? action('unpublish', '게시 내리기') : '') + '<button type="submit" class="btn primary">' +
        (notice && notice.published ? '변경 저장' : '게시하기') + '</button></div></form>', element);
      recipientPicker = { selected: new Set(value.recipients), members: [], known: new Map(), query: '', next: '', loading: false };
      var picker = { items: (value.photos || []).map(function (id) { return { id: id }; }), waiting: false, issue: '' };
      photoPicker = picker;
      renderNoticePhotos();
      if (picker.items.length) request({ action: 'noticePhotos', id: value.id }).then(function (photos) {
        if (photoPicker !== picker) return;
        photos.forEach(function (photo) {
          var item = picker.items.find(function (entry) { return entry.id === photo.id; });
          if (item) item.preview = photo.jpeg;
        });
        renderNoticePhotos();
      }).catch(function () {
        if (photoPicker === picker) { picker.issue = '첨부 사진 미리보기를 불러오지 못했어요.'; renderNoticePhotos(); }
      });
      if (value.audience === 'selected') loadRecipients(false);
    }
    function renderNoticePhotos() {
      var picker = photoPicker;
      var status = dialog.querySelector('[data-photo-status]');
      var input = dialog.querySelector('[name="noticePhotos"]');
      var full = picker.items.length >= photoLimit;
      input.disabled = full || picker.waiting;
      dialog.querySelector('.admin-photo-button').classList.toggle('disabled', input.disabled);
      dialog.querySelector('[data-photo-count]').textContent = picker.items.length + ' / ' + photoLimit + '장';
      status.textContent = picker.waiting ? '사진을 준비하고 있어요.' : picker.issue;
      status.hidden = !status.textContent;
      dialog.querySelector('[data-photo-grid]').innerHTML = picker.items.map(function (item, index) {
        var jpeg = item.preview || item.jpeg;
        return '<div class="admin-photo">' + (jpeg ? '<img src="data:image/jpeg;base64,' + esc(jpeg) + '" alt="첨부 사진 ' + (index + 1) + '">' :
          '<span>사진 ' + (index + 1) + '</span>') + '<button type="button" aria-label="사진 ' + (index + 1) + ' 삭제" data-admin="removePhoto" data-value="' + esc(item.id) + '">' + icon('close') + '</button></div>';
      }).join('');
    }
    function addNoticePhotos(input) {
      var picker = photoPicker, files = Array.from(input.files);
      input.value = '';
      if (!files.length || picker.waiting) return;
      if (files.length + picker.items.length > photoLimit) {
        picker.issue = '사진은 최대 ' + photoLimit + '장까지 첨부할 수 있어요.'; renderNoticePhotos(); return;
      }
      picker.waiting = true; picker.issue = ''; renderNoticePhotos();
      files.reduce(function (queue, file) {
        return queue.then(function () {
          if (photoPicker !== picker) return;
          return photoJPEG(file).then(function (jpeg) { picker.items.push({ id: key(), jpeg: jpeg }); }, function (error) { picker.issue = error.message; });
        });
      }, Promise.resolve()).then(function () {
        if (photoPicker !== picker) return;
        picker.waiting = false; renderNoticePhotos();
      });
    }
    function renderRecipients() {
      var picker = recipientPicker;
      dialog.querySelector('[data-recipient-count]').textContent = '선택한 회원 ' + picker.selected.size + '명';
      state.members.forEach(function (member) { picker.known.set(member.uid, member); });
      var removed = Array.from(picker.selected).map(function (id) {
        var member = picker.known.get(id), name = member ? memberName(member) : '선택한 회원';
        return action('dropRecipient', esc(name) + ' 선택 해제', id, 'btn admin-recipient-chip', 'close');
      }).join('');
      var rows = picker.members.map(function (member) {
        return '<label class="admin-check"><input type="checkbox" name="recipient" value="' + esc(member.uid) + '"' + (picker.selected.has(member.uid) ? ' checked' : '') +
          '><span><strong>' + esc(memberName(member)) + '</strong><small>' + esc(member.email || identity(member)) + '</small></span></label>';
      }).join('');
      dialog.querySelector('[data-recipient-results]').innerHTML = (removed ? '<div class="admin-recipient-chips">' + removed + '</div>' : '') +
        (picker.issue ? '<p class="admin-alert">' + esc(picker.issue) + '</p>' : '') + '<div class="admin-recipient-list">' +
        (rows || '<p class="admin-empty">' + (picker.loading ? '회원을 불러오는 중이에요.' : '표시할 회원이 없어요.') + '</p>') + '</div>' +
        (picker.next && !picker.loading ? action('moreRecipients', '회원 더 보기', undefined, 'btn admin-more') : '');
    }
    function loadRecipients(append) {
      var picker = recipientPicker;
      var ticket = key();
      picker.ticket = ticket; picker.loading = true; picker.issue = '';
      if (!append) { picker.members = []; picker.next = ''; }
      renderRecipients();
      request({ action: 'members', search: picker.query, cursor: append ? picker.next : '' }).then(function (result) {
        if (!dialog || picker !== recipientPicker || ticket !== picker.ticket) return;
        result.members.forEach(function (member) { picker.known.set(member.uid, member); });
        picker.members = picker.members.concat(result.members); picker.next = result.next; picker.loading = false; renderRecipients();
      }).catch(function (error) {
        if (!dialog || picker !== recipientPicker || ticket !== picker.ticket) return;
        picker.issue = problem(error); picker.loading = false; renderRecipients();
      });
    }
    function saveNotice(form, unpublish) {
      if (dialog.getAttribute('aria-busy') === 'true') return;
      if (!unpublish && photoPicker.waiting) { showError('사진을 준비한 뒤 게시할 수 있어요.'); return; }
      var data = new FormData(form), audience = data.get('audience');
      if (unpublish && !window.confirm('이 공지를 내릴까요?')) return;
      if (!unpublish && audience === 'selected' && !recipientPicker.selected.size) { showError('공지 받을 회원을 선택해 주세요.'); return; }
      submit({ action: 'notice', operation: unpublish ? 'unpublish' : 'save', id: form.dataset.id, version: form.dataset.version,
        title: data.get('title'), body: data.get('body'), audience: audience, recipients: Array.from(recipientPicker.selected), published: true,
        popup: data.has('popup'), photos: photoPicker.items.map(function (photo) { return { id: photo.id, jpeg: photo.jpeg }; }) },
      function () { loadNotices(unpublish ? '공지를 내렸어요.' : '공지를 저장했어요.'); });
    }

    function auditView() {
      var rows = state.audit.map(function (row) {
        var actor = state.members.find(function (member) { return member.uid === row.actor; });
        var target = state.members.find(function (member) { return member.uid === row.target; });
        return '<div class="admin-audit-row"><span class="section-mark">' + icon('clock') + '</span><span><strong>' +
          esc(labels[row.kind] + ' ' + operations[row.operation] + (row.entryName ? ' · ' + row.entryName : '')) +
          '</strong><small>' + esc((actor ? memberName(actor) : row.actor) + (row.target ? ' → ' + (target ? memberName(target) : row.target) : '')) +
          '</small></span><time>' + esc(timeLabel(row.at)) + '</time></div>';
      }).join('');
      return '<section class="admin-card"><h2>변경 이력</h2><div class="admin-schedule-list">' + (rows || '<p class="admin-empty">' +
        (state.pending === 'audit' ? '이력을 불러오는 중이에요.' : '아직 변경 내역이 없어요.') + '</p>') + '</div>' +
        (state.auditNext ? action('moreAudit', '이력 더 보기', undefined, 'btn admin-more') : '') + '</section>';
    }
    function loadAudit(append) {
      var ticket = ++state.request;
      state.pending = 'audit'; state.issue = ''; state.message = ''; render();
      request({ action: 'audit', cursor: append ? state.auditNext : '' }).then(function (result) {
        if (ticket !== state.request) return;
        state.audit = (append ? state.audit : []).concat(result.rows); state.auditNext = result.next; state.pending = ''; render();
      }).catch(function (error) { if (ticket === state.request) failed(error); });
    }
    function showError(message) {
      if (!dialog) return;
      var error = dialog.querySelector('[data-admin-error]');
      error.textContent = message; error.hidden = false;
    }
    function submit(payload, success) {
      var current = dialog;
      current.setAttribute('aria-busy', 'true');
      current.querySelectorAll('button').forEach(function (button) { button.disabled = true; });
      current.querySelector('[data-admin-error]').hidden = true;
      request(payload).then(function () { closeDialog(false); success(); }).catch(function (error) {
        if (dialog !== current) return;
        current.removeAttribute('aria-busy');
        current.querySelectorAll('button').forEach(function (button) { button.disabled = false; });
        showError(problem(error));
      });
    }
    function failed(error) { state.pending = ''; state.issue = problem(error); render(); }

    panel.addEventListener('submit', function (event) {
      var form = event.target;
      event.preventDefault();
      if (form.dataset.adminForm === 'members') {
        state.query = new FormData(form).get('search').trim(); loadMembers(false);
      } else if (form.dataset.adminForm === 'schedule') saveSchedule(form, false);
      else if (form.dataset.adminForm === 'study') saveStudy(form, false);
      else if (form.dataset.adminForm === 'notice') saveNotice(form, false);
    });
    panel.addEventListener('change', function (event) {
      var field = event.target;
      if (!field.form) return;
      if (field.name === 'unit' && field.form.querySelector('[data-unit-name]')) {
        helpers.syncUnitFields(field.form);
        return;
      }
      if (!dialog) return;
      if (field.name === 'noticePhotos') addNoticePhotos(field);
      else if (field.name === 'subjectId') {
        var subject = state.calendar.subjects.find(function (item) { return item.id === field.value; });
        var category = dialog.querySelector('[data-subject-category]');
        dialog.querySelector('[data-subject-name]').hidden = Boolean(field.value);
        category.textContent = categoryName(state.calendar, subject); category.hidden = !category.textContent;
      } else if (field.name === 'date' || field.name === 'endDate') {
        var summary = dialog.querySelector('[data-range-summary]');
        var period = rangeText(field.form.elements.date.value, field.form.elements.endDate.value);
        if (summary) { summary.querySelector('span').textContent = period; summary.hidden = !period; }
      }
      else if (field.name === 'repeat') dialog.querySelectorAll('[data-repeat]').forEach(function (group) { group.hidden = group.dataset.repeat !== field.value; });
      else if (field.name === 'audience') {
        dialog.querySelector('[data-recipients]').hidden = field.value === 'all';
        if (field.value === 'selected' && !recipientPicker.members.length) loadRecipients(false);
      } else if (field.name === 'recipient') {
        if (field.checked) recipientPicker.selected.add(field.value);
        else recipientPicker.selected.delete(field.value);
        renderRecipients();
        var checkbox = Array.prototype.find.call(dialog.querySelectorAll('[name="recipient"]'), function (element) { return element.value === field.value; });
        if (checkbox) checkbox.focus({ preventScroll: true });
      }
    });
    panel.addEventListener('keydown', function (event) {
      if (event.key === 'Enter' && event.target.name === 'recipientSearch') {
        event.preventDefault(); recipientPicker.query = event.target.value.trim(); loadRecipients(false);
      }
    });
    panel.addEventListener('click', function (event) {
      var control = event.target.closest('[data-admin]');
      if (!control) return;
      var verb = control.dataset.admin, value = control.dataset.value;
      switch (verb) {
        case 'tab':
          if (state.tab === value) break;
          state.tab = value; studyEditor = null; state.message = ''; state.issue = ''; ++state.request;
          if (value === 'notices') loadNotices();
          else if (value === 'audit') loadAudit(false);
          else if (state.selected) loadCalendar(state.selected);
          else if (!state.members.length) loadMembers(false);
          else { state.pending = ''; render(); }
          var activeTab = panel.querySelector('.admin-nav [aria-current="page"]');
          if (activeTab) activeTab.focus({ preventScroll: true });
          break;
        case 'member':
          if (state.selected !== value || !state.calendar) loadCalendar(value);
          break;
        case 'moreMembers': if (state.pending !== 'members') loadMembers(true); break;
        case 'membersBack':
          studyEditor = null; collapsed.clear();
          state.selected = ''; state.calendar = null; state.pending = ''; ++state.request; render();
          break;
        case 'memberView': showMemberView(value); break;
        case 'foldStudy':
          if (collapsed.has(value)) collapsed.delete(value); else collapsed.add(value);
          control.setAttribute('aria-expanded', String(!collapsed.has(value)));
          control.querySelector('svg').outerHTML = icon(collapsed.has(value) ? 'right' : 'down');
          document.getElementById(control.getAttribute('aria-controls')).hidden = collapsed.has(value);
          break;
        case 'newStudyCategory': editStudy('category', null); break;
        case 'newStudySubject': editStudy('subject', null, value); break;
        case 'editStudyCategory':
        case 'editStudySubject':
          var category = verb === 'editStudyCategory';
          var entry = state.calendar[category ? 'categories' : 'subjects'].find(function (item) { return item.id === value; });
          if (entry) editStudy(category ? 'category' : 'subject', entry);
          break;
        case 'closeStudy':
          if (studyEditor && !studyEditor.busy) { studyEditor = null; render(); panel.querySelector('#admin-study-title').focus(); }
          break;
        case 'askStudyRemoval':
        case 'cancelStudyRemoval':
          var confirmRemoval = verb === 'askStudyRemoval';
          control.form.querySelector('[data-study-fields]').hidden = confirmRemoval;
          control.form.querySelector('[data-study-confirm]').hidden = !confirmRemoval;
          control.form.querySelector(confirmRemoval ? '[data-study-confirm] h4' : '[data-admin="askStudyRemoval"]').focus();
          control.form.querySelector('[data-study-error]').hidden = true;
          break;
        case 'removeStudy': saveStudy(control.form, true); break;
        case 'date': openMemberDay(control.dataset.date, control, event.detail > 0 || event.pointerType === 'touch'); break;
        case 'month':
          state.date = helpers.monthStart(state.date, Number(value)); render();
          panel.querySelector('[data-admin="month"][data-value="' + value + '"]').focus({ preventScroll: true });
          break;
        case 'calendarAdd':
        case 'addSchedule': openScheduleMenu({ date: state.date }, control, event.detail > 0 || event.pointerType === 'touch'); break;
        case 'editSchedule': editSchedule(value, control); break;
        case 'removeSchedule': saveSchedule(control.form, true); break;
        case 'newNotice': noticeForm(null, control); break;
        case 'editNotice':
          var notice = state.notices.find(function (item) { return item.id === value; });
          if (notice) noticeForm(notice, control);
          break;
        case 'unpublish': saveNotice(control.form, true); break;
        case 'removePhoto':
          photoPicker.items = photoPicker.items.filter(function (photo) { return photo.id !== value; });
          photoPicker.issue = ''; renderNoticePhotos();
          dialog.querySelector('[name="noticePhotos"]').focus({ preventScroll: true });
          break;
        case 'moreNotices': if (state.pending !== 'notices') loadNotices('', true); break;
        case 'searchRecipients': recipientPicker.query = control.form.elements.recipientSearch.value.trim(); loadRecipients(false); break;
        case 'moreRecipients': loadRecipients(true); break;
        case 'dropRecipient': recipientPicker.selected.delete(value); renderRecipients(); break;
        case 'moreAudit': if (state.pending !== 'audit') loadAudit(true); break;
        case 'closeDialog': closeDialog(true); break;
      }
    });
    helpers.bindDateRange(panel, '.admin-day', {
      mouse: true,
      blocked: function () { return Boolean(dialog); },
      select: function (first, last, button) {
        if (first === last) openMemberDay(first, button, true);
        else openScheduleMenu({ date: first, endDate: last }, selectCalendarDate(first), true);
      }
    });
    loadMembers(false);
  }

  window.HaruAdmin = { mount: mount };
})();
