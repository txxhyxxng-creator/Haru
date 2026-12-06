(function () {
  'use strict';

  var workspace;
  var labels = { plan: '학습 계획', todo: '생활 계획', routine: '루틴', notice: '공지' };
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
    var state = { operator: operator, tab: 'members', date: helpers.today(), members: [], selected: '', query: '',
      next: '', calendar: null, notices: [], noticeNext: '', audit: [], auditNext: '', pending: '', issue: '', message: '', request: 0 };
    var icon = helpers.icon;
    var esc = helpers.esc;
    var dialog = null;
    var trigger = null;
    var recipientPicker, photoPicker;
    var units = helpers.units;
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
      var detail = state.calendar ? calendarView(state.calendar) : '<section class="admin-card admin-detail admin-placeholder"><span class="section-mark">' + icon('calendar') + '</span><p>' +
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
      if (state.selected !== uid) state.calendar = null;
      state.selected = uid; state.pending = 'calendar'; state.issue = ''; state.message = '';
      render();
      request({ action: 'calendar', uid: uid }).then(function (calendar) {
        if (ticket !== state.request) return;
        state.calendar = calendar; state.pending = '';
        if (announce) state.message = announce;
        render();
        var title = panel.querySelector('#admin-member-title');
        if (title && !announce) title.focus({ preventScroll: true });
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
    function daySchedule(calendar, date) {
      var entries = entriesOn(calendar, date);
      if (!entries.length) return '<p class="admin-empty">이날은 일정이 없어요.</p>';
      return '<div class="admin-agenda">' + Object.keys(scheduleMarks).map(function (kind) {
        var group = entries.filter(function (record) { return record.kind === kind; });
        if (!group.length) return '';
        var mark = scheduleMarks[kind], headingId = 'admin-agenda-' + kind;
        var rows = group.map(function (record) {
          var entry = record.entry, completionDate = kind === 'todo' ? entry.date : date;
          var done = kind === 'plan' ? entry.done : !!(calendar.done[completionDate] && calendar.done[completionDate][entry.id]);
          var meta = (done ? '완료' : '미완료') + (record.source === 'admin' ? ' · 관리자 배정' : '');
          return '<button type="button" class="admin-schedule-row" data-admin="editSchedule" data-value="' + esc(kind + ':' + entry.id) + '">' +
            '<span class="section-mark">' + icon(done ? 'check' : mark) + '</span><span><strong>' + esc(titleFor(record, calendar)) + '</strong><small>' + esc(meta) + '</small></span>' + icon('right') + '</button>';
        }).join('');
        return '<section class="admin-agenda-group" data-kind="' + kind + '" aria-labelledby="' + headingId + '"><h4 id="' + headingId + '">' +
          icon(mark) + esc(labels[kind]) + '</h4><div class="admin-schedule-list">' + rows + '</div></section>';
      }).join('') + '</div>';
    }
    function calendarView(calendar) {
      var member = calendar.member;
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
      var account = '<div class="admin-account"><h2 id="admin-member-title" tabindex="-1">' + esc(memberName(member)) + '</h2><p>' +
        esc(identity(member)) + (member.email ? ' · ' + esc(member.email) : '') + '</p><dl><dt>최근 로그인</dt><dd>' + esc(timeLabel(member.lastLogin)) +
        '</dd><dt>가입일</dt><dd>' + esc(timeLabel(member.createdAt)) + '</dd></dl>' + (member.disabled ? '<p>사용 중지된 계정</p>' : '') + '</div>';
      return '<section class="admin-card admin-detail">' + action('membersBack', '회원 목록', undefined, 'btn admin-mobile-back', 'left') + account +
        '<div class="admin-calendar plan-calendar"><div class="admin-calendar-head">' + action('month', '이전 달', '-1', 'admin-month-button', 'left') +
        '<h3 aria-live="polite">' + monthTitle + '</h3>' + action('month', '다음 달', '1', 'admin-month-button', 'right') + '</div>' +
        '<div class="admin-weekdays" aria-hidden="true">' + headings + '</div><div class="admin-days">' + days + '</div></div>' +
        '<div class="admin-section-head"><h3>' + esc(helpers.dateLabel(state.date)) + '</h3>' +
        action('addSchedule', '일정 추가', undefined, 'btn primary', 'plus') + '</div>' + daySchedule(calendar, state.date) + '</section>';
    }

    function selectCalendarDate(date) {
      state.date = date;
      render();
      var selected = panel.querySelector('.admin-day[aria-pressed="true"]');
      if (selected) selected.focus({ preventScroll: true });
      return selected;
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
    function subjectField(calendar, selected) {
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
      return '<label class="fld admin-subject-field"><span class="admin-subject-label">과목 <small data-subject-category' + (currentCategory ? '' : ' hidden') + '>' +
        esc(currentCategory) + '</small></span><select name="subjectId">' + choices + option('', '과목명 직접 입력', selectedId) + '</select></label>';
    }
    function rangeText(first, last) {
      return first && last && first < last ? helpers.shortDate(first) + ' ~ ' + helpers.shortDate(last) : '';
    }
    function scheduleForm(record, kind, element, draft) {
      var calendar = state.calendar;
      if (!calendar) return;
      var entry = record ? record.entry : draft || {};
      var rangeDraft = !record && entry.range === true;
      var period = kind === 'routine' ? '' : rangeText(entry.date, entry.endDate);
      var selected = calendar.subjects.find(function (subject) { return subject.id === entry.subjectId; });
      if (!record) selected = calendar.subjects[0];
      var form = '<form data-admin-form="schedule" data-id="' + esc(entry.id || key()) + '" data-kind="' + kind + '" data-version="' + esc(record ? record.version : '') + '"' +
        (record ? ' data-exists="true"' : ' data-creation="' + key() + '"') + (rangeDraft ? ' data-range="true"' : '') +
        '><div class="admin-editor-context"><p class="admin-editor-member">' + esc(memberName(calendar.member)) + '</p>' +
        '<span class="admin-range-summary" data-range-summary' + (period ? '' : ' hidden') + '>' + icon('calendar') + '<span>' + esc(period) + '</span></span></div>';
      if (!record) {
        var kinds = rangeDraft ? ['plan', 'todo'] : ['plan', 'todo', 'routine'];
        form += select('kind', '일정 종류', kinds.map(function (id) { return option(id, labels[id], kind); }).join(''));
      }
      if (kind === 'plan') {
        var subjectId = selected ? selected.id : '';
        form += subjectField(calendar, selected) +
          '<div data-subject-name' + (subjectId ? ' hidden' : '') + '>' + input('subjectName', '과목명', entry.subjectName, 'text', 60) + '</div>';
        var selectedUnit = entry.unit || selected && selected.unit || 'lecture';
        var choices = Object.keys(units).map(function (id) { return option(id, units[id].name, selectedUnit); })
          .concat(calendar.units.map(function (unit) { return option(unit.id, unit.name, selectedUnit); }));
        form += select('unit', '단위', choices.join('')) + input('text', '진도 내용', record ? helpers.planLabel(entry) : '', 'text', 100);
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
      ['date', 'endDate', 'startDate', 'subjectId', 'subjectName', 'unit', 'text', 'title', 'repeat', 'remindAt', 'routineIcon', 'todoIcon', 'color'].forEach(function (name) {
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
        return '<div class="admin-audit-row"><span class="section-mark">' + icon('clock') + '</span><span><strong>' + esc(labels[row.kind] + ' ' + operations[row.operation]) +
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
      else if (form.dataset.adminForm === 'notice') saveNotice(form, false);
    });
    panel.addEventListener('change', function (event) {
      var field = event.target;
      if (!dialog || !field.form) return;
      if (field.name === 'noticePhotos') addNoticePhotos(field);
      else if (field.name === 'kind') {
        var data = new FormData(field.form);
        var draft = { date: data.get('date') || data.get('startDate'), endDate: data.get('endDate'),
          range: field.form.dataset.range === 'true', memberCanEdit: data.has('memberCanEdit') };
        scheduleForm(null, field.value, trigger, draft);
        dialog.querySelector('[name="kind"]').focus({ preventScroll: true });
      } else if (field.name === 'subjectId') {
        var subject = state.calendar.subjects.find(function (item) { return item.id === field.value; });
        var category = dialog.querySelector('[data-subject-category]'), unit = field.form.elements.unit;
        dialog.querySelector('[data-subject-name]').hidden = Boolean(subject);
        category.textContent = categoryName(state.calendar, subject); category.hidden = !category.textContent;
        if (subject && !field.form.dataset.exists && !field.form.dataset.unitChanged &&
            Array.prototype.some.call(unit.options, function (option) { return option.value === subject.unit; })) unit.value = subject.unit;
      } else if (field.name === 'unit') field.form.dataset.unitChanged = 'true';
      else if (field.name === 'date' || field.name === 'endDate') {
        var summary = dialog.querySelector('[data-range-summary]');
        var period = rangeText(field.form.elements.date.value, field.form.elements.endDate.value);
        summary.querySelector('span').textContent = period; summary.hidden = !period;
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
          state.tab = value; state.message = ''; state.issue = ''; ++state.request;
          if (value === 'notices') loadNotices();
          else if (value === 'audit') loadAudit(false);
          else if (state.selected) loadCalendar(state.selected);
          else if (!state.members.length) loadMembers(false);
          else { state.pending = ''; render(); }
          var activeTab = panel.querySelector('.admin-nav [aria-current="page"]');
          if (activeTab) activeTab.focus({ preventScroll: true });
          break;
        case 'member': loadCalendar(value); break;
        case 'moreMembers': if (state.pending !== 'members') loadMembers(true); break;
        case 'membersBack': state.selected = ''; state.calendar = null; state.pending = ''; ++state.request; render(); break;
        case 'date': selectCalendarDate(control.dataset.date); break;
        case 'month':
          state.date = helpers.monthStart(state.date, Number(value)); render();
          panel.querySelector('[data-admin="month"][data-value="' + value + '"]').focus({ preventScroll: true });
          break;
        case 'addSchedule': scheduleForm(null, 'plan', control); break;
        case 'editSchedule':
          var record = state.calendar.entries.find(function (entry) { return entry.kind + ':' + entry.entry.id === value; });
          if (record) scheduleForm(record, record.kind, control);
          break;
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
      select: function (first, last) {
        var day = selectCalendarDate(first);
        if (first !== last) scheduleForm(null, 'plan', day, { date: first, endDate: last, range: true });
      }
    });
    loadMembers(false);
  }

  window.HaruAdmin = { mount: mount };
})();
