(function(){
'use strict';
var LS_KEY='planner_state_v1', OWNER_KEY='planner_owner_v1', WITHDRAWAL_KEY='planner_withdrawal_v1', MANAGEMENT_KEY='planner_managed_v1';
var WD=['일','월','화','수','목','금','토'];
var REVIEW_DAYS=[1,3,7,14,30];
var CALENDAR_VIEWS=[{id:'all',title:'전체 캘린더',mark:'layers'},{id:'study',title:'공부 캘린더',mark:'subjects'},{id:'life',title:'생활 캘린더',mark:'task'}];
var ITEM_ICONS={walk:'산책',dumbbell:'운동',drop:'물',pill:'영양제',subjects:'독서',
  sun:'아침',moon:'수면',leaf:'식물',broom:'청소',meal:'식사',clock:'시간'};
var UNITS={lecture:{name:'인터넷 강의',suffix:'강',example:'예: 3~5강'},page:{name:'페이지',suffix:'p',example:'예: 20~35쪽'},chapter:{name:'단원',suffix:'단원',example:'예: 2단원 기본 개념'}};
var LEGACY_UNITS={problem:{name:'문제 수',suffix:'문제'},round:{name:'회독 수',suffix:'회독'}};
var BLOCK_COLORS={
  blue:{name:'파랑',swatch:'#4F6EF7',fill:'#EAF0FF'},
  sky:{name:'하늘',swatch:'#2695C9',fill:'#E5F5FF'},
  mint:{name:'민트',swatch:'#238C62',fill:'#E4F7EE'},
  violet:{name:'보라',swatch:'#8659D5',fill:'#F0E9FF'},
  pink:{name:'분홍',swatch:'#C75583',fill:'#FCEAF3'},
  peach:{name:'주황',swatch:'#CB6B31',fill:'#FFF0E4'},
  yellow:{name:'노랑',swatch:'#A38126',fill:'#FFF6D8'}
};
var SUBJECT_PALETTE=[
  '#000000','#595959','#797979','#9D9D9D','#BFBFBF','#EDEDED','#FFFFFF',
  '#FFCDBE','#FFF0C7','#E2EFD4','#B5E1DD','#B7E9FA','#CDD1EB','#E0C1E6',
  '#FF8E71','#FFD053','#ADD181','#80CAC4','#54CCF2','#A2A9D6','#B76DBD',
  '#FF5031','#FFA321','#81B34C','#29A198','#16A8E6','#626EC2','#9639A9',
  '#D24722','#FF7427','#548B35','#12867D','#1187C4','#37489E','#63248D',
  '#A9351D','#C45319','#3F6925','#126961','#0C6D9E','#2C397F','#501B71'
];

function defaultBlockPalette(){
  return Object.keys(BLOCK_COLORS).map(function(key){return {id:key,name:BLOCK_COLORS[key].name,value:key};});
}
function defaultState(){return {v:1,updatedAt:0,
  categories:[{id:'c1',name:'공부',scope:'study'}],
  items:[],done:{},subjects:[],plans:[],reviews:[],timetable:[],blockPalette:defaultBlockPalette(),customUnits:[],weekStart:0,calendarView:'all',calendarLayout:'schedule',
  studyTime:{days:{},timer:null},taskOrder:{},routineOrder:[]};}
function normalize(o){var d=defaultState();if(!o||typeof o!=='object'||Array.isArray(o))return d;
  if(!byId(CALENDAR_VIEWS,o.calendarView))o.calendarView=o.showCalendarLife===false?'study':'all';
  Object.keys(d).forEach(function(k){
    if(Array.isArray(d[k])&&!Array.isArray(o[k]))o[k]=d[k];
    if(o[k]===undefined||o[k]===null)o[k]=d[k];
  });
  if(o.calendarLayout!=='studyTime')o.calendarLayout='schedule';
  delete o.ddays;delete o.sessions;delete o.timer;
  if(!o.studyTime||typeof o.studyTime!=='object'||Array.isArray(o.studyTime))o.studyTime=d.studyTime;
  if(!o.studyTime.days||typeof o.studyTime.days!=='object'||Array.isArray(o.studyTime.days))o.studyTime.days={};
  if(!validStudyTimer(o.studyTime.timer))o.studyTime.timer=null;
  if(!Array.isArray(o.categories)||!o.categories.length)o.categories=d.categories;
  if(typeof o.done!=='object'||Array.isArray(o.done))o.done={};
  if(typeof o.taskOrder!=='object'||Array.isArray(o.taskOrder))o.taskOrder={};
  o.timetable=o.timetable.filter(function(entry){
    return entry&&typeof entry.id==='string'&&typeof entry.title==='string'&&
      Number.isInteger(entry.day)&&entry.day>=0&&entry.day<=6&&timetableTimeRange(entry.start,entry.end);
  });
  return o;}
function loadLocal(){
  var stored;
  try{
    stored=JSON.parse(localStorage.getItem(LS_KEY));
  }catch(e){return defaultState();}
  var legacy=stored&&['ddays','sessions','timer'].some(function(key){return Object.prototype.hasOwnProperty.call(stored,key);});
  var state=normalize(stored);
  if(legacy)try{localStorage.setItem(LS_KEY,JSON.stringify(state));}catch(e){}
  return state;
}
var memberViewUid=location.pathname==='/admin'?new URLSearchParams(location.search).get('member'):'';
var memberView=null,memberViewError='',memberViewTimeout=null;
var alimtalkPhone={available:false,number:'',requiredFrom:'',loading:false};
var alertReception={enabled:true,busy:false};
var S=memberViewUid?defaultState():loadLocal();
var ui={tab:'today',date:today(),todayScope:'study',subjectId:null,studyManage:false,planDate:today(),studyDate:null,planTransfer:null};
var fb={ready:false,checked:false,user:null,doc:null,unsub:null,timer:null,syncing:null,loading:false,error:false,deleting:false,withdrawing:false};
var push={enabled:false,busy:false};
var management={operator:false,checked:false,records:Object.create(null),notices:[],noticeRequest:0,unsubscribe:null};
var functionSdk;
var noticePhotoObserver;

/* ---------- helpers ---------- */
function $(s){return document.querySelector(s);}
function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
function uid(){return Date.now().toString(36)+Math.random().toString(36).slice(2,7);}
function pad(n){return (n<10?'0':'')+n;}
function ymd(d){return d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate());}
function today(){return ymd(new Date());}
function parseYmd(s){var p=s.split('-');return new Date(+p[0],+p[1]-1,+p[2]);}
function addDays(s,n){var d=parseYmd(s);d.setDate(d.getDate()+n);return ymd(d);}
function monthStart(s,offset){var d=parseYmd(s);return ymd(new Date(d.getFullYear(),d.getMonth()+(offset||0),1));}
function diffDays(a,b){return PlannerSchedule.dayNumber(a)-PlannerSchedule.dayNumber(b);}
function dateLabel(s){var d=parseYmd(s);return (d.getMonth()+1)+'월 '+d.getDate()+'일 ('+WD[d.getDay()]+')';}
function shortDate(s){var d=parseYmd(s);return (d.getMonth()+1)+'/'+d.getDate()+' ('+WD[d.getDay()]+')';}
function planEnd(p){return p.endDate&&p.endDate>p.date?p.endDate:p.date;}
function planDates(p){var end=planEnd(p);return shortDate(p.date)+(end===p.date?'':' ~ '+shortDate(end));}
function planOn(p,date){return p.date<=date&&date<=planEnd(p);}
function firstWeekday(){return S.weekStart===1?1:0;}
function weekdays(){var first=firstWeekday();return WD.map(function(_,i){return (first+i)%7;});}
function firstDateOfWeek(date){return addDays(date,-((parseYmd(date).getDay()-firstWeekday()+7)%7));}
function monthSpan(date){
  var first=monthStart(date),last=addDays(monthStart(first,1),-1);
  return {first:first,last:last,from:firstDateOfWeek(first),to:addDays(firstDateOfWeek(last),6)};
}
function byId(arr,id){for(var i=0;i<arr.length;i++)if(arr[i].id===id)return arr[i];return null;}
var catalogCache;
function studyCatalog(){
  if(!catalogCache||catalogCache.state!==S||catalogCache.updatedAt!==S.updatedAt||catalogCache.records!==management.records){
    catalogCache={state:S,updatedAt:S.updatedAt,records:management.records,value:PlannerStudy.project(S,management.records)};
  }
  return catalogCache.value;
}
function studyCategories(){return studyCatalog().categories;}
function customUnits(){return studyCatalog().units;}
function subj(id){return byId(studyCatalog().subjects,id);}
function cat(id){
  return byId(studyCategories(),id)||studyCatalog().archivedCategories.get(id)||studyCategories()[0]||{id:'c1',name:'공부'};
}
function editableStudy(entry){return entry&&(!entry.managed||entry.editable||!!memberView);}
function presetBlockColor(key){
  return Object.prototype.hasOwnProperty.call(BLOCK_COLORS,key)?BLOCK_COLORS[key]:null;
}
function normalizeHexColor(value){
  if(typeof value!=='string')return '';
  var hex=value.trim().replace(/^#/,'').toUpperCase();
  if(/^[0-9A-F]{3}$/.test(hex))hex=hex.replace(/(.)/g,'$1$1');
  return /^[0-9A-F]{6}$/.test(hex)?'#'+hex:'';
}
function hexChannels(hex){
  return [1,3,5].map(function(i){return parseInt(hex.slice(i,i+2),16);});
}
function blockColor(key){
  var preset=presetBlockColor(key);
  if(preset)return preset;
  var hex=normalizeHexColor(key);
  if(!hex)return null;
  var tint=hexChannels(hex).map(function(n){return Math.round(255*.86+n*.14);});
  return {swatch:hex,fill:'rgb('+tint.join(',')+')'};
}
function blockAttrs(className,key){
  var color=blockColor(key);
  if(!color)return 'class="'+className+'"';
  return 'class="'+className+' tinted" style="--block-fill:'+color.fill+'"';
}
function setBlockColor(entry,key){
  var hex=normalizeHexColor(key);
  if(hex||presetBlockColor(key))entry.color=hex||key;else delete entry.color;
}
var icons={
  today:'<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4m-14 3h18m-13 5 2 2 5-5"/>',
  calendar:'<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4m-14 3h18m-13 4h1m4 0h1m4 0h1m-11 3h1m4 0h1"/>',
  subjects:'<path d="M4 20V6a2 2 0 0 1 2-2h13v17H7a3 3 0 0 1 0-6h12M8 8h7m-7 3h5"/>',
  timetable:'<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M3 9h18m-12 0v11m6-11v11M6 13h1m4 3h2m4-4h2"/>',
  settings:'<path d="M4 6h4m4 0h8M4 12h9m4 0h3M4 18h3m4 0h9"/><circle cx="10" cy="6" r="2"/><circle cx="15" cy="12" r="2"/><circle cx="9" cy="18" r="2"/>',
  task:'<rect x="5" y="5" width="14" height="14" rx="4"/><path d="m9 12 2 2 4-4"/>',
  repeat:'<path d="M4 10V8a3 3 0 0 1 3-3h12m-3-3 3 3-3 3m4 6v2a3 3 0 0 1-3 3H5m3-3-3 3 3 3"/>',
  walk:'<circle cx="14" cy="4" r="1.5"/><path d="m7 12 3-3 3-1 2 3 3 1m-5-4-2 7 4 2 1 4m-5-6-4 6"/>',
  dumbbell:'<rect x="3" y="7" width="4" height="10" rx="1"/><rect x="17" y="7" width="4" height="10" rx="1"/><path d="M7 12h10"/>',
  drop:'<path d="M12 3c2.5 4 6.5 8 6.5 11a6.5 6.5 0 0 1-13 0c0-3 4-7 6.5-11Z"/><path d="M9 15a3 3 0 0 0 3 3"/>',
  pill:'<path d="m5 12 7-7a5 5 0 0 1 7 7l-7 7a5 5 0 0 1-7-7Zm3.5-3.5 7 7"/>',
  sun:'<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>',
  moon:'<path d="M20 15A8.5 8.5 0 0 1 9 4a8.5 8.5 0 1 0 11 11Z"/><path d="M17 4v4m-2-2h4"/>',
  leaf:'<path d="M20 4c-6 0-14 2-14 9a5 5 0 0 0 5 5c7 0 9-8 9-14Z"/><path d="M4 20 14 10"/>',
  broom:'<path d="m12 12 6-9m-7 8 4 3-4 7a12 12 0 0 1-7-5l7-5Zm-4 4 6 4"/>',
  meal:'<path d="M5 3v5a3 3 0 0 0 6 0V3M8 3v18m11 0V3a6 6 0 0 0-4 6v3h4"/>',
  plus:'<path d="M12 5v14M5 12h14"/>',
  close:'<path d="m6 6 12 12M18 6 6 18"/>',
  clock:'<circle cx="12" cy="12" r="8"/><path d="M12 8v4l3 2"/>',
  stopwatch:'<circle cx="12" cy="13" r="7.5"/><path d="M9.5 3h5m-2.5 2.5V3m5.5 4 1.4-1.4M12 9v4l2.4 1.5"/>',
  pause:'<path d="M9 6v12m6-12v12"/>',
  play:'<path d="m9 6 9 6-9 6Z"/>',
  more:'<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
  copy:'<rect x="8" y="8" width="12" height="12" rx="2.5"/><path d="M4 15V6a2 2 0 0 1 2-2h9"/>',
  move:'<path d="M4 12h15m-5-5 5 5-5 5"/>',
  edit:'<path d="m5 16 11-11 3 3L8 19l-4 1 1-4Zm9-9 3 3"/>',
  flame:'<path d="M12 3c1 4 5 5 6.5 9a6.7 6.7 0 1 1-12.8-1.9c.8 1.7 2 2.4 3 2.7-.4-3.8 2.4-6 3.3-9.8Z"/><path d="M10 18a2 2 0 1 0 4 0c0-1.3-1-2-2-3-1 1-2 1.7-2 3Z"/>',
  left:'<path d="m14 6-6 6 6 6"/>',
  right:'<path d="m10 6 6 6-6 6"/>',
  bell:'<path d="M18 9a6 6 0 0 0-12 0c0 6-2 6-2 8h16c0-2-2-2-2-8m-8 11a2 2 0 0 0 4 0"/>',
  palette:'<path d="M12 3a9 9 0 0 0 0 18h1.5a1.7 1.7 0 0 0 1.1-3c-.7-.6-.3-1.7.6-1.7H17a4 4 0 0 0 4-4A9 9 0 0 0 12 3Z"/><path d="M7.6 11h.1m2.5-4h.1m4.1 0h.1m3.1 3.3h.1"/>',
  check:'<path d="m5 12 4 4L19 6"/>',
  grip:'<circle cx="9" cy="5" r="1"/><circle cx="15" cy="5" r="1"/><circle cx="9" cy="12" r="1"/><circle cx="15" cy="12" r="1"/><circle cx="9" cy="19" r="1"/><circle cx="15" cy="19" r="1"/>',
  up:'<path d="m6 14 6-6 6 6"/>',
  down:'<path d="m6 10 6 6 6-6"/>',
  profile:'<circle cx="12" cy="8" r="3"/><path d="M5 20v-2a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v2"/>',
  layers:'<path d="m3 8 9-5 9 5-9 5-9-5Zm0 4 9 5 9-5m-18 4 9 5 9-5"/>',
  flag:'<path d="M5 21V4m0 1c5-4 9 4 14 0v10c-5 4-9-4-14 0"/>',
  logout:'<path d="M10 4H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h5m3-8h8m-4-4 4 4-4 4"/>',
  trash:'<path d="M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7m4 4v5m4-5v5"/>'
};
function icon(name){return '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">'+icons[name]+'</svg>';}
function itemIconId(id){return Object.prototype.hasOwnProperty.call(ITEM_ICONS,id)?id:'';}
function prefersReducedMotion(){return window.matchMedia('(prefers-reduced-motion: reduce)').matches;}
function animateUi(el,frames,duration,options){
  if(el&&el.animate&&!prefersReducedMotion()){
    return el.animate(frames,Object.assign({duration:duration,easing:'cubic-bezier(.23, 1, .32, 1)'},options));
  }
}
var toastT;
function toast(msg){var t=$('#toast');t.textContent=msg;t.hidden=false;clearTimeout(toastT);toastT=setTimeout(function(){t.hidden=true;},2400);}

/* ---------- persistence & sync ---------- */
function persistLocal(){try{localStorage.setItem(LS_KEY,JSON.stringify(S));}catch(e){toast('기기 저장 공간이 부족합니다');}}
function save(){
  if(memberViewUid){catalogCache=null;flushMemberView();return;}
  S.updatedAt=Math.max(Date.now(),(S.updatedAt||0)+1);persistLocal();
  if(fb.doc&&!fb.deleting&&!fb.withdrawing){clearTimeout(fb.timer);fb.timer=setTimeout(pushNow,1200);}
}
function pushNow(){
  clearTimeout(fb.timer);fb.timer=null;
  if(!fb.doc||fb.loading||fb.deleting||fb.withdrawing)return Promise.resolve(false);
  if(fb.syncing)return fb.syncing;
  var ref=fb.doc,version=S.updatedAt,data={json:JSON.stringify(S),updatedAt:version};
  var alimtalkChange=(window.FIREBASE_CONFIG||{}).adminApi&&fb.db.collection('plannerAlimtalkChanges').doc(ref.id);
  fb.syncing=fb.db.runTransaction(function(tx){
    return tx.get(ref).then(function(snap){
      var remote=snap.exists?snap.data():null;
      if(fb.doc===ref&&(!remote||(!remote.deleting&&(Number(remote.updatedAt)||0)<version))){
        tx.set(ref,data,{merge:true});
        if(alimtalkChange)tx.set(alimtalkChange,{updatedAt:firebase.firestore.FieldValue.serverTimestamp()});
      }
    });
  }).then(function(){
    if(fb.doc===ref)fb.error=false;
    return true;
  }).catch(function(){if(fb.doc===ref)fb.error=true;return false;}).then(function(ok){
    if(fb.doc===ref){
      fb.syncing=null;
      if(ok&&S.updatedAt>version&&!fb.deleting&&!fb.withdrawing)fb.timer=setTimeout(pushNow,1200);
    }
    return ok;
  });
  return fb.syncing;
}
function adopt(json){try{S=normalize(JSON.parse(json));persistLocal();}catch(e){}}
function configOk(){var c=window.FIREBASE_CONFIG;return !!(c&&c.apiKey&&c.projectId&&c.apiKey.indexOf('여기에')<0);}
function managementEnabled(){return (window.FIREBASE_CONFIG||{}).adminPanel===true;}
function adminRoute(){return location.pathname==='/admin';}
function plannerCall(name,payload){
  if(memberViewUid&&name==='plannerMember'){
    var view=memberView;
    if(!view||view.closing)return Promise.reject({code:'functions/failed-precondition',message:'회원 화면을 다시 열어 주세요.'});
    var pending=flushMemberView().then(function(ok){
      if(!ok||memberView!==view)throw {code:'functions/failed-precondition',message:'회원 화면의 변경사항을 먼저 저장해 주세요.'};
      var change=payload;
      if(payload.action==='study'&&payload.operation==='remove'&&!payload.version){
        change=Object.assign({},payload,{baseVersion:view.versions[payload.kind==='category'?'categories':'subjects']});
      }
      return plannerCall('plannerAdmin',{action:'editInMemberView',session:view.session,change:change}).catch(function(error){
        if(memberView===view&&error&&/functions\/(permission-denied|unauthenticated)/.test(error.code)){
          resetMemberView(managementError(error));render();
        }
        throw error;
      });
    });
    view.operations=Promise.allSettled([view.operations,pending]);
    return pending;
  }
  var endpoint=(window.FIREBASE_CONFIG||{}).adminApi;
  if(endpoint){
    return fb.user.getIdToken().then(function(token){
      return fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},
        body:JSON.stringify({scope:name,data:payload})});
    }).then(function(response){return response.json().then(function(body){
      if(response.ok)return body.result;
      var error=body.error||{};
      throw {code:'functions/'+(error.code||'internal'),message:error.message||''};
    });});
  }
  if(!functionSdk){
    functionSdk=(firebase.app().functions?Promise.resolve():loadFirebaseScript('functions')).catch(function(error){
      functionSdk=null;throw error;
    });
  }
  return functionSdk.then(function(){return firebase.app().functions().httpsCallable(name)(payload);})
    .then(function(result){return result.data;});
}
function showMemberViewStatus(){
  var banner=$('#member-view-banner'),view=memberView;
  if(!banner)return;
  banner.hidden=!view;
  if(!view)return;
  $('#member-view-name').textContent=view.name;
  var status=$('#member-view-status'),message=view.error||(view.pending?'저장 중…':'');
  status.textContent=message;status.hidden=!message;
  $('#retry-member-view').hidden=!view.error;
  $('#leave-member-view').disabled=!!view.closing;
}
function resetMemberView(message){
  clearTimeout(memberViewTimeout);memberViewTimeout=null;memberView=null;memberViewError=message||'';
  S=defaultState();management.records=Object.create(null);catalogCache=null;
  ui.planTransfer=null;ui.studyDate=null;closeSheet();closeDay();
}
function openMemberView(user){
  resetMemberView();
  if(!user||!managementEnabled()){render();return;}
  fb.loading=true;render();
  user.getIdTokenResult().then(function(token){
    if(!token.claims.haruAdmin&&navigator.onLine)return user.getIdTokenResult(true);
  }).then(function(){
    if(fb.user!==user)return null;
    return plannerCall('plannerAdmin',{action:'openMemberView',uid:memberViewUid});
  }).then(function(result){
    if(fb.user!==user||!result)return;
    S=normalize(result.state);
    management.records=Object.assign(Object.create(null),result.records);
    memberView={session:result.session,name:result.name,versions:result.versions,base:{},operations:Promise.resolve(),assignmentNotices:new Set()};
    Object.keys(memberView.versions).forEach(function(field){memberView.base[field]=JSON.stringify(S[field]);});
    memberViewTimeout=setTimeout(function(){
      resetMemberView('회원 화면 이용 시간이 끝났어요. 관리자 패널에서 다시 열어 주세요.');
      render();
    },Math.max(0,result.expiresAt-Date.now()));
    fb.loading=false;render();
  }).catch(function(error){
    if(fb.user!==user)return;
    fb.loading=false;
    memberViewError=error&&error.code==='functions/permission-denied'?'관리자 권한이 필요한 화면이에요.':managementError(error);
    render();
  });
}
function flushMemberView(){
  var view=memberView;
  if(!view||view.conflict)return Promise.resolve(false);
  if(view.pending)return view.pending.then(function(ok){return ok&&memberView===view?flushMemberView():false;});
  var changes={},sent={},assignmentNotices=[];
  Object.keys(view.versions).forEach(function(field){
    var json=JSON.stringify(S[field]);
    if(json===undefined||json===view.base[field])return;
    sent[field]=json;changes[field]={value:JSON.parse(json),version:view.versions[field]};
    if(field==='plans'||field==='items')changes[field].value.forEach(function(entry){
      if(view.assignmentNotices.has(entry.id))assignmentNotices.push(entry.id);
    });
  });
  if(!Object.keys(changes).length)return Promise.resolve(true);
  view.error='';
  view.pending=plannerCall('plannerAdmin',{action:'saveMemberView',session:view.session,changes:changes,assignmentNotices:assignmentNotices}).then(function(result){
    if(memberView!==view)return false;
    Object.assign(view.versions,result.versions);Object.assign(view.base,sent);
    assignmentNotices.forEach(function(id){view.assignmentNotices.delete(id);});
    var message=assignmentNoticeMessage(result.assignmentNotice);
    if(message)toast(message);
    return true;
  }).catch(function(error){
    if(memberView===view){
      view.error=managementError(error);
      view.conflict=error&&error.code==='functions/aborted';
      if(error&&/functions\/(permission-denied|unauthenticated|failed-precondition)/.test(error.code)){
        resetMemberView(view.error);render();
      }
    }
    return false;
  }).then(function(ok){
    view.pending=null;showMemberViewStatus();return ok;
  });
  showMemberViewStatus();
  return view.pending.then(function(ok){return ok&&memberView===view?flushMemberView():false;});
}
function leaveMemberView(){
  var view=memberView;
  if(!view){location.replace('/admin');return;}
  if(view.closing)return;
  view.closing=true;showMemberViewStatus();
  view.operations.then(flushMemberView).then(function(ok){
    if(!ok&&memberView===view&&!confirm('저장되지 않은 변경사항을 두고 관리자 패널로 돌아갈까요?')){
      view.closing=false;showMemberViewStatus();return;
    }
    return plannerCall('plannerAdmin',{action:'closeMemberView',session:view.session}).catch(function(){}).then(function(){
      location.replace('/admin?selected='+encodeURIComponent(memberViewUid));
    });
  });
}
function refreshNotices(force){
  var user=fb.user;
  if(!user||!managementEnabled()||fb.deleting||fb.withdrawing||adminRoute())return;
  var now=Date.now();
  if(!force&&now-management.noticeRequest<60000)return;
  management.noticeRequest=now;
  var request=++management.noticeSequence;
  plannerCall('plannerMember',{action:'notices'}).then(function(notices){
    if(fb.user!==user||management.noticeSequence!==request)return;
    var changed=JSON.stringify(management.notices)!==JSON.stringify(notices);
    management.notices=notices;
    management.noticeReady=true;
    if(changed&&ui.tab==='today'&&$('#modal').hidden)render();
    else showOpeningNotice();
  }).catch(function(){});
}
function cachedSchedule(uid){
  try{
    var cache=JSON.parse(localStorage.getItem(MANAGEMENT_KEY));
    if(cache&&cache.uid===uid&&cache.records&&typeof cache.records==='object')return Object.assign(Object.create(null),cache.records);
    if(cache)localStorage.removeItem(MANAGEMENT_KEY);
  }catch(e){}
  return Object.create(null);
}
function rememberSchedule(uid){
  if(memberViewUid)return;
  try{localStorage.setItem(MANAGEMENT_KEY,JSON.stringify({uid:uid,records:management.records}));}catch(e){}
}
function observeManagement(user){
  if(management.unsubscribe)management.unsubscribe();
  management={operator:false,checked:false,records:Object.create(null),notices:[],noticeRequest:0,noticeSequence:0,
    noticeReady:false,noticeOpening:true,unsubscribe:null};
  if(!user){try{localStorage.removeItem(MANAGEMENT_KEY);}catch(e){}return;}
  if(!managementEnabled())return;
  management.records=cachedSchedule(user.uid);
  user.getIdTokenResult().then(function(token){
    return adminRoute()&&!token.claims.haruAdmin&&navigator.onLine?user.getIdTokenResult(true):token;
  }).then(function(token){
    if(fb.user!==user)return;
    management.operator=token.claims.haruAdmin===true;management.checked=true;
    if(adminRoute()||ui.tab==='settings')render();
  }).catch(function(){if(fb.user===user){management.checked=true;if(adminRoute())render();}});
  management.unsubscribe=fb.doc.collection('adminSchedule').onSnapshot({includeMetadataChanges:true},function(snapshot){
    if(fb.user!==user||fb.deleting||fb.withdrawing||snapshot.metadata.fromCache)return;
    var records=Object.create(null);
    snapshot.forEach(function(doc){records[doc.id]=doc.data();});
    management.records=records;
    rememberSchedule(user.uid);
    if($('#modal').hidden&&!adminRoute())render();
  },function(){});
  refreshNotices(true);
}
function kakaoProvider(){return (window.FIREBASE_CONFIG||{}).kakaoProviderId||'';}
function refreshAlimtalkPhone(user){
  var status={available:false,number:'',requiredFrom:'',loading:!!(user&&managementEnabled()&&navigator.onLine)};
  alimtalkPhone=status;
  if(!status.loading)return;
  var deadline=setTimeout(function(){if(alimtalkPhone===status){status.loading=false;render();}},5000);
  plannerCall('plannerMember',{action:'alimtalkPhoneStatus',includeNumber:true}).then(function(result){
    if(fb.user===user&&alimtalkPhone===status)Object.assign(status,result);
  }).catch(function(){}).then(function(){
    clearTimeout(deadline);
    if(fb.user===user&&alimtalkPhone===status){status.loading=false;render();}
  });
}
function profileCutoff(){return Date.parse(alimtalkPhone.requiredFrom||'');}
function phoneEnrollmentRequired(user){
  var cutoff=profileCutoff();
  return isFinite(cutoff)&&!(Date.parse(user.metadata.creationTime)<cutoff);
}
function needsProfile(){
  var user=fb.user,provider=kakaoProvider(),requirePhone=phoneEnrollmentRequired(user);
  var requireNickname=requirePhone||(provider&&socialProvider(user)===provider);
  return (requireNickname&&!S.nickname)||(requirePhone&&!alimtalkPhone.number);
}
function socialProvider(user){
  var providers=user.providerData.map(function(p){return p.providerId;});
  if(providers.indexOf(kakaoProvider())>=0)return kakaoProvider();
  return providers.indexOf('google.com')>=0?'google.com':'';
}
function socialName(user){
  var provider=socialProvider(user);
  return provider==='google.com'?'Google':provider?'카카오':'계정';
}
function loadFirebaseScript(name){
  return new Promise(function(resolve,reject){
    var s=document.createElement('script');s.onload=resolve;s.onerror=reject;
    s.src='https://www.gstatic.com/firebasejs/10.12.2/firebase-'+name+'-compat.js';document.head.appendChild(s);
  });
}
function loadFirebase(){
  return ['app','auth','firestore'].reduce(function(p,name){return p.then(function(){return loadFirebaseScript(name);});},Promise.resolve());
}
function initFirebase(){
  if(!configOk()){fb.checked=true;render();return;}
  setTimeout(function(){if(!fb.checked){fb.checked=true;render();}},6000);
  loadFirebase().then(function(){
    firebase.initializeApp(window.FIREBASE_CONFIG);
    fb.auth=firebase.auth();fb.auth.languageCode='ko';fb.db=firebase.firestore();fb.ready=true;
    var withdrawal=memberViewUid?null:takeWithdrawal();
    fb.auth.onAuthStateChanged(onUser);
    fb.auth.getRedirectResult().then(function(result){
      if(result.operationType!=='reauthenticate')return;
      if(withdrawal&&result.user&&result.user.uid===withdrawal){finishWithdrawal(result);return;}
      ui.tab='settings';render();
    }).catch(authError);
  }).catch(function(){fb.ready=false;fb.checked=true;render();});
}
function onUser(user){
  if(fb.user&&(!user||user.uid!==fb.user.uid)){
    ui.planTransfer=null;closeSheet();closeDay();ui.tab='today';ui.todayScope='study';ui.subjectId=null;ui.studyManage=false;ui.planDate=today();ui.studyDate=null;
  }
  fb.user=user;fb.checked=true;
  if(fb.unsub){fb.unsub();fb.unsub=null;}
  clearTimeout(fb.timer);fb.timer=null;fb.doc=null;fb.syncing=null;fb.error=false;fb.loading=false;fb.deleting=false;
  push.enabled=false;
  alertReception={enabled:true,busy:false};
  if(memberViewUid){openMemberView(user);return;}
  refreshAlimtalkPhone(user);
  if(user){
    var owner=localStorage.getItem(OWNER_KEY);
    var first=owner!==user.uid;
    var ref=fb.db.collection('users').doc(user.uid);
    fb.doc=ref;fb.loading=first;
    fb.unsub=fb.doc.onSnapshot({includeMetadataChanges:true},function(snap){
      if(fb.doc!==ref||snap.metadata.hasPendingWrites||snap.metadata.fromCache)return;
      var d=snap.exists?snap.data():null;
      if(d&&d.deleting){
        first=false;fb.loading=false;fb.deleting=true;
        clearTimeout(fb.timer);fb.timer=null;
        clearAccountCopy(user.uid);
        ui.planTransfer=null;closeSheet();closeDay();render();return;
      }
      var alertsEnabled=!(d&&d.scheduleAlerts&&d.scheduleAlerts.enabled===false);
      var alertsChanged=alertReception.enabled!==alertsEnabled;
      alertReception.enabled=alertsEnabled;
      if(first){
        first=false;fb.loading=false;localStorage.setItem(OWNER_KEY,user.uid);
        if(d&&d.json)adopt(d.json);
        else if(owner){S=defaultState();persistLocal();}
        else if(S.updatedAt)pushNow();
        refreshPush();render();return;
      }
      var ru=d&&d.updatedAt||0, lu=S.updatedAt||0;
      if(d&&d.json&&ru>lu){adopt(d.json);if($('#modal').hidden||$('#reviewWeek'))render();}
      else{
        if(ru<lu&&!fb.timer)pushNow();
        if(alertsChanged&&ui.tab==='settings'&&$('#modal').hidden)render();
      }
    },function(){if(fb.doc===ref){fb.error=true;render();}});
    if(!first)refreshPush();
  }
  observeManagement(user);
  render();
}
function authError(e){
  var code=e&&e.code;
  if(code==='auth/popup-closed-by-user'||code==='auth/cancelled-popup-request')return;
  if(code==='auth/unauthorized-domain'){toast('로그인 가능한 주소인지 확인해 주세요.');return;}
  if(code==='auth/operation-not-allowed'){toast('이 로그인 방식은 아직 준비 중이에요.');return;}
  if(code==='auth/account-exists-with-different-credential'){toast('이 이메일로 사용하던 로그인 방법을 선택해 주세요.');return;}
  if(code==='auth/user-mismatch'){toast('현재 이용 중인 계정으로 다시 로그인해 주세요.');return;}
  toast('로그인할 수 없어요. 연결을 확인하고 다시 시도해 주세요.');
}
function authenticate(providerId,reauth){
  var p=providerId==='google.com'?new firebase.auth.GoogleAuthProvider():new firebase.auth.OAuthProvider(providerId);
  var target=reauth?fb.user:fb.auth;
  var sameOrigin=window.FIREBASE_CONFIG.authDomain===location.host;
  var standalone=navigator.standalone||window.matchMedia('(display-mode: standalone)').matches;
  function redirect(){return reauth?target.reauthenticateWithRedirect(p):target.signInWithRedirect(p);}
  if(sameOrigin&&standalone)return redirect();
  var popup=reauth?target.reauthenticateWithPopup(p):target.signInWithPopup(p);
  return popup.catch(function(e){
    if(!standalone&&(e.code==='auth/popup-blocked'||e.code==='auth/operation-not-supported-in-this-environment'))return redirect();
    throw e;
  });
}
function logout(){
  if(!confirm('로그아웃할까요?'))return;
  var version=S.updatedAt;
  (version?pushNow():Promise.resolve(true)).then(function(ok){
    if(!ok||S.updatedAt!==version)throw new Error();
    return disablePush();
  }).then(function(){
    return fb.auth.signOut();
  }).then(function(){
    S=defaultState();persistLocal();localStorage.removeItem(OWNER_KEY);render();
  }).catch(function(){toast('동기화를 마친 후 로그아웃해 주세요.');});
}

function takeWithdrawal(){
  try{
    var uid=sessionStorage.getItem(WITHDRAWAL_KEY);
    sessionStorage.removeItem(WITHDRAWAL_KEY);
    return uid;
  }catch(e){return null;}
}
function clearAccountCopy(uid){
  var owner=localStorage.getItem(OWNER_KEY);
  if(owner===uid||(fb.user&&fb.user.uid===uid))S=defaultState();
  if(owner!==uid)return;
  localStorage.removeItem(LS_KEY);
  localStorage.removeItem(OWNER_KEY);
  localStorage.removeItem(MANAGEMENT_KEY);
}
function withdrawalError(e){
  fb.withdrawing=false;
  if(fb.doc&&!fb.deleting&&S.updatedAt&&!fb.timer)fb.timer=setTimeout(pushNow,1200);
  ui.tab='settings';render();
  if(e.code==='kakao/unlink-failed'){toast('카카오 연결을 해제하지 못했어요. 다시 시도해 주세요.');return;}
  if(e.code==='auth/user-mismatch'||e.code==='auth/popup-closed-by-user'||e.code==='auth/cancelled-popup-request'){authError(e);return;}
  toast(fb.deleting?'연결을 확인하고 회원 탈퇴를 마무리해 주세요.':'회원 탈퇴를 완료하지 못했어요. 다시 시도해 주세요.');
}
function confirmWithdrawal(){
  if(!fb.user||fb.withdrawing)return;
  var provider=socialProvider(fb.user);
  if(!provider){toast('Google 또는 카카오로 다시 로그인해 주세요.');return;}
  if(!navigator.onLine){toast('인터넷에 연결한 뒤 다시 시도해 주세요.');return;}
  try{sessionStorage.setItem(WITHDRAWAL_KEY,fb.user.uid);}
  catch(e){toast('브라우저에서 세션 저장을 허용해 주세요.');return;}
  fb.withdrawing=true;closeSheet();render();
  authenticate(provider,true).then(function(result){
    var uid=takeWithdrawal();
    if(result&&result.user&&result.user.uid===uid&&result.operationType==='reauthenticate')finishWithdrawal(result);
    else withdrawalError({code:'auth/user-mismatch'});
  }).catch(function(e){takeWithdrawal();withdrawalError(e);});
}
function unlinkKakao(result){
  var kakao=kakaoProvider();
  if(!kakao||socialProvider(result.user)!==kakao)return Promise.resolve();
  var token=result.credential&&result.credential.accessToken;
  if(!token)return Promise.reject({code:'kakao/unlink-failed'});
  return fetch('https://kapi.kakao.com/v1/user/unlink',{
    method:'POST',headers:{Authorization:'Bearer '+token},referrerPolicy:'no-referrer'
  }).then(function(res){
    if(!res.ok)throw new Error();
  }).catch(function(){throw {code:'kakao/unlink-failed'};});
}
function deleteAccountCollection(ref,name){
  return ref.collection(name).limit(200).get({source:'server'}).then(function(snap){
    if(snap.empty)return;
    var batch=fb.db.batch();
    snap.forEach(function(doc){batch.delete(doc.ref);});
    return batch.commit().then(function(){return deleteAccountCollection(ref,name);});
  });
}
function finishWithdrawal(result){
  var user=result.user,current=fb.auth.currentUser;
  if(!current||current.uid!==user.uid){withdrawalError({code:'auth/user-mismatch'});return;}
  fb.withdrawing=true;closeSheet();render();
  var ref=fb.db.collection('users').doc(user.uid);
  ref.collection('plannerPushDevices').limit(1).get({source:'server'}).then(function(){
    return unlinkKakao(result);
  }).then(function(){
    return fb.db.runTransaction(function(tx){
      return tx.get(ref).then(function(snap){
        if(!snap.exists||!snap.data().deleting)tx.set(ref,{deleting:true});
      });
    });
  }).then(function(){
    fb.deleting=true;clearAccountCopy(user.uid);
    return deleteAccountCollection(ref,'plannerPushDevices').then(function(){
      if(!managementEnabled())return;
      return deleteAccountCollection(ref,'adminSchedule').then(function(){return deleteAccountCollection(ref,'noticeSnoozes');}).then(function(){
        return plannerCall('plannerMember',{action:'releaseAlimtalkPhone'});
      });
    });
  }).then(function(){
    return user.delete();
  }).then(function(){
    fb.withdrawing=false;clearAccountCopy(user.uid);render();toast('회원 탈퇴가 완료됐어요.');
  }).catch(withdrawalError);
}

/* ---------- browser notifications ---------- */
function pushSupported(){return 'serviceWorker' in navigator&&'PushManager' in window&&'Notification' in window&&window.isSecureContext;}
function pushKey(){return (window.FIREBASE_CONFIG||{}).pushPublicKey||'';}
function pushReady(){return pushSupported()&&fb.doc&&!fb.deleting&&!fb.withdrawing&&/^[\w-]{87}$/.test(pushKey());}
function keyBytes(value){
  var raw=atob(value.replace(/-/g,'+').replace(/_/g,'/')+'=');
  return Uint8Array.from(raw,function(c){return c.charCodeAt(0);});
}
function subscription(){return navigator.serviceWorker.getRegistration().then(function(reg){return reg?reg.pushManager.getSubscription():null;});}
function pushDoc(sub,ref){
  return crypto.subtle.digest('SHA-256',new TextEncoder().encode(sub.endpoint)).then(function(bytes){
    var id=Array.prototype.map.call(new Uint8Array(bytes),function(n){return ('0'+n.toString(16)).slice(-2);}).join('');
    return ref.collection('plannerPushDevices').doc(id);
  });
}
function refreshPush(){
  if(!pushReady())return;
  var account=fb.doc;
  subscription().then(function(sub){return sub&&pushDoc(sub,account).then(function(ref){return ref.get();});}).then(function(snap){
    if(fb.doc!==account)return;
    push.enabled=!!(snap&&snap.exists&&Notification.permission==='granted');
    if(push.enabled&&snap.data().timezone!==Intl.DateTimeFormat().resolvedOptions().timeZone){
      snap.ref.update({timezone:Intl.DateTimeFormat().resolvedOptions().timeZone}).catch(function(){});
    }
    if(ui.tab==='settings'&&$('#modal').hidden)render();
  }).catch(function(){});
}
function enablePush(){
  if(!pushReady()||push.busy)return;
  var account=fb.doc;
  push.busy=true;
  Notification.requestPermission().then(function(permission){
    if(permission!=='granted')throw new Error('알림 권한을 허용해 주세요.');
    return navigator.serviceWorker.ready;
  }).then(function(reg){
    return reg.pushManager.getSubscription().then(function(sub){
      if(sub)return sub;
      return reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:keyBytes(pushKey())});
    });
  }).then(function(sub){
    if(account!==fb.doc)throw new Error();
    return pushDoc(sub,account).then(function(ref){return ref.set({
      subscription:sub.toJSON(),timezone:Intl.DateTimeFormat().resolvedOptions().timeZone,
      startedAt:firebase.firestore.FieldValue.serverTimestamp()
    },{merge:true});});
  }).then(function(){push.enabled=true;toast('이 기기의 푸시 알림을 켰습니다.');}).catch(function(e){
    toast(Notification.permission==='denied'?'기기 설정에서 알림 권한을 허용해 주세요.':'푸시 알림을 켤 수 없습니다. 연결과 앱 설정을 확인해 주세요.');
  }).then(function(){push.busy=false;render();});
  render();
}
function disablePush(){
  if(!pushReady())return Promise.resolve();
  var account=fb.doc;
  return subscription().then(function(sub){
    if(!sub)return;
    return pushDoc(sub,account).then(function(ref){return ref.delete();}).then(function(){return sub.unsubscribe();});
  }).then(function(){push.enabled=false;});
}
function pushSettings(){
  if(!pushSupported())return '<div class="note">푸시 알림을 지원하는 환경에서 설정할 수 있습니다.</div>';
  if(!pushKey())return '<div class="note">푸시 발송 서버를 설정하면 이 기기에서 알림을 켤 수 있습니다.</div>';
  if(!fb.user)return '<div class="note">Google 계정으로 로그인하면 이 기기에서 알림을 켤 수 있습니다.</div>';
  return '<button class="hrow" data-a="'+(push.enabled?'disablePush':'enablePush')+'"'+(push.busy?' disabled':'')+'><span>'+(push.enabled?'이 기기에서 알림 끄기':'이 기기에서 알림 켜기')+'</span><span class="r">'+(push.busy?'변경 중…':push.enabled?'켜짐':'꺼짐')+'</span></button>';
}
function toggleAlertReception(){
  var account=fb.doc,status=alertReception;
  if(!account||memberViewUid||status.busy)return;
  var enabled=!status.enabled;
  status.busy=true;render();
  fb.db.runTransaction(function(tx){
    return tx.get(account).then(function(snapshot){
      if(fb.doc!==account||fb.withdrawing||snapshot.exists&&snapshot.data().deleting)throw new Error();
      var changedAt=firebase.firestore.FieldValue.serverTimestamp();
      tx.set(account,{scheduleAlerts:{enabled:enabled,changedAt:changedAt}},{merge:true});
      if((window.FIREBASE_CONFIG||{}).adminApi){
        tx.set(fb.db.collection('plannerAlimtalkChanges').doc(account.id),{updatedAt:changedAt});
      }
    });
  }).then(function(){
    if(alertReception!==status)return;
    status.enabled=enabled;
    toast(enabled?'일정 알림을 켰어요.':'일정 알림을 껐어요.');
  },function(){
    if(alertReception===status)toast('알림 설정을 저장하지 못했어요. 다시 시도해 주세요.');
  }).then(function(){
    if(alertReception!==status)return;
    status.busy=false;
    if(ui.tab==='settings'&&$('#modal').hidden){render();$('.alert-switch').focus({preventScroll:true});}
  });
}

/* ---------- domain logic ---------- */
function isSched(it,date){return it.type==='todo'?planOn(it,date):PlannerSchedule.isScheduled(it,date);}
function completionDate(it,date){return it.type==='todo'?it.date:date;}
function isDone(it,date){var key=completionDate(it,date);return !!(S.done[key]&&S.done[key][it.id]);}
function scheduleEntries(base,plans){
  var records=management.records,keys=Object.keys(records);
  if(!keys.length)return base;
  var entries=base.filter(function(entry){return !records[(plans?'plan':entry.type)+'_'+entry.id];});
  keys.forEach(function(key){
    var record=records[key];
    if(!record.removed&&(plans?record.kind==='plan':record.kind==='todo'||record.kind==='routine')){
      entries.push(Object.assign({},record.entry,{managed:true,origin:record.source,editable:record.memberCanEdit,version:record.version}));
    }
  });
  return entries;
}
function allPlans(){return scheduleEntries(S.plans,true);}
function allItems(){return scheduleEntries(S.items,false);}
function scheduleById(kind,id){return byId(kind==='plan'?allPlans():allItems(),id);}
function planSubject(plan){
  return subj(plan.subjectId)||studyCatalog().archivedSubjects.get(plan.subjectId)||
    (plan.subjectName?{id:plan.subjectId,name:plan.subjectName,unit:plan.unit,categoryId:'c1',color:'blue'}:null);
}
function canEditSchedule(entry){return entry&&(!entry.managed||entry.editable||!!memberView);}
function memberManagedChange(action,kind,operation,entry,changes){
  var user=fb.user,view=memberView;
  return plannerCall('plannerMember',Object.assign({action:action,kind:kind,operation:operation,id:entry.id,version:entry.version},changes))
    .then(function(record){
      if(fb.user!==user||memberView!==view)return;
      var key=kind+'_'+entry.id,current=management.records[key];
      var unit=record.customUnit,replace=current?current.version===entry.version:!!view&&!entry.managed;
      if(unit){
        management.records['unit_'+unit.entry.id]=unit;
        delete record.customUnit;
      }
      if(replace)management.records[key]=record;
      if(unit||replace){catalogCache=null;rememberSchedule(user.uid);}
    });
}
function memberScheduleChange(kind,operation,entry,changes){return memberManagedChange('schedule',kind,operation,entry,changes);}
function managementError(error){
  var code=error&&error.code||'';
  return /^functions\/(aborted|failed-precondition|invalid-argument|permission-denied)$/.test(code)?error.message:
    '변경사항을 저장하지 못했어요. 인터넷 연결을 확인해 주세요.';
}
function tasksFor(date){
  var plans=[],routines=[],todos=[];
  allPlans().forEach(function(p){if(planOn(p,date)){var s=planSubject(p);if(s)plans.push({kind:'plan',ref:p,done:!!p.done,cat:s.categoryId});}});
  allItems().forEach(function(it){if(isSched(it,date)){(it.type==='routine'?routines:todos).push({kind:it.type,ref:it,done:isDone(it,date)});}});
  return {plans:plans,routines:routines,todos:todos,all:plans.concat(routines,todos)};
}
function reviewDates(studyDate){
  return REVIEW_DAYS.map(function(days){return addDays(studyDate,days);});
}
function linkedPlanReview(id){
  return id&&S.reviews.find(function(review){return review&&review.planId===id;});
}
function planReviewTitle(subject,text){return (subject.name+' · '+text).slice(0,100);}
function reviewRowsFor(first,last){
  var rows=[];
  S.reviews.forEach(function(review){
    if(!review||!validPlanDate(review.studyDate)||!Array.isArray(review.done)||review.studyDate>=last)return;
    reviewDates(review.studyDate).forEach(function(date,index){
      if(date>=first&&date<=last)rows.push({review:review,date:date,round:index+1,done:review.done.indexOf(index+1)>=0});
    });
  });
  return rows;
}
function taskRate(tasks,scope){
  var a=scope==='study'?tasks.plans:scope==='life'?tasks.todos.concat(tasks.routines):tasks.all;
  var d=a.filter(function(x){return x.done;}).length;
  return {done:d,total:a.length,r:a.length?d/a.length:0};
}
function orderById(entries,order,idOf){
  if(!Array.isArray(order)||!order.length)return entries;
  var rank=Object.create(null);
  order.forEach(function(id,i){rank[id]=i;});
  return entries.map(function(entry,i){
    var position=rank[idOf(entry)];return {entry:entry,index:position===undefined?order.length+i:position};
  }).sort(function(a,b){return a.index-b.index;}).map(function(x){return x.entry;});
}
function subjectsIn(categoryId){
  var list=studyCatalog().subjects.filter(function(subject){return subject.categoryId===categoryId;});
  return orderById(list,S.subjectOrder,function(subject){return subject.id;});
}
function orderedDayRows(rows,kind,date){
  var order=kind==='routine'?S.routineOrder:(S.taskOrder[date]||{})[kind];
  return orderById(rows,order,function(row){return row.ref.id;});
}
function repeatLabel(it){
  if(it.repeat==='interval')return it.interval===1?'매일':it.interval+'일에 한 번';
  var days=it.days||[];
  return days.length===7?'매일':weekdays().filter(function(d){return days.indexOf(d)>=0;}).map(function(d){return WD[d];}).join('·');
}
function unitInfo(id,custom){return UNITS[id]||LEGACY_UNITS[id]||byId(custom||customUnits(),id);}
function currentPlanUnit(id,custom){return UNITS[id]||byId(custom||customUnits(),id)?id:'lecture';}
function planLabel(p){
  if(p.text)return p.text;
  if(p.from!=null){
    var range=p.from+(p.to!==p.from?'~'+p.to:'');
    return p.unit==='page'?'p.'+range:range+'강';
  }
  if(p.n!=null)return p.n+((unitInfo(p.unit)||{}).suffix||'');
  return '';
}
function planAmount(p){
  if(p.unit==='chapter')return 1;
  if(p.from!=null)return Math.max(0,p.to-p.from+1);
  if(p.n!=null)return +p.n||0;
  var unit=unitInfo(p.unit),text=(p.text||'').toLowerCase(),suffix=unit&&(unit.suffix||unit.name);
  if(p.unit==='page')text=text.replace(/pp?\.?|쪽|페이지/g,'');
  else if(suffix)text=text.split(suffix.toLowerCase()).join('');
  var nums=/^(\d+)(?:\s*[-~～–—]\s*(\d+))?$/.exec(text.trim());
  if(!nums)return null;
  var first=Number(nums[1]),last=Number(nums[2]||nums[1]);
  if(!isFinite(first)||!isFinite(last)||last<first)return null;
  return nums[2]||p.unit==='lecture'||p.unit==='page'?last-first+1:first;
}
function subjProgress(s){
  var ps=allPlans().filter(function(p){return p.subjectId===s.id;});
  var doneCnt=ps.filter(function(p){return p.done;}).length;
  var td=today(),late=ps.filter(function(p){return !p.done&&planEnd(p)<td;}).length;
  var res={late:late};
  var amounts=s.total>0?ps.filter(function(p){return p.unit===s.unit;}).map(function(p){return {amount:planAmount(p),done:p.done};}):[];
  if(s.total>0&&amounts.every(function(x){return x.amount!==null;})){
    var amt=amounts.reduce(function(total,x){return x.done?total+x.amount:total;},0),unit=unitInfo(s.unit);
    res.r=Math.min(1,amt/s.total);res.label='전체 진도율';res.text=amt+' / '+s.total+(unit?unit.suffix||' '+unit.name:'');
  }else{
    res.r=ps.length?doneCnt/ps.length:null;res.label='등록한 계획 달성률';
    res.text=ps.length?'등록한 계획 '+ps.length+'개 중 '+doneCnt+'개 완료':'등록한 계획이 없습니다.';
  }
  return res;
}
/* ---------- views ---------- */
function rowHtml(x,opt){
  opt=opt||{};
  var title,color,mark,meta=[];
  if(x.kind==='plan'){
    var s=planSubject(x.ref);
    color=s.color;
    title=opt.showDate?planLabel(x.ref):s.name+' · '+planLabel(x.ref);
    meta.push(opt.showDate?planDates(x.ref):cat(x.cat).name);
    var customUnit=byId(customUnits(),x.ref.unit);
    if(customUnit)meta.push(customUnit.name);
    if(!opt.showDate&&planEnd(x.ref)!==x.ref.date)meta.push(planDates(x.ref));
    if(opt.showDate&&!x.done&&planEnd(x.ref)<today())meta.push('지난 계획');
  }else{
    title=x.ref.title;
    if(x.kind==='todo'){
      color=x.ref.color;
      mark=itemIconId(x.ref.todoIcon);
      if(planEnd(x.ref)!==x.ref.date)meta.push(planDates(x.ref));
    }
    if(x.kind==='routine'){mark=itemIconId(x.ref.routineIcon);meta.push(repeatLabel(x.ref));}
  }
  if(x.ref.managed)meta.push(x.ref.origin==='admin'?'관리자 배정':'관리자 수정');
  var id=esc(x.ref.id),kind=x.kind,editable=canEditSchedule(x.ref);
  var rowIcon=mark?'<span class="item-row-icon" aria-hidden="true">'+icon(mark)+'</span>':'';
  return '<div class="swipe-row" data-item-id="'+id+'" data-kind="'+kind+'"'+(opt.date?' data-date="'+esc(opt.date)+'"':'')+'>'+
    '<div '+blockAttrs('row swipe-face'+(x.done?' done':''),color)+'>'+
    (opt.sort?'<button class="task-handle" data-a="sortTask" data-id="'+id+'" aria-label="'+esc(title)+' 순서 변경" aria-haspopup="dialog">'+icon('grip')+'</button>':'')+
    '<button type="button" class="chk" data-a="toggle" data-kind="'+x.kind+'" data-id="'+esc(x.ref.id)+'"'+(opt.date?' data-date="'+esc(opt.date)+'"':'')+' aria-label="'+esc(title)+' 완료" aria-pressed="'+x.done+'"></button>'+
    (editable?'<button class="row-body" data-a="edit" data-kind="'+kind+'" data-id="'+id+'">':'<div class="row-body">')+
      '<span class="row-title">'+rowIcon+esc(title)+'</span>'+
      (meta.length||x.ref.remindAt?'<span class="row-sub">'+esc(meta.join(' · '))+(x.ref.remindAt?' <span class="reminder">'+icon('bell')+' '+esc(x.ref.remindAt)+'</span>':'')+'</span>':'')+
    (editable?'</button>':'</div>')+
    (editable&&kind==='plan'&&opt.menu?'<button class="plan-more" data-a="planMenu" data-id="'+id+'" aria-label="'+esc(title)+' 더보기" aria-haspopup="dialog">'+icon('more')+'</button>':'')+
    '</div>'+(editable?'<button type="button" class="swipe-delete" data-a="deleteEntry" data-kind="'+kind+'" data-id="'+id+'" tabindex="-1" aria-hidden="true" aria-label="'+esc(title)+' 삭제">'+icon('trash')+'<span>삭제</span></button>':'')+'</div>';
}
function section(title,list,emptyMsg,mark){
  var done=list.filter(function(row){return row.done;}).length;
  return '<section class="checklist" data-list="'+mark+'"><h2><span class="section-mark">'+icon(mark)+'</span>'+title+
    (list.length?'<span class="count" aria-label="'+list.length+'개 중 '+done+'개 완료">'+done+'/'+list.length+'</span>':'')+'</h2>'+
    (list.length?'<div class="today-item-list">'+orderedDayRows(list,list[0].kind,ui.date).map(function(x){return rowHtml(x,{date:ui.date,sort:list.length>1});}).join('')+'</div>':'<div class="empty">'+emptyMsg+'</div>')+'</section>';
}
function reviewRow(row){
  var entry=row.review,id=esc(entry.id),round=row.round+'차 복습';
  return '<div '+blockAttrs('row review-row'+(row.done?' done':''),'sky')+'>'+
    '<button type="button" class="chk" data-a="toggleReview" data-id="'+id+'" data-round="'+row.round+'" data-date="'+row.date+'" aria-label="'+esc(entry.title)+' '+round+' 완료" aria-pressed="'+row.done+'"></button>'+
    '<button type="button" class="row-body" data-a="editReview" data-id="'+id+'" aria-haspopup="dialog">'+
      '<span class="row-title">'+esc(entry.title)+'</span><span class="row-sub">'+round+' · '+shortDate(entry.studyDate)+' 공부</span></button></div>';
}
function reviewSection(rows){
  var done=rows.filter(function(row){return row.done;}).length;
  return '<section class="checklist review-checklist" aria-labelledby="reviewHeading"><div class="group-head">'+
    '<h2 id="reviewHeading"><span class="section-mark">'+icon('repeat')+'</span>복습'+
      (rows.length?'<span class="count" aria-label="'+rows.length+'개 중 '+done+'개 완료">'+done+'/'+rows.length+'</span>':'')+'</h2>'+
    '</div>'+
    (rows.length?rows.map(reviewRow).join(''):'<div class="empty">이날 예정된 복습이 없어요.</div>')+'</section>';
}
function renderReviewWeek(view){
  if(!view)return;
  var selected=view.dataset.date,td=today(),first=firstDateOfWeek(selected),last=addDays(first,6);
  var byDate=Object.create(null);
  reviewRowsFor(first,last).forEach(function(row){
    if(!byDate[row.date])byDate[row.date]=[];
    byDate[row.date].push(row);
  });
  var days=weekdays().map(function(weekday,index){
    var date=addDays(first,index),items=byDate[date]||[],current=date===selected;
    var done=items.filter(function(item){return item.done;}).length;
    var weekend=weekday===0?' sun':weekday===6?' sat':'';
    var label=dateLabel(date)+(items.length?', 복습 '+items.length+'개':'');
    return '<button type="button" class="day'+weekend+(current?' sel':'')+(date===td?' today':'')+'" data-a="selectReviewDay" data-date="'+date+'" aria-label="'+label+'" aria-pressed="'+current+'"'+(date===td?' aria-current="date"':'')+'>'+
      WD[weekday]+'<b>'+parseYmd(date).getDate()+'</b><i class="'+(items.length?(done===items.length?'full':'some'):'')+'" aria-hidden="true"></i></button>';
  }).join('');
  var rows=byDate[selected]||[],done=rows.filter(function(row){return row.done;}).length;
  view.innerHTML='<div class="review-week-toolbar">'+
    '<button type="button" data-a="selectReviewDay" data-week-nav="previous" data-date="'+addDays(selected,-7)+'" aria-label="이전 주">'+icon('left')+'</button>'+
    '<strong>'+shortDate(first)+' ~ '+shortDate(last)+'</strong>'+
    '<button type="button" data-a="selectReviewDay" data-week-nav="next" data-date="'+addDays(selected,7)+'" aria-label="다음 주">'+icon('right')+'</button></div>'+
    '<div class="week review-week-days" role="group" aria-label="복습 날짜 선택">'+days+'</div>'+
    '<section class="review-week-agenda" aria-labelledby="reviewWeekDate"><div class="review-week-date">'+
    '<h4 id="reviewWeekDate">'+dateLabel(selected)+'</h4>'+(rows.length?'<span>'+done+' / '+rows.length+' 완료</span>':'')+
      (selected===td?'':'<button type="button" class="link" data-a="selectReviewDay" data-date="'+td+'">오늘로</button>')+'</div>'+
    (rows.length?rows.map(reviewRow).join(''):'<div class="empty">이날 예정된 복습이 없어요.</div>')+'</section>'+
    (S.reviews.length?'<button type="button" class="link review-list-link" data-a="openReviews" aria-haspopup="dialog">'+icon('layers')+'등록한 복습</button>':'');
}
function noticeEntry(){
  var latest=management.notices[0];
  if(!latest)return '';
  return '<button type="button" class="member-notice" data-a="openNotices" aria-haspopup="dialog">'+
    '<span class="section-mark">'+icon('bell')+'</span><span><small>공지사항</small><strong>'+esc(latest.title)+'</strong></span>'+icon('right')+'</button>';
}
function noticeContents(notice){
  return (notice.body?'<p>'+esc(notice.body)+'</p>':'')+(notice.hasPhotos?
    '<div class="notice-gallery" data-notice-gallery="'+esc(notice.id)+'" data-title="'+esc(notice.title)+'" role="group" aria-label="첨부 사진" aria-busy="true"><span class="sm">사진 불러오는 중</span></div>':'');
}
function fillNoticeGallery(gallery){
  var user=fb.user;
  plannerCall('plannerMember',{action:'noticePhotos',id:gallery.dataset.noticeGallery}).then(function(photos){
    if(!gallery.isConnected||user!==fb.user)return;
    gallery.innerHTML=photos.map(function(photo,index){
      return '<img loading="lazy" decoding="async" src="data:image/jpeg;base64,'+esc(photo.jpeg)+'" alt="'+esc(gallery.dataset.title)+' 첨부 사진 '+(index+1)+'">';
    }).join('');
    gallery.hidden=!photos.length;
  }).catch(function(){
    if(gallery.isConnected&&user===fb.user)gallery.innerHTML='<span class="sm">첨부 사진을 불러오지 못했어요.</span>';
  }).then(function(){gallery.setAttribute('aria-busy','false');});
}
function watchNoticeGalleries(lazy){
  var galleries=$('#modal').querySelectorAll('[data-notice-gallery]');
  if(!galleries.length)return;
  if(!lazy||!window.IntersectionObserver){Array.prototype.forEach.call(galleries,fillNoticeGallery);return;}
  noticePhotoObserver=new IntersectionObserver(function(entries,observer){
    entries.forEach(function(entry){
      if(entry.isIntersecting){observer.unobserve(entry.target);fillNoticeGallery(entry.target);}
    });
  },{root:$('#modal .sheet'),rootMargin:'72px'});
  Array.prototype.forEach.call(galleries,function(gallery){noticePhotoObserver.observe(gallery);});
}
function showOpeningNotice(){
  if(!management.noticeOpening||!management.noticeReady||!fb.user||fb.loading||fb.deleting||fb.withdrawing||needsProfile()||
     document.hidden||adminRoute()||!$('#modal').hidden||dayDate)return;
  management.noticeOpening=false;
  var notice=management.notices.find(function(item){return item.showOnOpen;});
  if(!notice)return;
  var heading='<span class="section-mark">'+icon('bell')+'</span><span class="notice-popup-title">'+esc(notice.title)+'</span>';
  var actions='<div class="sheet-foot notice-popup-actions"><button type="button" class="btn" data-a="snoozeNotice" data-id="'+esc(notice.id)+'">24시간 보지 않기</button>'+
    '<button type="button" class="btn primary" data-a="closeSheet">닫기</button></div>';
  openSheet(heading,'<div class="notice-popup-content">'+noticeContents(notice)+'</div>'+actions,null,null,null,{noticePopup:true,pointer:true,trigger:$('.member-notice')});
  watchNoticeGalleries(false);
}
function viewToday(){
  var date=ui.date,td=today(),t=tasksFor(date);
  var study=ui.todayScope==='study';
  var start=firstDateOfWeek(date),wk='';
  for(var i=0;i<7;i++){
    var d=addDays(start,i),day=parseYmd(d),rr=taskRate(tasksFor(d),ui.todayScope);
    var weekday=day.getDay(),weekend=weekday===0?' sun':weekday===6?' sat':'';
    wk+='<button class="day'+weekend+(d===date?' sel':'')+(d===td?' today':'')+'" data-a="date" data-d="'+d+'" aria-label="'+dateLabel(d)+'" aria-pressed="'+(d===date)+'">'+WD[weekday]+'<b>'+day.getDate()+'</b><i class="'+(rr.total?(rr.r>=1?'full':(rr.done?'some':'')):'')+'"></i></button>';
  }
  var scopes=[{id:'study',name:'공부',mark:'subjects'},{id:'life',name:'생활',mark:'task'}].map(function(scope){
    var active=ui.todayScope===scope.id;
    return '<button class="scope-option" data-a="todayScope" data-id="'+scope.id+'" aria-pressed="'+active+'">'+icon(scope.mark)+scope.name+'</button>';
  }).join('');
  var lists=study?section('공부 계획',t.plans,'이날의 공부 계획이 없어요.','subjects')+reviewSection(reviewRowsFor(date,date)):
    section('생활 계획',t.todos,'이날의 생활 계획이 없어요.','task')+
    section('루틴',t.routines,'이날의 루틴이 없어요.','repeat');
  return '<div class="head today-head"><div><div class="sm">'+(date===td?'오늘':parseYmd(date).getFullYear()+'년')+'</div><h1 class="tab-title">'+dateLabel(date)+'</h1></div>'+
      (date!==td?'<button class="link" data-a="goToday">오늘로</button>':'')+'<button type="button" class="btn primary new-item" data-a="add" aria-haspopup="dialog">'+icon('plus')+'일정 추가</button></div>'+
    noticeEntry()+
    '<div class="day-overview"><div class="week"><button class="nav" data-a="weekShift" data-n="-7" aria-label="이전 주">'+icon('left')+'</button>'+wk+'<button class="nav" data-a="weekShift" data-n="7" aria-label="다음 주">'+icon('right')+'</button></div>'+
    '<div class="scope-control" role="group" aria-label="오늘 보기">'+scopes+'</div></div>'+
    '<div class="checklists'+(study?'':' life-lists')+'">'+lists+'</div>';
}
function calendarWeek(days,entries,month,td){
  var first=days[0],last=days[6],lanes=[],bands=[],todoDates={};
  var counts=days.map(function(){return {plan:0,todo:0,hidden:0};});
  var weekEntries=entries.filter(function(entry){return entry.date<=last&&entry.end>=first;});
  weekEntries.forEach(function(entry){
    if(entry.kind==='todo')days.forEach(function(date){if(entry.date<=date&&date<=entry.end)todoDates[date]=true;});
  });
  weekEntries.forEach(function(entry){
    var startIndex=Math.max(0,diffDays(entry.date,first)),endIndex=Math.min(6,diffDays(entry.end,first));
    var dates=days.slice(startIndex,endIndex+1);
    // Keep one lane available for life plans when study ranges overlap their dates.
    var limit=entry.kind==='plan'&&dates.some(function(date){return todoDates[date];})?2:3;
    var lane=0;
    while(lane<limit&&lanes[lane]&&dates.some(function(date){return lanes[lane][date];}))lane++;
    var fits=lane<limit;
    for(var i=startIndex;i<=endIndex;i++){
      counts[i][entry.kind]++;
      if(!fits)counts[i].hidden++;
    }
    if(!fits)return;
    if(!lanes[lane])lanes[lane]={};
    dates.forEach(function(date){lanes[lane][date]=true;});
    var color=blockColor(entry.color)||BLOCK_COLORS.blue;
    bands.push('<span class="plan-band'+(entry.done?' done':'')+'" data-kind="'+entry.kind+'" style="--band-fill:'+color.fill+';--band-accent:'+color.swatch+';--band-start:'+(startIndex+1)+';--band-end:'+(endIndex+2)+';--band-lane:'+(lane+1)+'">'+esc(entry.name)+'</span>');
  });
  var buttons=days.map(function(date,i){
    var d=parseYmd(date),selected=date===ui.planDate;
    var classes='plan-day'+(date.slice(0,7)!==month?' outside':'');
    var count=counts[i],label=d.getFullYear()+'년 '+dateLabel(date);
    if(count.plan)label+=', 공부 계획 '+count.plan+'개';
    if(count.todo)label+=', 생활 계획 '+count.todo+'개';
    return '<button class="'+classes+'" data-a="planDay" data-date="'+date+'" data-weekday="'+d.getDay()+'" aria-label="'+label+'" aria-haspopup="dialog" aria-pressed="'+selected+'"'+(date===td?' aria-current="date"':'')+'><span class="plan-day-number">'+d.getDate()+'</span>'+(count.hidden?'<span class="plan-overflow" aria-hidden="true">+'+count.hidden+'</span>':'')+'</button>';
  }).join('');
  return '<div class="plan-week" style="--plan-lanes:'+lanes.length+'">'+buttons+(bands.length?'<div class="plan-bands" aria-hidden="true">'+bands.join('')+'</div>':'')+'</div>';
}
function calendarEntries(first,last){
  var entries=[];
  if(S.calendarView!=='life')allPlans().forEach(function(plan){
    var end=planEnd(plan);
    if(plan.date>last||end<first)return;
    var subject=planSubject(plan);
    if(subject)entries.push({date:plan.date,end:end,name:subject.name,color:subject.color,done:plan.done,kind:'plan'});
  });
  if(S.calendarView!=='study')allItems().forEach(function(item){
    if(item.type!=='todo'||!item.date)return;
    var end=planEnd(item);
    if(item.date>last||end<first)return;
    entries.push({date:item.date,end:end,name:item.title,color:item.color,done:isDone(item,item.date),kind:'todo'});
  });
  var order={plan:0,todo:1};
  return entries.sort(function(a,b){return order[a.kind]-order[b.kind]||a.date.localeCompare(b.date)||b.end.localeCompare(a.end);});
}
function calendarPicker(){
  var selected=byId(CALENDAR_VIEWS,S.calendarView);
  if(ui.planTransfer)return '<h1 class="tab-title">'+selected.title+'</h1>';
  return '<div class="calendar-picker"><h1 class="tab-title"><button type="button" id="calendarViewButton" data-a="toggleCalendarPicker" aria-controls="calendarViewOptions" aria-expanded="false">'+selected.title+icon('down')+'</button></h1>'+
    '<div class="calendar-options" id="calendarViewOptions" role="group" aria-label="캘린더 보기" hidden>'+CALENDAR_VIEWS.map(function(view){
      var active=view===selected;
      return '<button type="button" data-a="selectCalendarView" data-id="'+view.id+'" aria-pressed="'+active+'"><span class="section-mark">'+icon(view.mark)+'</span><span>'+view.title+'</span>'+(active?icon('check'):'')+'</button>';
    }).join('')+'</div></div>';
}
function viewCalendarMonth(){
  var span=monthSpan(ui.planDate),td=today(),month=span.first.slice(0,7),d=parseYmd(span.first);
  var cursor=span.from,gridEnd=span.to;
  var entries=calendarEntries(cursor,gridEnd);
  var headings=weekdays().map(function(i){return '<span data-weekday="'+i+'">'+WD[i]+'</span>';}).join('');
  var weeks='';
  while(cursor<=gridEnd){
    var days=[];
    for(var i=0;i<7;i++){days.push(cursor);cursor=addDays(cursor,1);}
    weeks+=calendarWeek(days,entries,month,td);
  }
  return '<section class="plan-calendar" aria-label="'+byId(CALENDAR_VIEWS,S.calendarView).title+' 월간 보기"'+(ui.planTransfer?' aria-describedby="planTransferHint"':'')+'>'+
      '<div class="plan-toolbar"><div class="plan-prev"><button data-a="planMonthShift" data-n="-1" aria-label="이전 달">'+icon('left')+'</button>'+
        calendarTodayButton(ui.planDate)+'</div>'+
        '<h2 aria-live="polite">'+d.getFullYear()+'년 '+(d.getMonth()+1)+'월</h2>'+
        '<div class="plan-next">'+(ui.planTransfer?'':'<button type="button" class="plan-add" data-a="calendarAdd" aria-label="일정 추가" title="일정 추가" aria-haspopup="dialog">'+icon('plus')+'</button>')+
        '<button data-a="planMonthShift" data-n="1" aria-label="다음 달">'+icon('right')+'</button></div></div>'+
      '<div class="plan-month"><div class="plan-weekdays" aria-hidden="true">'+headings+'</div>'+
        '<div class="plan-month-viewport"><div class="plan-month-grid">'+weeks+'</div></div></div></section>';
}
function calendarTodayButton(date){
  return date===today()?'':'<button type="button" class="plan-today" data-a="planToday" aria-label="오늘로 이동">오늘</button>';
}
function validStudyTimer(timer){
  return timer&&Number.isSafeInteger(timer.elapsed)&&timer.elapsed>=0&&
    (timer.runningSince===null||Number.isSafeInteger(timer.runningSince)&&timer.runningSince>=0);
}
function elapsedStudyTime(timer,now){
  if(!timer)return 0;
  return timer.elapsed+(timer.runningSince===null?0:Math.max(now-timer.runningSince,0));
}
function studyTimeOn(date){
  var elapsed=S.studyTime.days[date];
  return Number.isSafeInteger(elapsed)&&elapsed>0?elapsed:0;
}
function recordStudyInterval(from,to){
  while(from<to){
    var day=new Date(from),date=ymd(day);
    var until=Math.min(day.setHours(24,0,0,0),to);
    S.studyTime.days[date]=studyTimeOn(date)+(until-from);
    from=until;
  }
}
function studyClockText(ms){
  var seconds=Math.floor(ms/1000);
  return pad(Math.floor(seconds/3600))+':'+pad(Math.floor(seconds%3600/60))+':'+pad(seconds%60);
}
function studyDuration(ms,compact){
  var minutes=Math.floor(ms/60000),hours=Math.floor(minutes/60),remainder=minutes%60;
  if(!minutes)return ms?(compact?'&lt;1분':'1분 미만'):'0분';
  if(!hours)return minutes+'분';
  return hours+'시간'+(remainder?(compact?'<wbr>':' ')+remainder+'분':'');
}
function studyTimerCard(){
  var timer=S.studyTime.timer,running=timer&&timer.runningSince!==null;
  return '<section class="study-timer-card" aria-label="공부 타이머"><div class="study-timer-copy"><span>공부 타이머</span>'+
    '<strong id="studyClock" role="timer" aria-label="경과 시간">'+studyClockText(elapsedStudyTime(timer,Date.now()))+'</strong></div>'+
    '<div class="study-timer-controls"><button type="button" class="btn primary" data-a="studyTimerToggle">'+
    (timer?(running?'일시정지':'계속'):'시작')+'</button>'+
    (timer?'<button type="button" class="btn" data-a="studyTimerStop">종료</button>':'')+'</div></section>';
}
function viewStudyTimeMonth(){
  var span=monthSpan(ui.studyDate),td=today(),d=parseYmd(span.first),total=0,cells='';
  var headings=weekdays().map(function(i){return '<span data-weekday="'+i+'">'+WD[i]+'</span>';}).join('');
  for(var date=span.from;date<=span.to;date=addDays(date,1)){
    var day=parseYmd(date),inMonth=date>=span.first&&date<=span.last,ms=inMonth?studyTimeOn(date):0;
    if(!inMonth){cells+='<span aria-hidden="true"></span>';continue;}
    total+=ms;
    cells+='<button type="button" class="study-calendar-day" data-a="studyDay" data-date="'+date+'" data-weekday="'+day.getDay()+'"'+
      ' aria-label="'+dateLabel(date)+(ms?', '+studyDuration(ms,false):'')+'" aria-haspopup="dialog" aria-pressed="'+(date===ui.studyDate)+'"'+
      (date===td?' aria-current="date"':'')+'><span>'+day.getDate()+'</span>'+
      (ms?'<small>'+studyDuration(ms,true)+'</small>':'')+'</button>';
  }
  return '<div class="head calendar-head study-time-head"><button type="button" class="calendar-icon" data-a="backFromStudyTime" aria-label="캘린더로 돌아가기">'+icon('left')+'</button>'+
    '<h1 id="studyTimeTitle" class="tab-title" tabindex="-1">공부 시간</h1></div>'+studyTimerCard()+'<section class="plan-calendar study-calendar" aria-label="월간 공부 시간">'+
    '<div class="plan-toolbar"><div class="plan-prev"><button type="button" data-a="planMonthShift" data-n="-1" aria-label="이전 달">'+icon('left')+'</button>'+calendarTodayButton(ui.studyDate)+'</div>'+
    '<h2 aria-live="polite">'+d.getFullYear()+'년 '+(d.getMonth()+1)+'월</h2>'+
    '<div class="plan-next"><button type="button" data-a="planMonthShift" data-n="1" aria-label="다음 달">'+icon('right')+'</button></div></div>'+
    '<div class="plan-month"><div class="plan-weekdays" aria-hidden="true">'+headings+'</div>'+
    '<div class="plan-month-viewport"><div class="plan-month-grid study-calendar-days">'+cells+'</div></div></div>'+
    '<div class="study-month-total"><span>이달 공부 시간</span><strong>'+studyDuration(total,false)+'</strong></div></section>';
}
function viewPlanCalendar(){
  var manage=S.calendarView==='life'?'':'<button type="button" class="btn new-item" data-a="manageStudies">'+icon('layers')+'과목 관리</button>';
  var tools=ui.planTransfer?'':'<div class="calendar-head-actions">'+manage+
    '<button type="button" class="calendar-icon" data-a="openStudyTime" aria-label="공부 시간 열기" title="공부 시간">'+icon('stopwatch')+'</button></div>';
  return '<div class="head plan-head calendar-head">'+calendarPicker()+tools+'</div>'+
    (ui.planTransfer?planTransferPrompt():'')+viewCalendarMonth()+
    (ui.planTransfer?'':'<button type="button" class="card calendar-reviews" data-a="openReviewWeek" data-date="'+ui.planDate+'" aria-haspopup="dialog">'+
      '<span class="section-mark">'+icon('repeat')+'</span><strong>복습 모아보기</strong>'+icon('right')+'</button>');
}
function planTransferPrompt(){
  var request=ui.planTransfer,plan=scheduleById('plan',request.id),subject=plan&&planSubject(plan);
  var copy=request.mode==='copy',title=copy?'계획 복제':'날짜 옮기기';
  var message=subject?subject.name+' · '+planLabel(plan):'이 계획을 찾을 수 없어요.';
  var days=plan?diffDays(planEnd(plan),plan.date)+1:1;
  var hint=days>1?'새 시작일을 선택하세요. '+days+'일 일정이에요.':'달력에서 날짜를 선택하세요.';
  return '<section class="plan-transfer" aria-labelledby="planTransferTitle">'+
    '<span class="section-mark">'+icon(copy?'copy':'move')+'</span><div class="plan-transfer-copy">'+
    '<h2 id="planTransferTitle" tabindex="-1" aria-describedby="planTransferHint">'+title+'</h2><p>'+esc(message)+'</p><p id="planTransferHint">'+hint+'</p></div>'+
    '<button class="link" data-a="cancelPlanTransfer">취소</button></section>';
}
function switchPlanDate(date,pointer){
  var field=ui.studyDate?'studyDate':'planDate',current=ui[field];
  var before=$('.plan-month-viewport'),direction=date>current?1:-1;
  var shift=pointer&&before&&monthStart(date)!==monthStart(current)&&!prefersReducedMotion()&&before.animate;
  var oldHeight,oldGrid,transform,opacity;
  if(shift){
    var live=before.querySelector('.plan-month-grid'),style=window.getComputedStyle(live);
    oldHeight=before.getBoundingClientRect().height;
    transform=style.transform;opacity=style.opacity;
    oldGrid=live.cloneNode(true);oldGrid.classList.remove('plan-month-grid');oldGrid.classList.add('plan-month-outgoing');
    oldGrid.setAttribute('aria-hidden','true');oldGrid.setAttribute('inert','');
    Array.prototype.forEach.call(oldGrid.querySelectorAll('button'),function(button){
      button.removeAttribute('data-a');button.removeAttribute('data-date');button.tabIndex=-1;
    });
  }
  ui[field]=date;render();
  if(!oldGrid)return;
  var viewport=$('.plan-month-viewport');if(!viewport)return;
  var grid=viewport.querySelector('.plan-month-grid');
  var distance=Math.round(Math.min(26,viewport.clientWidth*.065))*direction;
  var height=grid.offsetHeight;
  viewport.classList.add('plan-month-moving');viewport.appendChild(oldGrid);
  animateUi(oldGrid,[{transform:transform,opacity:opacity},{transform:'translateX('+(-distance)+'px)',opacity:0}],175,{fill:'forwards'});
  if(Math.abs(height-oldHeight)>1){
    animateUi(viewport,[{height:oldHeight+'px'},{height:height+'px'}],235);
  }
  var motion=animateUi(grid,[{transform:'translateX('+distance+'px)',opacity:.57},{transform:'translateX(0)',opacity:1}],235);
  motion.onfinish=function(){oldGrid.remove();viewport.classList.remove('plan-month-moving');};
}
function viewSubjects(){
  if(ui.studyDate)return viewStudyTimeMonth();
  if(ui.subjectId&&subj(ui.subjectId))return viewSubjectDetail(subj(ui.subjectId));
  ui.subjectId=null;
  if(!ui.studyManage)return viewPlanCalendar();
  var h='<button class="link" data-a="backPlanCalendar">'+icon('left')+'캘린더</button>'+
    '<div class="head plan-head"><h1 class="tab-title">과목 관리</h1><button class="btn primary new-item" data-a="addCategory">'+icon('plus')+'카테고리 추가</button></div>';
  studyCategories().forEach(function(c){
    var categoryId=esc(c.id);
    h+='<section class="subject-group"><div class="group-head"><span class="section-mark">'+icon('subjects')+'</span><h2>'+esc(c.name)+'</h2>'+
      (editableStudy(c)?'<button class="link" data-a="editCategory" data-id="'+categoryId+'" aria-label="'+esc(c.name)+' 수정">수정</button>':'')+
      '<button class="link tint" data-a="addSubject" data-category="'+categoryId+'">'+icon('plus')+'과목</button></div>';
    var list=subjectsIn(c.id);
    if(!list.length)h+='<div class="empty">과목을 추가하고 날짜별 계획을 세워 보세요.</div>';
    h+='<div class="subject-list">';
    list.forEach(function(s,i){
      var p=subjProgress(s),pct=Math.round(p.r*100)+'%';
      h+='<div '+blockAttrs('subject-tile',s.color)+' data-subject-id="'+esc(s.id)+'">'+
        (list.length>1?'<button class="subject-handle" data-a="sortSubject" data-id="'+esc(s.id)+'" aria-label="'+esc(s.name)+' 순서 변경, '+(i+1)+'번째" aria-haspopup="dialog">'+icon('grip')+'</button>':'')+
        '<button class="subj" data-a="openSubject" data-id="'+esc(s.id)+'"><span class="t"><span>'+esc(s.name)+'</span>'+
        (p.r===null?'':'<small>'+p.label+' '+pct+'</small>')+'</span>'+
        (p.r===null?'':'<div class="bar"><i style="width:'+pct+'"></i></div>')+
        '<div class="m">'+esc(p.text)+(p.late?' · 지난 미완료 '+p.late+'개':'')+'</div></button></div>';
    });
    h+='</div></section>';
  });
  return h;
}
function viewSubjectDetail(s){
  var p=subjProgress(s),c=cat(s.categoryId);
  var pct=Math.round(p.r*100)+'%';
  var ps=allPlans().filter(function(x){return x.subjectId===s.id;}).sort(function(a,b){return a.date<b.date?-1:(a.date>b.date?1:0);});
  var todo=ps.filter(function(x){return !x.done;}),done=ps.filter(function(x){return x.done;}).reverse();
  var mk=function(x){return rowHtml({kind:'plan',ref:x,done:!!x.done,cat:s.categoryId},{showDate:true});};
  return '<div class="head"><button class="link" data-a="backSubjects">'+icon('left')+' 과목 목록</button>'+
    (editableStudy(s)?'<button class="link" data-a="editSubject" data-id="'+esc(s.id)+'">수정</button>':'<span class="sm">관리자만 수정·삭제</span>')+'</div>'+
    '<div class="head detail-head"><div><div class="sm">'+esc(c.name)+'</div><h1>'+esc(s.name)+'</h1></div></div>'+
    '<div class="card"><div class="cap">'+p.label+'</div>'+
      (p.r===null?'':'<div class="big">'+pct+'</div><div class="bar"><i style="width:'+pct+'"></i></div>')+
      '<div class="cap" style="margin-top:8px">'+p.text+'</div></div>'+
    '<div class="sheet-foot detail-actions"><button class="btn primary" data-a="addPlan" data-subject="'+esc(s.id)+'">'+icon('plus')+'공부 계획 추가</button></div>'+
    panel('남은 계획 ('+todo.length+')',todo.length?todo.map(mk).join(''):'<div class="empty">남은 계획이 없습니다.</div>')+
    panel('완료 ('+done.length+')',done.length?done.map(mk).join(''):'<div class="empty">아직 완료한 계획이 없습니다.</div>');
}
function panel(title,content,action){
  return '<section class="panel"><h2>'+title+(action||'')+'</h2>'+content+'</section>';
}
function timetableTimeRange(start,end){
  var time=/^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/;
  return typeof start==='string'&&typeof end==='string'&&time.test(start)&&time.test(end)&&start<end;
}
function timetableMinutes(time){return Number(time.slice(0,2))*60+Number(time.slice(3));}
function timetableClock(minutes){return pad(Math.floor(minutes/60))+':'+pad(minutes%60);}
function timetableTimeLabel(time){
  if(!time)return '시간 선택';
  var hour=Number(time.slice(0,2));
  return (hour<12?'오전 ':'오후 ')+(hour%12||12)+time.slice(2);
}
function timetableTimeField(label,name,time){
  return '<label class="fld"><span>'+label+'</span><span class="picker"><input type="time" name="'+name+'" value="'+esc(time)+'" required>'+
    '<span class="timetable-time-value" aria-hidden="true">'+timetableTimeLabel(time)+'</span></span></label>';
}
function viewTimetable(currentDay){
  var first=8,last=19;
  var slots=WD.map(function(){return [];});
  S.timetable.forEach(function(entry){
    slots[entry.day].push(entry);
    first=Math.min(first,Math.floor(timetableMinutes(entry.start)/60));
    last=Math.max(last,Math.ceil(timetableMinutes(entry.end)/60));
  });
  var days=weekdays().filter(function(day){return day>0&&day<6||slots[day].length>0;});
  var headers=days.map(function(day){
    return '<span class="timetable-weekday" data-day="'+day+'"'+(day===currentDay?' aria-current="date"':'')+'><b>'+WD[day]+'</b></span>';
  }).join('');
  var times='';
  for(var hour=first;hour<last;hour++){
    times+='<span style="--hour-index:'+(hour-first)+'">'+timetableClock(hour*60)+'</span>';
  }
  var tracks=days.map(function(day){
    var blocks=slots[day].sort(function(a,b){return a.start.localeCompare(b.start);}).map(function(entry){
      var start=timetableMinutes(entry.start),duration=timetableMinutes(entry.end)-start;
      var color=blockColor(entry.color)||BLOCK_COLORS.blue;
      return '<button type="button" class="timetable-block" data-a="timetableEdit" data-id="'+esc(entry.id)+'" aria-haspopup="dialog"'+
        ' aria-label="'+esc(WD[day]+'요일 '+entry.title+' '+entry.start+'~'+entry.end+' 수정')+'"'+
        ' style="--slot-start:'+((start-first*60)/60)+';--slot-length:'+(duration/60)+';--slot-fill:'+color.fill+'">'+
        '<strong>'+esc(entry.title)+'</strong></button>';
    }).join('');
    return '<div class="timetable-track'+(day===currentDay?' current':'')+'">'+blocks+'</div>';
  }).join('');
  return '<section class="timetable" aria-labelledby="timetable-title">'+
    '<div class="timetable-grid" style="--week-columns:'+days.length+';--hour-count:'+(last-first)+'">'+
    '<span aria-hidden="true"></span>'+headers+'<div class="timetable-axis" aria-hidden="true">'+times+'</div>'+tracks+'</div></section>';
}
function timetableForm(entry,pointer,trigger){
  var series=entry.seriesId||entry.id;
  function inSeries(slot){return series&&(slot.seriesId||slot.id)===series;}
  var selectedDays=entry.id?S.timetable.filter(inSeries).map(function(slot){return slot.day;}):[entry.day];
  var days=weekdays().map(function(day){
    return '<label class="daychk"><input type="checkbox" name="days" value="'+day+'" aria-label="'+WD[day]+'요일"'+(selectedDays.indexOf(day)>=0?' checked':'')+'><span>'+WD[day]+'</span></label>';
  }).join('');
  var body='<label class="fld"><span>제목</span><input name="title" type="text" maxlength="80" placeholder="예: 인강 듣기" value="'+esc(entry.title)+'" required></label>'+
    '<fieldset class="fld timetable-days"><legend>요일</legend><div class="days">'+days+'</div></fieldset>'+
    '<div class="timetable-times">'+timetableTimeField('시작 시간','start',entry.start)+
    '<span aria-hidden="true">–</span>'+timetableTimeField('종료 시간','end',entry.end)+'</div>'+
    blockColorField(entry.color,true);
  var form=openSheet(entry.id?'시간표 수정':'시간표 추가',body,function(fd){
    var title=fd.get('title').trim(),days=fd.getAll('days').map(Number),start=fd.get('start'),end=fd.get('end');
    if(!title||title.length>80)return formError('제목을 1~80자로 입력해 주세요.');
    if(!days.length||days.some(function(day){return !Number.isInteger(day)||day<0||day>6;}))return formError('요일을 선택해 주세요.');
    if(!timetableTimeRange(start,end))return formError('종료 시간은 시작 시간보다 늦어야 해요.');
    var conflict=S.timetable.find(function(slot){return !inSeries(slot)&&days.indexOf(slot.day)>=0&&start<slot.end&&end>slot.start;});
    if(conflict)return formError(WD[conflict.day]+'요일에 겹치는 시간이 있어요.');
    var previous=S.timetable.filter(inSeries);
    if(entry.id&&!previous.length)return formError('시간표가 변경됐어요. 다시 열어 주세요.');
    var seriesId=series||uid(),color=fd.get('blockColor');
    var updated=days.map(function(day){
      var prior=previous.find(function(slot){return slot.day===day;});
      var slot={id:prior?prior.id:uid(),seriesId:seriesId,title:title,day:day,start:start,end:end};
      setBlockColor(slot,color);
      return slot;
    });
    S.timetable=S.timetable.filter(function(slot){return !inSeries(slot);}).concat(updated);
  },entry.id?function(){
    S.timetable=S.timetable.filter(function(slot){return !inSeries(slot);});
  }:null,null,{pointer:pointer,trigger:trigger,viewportSheet:true,
    removePrompt:selectedDays.length>1?'선택된 모든 요일에서 이 시간표를 삭제할까요?':'이 시간표를 삭제할까요?'});
  function updateTimeValue(event){
    if(!event.target.matches('.timetable-times input[type="time"]'))return;
    event.target.nextElementSibling.textContent=timetableTimeLabel(event.target.value);
  }
  form.addEventListener('input',updateTimeValue);
  form.addEventListener('change',updateTimeValue);
}
function viewTimetableTab(){
  return '<div class="head"><h1 class="tab-title" id="timetable-title">시간표</h1>'+
    '<button type="button" class="link tint timetable-add" data-a="timetableAdd" aria-haspopup="dialog">'+icon('plus')+'시간표 추가</button></div>'+
    viewTimetable(new Date().getDay());
}
function brandMark(logo,size){
  return '<img src="icons/'+logo+'" width="'+size+'" height="'+size+'" alt="">';
}
function accountCard(user){
  var provider=socialProvider(user),name=socialName(user);
  var kind=provider==='google.com'?'google':provider?'kakao':'account';
  var badge=kind==='google'?brandMark('google-g.png',23):kind==='kakao'?brandMark('kakao-mark.svg',23):icon('profile');
  return '<section class="settings-account" aria-label="계정">'+
    '<div class="account-identity"><span class="account-brand '+kind+'">'+badge+'</span><div class="account-identity-text">'+
    '<span class="account-provider">'+esc(name)+(provider?' 계정':'')+'</span>'+
    (user.email?'<strong class="account-email">'+esc(user.email)+'</strong>':'')+'</div></div>'+
    '<div class="account-profile"><button class="hrow" data-a="editNickname"><span>닉네임</span><span class="r">'+(S.nickname?esc(S.nickname):'등록')+'</span>'+icon('right')+'</button>'+
    phoneRow()+'</div></section>';
}
function weekStartSettings(){
  return '<label class="panel settings-link"><span class="section-mark">'+icon('calendar')+'</span><span class="settings-label">한 주의 시작</span>'+
    '<span class="settings-choice"><select data-c="weekStart"><option value="0">일요일</option><option value="1"'+(firstWeekday()?' selected':'')+
    '>월요일</option></select>'+icon('down')+'</span></label>';
}
function blockPaletteSettings(){
  var swatches=S.blockPalette.slice(0,3).map(function(entry){
    var color=blockColor(entry.value);
    return color?'<i class="color-swatch" style="--swatch:'+color.swatch+'"></i>':'';
  }).join('');
  return '<button type="button" class="panel settings-link palette-settings-entry" data-a="openPalette" aria-haspopup="dialog" aria-label="블록 색상 관리">'+
    '<span class="section-mark">'+icon('palette')+'</span><span class="settings-label">블록 색상</span>'+
    '<span class="palette-settings-preview" aria-hidden="true">'+swatches+'</span>'+icon('right')+'</button>';
}
function alertSettings(){
  var enabled=alertReception.enabled;
  var control='<button type="button" class="panel settings-link alert-switch" data-a="toggleAlertReception" role="switch" aria-checked="'+enabled+'"'+
    (alertReception.busy?' disabled aria-busy="true"':'')+'><span class="section-mark">'+icon('bell')+'</span><span class="settings-label">일정 알림 받기</span>'+
    '<span class="alert-switch-state" aria-hidden="true"><b>'+(alertReception.busy?'저장 중':enabled?'ON':'OFF')+'</b><i></i></span></button>';
  return control+(!alimtalkPhone.available&&pushKey()?'<div class="panel settings-device">'+pushSettings()+'</div>':'');
}
function viewSettings(){
  var admin=management.operator&&!memberView?'<a class="panel settings-link settings-admin" href="/admin"><span class="section-mark">'+icon('layers')+
    '</span><span class="settings-label">관리자 패널</span>'+icon('right')+'</a>':'';
  return '<div class="settings-page"><div class="head"><h1 class="tab-title">설정</h1></div>'+
    (memberView?'':accountCard(fb.user))+'<div class="settings-list">'+
    (memberView?'':alertSettings())+weekStartSettings()+blockPaletteSettings()+'</div>'+
    (memberView?'':'<div class="settings-footer">'+
      '<div class="settings-actions" role="group" aria-label="계정 관리">'+
      '<button data-a="logout">'+icon('logout')+'로그아웃</button>'+
      '<button class="withdraw-link" data-a="askWithdrawal">'+icon('trash')+'회원 탈퇴</button></div>'+admin+'</div>')+'</div>';
}
function phoneRow(){
  var editable=alimtalkPhone.available||canResetPhone();
  var number=alimtalkPhone.displayNumber||alimtalkPhone.number;
  var value=number?'<span class="phone-number">'+esc(number)+'</span><span class="phone-verified">'+icon('check')+
    '<span class="visually-hidden">인증 완료</span></span>':editable?'번호 인증':alimtalkPhone.loading?'확인 중…':'인증 준비 중';
  var content='<span>휴대폰</span><span class="r phone-value">'+value+'</span>';
  return editable?'<button type="button" class="hrow phone-row" data-a="editPhone">'+content+icon('right')+'</button>':
    '<div class="hrow phone-row">'+content+'</div>';
}
function viewLogin(){
  var kakao=kakaoProvider();
  var actions=fb.ready?
    '<div class="social-actions">'+
    '<button class="google-login" data-a="login" data-provider="google">'+brandMark('google-g.png',18)+'<span>Google로 계속하기</span></button>'+
    (kakao?'<button class="kakao-login" data-a="login" data-provider="kakao">'+brandMark('kakao-mark.svg',14)+'<span>카카오로 계속하기</span></button>':'')+'</div>':
    '<p>로그인 서비스에 연결할 수 없어요.</p><button class="btn block" data-a="retryAuth">다시 연결</button>';
  return '<section class="welcome" aria-labelledby="welcome-title">'+
    '<div class="welcome-intro"><img class="welcome-logo" src="icons/icon-192.png" width="56" height="56" alt="">'+
    '<h1 id="welcome-title">하루 <span lang="en">(Haru)</span></h1>'+
    '<p>공부 계획과 생활 루틴을 챙기는 플래너</p></div>'+
    '<div class="welcome-preview" aria-hidden="true"><div class="preview-sheet">'+
    '<strong class="preview-title">오늘</strong>'+
    '<div class="preview-week"><span>월</span><span>화</span><span class="preview-selected">수</span><span>목</span><span>금</span><span>토</span><span>일</span></div>'+
    '<div class="preview-item preview-study"><span class="preview-check checked"></span><span>교육학 강의 듣기</span></div>'+
    '<div class="preview-item preview-life"><span class="preview-check"></span><span>저녁 산책</span></div>'+
    '</div></div><div class="welcome-access">'+actions+'</div></section>';
}
function viewProfileGate(){
  var phone=phoneEnrollmentRequired(fb.user);
  var next=phone&&S.nickname?'editPhone':'editNickname';
  return '<div class="login"><h1>가입 정보 등록</h1><p>'+(phone?'닉네임과 카카오톡 휴대폰 인증을 마치면 하루를 시작할 수 있어요.':'닉네임을 등록하면 하루를 시작할 수 있어요.')+'</p>'+
    '<button class="btn primary block" data-a="'+next+'">'+(next==='editPhone'?'휴대폰 인증':'닉네임 등록')+'</button>'+
    '<div class="settings-actions"><button data-a="logout">로그아웃</button><button class="withdraw-link" data-a="askWithdrawal">회원 탈퇴</button></div></div>';
}
var launchScreen=$('#launch-screen');
function showLaunch(app,tabbar){
  if(!launchScreen){
    app.innerHTML='<div class="launch-screen" role="status"><img class="launch-icon" src="icons/icon-192.png" width="96" height="96" alt=""><span class="launch-status">하루를 준비하고 있어요.</span></div>';
    launchScreen=app.firstElementChild;
  }
  if(launchScreen.parentNode!==app){
    app.innerHTML='';app.appendChild(launchScreen);
  }
  app.classList.add('entry-screen');
  tabbar.hidden=true;
}
function render(){
  var app=$('#app'),tb=$('#tabbar'),body=document.body;
  renderStudyMiniTimer(false);
  var profilePending=fb.user&&!memberViewUid&&needsProfile();
  showMemberViewStatus();
  if(fb.checked&&!fb.loading&&fb.user&&!fb.deleting&&!fb.withdrawing&&!profilePending&&ui.tab==='today')body.dataset.todayScope=ui.todayScope;
  else delete body.dataset.todayScope;
  if(!fb.checked||alimtalkPhone.loading){showLaunch(app,tb);return;}
  app.classList.remove('entry-screen');
  if(fb.user&&(fb.withdrawing||fb.deleting)){
    app.innerHTML=fb.withdrawing?'<div class="splash" role="status">회원 탈퇴를 처리하고 있어요.</div>':
      '<div class="login"><h1>회원 탈퇴 마무리</h1><p>본인을 다시 확인하고 탈퇴를 완료해 주세요.</p><button class="btn block danger" data-a="askWithdrawal">탈퇴 마무리</button><button class="btn block" data-a="logout">로그아웃</button></div>';
    tb.hidden=true;return;
  }
  if(fb.loading){
    if(!fb.error){showLaunch(app,tb);return;}
    app.innerHTML='<div class="splash">계정 데이터를 불러올 수 없습니다. 인터넷 연결과 Firebase 설정을 확인하고 다시 열어 주세요.</div>';
    tb.hidden=true;return;
  }
  if(!fb.user||profilePending){
    if(!fb.user)app.classList.add('entry-screen');
    app.innerHTML=fb.user?viewProfileGate():viewLogin();
    tb.hidden=true;return;
  }
  if(memberViewUid&&!memberView){
    app.innerHTML='<div class="login"><h1>회원 화면</h1><p>'+esc(memberViewError||'회원 화면을 열 수 없어요.')+'</p><a class="btn block" href="/admin">관리자 패널로 돌아가기</a></div>';
    tb.hidden=true;return;
  }
  if(adminRoute()&&!memberView){
    tb.hidden=true;
    if(management.operator&&window.HaruAdmin){
      HaruAdmin.mount(app,fb.user.uid,function(payload){return plannerCall('plannerAdmin',payload);},{
        icon:icon,esc:esc,today:today,dateLabel:dateLabel,shortDate:shortDate,parseYmd:parseYmd,addDays:addDays,monthStart:monthStart,bindDateRange:bindDateRange,
        planEnd:planEnd,planLabel:planLabel,repeatLabel:repeatLabel,weekdays:WD,units:Object.assign({},UNITS,LEGACY_UNITS),itemIcons:ITEM_ICONS,colors:BLOCK_COLORS,
        subjectColorField:subjectColorField,bindSubjectPalette:bindSubjectPalette,unitNameField:unitNameField,syncUnitFields:syncUnitFields,
        assignmentNoticeField:assignmentNoticeField,assignmentNoticeMessage:assignmentNoticeMessage,
        calendarUI:{openDay:openDay,closeDay:closeDay,openSheet:openSheet,closeSheet:closeSheet,entryMenu:calendarEntryMenu,dateChip:scheduleDateChip,
          refreshDay:function(date){if(dayPresentation){dayDate=date;renderDay();}},
          openAssignment:function(kind,options){
            var entry=options.entry||null;
            if(kind==='plan')planForm(entry,options);
            else itemForm(kind,entry,Object.assign({},options,{composer:true,remote:true,calendar:true,removePrompt:options.assignment.removePrompt}));
          }}
      });
    }else if(managementEnabled()&&!management.checked)showLaunch(app,tb);
    else app.innerHTML='<div class="login"><h1>관리자 패널</h1><p>'+ (managementEnabled()?'관리자 권한이 필요한 화면이에요.':'관리자 패널을 준비 중이에요.') +'</p><a class="btn block" href="/">하루로 돌아가기</a></div>';
    return;
  }
  tb.hidden=false;
  var v={today:viewToday,subjects:viewSubjects,timetable:viewTimetableTab,settings:viewSettings}[ui.tab]||viewToday;
  app.innerHTML=v();
  Array.prototype.forEach.call(tb.querySelectorAll('button'),function(b,i){
    if(b.dataset.tab===ui.tab){
      b.setAttribute('aria-current','page');
      tb.style.setProperty('--active-tab',i);
    }else b.removeAttribute('aria-current');
  });
  renderStudyMiniTimer(true);
  renderDay();renderReviewWeek($('#reviewWeek'));showOpeningNotice();
}
var screenMotion;
function renderScreen(pointer){
  if(screenMotion)screenMotion.cancel();
  render();
  if(pointer)screenMotion=animateUi($('#app'),[
    {opacity:.91,transform:'translateY(5px)'},{opacity:1,transform:'translateY(0)'}
  ],170);
}
function openStudyTimeScreen(pointer,focus){
  ui.tab='subjects';ui.studyManage=false;ui.subjectId=null;ui.planTransfer=null;ui.studyDate=today();
  window.scrollTo(0,0);renderScreen(pointer);
  $(focus).focus({preventScroll:true});
}
function renderStudyMiniTimer(active){
  var mini=$('#studyMiniTimer'),timer=S.studyTime.timer;
  var show=Boolean(active&&timer&&!$('#studyClock'));
  mini.hidden=!show;
  document.body.classList.toggle('study-mini-visible',show);
  if(show){
    var paused=timer.runningSince===null;
    mini.querySelector('.study-mini-label').textContent=paused?'일시정지':'공부 중';
    mini.setAttribute('aria-label',paused?'일시정지된 공부 타이머 열기':'공부 타이머 열기');
    updateStudyClocks();
  }
}
function updateStudyClocks(){
  var timer=S.studyTime.timer;
  if(!timer)return;
  var clock=$('#studyClock')||$('#studyMiniTimer:not([hidden]) #studyMiniClock');
  if(!clock)return;
  var text=studyClockText(elapsedStudyTime(timer,Date.now()));
  if(clock.textContent!==text)clock.textContent=text;
}
setInterval(updateStudyClocks,1000);
/* ---------- sheets & forms ---------- */
var sheetDel=null,sheetTrigger=null,phoneCheck=null;
var dayDate=null,dayContent='',dayPresentation=null;
function topModal(){
  var sheet=$('#modal'),day=$('#day-modal');
  return !sheet.hidden?sheet:!day.hidden?day:null;
}
function syncModalAccess(){
  var day=$('#day-modal'),sheet=$('#modal'),active=topModal(),dialog=day.querySelector('.day-dialog');
  day.toggleAttribute('inert',!sheet.hidden);
  if(dialog)dialog.setAttribute('aria-modal',String(sheet.hidden));
  ['#app','#tabbar','#studyMiniTimer','#member-view-banner'].forEach(function(selector){
    var region=$(selector);if(region)region.toggleAttribute('inert',!!active);
  });
  document.body.classList.toggle('sheet-open',!!active);
}
function dayGroup(title,rows,mark,date){
  if(!rows.length)return '';
  return '<section class="day-group"><h4>'+icon(mark)+title+'</h4>'+rows.map(function(row){return rowHtml(row,{date:date,menu:true});}).join('')+'</section>';
}
function dayRoutineGroup(rows,date){
  if(!rows.length)return '';
  var buttons=orderedDayRows(rows,'routine',date).map(function(row){
    var title=esc(row.ref.title);
    return '<button type="button" class="day-routine" data-a="toggle" data-kind="routine" data-id="'+esc(row.ref.id)+'" data-date="'+date+'" aria-label="'+title+' 완료" title="'+title+'" aria-pressed="'+row.done+'">'+
      icon(itemIconId(row.ref.routineIcon)||'repeat')+(row.done?'<span class="day-routine-check" aria-hidden="true">'+icon('check')+'</span>':'')+'</button>';
  }).join('');
  return '<section class="day-group"><h4>'+icon('repeat')+'루틴</h4><div class="day-routines">'+buttons+'</div></section>';
}
function renderDay(){
  if(!dayDate)return;
  var title=dateLabel(dayDate),heading=$('#dayTitle'),summary=$('#daySummary');
  if(heading.textContent!==title)heading.textContent=title;
  var content,rate;
  if(dayPresentation){
    var day=dayPresentation.content(dayDate);
    rate=day.rate;content=day.entries;
  }else{
    var tasks=tasksFor(dayDate),showLife=S.calendarView!=='study',showStudy=S.calendarView!=='life';
    $('#day-modal [data-a="quickAddTodo"]').hidden=!showLife;
    $('#day-modal [data-a="addPlan"]').hidden=!showStudy;
    rate=taskRate(tasks,S.calendarView);
    var reviews=showStudy?reviewRowsFor(dayDate,dayDate):[];
    rate.total+=reviews.length;
    rate.done+=reviews.filter(function(row){return row.done;}).length;
    content=(showStudy?dayGroup('공부 계획',orderedDayRows(tasks.plans,'plan',dayDate),'subjects',dayDate):'')+
      (reviews.length?'<section class="day-group"><h4>'+icon('repeat')+'복습</h4>'+reviews.map(reviewRow).join('')+'</section>':'')+
      (showLife?dayGroup('생활 계획',orderedDayRows(tasks.todos,'todo',dayDate),'task',dayDate)+
        dayRoutineGroup(tasks.routines,dayDate):'');
  }
  summary.hidden=!rate.total;
  if(rate.total)summary.textContent=rate.total+'개 중 '+rate.done+'개 완료';
  if(!content)content='<div class="day-empty"><span class="section-mark">'+icon('today')+'</span><p>이날은 일정이 없어요.</p></div>';
  if(content!==dayContent){$('#dayEntries').innerHTML=content;dayContent=content;}
}
function openDay(date,pointer,origin,presentation){
  var m=$('#day-modal'),enter=pointer&&!prefersReducedMotion();
  dayDate=date;dayPresentation=presentation||null;
  var actions=presentation?presentation.actions:
    '<button class="btn primary" data-a="quickAddTodo" aria-haspopup="dialog">'+icon('plus')+'생활 계획 추가</button>'+
    '<button class="btn" data-a="addPlan" aria-haspopup="dialog">'+icon('subjects')+'공부 계획 추가</button>';
  m.innerHTML='<div class="day-scrim" data-a="closeDay"></div><div class="day-stage">'+
    '<section class="day-dialog" role="dialog" aria-labelledby="dayTitle">'+
      '<header class="day-dialog-head"><span class="section-mark">'+icon('today')+'</span><div><h3 id="dayTitle" tabindex="-1"></h3><div id="daySummary" hidden></div></div>'+
        '<button class="x" data-a="closeDay" aria-label="하루 일정 닫기">'+icon('close')+'</button></header>'+
      '<div id="dayEntries" class="day-entries"></div>'+
      '<footer class="day-actions">'+actions+'</footer></section></div>';
  if(presentation)m.querySelector('.day-dialog').addEventListener('click',presentation.onClick);
  m.hidden=false;m.className='';dayContent='';
  syncModalAccess();renderDay();
  if(enter){
    var dialog=m.querySelector('.day-dialog'),bounds=dialog.getBoundingClientRect();
    var x=origin?(origin.left+origin.width/2-bounds.left-bounds.width/2)*.14:0;
    var y=origin?(origin.top+origin.height/2-bounds.top-bounds.height/2)*.16:18;
    dialog.style.setProperty('--day-from-x',Math.round(Math.max(-22,Math.min(22,x)))+'px');
    dialog.style.setProperty('--day-from-y',Math.round(Math.max(-30,Math.min(30,y)))+'px');
    dialog.classList.add('day-enter');m.querySelector('.day-scrim').classList.add('day-scrim-enter');
  }
  $('#dayTitle').focus({preventScroll:true});
}
function closeDay(pointer){
  if(!dayDate)return;
  var m=$('#day-modal'),dialog=m.querySelector('.day-dialog');
  function clear(){
    var restore=dayPresentation&&dayPresentation.restoreFocus;
    dayDate=null;dayContent='';m.hidden=true;m.innerHTML='';m.className='';
    dayPresentation=null;
    syncModalAccess();
    if(restore)restore();else if(ui.planTransfer)focusPlanTransfer();else focusPlanDay();
  }
  if(!pointer||prefersReducedMotion()||!dialog.animate){clear();return;}
  if(m.classList.contains('day-closing'))return;
  m.classList.add('day-closing');
  var scrim=m.querySelector('.day-scrim'),style=window.getComputedStyle(dialog);
  var x=style.getPropertyValue('--day-from-x')||'0px',y=style.getPropertyValue('--day-from-y')||'18px';
  var exit=animateUi(dialog,[{transform:style.transform,opacity:style.opacity},{transform:'translate3d('+x+','+y+',0) scale(.935)',opacity:0}],190,{fill:'forwards'});
  animateUi(scrim,[{opacity:window.getComputedStyle(scrim).opacity},{opacity:0}],190,{fill:'forwards'});
  dialog.classList.remove('day-enter');scrim.classList.remove('day-scrim-enter');
  exit.onfinish=function(){if(m.querySelector('.day-dialog')===dialog)clear();};
}
function coverDay(covered,motion){
  if(!dayDate)return;
  var day=$('#day-modal');
  day.classList.toggle('day-stage-motion',!!motion);
  day.classList.toggle('day-covered',covered);
}
function clearSheet(m){
  if(noticePhotoObserver){noticePhotoObserver.disconnect();noticePhotoObserver=null;}
  clearPhoneCheck();
  m.hidden=true;m.innerHTML='';m.classList.remove('sheet-closing','sheet-over-day');sheetDel=null;
  syncModalAccess();
  var target=sheetTrigger&&document.contains(sheetTrigger)?sheetTrigger:null;
  if(!target&&sheetTrigger&&ui.tab==='timetable'&&/^timetable/.test(sheetTrigger.dataset.a||'')){
    var blocks=$('#app').querySelectorAll('[data-a="timetableEdit"]');
    target=Array.prototype.find.call(blocks,function(button){return button.dataset.id===sheetTrigger.dataset.id;})||$('.timetable-add');
  }
  if(!target&&sheetTrigger&&ui.tab==='settings'&&sheetTrigger.dataset.a==='openPalette')target=$('.palette-settings-entry');
  if(!target)target=$('#dayTitle');
  if(ui.planTransfer&&!dayDate)focusPlanTransfer();
  else if(target)target.focus({preventScroll:true});
  else if(ui.tab==='subjects'&&!ui.studyManage)focusPlanDay();
  sheetTrigger=null;
}
function closeSheet(pointer){
  var m=$('#modal'),sheet=m.querySelector('.sheet');
  if(!pointer||!sheet||prefersReducedMotion()||!sheet.animate){coverDay(false,false);clearSheet(m);return;}
  if(m.classList.contains('sheet-closing'))return;
  m.classList.add('sheet-closing');
  var backdrop=m.querySelector('.sheet-bg'),start=window.getComputedStyle(sheet);
  var composer=sheet.classList.contains('schedule-composer');
  var editing=sheet.classList.contains('editing-composer'),calendar=sheet.classList.contains('calendar-sheet');
  var notice=sheet.classList.contains('notice-popup');
  var duration=editing?175:calendar?195:160;
  var exitTransform=notice?'translateY(5px) scale(.985)':composer?(editing?'scale(.99)':'scale(.98)'):'translateY('+(calendar?27:24)+'px)';
  coverDay(false,true);
  var exit=animateUi(sheet,[
    {transform:start.transform,opacity:start.opacity},{transform:exitTransform,opacity:calendar||composer||notice?0:.78}
  ],duration,{fill:'forwards'});
  animateUi(backdrop,[{opacity:window.getComputedStyle(backdrop).opacity},{opacity:0}],duration,{fill:'forwards'});
  sheet.classList.remove('sheet-enter');
  backdrop.classList.remove('sheet-bg-enter');
  exit.onfinish=function(){if(m.querySelector('.sheet')===sheet)clearSheet(m);};
}
function formError(message,field){
  var error=$('#formError'),form=error.closest('form');
  var tool=field&&form.querySelector('.composer-tool[data-field="'+field+'"]');
  if(tool)showComposerOption(tool);
  error.textContent=message;error.hidden=false;error.focus();return false;
}
function positionComposer(){
  var area=$('.composer-area'),viewport=window.visualViewport;
  if(!area||!viewport||!viewport.height)return;
  area.style.setProperty('--composer-top',viewport.offsetTop+'px');
  area.style.setProperty('--composer-left',viewport.offsetLeft+'px');
  area.style.setProperty('--composer-width',viewport.width+'px');
  area.style.setProperty('--composer-height',viewport.height+'px');
}
function openSheet(title,body,onSubmit,onDelete,afterSave,presentation){
  var m=$('#modal'),active=document.activeElement;
  clearPhoneCheck();
  sheetDel=onDelete||null;
  var composer=presentation&&presentation.composer;
  var viewportSheet=presentation&&presentation.viewportSheet,anchored=composer||viewportSheet;
  var noticePopup=presentation&&presentation.noticePopup;
  var pickerPanels=composer&&presentation.pickerPanels,editing=composer&&onDelete;
  var pointer=presentation&&presentation.pointer!==undefined?presentation.pointer:!(active&&active.matches(':focus-visible'));
  var animate=pointer&&!prefersReducedMotion();
  var enter=m.hidden&&animate,composerEnter=composer&&animate&&!m.querySelector('.schedule-composer');
  var calendar=(presentation&&presentation.calendar)||(ui.tab==='subjects'&&!ui.studyManage);
  if(m.hidden){sheetTrigger=presentation&&presentation.trigger||active;coverDay(true,enter);}
  m.classList.toggle('sheet-over-day',!!dayDate);
  m.classList.remove('sheet-closing');
  var heading='<h3 id="sheetTitle" tabindex="-1"'+(composer?' class="visually-hidden"':'')+'>'+title+'</h3>';
  var close=noticePopup?'':'<button type="button" class="x" data-a="closeSheet" aria-label="닫기">'+icon('close')+'</button>';
  var confirmation=presentation&&presentation.confirmLabel;
  var cancel=confirmation?'<button type="button" class="btn" data-a="closeSheet">취소</button>':'';
  var extra=onDelete?'<button type="button" class="btn danger" data-a="sheetDelete">삭제</button>':'';
  var foot=onSubmit&&!composer?'<div class="sheet-foot">'+cancel+extra+
    '<button type="submit" class="btn '+(confirmation&&presentation.destructive?'danger':'primary')+'">'+(confirmation||'저장')+'</button></div>':'';
  var content=(composer?heading:'<div class="sheet-head">'+heading+close+'</div>')+body+
    (onSubmit?'<div id="formError" class="form-error" tabindex="-1" hidden></div>':'')+
    foot;
  m.innerHTML='<div class="sheet-bg'+(enter?' sheet-bg-enter':'')+'" data-a="closeSheet"></div>'+
    (anchored?'<div class="composer-area">':'')+'<form class="sheet'+(composer?' schedule-composer':'')+(viewportSheet?' viewport-sheet':'')+(editing?' editing-composer':'')+(pickerPanels?' plan-compose':'')+
    (noticePopup?' notice-popup':calendar?' calendar-sheet':'')+(enter||composerEnter?' sheet-enter':'')+'" role="dialog" aria-modal="true" aria-labelledby="sheetTitle" novalidate>'+
    (pickerPanels?pickerPanels+'<div class="composer-card">'+content+'</div>':content)+'</form>'+(anchored?'</div>':'');
  m.hidden=false;
  syncModalAccess();
  var form=m.querySelector('form');
  if(presentation&&presentation.remote)form.dataset.remote='true';
  if(presentation&&presentation.removePrompt)form.dataset.removePrompt=presentation.removePrompt;
  var pointerSave=false,trackPointer=calendar||editing||viewportSheet;
  if(trackPointer){
    form.addEventListener('click',function(e){
      var button=e.target.closest('button[type="submit"]');
      if(button)pointerSave=e.detail>0||e.pointerType==='touch';
    });
  }
  if(anchored)positionComposer();
  if(composer){
    form.addEventListener('pointerdown',keepComposerInputFocus);
    form.addEventListener('mousedown',keepComposerInputFocus);
    form.querySelector('.composer-entry input').focus({preventScroll:true});
  }
  else $('#sheetTitle').focus({preventScroll:true});
  form.addEventListener('submit',function(e){
    e.preventDefault();if(!onSubmit||form.getAttribute('aria-busy')==='true'||m.classList.contains('sheet-closing'))return;
    $('#formError').hidden=true;
    var animateSave=pointerSave;
    pointerSave=false;
    var result=onSubmit(new FormData(e.target));
    function finish(value){
      if(value===false||!form.isConnected)return;
      if(!afterSave){
        var current=document.activeElement;
        closeSheet(trackPointer?animateSave:current&&!current.matches(':focus-visible'));
      }
      if(!(presentation&&presentation.remote)){save();render();}
      if(afterSave)afterSave(value);
    }
    if(result&&typeof result.then==='function'){
      form.setAttribute('aria-busy','true');
      var button=form.querySelector('button[type="submit"]');
      button.disabled=true;
      result.then(finish,function(error){if(form.isConnected)formError(managementError(error));}).then(function(){
        form.removeAttribute('aria-busy');button.disabled=false;
      });
    }else{
      finish(result);
    }
  });
  return form;
}
function withdrawalSheet(){
  openSheet('회원 탈퇴',
    '<div class="withdraw-copy"><span class="section-mark">'+icon('trash')+'</span><p>하루 계정과 계획, 루틴, 복습 기록이 삭제돼요. 삭제 후에는 복구할 수 없어요.</p></div>'+
    '<div class="sheet-foot"><button type="button" class="btn" data-a="closeSheet">취소</button><button type="button" class="btn danger" data-a="confirmWithdrawal">본인 확인 후 탈퇴</button></div>');
}
function nicknameForm(){
  openSheet(S.nickname?'닉네임 수정':'닉네임 등록',
    '<label class="fld"><span>닉네임</span><input name="nickname" maxlength="24" autocomplete="nickname" value="'+esc(S.nickname)+'"></label>',
    function(fd){
      var name=fd.get('nickname').trim();
      if(!name||name.length>24)return formError('닉네임을 1~24자로 입력해 주세요.');
      S.nickname=name;
    });
}
function clearPhoneCheck(){
  if(!phoneCheck)return;
  clearTimeout(phoneCheck.resend);
  phoneCheck=null;
}
function canResetPhone(){
  return fb.user&&management.operator&&!memberViewUid&&!!alimtalkPhone.number;
}
function phoneForm(value){
  if(!fb.user||memberViewUid)return;
  if(!alimtalkPhone.available){if(canResetPhone())phoneResetForm();return;}
  var body='<label class="fld"><span>휴대폰 번호</span><input type="tel" name="phone" autocomplete="tel" maxlength="18" value="'+esc(value)+'" placeholder="010-1234-5678"></label>'+
    '<p class="note">입력한 번호의 카카오톡으로 인증번호를 보내요. 인증한 번호로 계획 알림을 받을 수 있어요.</p>'+
    '<button type="button" class="btn block" data-a="sendPhoneCode">카카오톡으로 인증번호 받기</button>'+
    '<label class="fld" id="phoneCode" hidden><span>인증번호</span><input name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6"></label>'+
    '<p class="note" id="phoneStatus" role="status" hidden></p>'+
    '<button type="button" class="btn block" data-a="reauthPhone" hidden>다시 로그인</button>';
  openSheet(alimtalkPhone.number?'휴대폰 번호 변경':'카카오톡 휴대폰 인증',body,function(fd){
    verifyPhoneCode(fd.get('code').trim());return false;
  });
  var form=$('#modal form');
  var submit=form.querySelector('[type="submit"]');
  submit.textContent='인증하고 저장';submit.hidden=true;
  if(canResetPhone())submit.insertAdjacentHTML('beforebegin','<button type="button" class="btn danger" data-a="askPhoneReset">인증 해제</button>');
  phoneCheck={form:form,submit:submit,send:form.querySelector('[data-a="sendPhoneCode"]'),busy:false};
}
function phoneResetForm(){
  if(!canResetPhone())return;
  var user=fb.user,verifiedAt=alimtalkPhone.verifiedAt;
  var form=openSheet('휴대폰 인증 해제',
    '<p class="entry-delete-copy"><strong>'+esc(alimtalkPhone.number)+'</strong> 번호의 인증을 해제할까요?</p>'+
    '<p class="note">번호를 다시 인증할 때까지 카카오톡 알림톡이 중단돼요.</p>'+
    '<button type="button" class="btn block" id="reauthPhoneReset" hidden>다시 로그인</button>',function(){
    return plannerCall('plannerMember',{action:'resetAlimtalkPhone',verifiedAt:verifiedAt}).then(function(result){
      if(fb.user!==user||alimtalkPhone.verifiedAt>verifiedAt)return false;
      Object.assign(alimtalkPhone,{displayNumber:''},result);
      render();
      if(form.isConnected){
        if(alimtalkPhone.available)phoneForm();
        else closeSheet();
      }
      toast('휴대폰 인증을 해제했어요.');
      return false;
    },function(error){
      if(!form.isConnected)return false;
      if(error.code==='functions/unauthenticated'){
        reauth.hidden=false;
        submit.hidden=true;
        return formError('인증을 해제하려면 다시 로그인해 주세요.');
      }
      if(error.code==='functions/aborted'){
        closeSheet();refreshAlimtalkPhone(user);toast(error.message);return false;
      }
      throw error;
    });
  },null,null,{remote:true,confirmLabel:'인증 해제',destructive:true});
  var reauth=form.querySelector('#reauthPhoneReset'),submit=form.querySelector('[type="submit"]');
  reauth.addEventListener('click',function(){
    var provider=socialProvider(user);
    if(!provider||fb.user!==user)return;
    reauth.disabled=true;
    authenticate(provider,true).then(function(result){
      if(!form.isConnected||fb.user!==user||!result||!result.user||result.user.uid!==user.uid)return;
      reauth.hidden=true;
      submit.hidden=false;
      form.requestSubmit(submit);
    }).catch(authError).then(function(){reauth.disabled=false;});
  });
}
function phoneError(check,error){
  if(error&&error.code==='functions/unauthenticated')check.form.querySelector('[data-a="reauthPhone"]').hidden=false;
  return formError(error&&/^functions\/(invalid-argument|failed-precondition|unauthenticated|resource-exhausted|unavailable)$/.test(error.code)?
    error.message:'연결을 확인한 뒤 다시 시도해 주세요.');
}
function sendPhoneCode(){
  var check=phoneCheck;
  if(!check||check.busy||check.send.disabled)return;
  var input=check.form.elements.phone,number=input.value.trim().replace(/[\s-]/g,'').replace(/^\+8210/,'010');
  if(!/^010\d{8}$/.test(number))return formError('휴대폰 번호를 010으로 시작하는 11자리로 입력해 주세요.');
  $('#formError').hidden=true;
  check.busy=true;check.send.disabled=true;check.submit.disabled=true;input.readOnly=true;
  var status=$('#phoneStatus');status.hidden=false;status.textContent='인증번호를 보내는 중…';
  plannerCall('plannerMember',{action:'sendAlimtalkCode',phone:number}).then(function(result){
    if(phoneCheck!==check)return;
    check.id=result.requestId;check.submit.disabled=false;check.submit.hidden=false;check.busy=false;
    check.send.textContent='잠시 후 다시 받기';
    check.resend=setTimeout(function(){check.send.textContent='인증번호 다시 받기';check.send.disabled=false;},result.retryAfter*1000);
    status.textContent='카카오톡으로 받은 인증번호 6자리를 5분 안에 입력해 주세요.';
    $('#phoneCode').hidden=false;check.form.elements.code.value='';check.form.elements.code.focus();
  }).catch(function(error){
    if(phoneCheck!==check)return;
    check.busy=false;check.send.disabled=false;check.submit.disabled=false;input.readOnly=!!check.id;
    status.hidden=true;phoneError(check,error);
  });
}
function verifyPhoneCode(code){
  var check=phoneCheck;
  if(!check||check.busy||!check.id)return;
  if(!/^\d{6}$/.test(code))return formError('인증번호 6자리를 입력해 주세요.');
  check.busy=true;check.submit.disabled=true;
  plannerCall('plannerMember',{action:'verifyAlimtalkCode',requestId:check.id,code:code,includeNumber:true}).then(function(result){
    if(phoneCheck!==check)return;
    Object.assign(alimtalkPhone,{displayNumber:''},result);
    closeSheet();render();toast('휴대폰 번호를 인증했어요.');
  }).catch(function(error){
    if(phoneCheck!==check)return;
    check.busy=false;check.submit.disabled=false;phoneError(check,error);
  });
}
function reauthPhone(){
  var check=phoneCheck,provider=fb.user&&socialProvider(fb.user);
  if(!check||!provider||check.busy)return;
  check.busy=true;
  authenticate(provider,true).then(function(){
    if(phoneCheck===check)phoneForm(check.form.elements.phone.value);
  }).catch(function(error){if(phoneCheck===check)check.busy=false;authError(error);});
}

function studyCategorySelect(sel){
  return '<label class="fld"><span>학습 카테고리</span><select name="categoryId">'+studyCategories().map(function(c){return '<option value="'+esc(c.id)+'"'+(c.id===sel?' selected':'')+'>'+esc(c.name)+'</option>';}).join('')+'</select></label>';
}
function blockColorField(selected,swatches){
  if(!presetBlockColor(selected))selected=normalizeHexColor(selected);
  var options=[{name:'기본',value:''}].concat(S.blockPalette);
  if(selected&&!options.some(function(option){return option.value===selected;})){
    options.push({name:blockColorName(selected),value:selected});
  }
  return '<fieldset class="color-field'+(swatches?' timetable-colors':'')+'"><legend>블록 색상</legend><div class="color-grid block-color-options">'+
    options.map(function(option){
      var color=blockColor(option.value);
      if(swatches)return paletteSwatch('blockColor',option.value,color&&color.swatch,selected===option.value,option.name);
      return '<label class="color-option"><input type="radio" name="blockColor" value="'+esc(option.value)+'"'+(selected===option.value?' checked':'')+'>'+
        '<span class="color-tile"><i class="color-swatch" aria-hidden="true" style="--swatch:'+(color?color.swatch:'#FFFFFF')+'"></i>'+
        '<span>'+esc(option.name)+'</span></span></label>';
    }).join('')+'</div></fieldset>';
}
function paletteSwatch(group,key,hex,selected,name){
  var label=esc(name||hex||'기본');
  return '<label class="palette-swatch" title="'+label+'"><input type="radio" name="'+group+'" value="'+esc(key)+'" aria-label="'+label+'"'+(selected?' checked':'')+'>'+
    '<span class="palette-chip" aria-hidden="true"'+(hex?' style="--swatch:'+hex+'"':'')+'>'+(hex?'':'기본')+'</span></label>';
}
function subjectColorField(key,label,showSaved){
  var color=blockColor(key);
  var saved=showSaved===false?'':S.blockPalette.map(function(entry){
    var choice=blockColor(entry.value);
    return choice?paletteSwatch('savedSubjectColor',entry.value,choice.swatch,key===entry.value,entry.name):'';
  }).join('');
  return '<fieldset class="color-field subject-palette"><legend'+(showSaved===false?' class="visually-hidden"':'')+'>'+esc(label||'블록 색상')+'</legend>'+
    '<input type="hidden" name="blockColor" value="'+(color?esc(key):'')+'">'+
    '<p class="palette-caption" id="usedColorsTitle">사용 중인 색상</p>'+
    '<div class="palette-used" role="group" aria-labelledby="usedColorsTitle">'+
    '<button type="button" class="palette-add" aria-label="사용자 지정 색상" aria-expanded="false" aria-controls="customColorEditor"><span>'+icon('plus')+'</span></button>'+
    '<div class="palette-used-options"></div></div>'+
    '<div class="custom-color" id="customColorEditor" role="group" aria-labelledby="customColorTitle" hidden>'+
    '<p class="palette-caption" id="customColorTitle">사용자 지정 색상</p>'+
    '<div class="color-spectrum" role="group" tabindex="0" aria-label="채도와 밝기" aria-describedby="spectrumKeys"><span aria-hidden="true"></span></div>'+
    '<span class="palette-sr" id="spectrumKeys">방향키로 색을 조절할 수 있어요. 좌우는 채도, 상하는 밝기를 바꿉니다.</span>'+
    '<label class="palette-hue"><span>색조</span><input type="range" min="0" max="359" value="0"></label>'+
    '<div class="palette-code"><label class="fld"><span>HEX 색상 코드</span><input type="text" name="customColorCode" maxlength="7" placeholder="#4F6EF7" autocomplete="off" autocapitalize="characters" spellcheck="false" aria-describedby="customColorError"></label>'+
    '<span class="custom-sample" aria-hidden="true"></span><button type="button" class="btn" data-apply-color>적용</button></div>'+
    '<p class="form-error" id="customColorError" role="alert" hidden>HEX 색상 코드를 3자리 또는 6자리로 입력해 주세요.</p></div>'+
    (saved?'<p class="palette-caption" id="savedColorsTitle">내 블록 색상</p><div class="palette-used" role="group" aria-labelledby="savedColorsTitle">'+saved+'</div>':'')+
    '<p class="palette-caption" id="basicColorsTitle">기본 팔레트</p>'+
    '<div class="palette-basic" role="group" aria-labelledby="basicColorsTitle">'+
    SUBJECT_PALETTE.map(function(hex){return paletteSwatch('basicSubjectColor',hex,hex,color&&color.swatch===hex);}).join('')+'</div></fieldset>';
}
function colorCoordinates(hex){
  var rgb=hexChannels(hex).map(function(c){return c/255;});
  var r=rgb[0],g=rgb[1],b=rgb[2],value=Math.max(r,g,b),delta=value-Math.min(r,g,b);
  var hue=0;
  if(delta)hue=(value===r?(g-b)/delta:value===g?2+(b-r)/delta:4+(r-g)/delta)*60;
  return {h:(hue+360)%360,s:value?delta/value:0,v:value};
}
function spectrumHex(color){
  var hue=color.h/60,chroma=color.v*color.s,other=chroma*(1-Math.abs(hue%2-1)),offset=color.v-chroma;
  var rgb=[[chroma,other,0],[other,chroma,0],[0,chroma,other],[0,other,chroma],[other,0,chroma],[chroma,0,other]][Math.floor(hue)];
  return '#'+rgb.map(function(n){return ('0'+Math.round((n+offset)*255).toString(16)).slice(-2);}).join('').toUpperCase();
}
function bindSubjectPalette(form,subjects){
  var field=form.querySelector('.subject-palette'),selected=form.elements.blockColor;
  var used=field.querySelector('.palette-used-options'),plus=field.querySelector('.palette-add');
  var editor=field.querySelector('.custom-color'),code=form.elements.customColorCode;
  var spectrum=editor.querySelector('.color-spectrum'),hue=editor.querySelector('input[type=range]');
  var error=editor.querySelector('.form-error'),sample=editor.querySelector('.custom-sample');
  var assigned=(subjects||studyCatalog().subjects).map(function(s){return s.color;}),color,edited=false;
  function renderUsed(){
    var seen={},swatches=paletteSwatch('usedSubjectColor','','',!selected.value);
    [selected.value].concat(assigned).forEach(function(key){
      var choice=blockColor(key);
      if(!choice||seen[choice.swatch])return;
      seen[choice.swatch]=true;
      swatches+=paletteSwatch('usedSubjectColor',key,choice.swatch,selected.value===key);
    });
    used.innerHTML=swatches;
  }
  function showEditor(show){
    editor.hidden=!show;plus.setAttribute('aria-expanded',String(show));
  }
  function select(key){
    selected.value=key;
    renderUsed();
    var choice=blockColor(key);
    Array.prototype.forEach.call(field.querySelectorAll('[name=basicSubjectColor],[name=savedSubjectColor]'),function(input){
      input.checked=input.name==='savedSubjectColor'?input.value===key:!!choice&&input.value===choice.swatch;
    });
    showEditor(false);
  }
  function draw(hex){
    spectrum.style.setProperty('--hue',color.h);
    spectrum.style.setProperty('--saturation',color.s*100+'%');
    spectrum.style.setProperty('--brightness',(1-color.v)*100+'%');
    hue.value=Math.min(359,Math.round(color.h));
    sample.style.setProperty('--swatch',hex);
  }
  function clearError(){
    error.hidden=true;code.removeAttribute('aria-invalid');
  }
  function updateSpectrum(){
    var hex=spectrumHex(color);
    edited=true;code.value=hex;clearError();draw(hex);
  }
  function readCode(){
    var hex=normalizeHexColor(code.value);
    if(hex)return hex;
    code.setAttribute('aria-invalid','true');error.hidden=false;code.focus();
    return null;
  }
  function applyColor(){
    var hex=readCode();
    if(hex){select(hex);plus.focus();}
  }
  function pickPoint(e){
    var box=spectrum.getBoundingClientRect();
    color.s=Math.max(0,Math.min(1,(e.clientX-box.left)/box.width));
    color.v=Math.max(0,Math.min(1,1-(e.clientY-box.top)/box.height));
    updateSpectrum();
  }
  renderUsed();
  field.addEventListener('change',function(e){
    var input=e.target;
    if(input.name!=='basicSubjectColor'&&input.name!=='usedSubjectColor'&&input.name!=='savedSubjectColor')return;
    select(input.value);
    if(input.name==='usedSubjectColor')used.querySelector(':checked').focus();
  });
  field.addEventListener('keydown',function(e){
    if(e.key==='Escape'&&!editor.hidden){e.stopPropagation();showEditor(false);plus.focus();}
  });
  plus.addEventListener('click',function(){
    if(!editor.hidden){showEditor(false);return;}
    var choice=blockColor(selected.value),hex=choice?choice.swatch:BLOCK_COLORS.blue.swatch;
    color=colorCoordinates(hex);
    edited=false;code.value=hex;clearError();draw(hex);showEditor(true);
    spectrum.focus({preventScroll:true});editor.scrollIntoView({block:'nearest'});
  });
  editor.querySelector('[data-apply-color]').addEventListener('click',applyColor);
  code.addEventListener('keydown',function(e){if(e.key==='Enter'){e.preventDefault();applyColor();}});
  code.addEventListener('input',function(){
    var hex=normalizeHexColor(code.value);
    edited=true;clearError();
    if(hex){color=colorCoordinates(hex);draw(hex);}
  });
  hue.addEventListener('input',function(){color.h=Number(hue.value);updateSpectrum();});
  spectrum.addEventListener('pointerdown',function(e){
    if(e.button!==0)return;
    spectrum.setPointerCapture(e.pointerId);pickPoint(e);
  });
  spectrum.addEventListener('pointermove',function(e){if(spectrum.hasPointerCapture(e.pointerId))pickPoint(e);});
  spectrum.addEventListener('keydown',function(e){
    var step=e.shiftKey ? .1 : .02;
    if(e.key==='ArrowLeft')color.s=Math.max(0,color.s-step);
    else if(e.key==='ArrowRight')color.s=Math.min(1,color.s+step);
    else if(e.key==='ArrowUp')color.v=Math.min(1,color.v+step);
    else if(e.key==='ArrowDown')color.v=Math.max(0,color.v-step);
    else return;
    e.preventDefault();updateSpectrum();
  });
  return function(){return editor.hidden||!edited?selected.value:readCode();};
}
function paletteManagerRows(){
  return S.blockPalette.map(function(entry,index){
    var color=blockColor(entry.value),name=esc(entry.name);
    return '<li class="palette-order-row" data-palette-id="'+esc(entry.id)+'"'+(color?' style="--swatch:'+color.swatch+';--block-fill:'+color.fill+'"':'')+'>'+
      '<button type="button" class="palette-order-handle" aria-label="'+name+' 순서 변경" title="끌어서 이동"'+(S.blockPalette.length<2?' disabled':'')+'>'+icon('grip')+'</button>'+
      '<button type="button" class="palette-edit-color" data-palette-edit="'+esc(entry.id)+'" aria-label="'+name+' 색상 수정" aria-expanded="false" aria-controls="paletteColorEditor">'+
      '<span class="color-swatch" aria-hidden="true"></span><span class="palette-order-name">'+name+'</span>'+icon('edit')+'</button>'+
      '<button type="button" data-a="stepPaletteOrder" data-direction="up" aria-label="'+name+' 위로 이동"'+(!index?' disabled':'')+'>'+icon('up')+'</button>'+
      '<button type="button" data-a="stepPaletteOrder" data-direction="down" aria-label="'+name+' 아래로 이동"'+(index===S.blockPalette.length-1?' disabled':'')+'>'+icon('down')+'</button></li>';
  }).join('');
}
function openPaletteSheet(pointer,trigger){
  var form=openSheet('블록 색상 관리',
    '<div class="palette-manage-tools"><button type="button" class="btn" data-palette-edit="" aria-expanded="false" aria-controls="paletteColorEditor">'+icon('plus')+'색상 추가</button></div>'+
    '<section class="palette-color-editor" id="paletteColorEditor" aria-labelledby="paletteEditorTitle" hidden></section>'+
    '<div><ol class="palette-order-list" aria-label="블록 색상 목록"></ol><p class="empty palette-empty" hidden>저장한 색상이 없어요.</p>'+
    '<span class="visually-hidden palette-order-status" role="status"></span></div>',
    null,null,null,{pointer:pointer,trigger:trigger,viewportSheet:true});
  form.classList.add('palette-order-sheet');
  var list=form.querySelector('.palette-order-list'),editor=form.querySelector('.palette-color-editor');
  var toolbar=form.querySelector('.palette-manage-tools'),add=toolbar.querySelector('button'),selectedId=null,readColor;
  function refreshColors(){
    list.innerHTML=paletteManagerRows();
    form.querySelector('.palette-empty').hidden=!!S.blockPalette.length;
  }
  function editButton(id){
    return Array.prototype.find.call(list.querySelectorAll('[data-palette-edit]'),function(button){return button.dataset.paletteEdit===id;})||add;
  }
  function closeEditor(focusId){
    editButton(selectedId).setAttribute('aria-expanded','false');
    selectedId=null;editor.hidden=true;editor.innerHTML='';toolbar.hidden=false;
    editButton(focusId).focus();
  }
  function showEditor(id){
    var entry=id?byId(S.blockPalette,id):null;
    if(id&&!entry)return;
    editButton(selectedId).setAttribute('aria-expanded','false');
    selectedId=id;editButton(id).setAttribute('aria-expanded','true');
    editor.innerHTML='<h4 id="paletteEditorTitle" tabindex="-1">'+(entry?'색상 수정':'색상 추가')+'</h4>'+
      '<label class="fld"><span>색상 이름 (선택)</span><input name="colorName" maxlength="20" value="'+esc(entry&&entry.name)+'" placeholder="예: 민법 보라"></label>'+
      subjectColorField(entry?entry.value:'','색상',false)+'<div id="formError" class="form-error" tabindex="-1" hidden></div>'+
      '<div class="palette-editor-actions">'+(entry?'<button class="btn danger" type="button" data-palette-delete>삭제</button>':'')+
      '<button class="btn" type="button" data-palette-cancel>취소</button><button class="btn primary" type="submit">저장</button></div>';
    toolbar.hidden=true;editor.hidden=false;
    readColor=bindSubjectPalette(form,[]);
    form.scrollTop=0;
    editor.querySelector('h4').focus({preventScroll:true});
    animateUi(editor,[{opacity:.55,transform:'translateY(-4px)'},{opacity:1,transform:'translateY(0)'}],160);
  }
  function savePalette(focusId){
    save();render();refreshColors();closeEditor(focusId);
  }
  form.addEventListener('click',function(e){
    var edit=e.target.closest('[data-palette-edit]');
    if(edit){
      var id=edit.dataset.paletteEdit;
      if(selectedId===id)closeEditor(id);else showEditor(id);
    }else if(e.target.closest('[data-palette-cancel]'))closeEditor(selectedId);
    else if(e.target.closest('[data-palette-delete]')&&selectedId&&confirm('팔레트에서 이 색상을 삭제할까요?')){
      S.blockPalette=S.blockPalette.filter(function(entry){return entry.id!==selectedId;});
      savePalette('');
    }
  });
  form.addEventListener('keydown',function(e){
    if(e.key==='Escape'&&selectedId!==null){e.stopPropagation();closeEditor(selectedId);}
  });
  editor.addEventListener('input',function(){editor.querySelector('#formError').hidden=true;});
  form.addEventListener('submit',function(e){
    if(selectedId===null||$('#modal').classList.contains('sheet-closing'))return;
    $('#formError').hidden=true;
    var value=readColor(),color=blockColor(value),name=form.elements.colorName.value.trim();
    if(value===null)return;
    if(!color)return formError('색상을 골라 주세요.');
    if(name.length>20)return formError('색상 이름을 20자 이내로 입력해 주세요.');
    if(S.blockPalette.some(function(item){
      var saved=blockColor(item.value);
      return item.id!==selectedId&&saved&&saved.swatch===color.swatch;
    }))return formError('이미 팔레트에 있는 색상이에요.');
    var current=selectedId?byId(S.blockPalette,selectedId):{id:uid()};
    if(!current)return formError('수정할 색상을 찾을 수 없어요.');
    current.value=value;current.name=name||color.swatch;
    if(!selectedId)S.blockPalette.push(current);
    savePalette(current.id);
  });
  refreshColors();
}
function pickerField(label,type,name,value){
  return '<label class="fld"><span>'+label+'</span><span class="picker"><input type="'+type+'" name="'+name+'" value="'+esc(value)+'"></span></label>';
}
function reminderHint(){
  if(!memberViewUid&&!alertReception.enabled)return '<div class="note">일정 알림이 꺼져 있어요. 설정에서 다시 켜면 저장한 시간에 알림을 받아요.</div>';
  if(alimtalkPhone.available)return '<div class="note">'+
    (alimtalkPhone.number?'한국 시간으로 알림톡을 보내요.':'카카오톡 알림을 받으려면 설정에서 휴대폰을 인증해 주세요.')+'</div>';
  if(!pushKey())return '<div class="note">카카오톡 알림톡을 준비 중이에요. 알림 시간은 미리 저장할 수 있어요.</div>';
  return push.enabled?'':'<div class="note">알림을 받으려면 설정에서 이 기기의 푸시 알림을 켜세요.</div>';
}
function reminderFields(item,ranged,assignment){
  return pickerField(ranged?'시작일 알림 시간 (선택)':'알림 시간 (선택)','time','remindAt',item.remindAt)+
    '<button type="button" class="link clear-reminder" data-a="clearReminder"'+(item.remindAt?'':' hidden')+'>알림 끄기</button>'+
    (assignment||memberView?'<div class="note">설정한 일정과 시간에 인증된 회원 번호로 알림톡을 보내요.</div>':reminderHint());
}
function reminderOption(item,ranged,assignment,iconOnly){
  return {id:'remindAt',label:'알림 설정',mark:'bell',text:iconOnly?'':item.remindAt||'알림 설정',active:!!item.remindAt,
    body:reminderFields(item,ranged,assignment)};
}
function scheduleDateChip(item,compact){
  var end=planEnd(item),label=end===item.date?dateLabel(item.date):planDates(item),text=label;
  if(compact&&end!==item.date)text=[item.date,end].map(function(value){
    var date=parseYmd(value);
    return (date.getMonth()+1)+'/'+date.getDate();
  }).join(' ~ ');
  return '<div class="plan-form-date"'+(text!==label?' title="'+esc(label)+'"':'')+'>'+icon('today')+'<span>'+esc(text)+'</span></div>';
}
function composerClose(){
  return '<button type="button" class="x" data-a="closeSheet" aria-label="닫기">'+icon('close')+'</button>';
}
function composerSave(label){
  return '<button class="composer-save" type="submit" aria-label="'+label+'" title="'+label+'">'+icon('check')+'</button>';
}
function composerDelete(){
  return '<button type="button" class="composer-delete" data-a="sheetDelete" aria-label="삭제" title="삭제">'+icon('trash')+'</button>';
}
function composerEditor(heading,input,saveLabel){
  return '<div class="composer-heading">'+heading+composerClose()+'</div>'+
    '<div class="composer-entry composer-editor-entry">'+input+composerSave(saveLabel)+'</div>';
}
function composerToolLabel(label,text){
  if(!text||text===label)return label;
  return text.indexOf(label+' ')===0?text:label+' '+text;
}
function composerTool(option){
  return '<button type="button" class="composer-tool'+(option.date?' composer-date':'')+(option.active?' has-value':'')+'" data-a="composerOption" data-field="'+option.id+'" aria-label="'+esc(composerToolLabel(option.label,option.text))+'" title="'+option.label+'" aria-controls="composer-option-'+option.id+'" aria-expanded="false">'+icon(option.mark)+(option.text?'<span>'+esc(option.text)+'</span>':'')+'</button>';
}
function composerPanels(options){
  return options.map(function(option){
    return '<div class="composer-disclosure" id="composer-option-'+option.id+'" hidden inert><div class="composer-option">'+option.body+'</div></div>';
  }).join('');
}
function composerFields(input,label,options,saveLabel,date){
  return '<div class="composer-entry">'+input+composerClose()+'</div>'+
    '<div class="composer-tools" role="group" aria-label="'+label+'">'+(date||'')+options.map(composerTool).join('')+composerSave(saveLabel)+'</div>'+composerPanels(options);
}
function assignmentDateOption(item){
  return {id:'date',label:'날짜',mark:'today',date:true,text:planDates(item),
    body:pickerField('시작일','date','date',item.date)+pickerField('종료일 (선택)','date','endDate',item.endDate||'')};
}
function assignmentDates(fd){
  var date=fd.get('date'),endDate=fd.get('endDate');
  if(!validPlanDate(date))return formError('시작일을 선택해 주세요.','date');
  if(endDate&&(!validPlanDate(endDate)||endDate<date))return formError('종료일은 시작일 이후로 선택해 주세요.','date');
  return {date:date,endDate:endDate>date?endDate:undefined};
}
function assignmentNoticeField(){
  return '<label class="assignment-notice"><span>등록 알림톡 보내기</span><input type="checkbox" role="switch" name="sendAssignmentNotice">'+
    '<span class="alert-switch-state" aria-hidden="true"><b class="assignment-notice-off">OFF</b><b class="assignment-notice-on">ON</b><i></i></span></label>';
}
function assignmentNoticeMessage(status){
  return status==='queued'?'등록 알림톡 발송을 요청했어요.':status==='skipped'?'회원의 휴대폰 인증이나 알림 설정을 확인해 주세요.':'';
}
function assignmentFields(assignment,creating){
  return '<div class="assignment-options"><p class="assignment-member">배정 대상 <strong>'+esc(assignment.memberName)+'</strong></p>'+
    (assignment.showPermission?'<label><input type="checkbox" name="memberCanEdit"'+(assignment.memberCanEdit?' checked':'')+'>회원 수정·삭제 허용</label>':'')+'</div>'+
    (creating?assignmentNoticeField():'');
}
function showComposerOption(active,expanded,pointer){
  var form=active.form,button=form.querySelector('.composer-tool[aria-expanded="true"]');
  var current=form.querySelector('.composer-disclosure:not([hidden])');
  var next=expanded===false?null:document.getElementById(active.getAttribute('aria-controls'));
  var motion=pointer&&form.classList.contains('editing-composer')&&form.animate&&!prefersReducedMotion();
  var from=motion&&current?current.offsetHeight:0;
  var opacity=next ? .55 : 1;
  if(motion&&current&&current===next)opacity=window.getComputedStyle(current).opacity;
  if(button)button.setAttribute('aria-expanded','false');
  if(current){
    clearPanelMotion(current);
    current.classList.remove('disclosure-moving');
    if(current!==next){
      if(pointer&&current.contains(document.activeElement)&&composerInputFocused(form)){
        form.querySelector('.composer-entry input').focus({preventScroll:true});
      }
      current.inert=true;
      if(next||!motion)current.hidden=true;
    }
  }
  if(next){
    active.setAttribute('aria-expanded','true');
    next.inert=false;next.hidden=false;
  }
  var panel=next||current;
  if(!panel||!motion)return;
  var height=next?panel.offsetHeight:0;
  panel.classList.add('disclosure-moving');
  var animation=animateUi(panel,[{height:from+'px',opacity:opacity},{height:height+'px',opacity:next?1:0}],
    next?185:145,{fill:'both'});
  animation.onfinish=function(){
    if(panel.inert)panel.hidden=true;
    panel.classList.remove('disclosure-moving');
    animation.cancel();
  };
}
function updateComposerTool(form,field,value,fallback,mark){
  var button=form.querySelector('.composer-tool[data-field="'+field+'"]');
  if(!button)return;
  var caption=button.querySelector('span'),text=value||fallback||'';
  if(caption)caption.textContent=text;
  button.classList.toggle('has-value',!!value);
  button.setAttribute('aria-label',composerToolLabel(button.title,value));
  if(mark)button.querySelector('svg').outerHTML=icon(mark);
}
function syncComposerTool(input){
  var name=input.name,form=input.form;
  if(name==='remindAt'&&form){
    var clear=form.querySelector('[data-a="clearReminder"]');if(clear)clear.hidden=!input.value;
  }
  if(!form||!form.classList.contains('schedule-composer'))return;
  if((name==='date'||name==='endDate')&&form.elements.endDate){
    var date=form.elements.date.value,endDate=form.elements.endDate.value;
    updateComposerTool(form,'date',validPlanDate(date)?planDates({date:date,endDate:validPlanDate(endDate)?endDate:''}):'','날짜');
  }else if(name==='date'||name==='startDate'){
    var start=name==='startDate',fullDate=form.querySelector('.item-edit-tools');
    var label=validPlanDate(input.value)?(start?'시작일 ':'')+(fullDate?dateLabel(input.value):shortDate(input.value)):'';
    updateComposerTool(form,name,label,start?'시작일':'날짜');
  }
  if(name==='remindAt')updateComposerTool(form,name,input.value,'알림 설정');
  if(name==='blockColor')updateComposerTool(form,name,blockColorName(input.value),'색상');
  if(/^(repeat|interval|days)$/.test(name)){
    var fd=new FormData(form),gap=Number(fd.get('interval')),repeat=fd.get('repeat');
    var cadence=repeat==='interval'&&gap<1?'':routineEditorRepeatLabel({repeat:repeat,interval:gap,days:fd.getAll('days').map(Number)});
    updateComposerTool(form,'repeat',cadence,'반복');
  }
}
function todoComposer(item,ranged,assignment){
  var options=[
    reminderOption(item,ranged,assignment,true),
    {id:'blockColor',label:'블록 색상',mark:'palette',body:blockColorField('')+
      (assignment?'<div class="fld"><span>생활 계획 아이콘</span>'+itemIconChoices('todoIcon','생활 계획 아이콘','','task')+'</div>':'')}
  ];
  if(assignment)options.unshift(assignmentDateOption(item));
  else if(!ranged)options.unshift({id:'date',label:'날짜',mark:'today',date:true,text:shortDate(item.date),body:pickerField('날짜','date','date',item.date)});
  return composerFields('<input id="quickTodoTitle" name="title" maxlength="60" autocomplete="off" enterkeyhint="done" aria-label="생활 계획 제목" placeholder="생활 계획을 입력하세요">','생활 계획 설정',options,'생활 계획 저장',ranged&&!assignment?scheduleDateChip(item):'');
}
function itemIconChoices(field,label,selected,defaultIcon){
  var choices=[defaultIcon].concat(Object.keys(ITEM_ICONS)).map(function(id){
    return '<label class="color-option"><input type="radio" name="'+field+'" value="'+id+'"'+((selected||defaultIcon)===id?' checked':'')+'>'+
      '<span class="color-tile">'+icon(id)+'<span>'+(ITEM_ICONS[id]||'기본')+'</span></span></label>';
  }).join('');
  return '<fieldset class="color-field"><legend class="visually-hidden">'+label+'</legend><div class="color-grid">'+choices+'</div></fieldset>';
}
function routineIconField(value){
  var selected=itemIconId(value);
  return '<details class="routine-icon-picker"><summary tabindex="0"><span>아이콘</span><span class="routine-icon-current">'+icon(selected||'repeat')+(ITEM_ICONS[selected]||'기본')+'</span>'+icon('down')+'</summary>'+
    itemIconChoices('routineIcon','루틴 아이콘',selected,'repeat')+'</details>';
}
function routineRepeatFields(item,editor,weekStart){
  var interval=item.repeat==='interval',days=item.days||[];
  var mode=editor?'<fieldset class="color-field"><legend>반복 방식</legend><div class="repeat-options">'+
    '<label class="daychk"><input type="radio" name="repeat" data-c="repeat" value="weekly"'+(!interval?' checked':'')+'><span>요일별</span></label>'+
    '<label class="daychk"><input type="radio" name="repeat" data-c="repeat" value="interval"'+(interval?' checked':'')+'><span>일정한 간격으로</span></label></div></fieldset>':
    '<label class="fld"><span>반복</span><select name="repeat" data-c="repeat"><option value="weekly">요일별</option><option value="interval"'+(interval?' selected':'')+'>일정한 간격으로</option></select></label>';
  var dayOrder=weekStart===undefined?weekdays():WD.map(function(_,index){return (weekStart+index)%7;});
  return mode+'<div class="fld" id="repeatDays"'+(interval?' hidden':'')+'><span>반복 요일</span><div class="days">'+dayOrder.map(function(i){
    return '<label class="daychk"><input type="checkbox" name="days" value="'+i+'"'+(days.indexOf(i)>=0?' checked':'')+'><span>'+WD[i]+'</span></label>';
  }).join('')+'</div></div><label class="fld" id="repeatInterval"'+(interval?'':' hidden')+'><span>반복 간격 (일)</span><input type="number" name="interval" inputmode="numeric" min="1" max="3650" value="'+esc(item.interval||3)+'"></label>';
}
function blockColorName(value){
  var saved=S.blockPalette.find(function(entry){return entry.value===value;});
  var preset=presetBlockColor(value);
  return saved?saved.name:preset?preset.name:normalizeHexColor(value)?'현재 색상':'';
}
function routineEditorRepeatLabel(item){
  return item.repeat==='interval'&&item.interval>1?item.interval+'일 간격':repeatLabel(item);
}
function itemEditor(item,isR,ranged,assignment){
  var date=isR?item.startDate:item.date,field=isR?'startDate':'date',label=isR?'시작일':'날짜';
  var dateOption={id:field,label:label,mark:'today',date:true,text:validPlanDate(date)?(isR?'시작일 ':'')+dateLabel(date):label,
    body:pickerField(label,'date',field,date)};
  if(assignment&&!isR)dateOption=assignmentDateOption(item);
  var reminder=reminderOption(item,ranged,assignment);
  var iconField=isR?'routineIcon':'todoIcon',iconLabel=isR?'루틴 아이콘':'생활 계획 아이콘',defaultIcon=isR?'repeat':'task';
  var selectedIcon=itemIconId(item[iconField]);
  var iconOption={id:iconField,label:iconLabel,mark:selectedIcon||defaultIcon,text:ITEM_ICONS[selectedIcon]||'아이콘',
    active:!!selectedIcon,body:itemIconChoices(iconField,iconLabel,selectedIcon,defaultIcon)};
  var options;
  if(isR){
    options=[{id:'repeat',label:'반복',mark:'repeat',text:routineEditorRepeatLabel(item)||'반복',body:routineRepeatFields(item,true,assignment?assignment.weekStart:undefined)},
      iconOption,reminder];
  }else{
    options=[reminder,iconOption,{id:'blockColor',label:'블록 색상',mark:'palette',text:blockColorName(item.color)||'색상',
      active:!!item.color,body:blockColorField(item.color)}];
  }
  var input='<input name="title" maxlength="60" autocomplete="off" enterkeyhint="done" aria-label="'+(isR?'루틴 제목':'생활 계획 제목')+'" value="'+esc(item.title)+'" placeholder="'+(isR?'루틴을 입력하세요':'생활 계획을 입력하세요')+'">';
  var fixedRange=ranged&&!assignment;
  return composerEditor(fixedRange?scheduleDateChip(item,true):composerTool(dateOption),input,'저장')+
    composerPanels(fixedRange?options:[dateOption].concat(options))+
    '<div class="composer-tools item-edit-tools" role="group" aria-label="'+(isR?'루틴 설정':'생활 계획 설정')+'">'+options.map(composerTool).join('')+composerDelete()+'</div>';
}
function itemForm(type,item,presentation){
  var isR=type==='routine',addingWithComposer=presentation&&presentation.composer,assignment=presentation&&presentation.assignment;
  if(item&&!assignment&&!canEditSchedule(item))return;
  var it=item||{title:'',date:addingWithComposer?(presentation.date||dayDate||ui.planDate):ui.date,
    endDate:presentation&&presentation.endDate,days:[0,1,2,3,4,5,6],startDate:ui.date};
  var ranged=!isR&&planEnd(it)!==it.date;
  var body=item?itemEditor(it,isR,ranged,assignment):addingWithComposer?todoComposer(it,ranged,assignment):
    '<label class="fld"><span>제목</span><input name="title" maxlength="60" value="" placeholder="예: 스트레칭"></label>'+
    routineIconField(it.routineIcon)+routineRepeatFields(it,false)+pickerField('시작일','date','startDate',it.startDate)+
    '<details class="routine-reminder"><summary>알림 설정</summary>'+reminderFields(it,false,assignment)+'</details>';
  if(assignment)body+=assignmentFields(assignment,!item);
  else if(!item&&memberView)body+=assignmentNoticeField();
  openSheet((isR?'루틴':'생활 계획')+(item?' 수정':' 추가'),body,function(fd){
    var title=fd.get('title').trim(),repeat=fd.get('repeat'),selected=fd.getAll('days').map(Number);
    if(!title)return formError('제목을 입력해 주세요.');
    var dates=assignment&&!isR&&assignmentDates(fd);
    if(assignment&&!isR&&!dates)return false;
    var startDate=fd.get('startDate'),date=dates?dates.date:ranged?it.date:fd.get('date'),gap=Number(fd.get('interval'));
    if(isR){
      if(!startDate)return formError('시작일을 선택해 주세요.','startDate');
      if(repeat==='weekly'&&!selected.length)return formError('요일을 하나 이상 선택해 주세요.','repeat');
      if(repeat==='interval'&&(!(gap>=1&&gap<=3650)||gap%1))return formError('반복 간격을 1~3650 사이의 정수로 입력해 주세요.','repeat');
    }else if(!validPlanDate(date))return formError('날짜를 선택해 주세요.','date');
    var current=item&&!assignment&&scheduleById(type,item.id);
    var o=item?(assignment?Object.assign({},item):current&&current.managed===item.managed?current:null):{id:uid(),type:type};
    if(!o)return formError('이 항목을 찾을 수 없습니다.');
    if(item&&item.managed)o=Object.assign({},item);
    o.title=title;
    var iconField=isR?'routineIcon':'todoIcon',selectedIcon=itemIconId(fd.get(iconField));
    if(selectedIcon)o[iconField]=selectedIcon;
    else delete o[iconField];
    if(isR){
      o.startDate=startDate;o.days=selected;
      if(repeat==='interval'){o.repeat='interval';o.interval=gap;}
      else{delete o.repeat;delete o.interval;}
    }else{
      o.date=date;
      if(assignment){
        if(dates.endDate)o.endDate=dates.endDate;else delete o.endDate;
      }
      if(!assignment&&!item&&ranged)o.endDate=it.endDate;
      setBlockColor(o,fd.get('blockColor'));
    }
    if(fd.get('remindAt'))o.remindAt=fd.get('remindAt');else delete o.remindAt;
    if(assignment)return assignment.save(o,fd.has('memberCanEdit'),fd.has('sendAssignmentNotice'));
    if(item&&item.managed)return memberScheduleChange(type,'edit',item,{entry:o});
    if(!item){
      S.items.push(o);
      if(memberView&&fd.has('sendAssignmentNotice'))memberView.assignmentNotices.add(o.id);
    }
    if(addingWithComposer&&ui.tab==='subjects'&&!ui.studyManage){if(dayDate)dayDate=date;ui.planDate=date;}
  },assignment?assignment.remove:item?function(){return removeEditableEntry(type,item.id);}:null,null,
  item?Object.assign({},presentation,{composer:true}):presentation);
}
function unitIds(selected,custom){
  var keys=Object.keys(UNITS).concat((custom||customUnits()).map(function(unit){return unit.id;}));
  if(LEGACY_UNITS[selected])keys.push(selected);
  return keys;
}
function unitOptions(selected){
  return unitIds(selected).map(function(id){
    return '<option value="'+esc(id)+'"'+(id===selected?' selected':'')+'>'+esc(unitInfo(id).name)+'</option>';
  }).join('')+'<option value="custom">직접 추가</option>';
}
function unitNameField(){
  return '<label class="fld" data-unit-name hidden><span>단위 이름</span><input name="unitName" maxlength="20" placeholder="예: 세트, 차시"></label>';
}
function unitFields(label,selected){
  return '<label class="fld"><span>'+label+'</span><select name="unit" data-c="progressUnit">'+unitOptions(selected)+'</select></label>'+unitNameField();
}
function readUnit(fd,managed,available){
  var custom=available||customUnits();
  var id=fd.get('unit');
  if(id!=='custom')return unitInfo(id,custom)?id:formError('단위를 선택해 주세요.','unit');
  var name=fd.get('unitName').trim();
  if(!name||name.length>20)return formError('단위 이름을 1~20자로 입력해 주세요.','unit');
  var normalized=name.toLowerCase();
  var existing=Object.keys(UNITS).find(function(key){return UNITS[key].name.toLowerCase()===normalized;});
  if(existing)return existing;
  var existingCustom=custom.find(function(unit){return unit.name.toLowerCase()===normalized;});
  if(existingCustom)return existingCustom.id;
  if(managed)return 'custom';
  var unit={id:'unit-'+uid(),name:name};
  S.customUnits.push(unit);return unit.id;
}
function progressExample(id){return (unitInfo(id)||{}).example||'진도 내용을 입력하세요';}
function syncUnitFields(form){
  var id=form.elements.unit.value,input=form.elements.content;
  form.querySelector('[data-unit-name]').hidden=id!=='custom';
  if(input)input.placeholder=progressExample(id);
}
function planPicker(field,label,value,name,groups){
  var id='plan-picker-'+field;
  var button='<input type="hidden" name="'+field+'" value="'+esc(value)+'"><button type="button" class="plan-picker-trigger" data-a="togglePlanPicker" data-field="'+field+'" aria-label="'+esc(label+' '+name)+'" aria-haspopup="listbox" aria-expanded="false" aria-controls="'+id+'">'+
    '<span class="plan-picker-value"><small>'+icon(field==='subjectId'?'subjects':'layers')+label+'</small><strong>'+esc(name)+'</strong></span>'+icon('down')+'</button>';
  var choices=groups.map(function(group){
    var options=group.options.map(function(option){
      return '<button type="button" class="plan-picker-option" role="option" tabindex="-1" aria-selected="'+(option.id===value)+'" data-a="choosePlanOption" data-value="'+esc(option.id)+'"'+
        (option.defaultUnit?' data-unit="'+esc(option.defaultUnit)+'"':'')+'><span>'+esc(option.name)+'</span>'+icon('check')+'</button>';
    }).join('');
    return group.name?'<div class="plan-picker-group" role="group" aria-label="'+esc(group.name)+'"><div class="plan-picker-caption" aria-hidden="true">'+esc(group.name)+'</div>'+options+'</div>':options;
  }).join('');
  return {button:button,panel:'<div class="plan-picker-panel" id="'+id+'" data-field="'+field+'" role="listbox" aria-label="'+label+'" hidden inert>'+choices+'</div>'};
}
function planPickerButton(form,field){
  return form.querySelector('.plan-picker-trigger[data-field="'+field+'"]');
}
function planPickerPanel(button){
  return document.getElementById(button.getAttribute('aria-controls'));
}
function pickerFrame(panel){
  var style=window.getComputedStyle(panel);
  return {opacity:style.opacity,transform:style.transform};
}
function clearPanelMotion(panel){
  if(panel.getAnimations)panel.getAnimations().forEach(function(animation){animation.cancel();});
}
function hidePlanPicker(panel,motion){
  var frame=motion?pickerFrame(panel):null;
  clearPanelMotion(panel);
  panel.inert=true;
  var exit=motion&&animateUi(panel,[frame,{opacity:0,transform:'translateY(5px) scale(.99)'}],140,{fill:'forwards'});
  if(exit)exit.onfinish=function(){if(panel.inert)panel.hidden=true;};
  else panel.hidden=true;
}
function closePlanPicker(form,motion){
  var button=form.querySelector('.plan-picker-trigger[aria-expanded="true"]');
  if(!button)return null;
  button.setAttribute('aria-expanded','false');
  hidePlanPicker(planPickerPanel(button),motion);
  return button;
}
function focusPlanOption(panel,option,focus,opening){
  var previous=panel.querySelector('[tabindex="0"]');
  if(previous)previous.tabIndex=-1;
  option.tabIndex=0;
  var start=option.offsetTop,end=start+option.offsetHeight;
  if(opening){
    var group=option.closest('.plan-picker-group'),groupTop=group?group.offsetTop:start;
    var top=end-groupTop<=panel.clientHeight-4?groupTop:start;
    panel.scrollTop=end>panel.clientHeight?Math.max(0,top-4):0;
  }else if(start<panel.scrollTop)panel.scrollTop=start;
  else if(end>panel.scrollTop+panel.clientHeight)panel.scrollTop=end-panel.clientHeight;
  if(focus)option.focus({preventScroll:true});
}
function openPlanPicker(button,focus,motion){
  closePlanPicker(button.form);
  var panel=planPickerPanel(button),option=panel.querySelector('[aria-selected="true"]')||panel.querySelector('[role="option"]');
  if(!option)return;
  Array.prototype.forEach.call(button.form.querySelectorAll('.plan-picker-panel:not([hidden])'),function(other){
    if(other!==panel)hidePlanPicker(other);
  });
  var frame=panel.hidden?{opacity:0,transform:'translateY(7px) scale(.985)'}:pickerFrame(panel);
  clearPanelMotion(panel);
  panel.hidden=false;
  panel.inert=false;
  button.setAttribute('aria-expanded','true');
  var card=button.closest('.composer-card');
  if(card.scrollHeight>card.clientHeight){
    var clipped=button.getBoundingClientRect().bottom-card.getBoundingClientRect().bottom;
    if(clipped>0)card.scrollTop+=clipped+5;
  }
  if(motion)animateUi(panel,[frame,{opacity:1,transform:'none'}],185);
  focusPlanOption(panel,option,focus,true);
}
function setPlanPickerValue(form,field,value){
  var button=planPickerButton(form,field),panel=planPickerPanel(button);
  Array.prototype.forEach.call(panel.querySelectorAll('[role="option"]'),function(option){
    var active=option.dataset.value===value;
    option.setAttribute('aria-selected',String(active));
    if(active){
      var name=option.querySelector('span').textContent;
      form.elements[field].value=value;
      button.querySelector('.plan-picker-value strong').textContent=name;
      button.setAttribute('aria-label',panel.getAttribute('aria-label')+' '+name);
    }
  });
}
function composerInputFocused(form){
  var active=document.activeElement;
  return active&&active.form===form&&active.matches('input:not([type]),input[type="text"],input[type="number"]');
}
function keepComposerInputFocus(e){
  if(e.button===0&&e.target.closest('.plan-picker-trigger,.plan-picker-option,.composer-tool')&&composerInputFocused(e.currentTarget))e.preventDefault();
}
function planPickerKey(e){
  var form=e.currentTarget,option=e.target.closest('.plan-picker-option'),trigger=e.target.closest('.plan-picker-trigger');
  if(e.key==='Escape'){
    var button=closePlanPicker(form);
    if(button){e.preventDefault();e.stopPropagation();if(option)button.focus({preventScroll:true});}
    return;
  }
  if(option&&e.key==='Tab'){
    var owner=closePlanPicker(form);
    if(owner)owner.focus({preventScroll:true});
    return;
  }
  if(!/^(ArrowDown|ArrowUp|Home|End)$/.test(e.key)||!option&&!trigger)return;
  if(!option&&/^(Home|End)$/.test(e.key))return;
  e.preventDefault();e.stopPropagation();
  if(trigger){openPlanPicker(trigger,true);return;}
  var panel=option.closest('.plan-picker-panel');
  var choices=Array.prototype.slice.call(panel.querySelectorAll('[role="option"]'));
  var index=choices.indexOf(option);
  if(e.key==='Home')index=0;
  else if(e.key==='End')index=choices.length-1;
  else index=Math.max(0,Math.min(choices.length-1,index+(e.key==='ArrowDown'?1:-1)));
  focusPlanOption(panel,choices[index],true);
}
function validPlanDate(date){return /^\d{4}-\d{2}-\d{2}$/.test(date)&&ymd(parseYmd(date))===date;}
function planForm(plan,options){
  options=options||{};
  var assignment=options.assignment;
  if(plan&&!assignment&&!canEditSchedule(plan))return;
  var available=assignment?assignment.subjects:orderById(studyCatalog().subjects,S.subjectOrder,function(subject){return subject.id;});
  var categories=assignment?assignment.categories:studyCategories();
  var custom=assignment?assignment.units:customUnits();
  var fallback=plan&&(assignment?byId(available,plan.subjectId)||
    {id:plan.subjectId||'',name:plan.subjectName||'기존 과목'}:planSubject(plan));
  var s0=fallback||byId(available,options.subjectId)||available[0];
  if(!s0){
    if(assignment)return;
    if(!studyCategories().length){toast('먼저 학습 카테고리를 추가해 주세요.');categoryForm(null);return;}
    toast('먼저 과목을 추가해 주세요');subjectForm(null,null,options);return;
  }
  var date=options.date||(ui.tab==='today'?ui.date:ui.planDate);
  var p=plan||{subjectId:s0.id,date:date,endDate:options.endDate,unit:options.unit||currentPlanUnit(s0.unit,custom)};
  var canLinkReview=!assignment&&!p.managed,linkedReview=canLinkReview&&linkedPlanReview(p.id);
  var unitId=p.unit&&(assignment&&plan||unitInfo(p.unit,custom))?p.unit:currentPlanUnit(s0.unit,custom);
  var choices=available.map(function(subject){return {id:subject.id,name:subject.name,categoryId:subject.categoryId,defaultUnit:currentPlanUnit(subject.unit,custom)};});
  var groups=categories.map(function(c){
    return {name:c.name,options:choices.filter(function(subject){return subject.categoryId===c.id;})};
  }).filter(function(group){return group.options.length;});
  var other=choices.filter(function(s){return !byId(categories,s.categoryId);});
  if(other.length)groups.push({name:'미분류',options:other});
  if(fallback&&!byId(available,fallback.id))groups.unshift({name:'기존 계획의 과목',options:[fallback]});
  var unitKeys=unitIds(unitId,custom);
  if(unitKeys.indexOf(unitId)===-1)unitKeys.push(unitId);
  var units=unitKeys.map(function(id){return {id:id,name:(unitInfo(id,custom)||{}).name||id};});
  units.push({id:'custom',name:'직접 추가'});
  var subjectPicker=planPicker('subjectId','과목',s0.id,s0.name,groups);
  var unitPicker=planPicker('unit','단위',unitId,(unitInfo(unitId,custom)||{}).name||unitId,[{options:units}]);
  var input='<input name="content" maxlength="100" autocomplete="off" enterkeyhint="done" aria-label="진도 내용" value="'+esc(plan?planLabel(plan):'')+'" placeholder="'+esc(progressExample(unitId))+'">';
  var dateOption=assignment&&assignmentDateOption(p);
  var reminder=reminderOption(p,planEnd(p)!==p.date,assignment);
  var head='<div class="plan-composer-context">'+(dateOption?composerTool(dateOption):scheduleDateChip(p,!!plan))+composerTool(reminder)+'</div>';
  var body=composerEditor(head,input,'저장')+
    '<div class="plan-composer-fields">'+subjectPicker.button+unitPicker.button+(plan?composerDelete():'')+'</div>'+unitNameField()+
    composerPanels(dateOption?[dateOption,reminder]:[reminder]);
  if(canLinkReview){
    body+='<div class="plan-review">'+
      (linkedReview?'<div class="plan-review-heading">'+icon('repeat')+'복습 일정</div>':
        '<label class="plan-review-heading">'+icon('repeat')+'복습 일정 만들기<input type="checkbox" name="makeReview" aria-controls="plan-review-fields"></label>')+
      '<div id="plan-review-fields"'+(linkedReview?'':' hidden')+'>'+
        pickerField('복습 기준일','date','reviewDate',linkedReview?linkedReview.studyDate:planEnd(p))+
        '<p class="plan-review-hint">기준일로부터 '+REVIEW_DAYS.join('·')+'일 뒤에 복습해요.</p></div></div>';
  }
  if(assignment){
    if(plan&&!byId(available,plan.subjectId)){
      body+='<label class="fld" data-existing-subject-name'+(plan.subjectId&&plan.subjectName?' hidden data-fixed="true"':'')+'><span>기존 과목 이름</span>'+
        '<input name="subjectName" maxlength="60" value="'+esc(plan.subjectName)+'"></label>';
    }
    body+=assignmentFields(assignment,!plan);
  }else if(!plan&&memberView)body+=assignmentNoticeField();
  openSheet('공부 계획'+(plan?' 수정':' 추가'),body,function(fd){
    var current=plan&&!assignment&&scheduleById('plan',plan.id);
    var o=plan?(assignment?Object.assign({},plan):current&&current.managed===plan.managed?current:null):{id:uid(),done:false,date:p.date};
    var selected=fd.get('subjectId'),subject=(assignment?byId(available,selected):subj(selected))||(fallback&&fallback.id===selected?fallback:null);
    if(!o||!subject)return formError('과목 또는 계획을 찾을 수 없습니다.','subjectId');
    if(plan&&plan.managed)o=Object.assign({},plan);
    var text=fd.get('content').trim();
    if(!text)return formError('진도 내용을 입력해 주세요.');
    var review=canLinkReview&&linkedPlanReview(o.id);
    var usingReview=canLinkReview&&(review||fd.has('makeReview')||linkedReview);
    var reviewDate=fd.get('reviewDate');
    if(usingReview&&(!validPlanDate(reviewDate)||!reviewDates(reviewDate).every(validPlanDate))){
      return formError('복습 기준일을 확인해 주세요.');
    }
    var oldSubject=review&&planSubject(o);
    var usesPlanTitle=oldSubject&&review.title===planReviewTitle(oldSubject,planLabel(o));
    var unit=assignment&&plan&&fd.get('unit')===plan.unit?plan.unit:readUnit(fd,assignment||plan&&plan.managed,custom);
    if(!unit)return false;
    if(!plan&&p.endDate&&p.endDate>p.date)o.endDate=p.endDate;
    if(plan&&planLabel(o)!==text){delete o.from;delete o.to;delete o.n;}
    if(o.unit!==unit){delete o.from;delete o.to;delete o.n;}
    o.subjectId=selected;o.unit=unit;o.text=text;
    if(fd.get('remindAt'))o.remindAt=fd.get('remindAt');else delete o.remindAt;
    if(assignment){
      var dates=assignmentDates(fd);
      if(!dates)return false;
      o.date=dates.date;o.endDate=dates.endDate;
      o.subjectName=(fd.get('subjectName')||'').trim()||subject.name;
      if(unit==='custom')o.unitName=fd.get('unitName');
      return assignment.save(o,fd.has('memberCanEdit'),fd.has('sendAssignmentNotice'));
    }
    if(plan&&plan.managed){
      o.subjectName=subject.name;
      if(unit==='custom')o.unitName=fd.get('unitName');
      return memberScheduleChange('plan','edit',plan,{entry:o});
    }
    if(!plan){
      S.plans.push(o);
      if(memberView&&fd.has('sendAssignmentNotice'))memberView.assignmentNotices.add(o.id);
    }
    if(usingReview){
      if(review){
        review.studyDate=reviewDate;
        if(usesPlanTitle)review.title=planReviewTitle(subject,text);
      }else{
        S.reviews.push({id:uid(),planId:o.id,title:planReviewTitle(subject,text),studyDate:reviewDate,done:[]});
        toast('복습 일정 '+REVIEW_DAYS.length+'개를 등록했어요.');
      }
    }
    if(ui.tab==='subjects'&&!ui.studyManage&&!planOn(o,ui.planDate)){
      ui.planDate=o.date;
      if(dayDate)dayDate=o.date;
    }
  },assignment?assignment.remove:plan?function(){return removeEditableEntry('plan',plan.id);}:null,null,
  {composer:true,pointer:options.pointer,trigger:options.trigger,pickerPanels:subjectPicker.panel+unitPicker.panel,
    remote:!!assignment,calendar:!!assignment,removePrompt:assignment&&assignment.removePrompt});
  var form=$('#modal form');
  if(canLinkReview&&!linkedReview){
    var reviewFields=form.querySelector('#plan-review-fields');
    form.elements.makeReview.addEventListener('change',function(){
      reviewFields.hidden=!this.checked;
    });
  }
  form.addEventListener('keydown',planPickerKey);
  form.addEventListener('click',function(e){
    if(!e.target.closest('.plan-picker-trigger,.plan-picker-panel'))closePlanPicker(form,e.detail>0||e.pointerType==='touch');
  });
}
function subjectForm(s,categoryId,planOptions){
  if(s&&!editableStudy(s))return;
  var o=s||{name:'',categoryId:categoryId||(studyCategories()[0]||{}).id,unit:'lecture',total:''};
  var readColor;
  var body='<label class="fld"><span>과목명</span><input name="name" maxlength="40" value="'+esc(o.name)+'" placeholder="예: 민법, 회계원리"></label>'+studyCategorySelect(o.categoryId)+
    unitFields('기본 진도 단위',o.unit)+
    '<label class="fld"><span>전체 분량 (선택)</span><input type="number" inputmode="numeric" name="total" min="0" value="'+(o.total||'')+'" placeholder="예: 총 60강이면 60" aria-describedby="subjectTotalHint"></label>'+
    '<div class="note" id="subjectTotalHint">전체 강의 수나 분량을 모르면 비워 두세요. 과목 수정에서 나중에 입력할 수 있습니다.</div>'+
    subjectColorField(o.color);
  openSheet('과목'+(s?' 수정':' 추가'),body,function(fd){
    var name=fd.get('name').trim(),id=fd.get('categoryId'),total=Number(fd.get('total'));
    if(!name)return formError('과목명을 입력해 주세요.');
    if(!byId(studyCategories(),id))return formError('먼저 학습 카테고리를 추가해 주세요.');
    if(total<0||total%1)return formError('전체 분량을 0 이상의 정수로 입력해 주세요.');
    if(studyCatalog().subjects.some(function(x){return (!s||x.id!==s.id)&&x.categoryId===id&&x.name===name;}))return formError('이 카테고리에 같은 과목명이 있습니다.');
    var color=readColor();
    if(color===null)return false;
    var x=s?subj(s.id):{id:uid()};if(!editableStudy(x))return formError('이 과목을 수정할 수 없어요.');
    var unit=readUnit(fd,x.managed);if(!unit)return false;
    if(x.managed)return memberManagedChange('study','subject','edit',s,{entry:{
      name:name,categoryId:id,unit:unit,unitName:fd.get('unitName'),total:total,color:color
    }});
    x.name=name;x.categoryId=id;x.unit=unit;x.total=total;
    setBlockColor(x,color);
    if(!s){
      S.subjects.push(x);
      if(!planOptions){ui.tab='subjects';ui.studyManage=true;ui.subjectId=x.id;}
    }
    return x;
  },s?function(){
    var current=subj(s.id);
    if(!editableStudy(current))return formError('이 과목을 삭제할 수 없어요.');
    if(current.managed||memberView)return memberManagedChange('study','subject','remove',s).then(function(){ui.subjectId=null;});
    S.subjects=S.subjects.filter(function(x){return x.id!==s.id;});
    S.plans=S.plans.filter(function(x){return x.subjectId!==s.id;});
    ui.subjectId=null;
  }:null,planOptions?function(saved){planOptions.subjectId=saved.id;planForm(null,planOptions);}:null,
  planOptions&&planOptions.pointer!==undefined?{pointer:planOptions.pointer,trigger:planOptions.trigger}:null);
  var form=$('#modal form');
  form.classList.add('subject-sheet');
  readColor=bindSubjectPalette(form);
}
function categoryForm(c){
  if(c&&!editableStudy(c))return;
  var body='<label class="fld"><span>카테고리 이름</span><input name="name" maxlength="30" value="'+esc(c&&c.name)+'" placeholder="예: 백구팀 강의"></label>';
  var canDelete=c&&(c.managed||studyCategories().length>1)&&!subjectsIn(c.id).length;
  openSheet('학습 카테고리'+(c?' 수정':' 추가'),body,function(fd){
    var name=fd.get('name').trim();if(!name)return formError('이름을 입력해 주세요.');
    if(studyCategories().some(function(x){return (!c||x.id!==c.id)&&x.name===name;}))return formError('이미 사용 중인 이름입니다.');
    var x=c?byId(studyCategories(),c.id):{id:uid()};if(!editableStudy(x))return formError('이 카테고리를 수정할 수 없어요.');
    if(x.managed)return memberManagedChange('study','category','edit',c,{entry:{name:name}});
    x.name=name;x.scope='study';if(!c)S.categories.push(x);
  },canDelete?function(){
    var current=byId(studyCategories(),c.id);
    if(!editableStudy(current)||subjectsIn(c.id).length)return formError('이 카테고리를 삭제할 수 없어요.');
    if(current.managed||memberView)return memberManagedChange('study','category','remove',c);
    S.categories=S.categories.filter(function(x){return x.id!==c.id;});
  }:null);
}
function reviewForm(entry,pointer,trigger){
  var body='<label class="fld"><span>공부한 내용</span><input name="title" maxlength="100" autocomplete="off" value="'+esc(entry&&entry.title)+'" placeholder="예: 교육학 1강 형성평가"></label>'+
    pickerField('공부한 날짜','date','studyDate',entry?entry.studyDate:ui.date)+
    '<div class="review-date-preview"><h4>복습 일정</h4><ul class="review-dates" aria-live="polite"></ul></div>';
  var form=openSheet(entry?'복습 수정':'복습 등록',body,function(fd){
    var title=(fd.get('title')||'').trim(),date=fd.get('studyDate');
    if(!title||title.length>100)return formError('공부한 내용을 1~100자로 입력해 주세요.');
    if(!validPlanDate(date)||!reviewDates(date).every(validPlanDate))return formError('공부한 날짜를 확인해 주세요.');
    if(entry){
      var current=byId(S.reviews,entry.id);
      if(!current)return formError('복습 기록을 찾을 수 없어요.');
      current.title=title;current.studyDate=date;
    }else{
      S.reviews.push({id:uid(),title:title,studyDate:date,done:[]});
      toast('복습 일정 '+REVIEW_DAYS.length+'개를 등록했어요.');
    }
  },entry?function(){S.reviews=S.reviews.filter(function(item){return item.id!==entry.id;});}:null,null,
  {pointer:pointer,trigger:trigger,removePrompt:'이 공부 기록의 복습 일정과 완료 기록을 모두 삭제할까요?'});
  var input=form.elements.studyDate,preview=form.querySelector('.review-dates');
  function updateDates(){
    var dates=validPlanDate(input.value)?reviewDates(input.value):[];
    if(!dates.length||!dates.every(validPlanDate)){preview.innerHTML='';return;}
    var firstStudy='<li class="chip review-start"><span>첫 공부</span><time datetime="'+input.value+'">'+shortDate(input.value)+'</time></li>';
    preview.innerHTML=firstStudy+dates.map(function(date,index){
      var round=index+1,done=entry&&entry.done.indexOf(round)>=0;
      return '<li class="chip"'+(done?' data-done':'')+'><span>'+round+'차</span><time datetime="'+date+'">'+shortDate(date)+'</time>'+
        (done?'<span class="visually-hidden">완료</span>'+icon('check'):'')+'</li>';
    }).join('');
  }
  input.addEventListener('input',updateDates);
  input.addEventListener('change',updateDates);
  updateDates();
}

/* ---------- actions ---------- */
function moveSubject(id,targetId){
  var subject=subj(id),target=subj(targetId);
  if(!subject||!target||subject===target||subject.categoryId!==target.categoryId)return;
  var list=subjectsIn(subject.categoryId),to=list.indexOf(target);
  list.splice(list.indexOf(subject),1);list.splice(to,0,subject);
  var ids=list.map(function(s){return s.id;});
  S.subjectOrder=ids.concat((Array.isArray(S.subjectOrder)?S.subjectOrder:[]).filter(function(id){return ids.indexOf(id)===-1&&subj(id);}));
  save();render();
  var handles=document.querySelectorAll('.subject-handle');
  Array.prototype.some.call(handles,function(handle){
    if(handle.dataset.id!==id)return false;
    handle.focus({preventScroll:true});return true;
  });
}
function moveTodayTask(id,targetId,kind,date){
  var list;
  if(kind==='routine'){
    list=orderById(allItems().filter(function(it){return it.type==='routine';}),S.routineOrder,function(it){return it.id;})
      .map(function(it){return it.id;});
  }else{
    var tasks=tasksFor(date);
    list=orderedDayRows(kind==='plan'?tasks.plans:tasks.todos,kind,date).map(function(row){return row.ref.id;});
  }
  var from=list.indexOf(id),to=list.indexOf(targetId);
  if(from<0||to<0||from===to)return;
  list.splice(from,1);list.splice(to,0,id);
  if(kind==='routine')S.routineOrder=list;
  else{
    if(!S.taskOrder[date])S.taskOrder[date]={};
    S.taskOrder[date][kind]=list;
  }
  save();render();
  Array.prototype.some.call(document.querySelectorAll('.task-handle'),function(handle){
    if(handle.dataset.id!==id)return false;
    handle.focus({preventScroll:true});return true;
  });
}
function orderTileId(tile){return tile.dataset.subjectId||tile.dataset.itemId||tile.dataset.paletteId;}
function moveOrderTile(tile,target){
  if(tile.dataset.paletteId){
    var list=tile.parentNode;
    if(tile.compareDocumentPosition(target)&Node.DOCUMENT_POSITION_FOLLOWING)target.after(tile);else target.before(tile);
    Array.prototype.forEach.call(list.children,function(row){
      row.querySelector('[data-direction="up"]').disabled=!row.previousElementSibling;
      row.querySelector('[data-direction="down"]').disabled=!row.nextElementSibling;
    });
    var position=Array.prototype.indexOf.call(list.children,tile)+1;
    list.parentNode.querySelector('.palette-order-status').textContent=tile.querySelector('.palette-order-name').textContent+' '+position+'번째';
    var order=Array.prototype.map.call(list.children,orderTileId);
    S.blockPalette=orderById(S.blockPalette,order,function(entry){return entry.id;});
    save();render();
    tile.querySelector('.palette-order-handle').focus({preventScroll:true});
  }else if(tile.dataset.subjectId)moveSubject(orderTileId(tile),orderTileId(target));
  else moveTodayTask(orderTileId(tile),orderTileId(target),tile.dataset.kind,tile.dataset.date);
}
function orderMenu(trigger){
  var tile=trigger.closest('.subject-tile,.swipe-row'),subject=subj(tile.dataset.subjectId);
  var title=subject?subject.name:tile.querySelector('.row-title').textContent;
  var action=subject?'moveSubject':'moveTask';
  var scope=subject?'':' data-kind="'+tile.dataset.kind+'" data-date="'+esc(tile.dataset.date)+'"';
  var choices=[{tile:tile.previousElementSibling,mark:'up',title:'위로 이동'},
    {tile:tile.nextElementSibling,mark:'down',title:'아래로 이동'}].map(function(choice){
    if(!choice.tile)return '';
    return '<button type="button" data-a="'+action+'" data-id="'+esc(orderTileId(tile))+'" data-target="'+esc(orderTileId(choice.tile))+'"'+scope+'><span class="section-mark">'+icon(choice.mark)+'</span><span>'+choice.title+'</span></button>';
  }).join('');
  openSheet(esc(title)+' 순서 변경','<div class="menu">'+choices+'</div>');
}
var subjectDrag=null,suppressSubjectClick=null;
function orderScrollTop(drag){return drag.scroller?drag.scroller.scrollTop:window.scrollY;}
function paintSubjectDrag(drag){
  var rect=drag.rects[drag.from],first=drag.rects[0],last=drag.rects[drag.rects.length-1];
  var delta=drag.y+orderScrollTop(drag)-drag.startY;
  var moved=Math.max(first.top-rect.top,Math.min(delta,last.bottom-rect.bottom));
  var center=(rect.top+rect.bottom)/2+moved,step=moved<0?-1:1,to=drag.from;
  for(var i=to+step;i>=0&&i<drag.rects.length;i+=step){
    var next=(drag.rects[i].top+drag.rects[i].bottom)/2;
    if((center-next)*step<0)break;
    to=i;
  }
  if(moved===first.top-rect.top&&moved<0)to=0;
  if(moved===last.bottom-rect.bottom&&moved>0)to=drag.rects.length-1;
  drag.to=to;
  drag.rows.forEach(function(row,i){
    var y=i===drag.from?moved:i>drag.from&&i<=to?-drag.space:i<drag.from&&i>=to?drag.space:0;
    row.style.transform=y?'translateY('+Math.round(y)+'px)':'';
  });
}
function startSubjectDrag(drag){
  drag.active=true;drag.list.classList.add('sorting');drag.tile.classList.add('dragging');
  function frame(){
    if(!drag.list.isConnected){endSubjectDrag(false);return;}
    var bounds=drag.scroller&&drag.scroller.getBoundingClientRect();
    var bottom=bounds?Math.min(window.innerHeight,bounds.bottom)-82:window.innerHeight-95;
    var top=bounds?Math.max(0,bounds.top)+52:54;
    var scrollTarget=drag.scroller||window;
    if(drag.y>bottom)scrollTarget.scrollBy(0,Math.min(14,(drag.y-bottom)*.35));
    else if(drag.y<top)scrollTarget.scrollBy(0,-Math.min(14,(top-drag.y)*.35));
    paintSubjectDrag(drag);
    drag.frame=requestAnimationFrame(frame);
  }
  frame();
}
function endSubjectDrag(commit){
  var drag=subjectDrag;
  if(!drag)return;
  subjectDrag=null;clearTimeout(drag.timer);cancelAnimationFrame(drag.frame);
  if(!drag.active)return;
  suppressSubjectClick=orderTileId(drag.tile);
  drag.list.classList.remove('sorting');drag.tile.classList.remove('dragging');
  drag.rows.forEach(function(row){row.style.transform='';});
  if(commit&&drag.from!==drag.to)moveOrderTile(drag.tile,drag.rows[drag.to]);
}
document.addEventListener('pointerdown',function(e){
  var handle=e.target.closest('.subject-handle,.task-handle,.palette-order-handle');
  if(!handle||!e.isPrimary||e.button!==0)return;
  var modal=topModal(),scroller=handle.closest('.palette-order-sheet');
  if(modal&&(!scroller||!modal.contains(handle)))return;
  endSubjectDrag(false);suppressSubjectClick=null;
  var tile=handle.closest('.subject-tile,.swipe-row,.palette-order-row'),list=tile.parentNode,rows=Array.prototype.slice.call(list.children);
  if(rows.length<2)return;
  var scrollTop=scroller?scroller.scrollTop:window.scrollY;
  var rects=rows.map(function(row){var r=row.getBoundingClientRect();return {top:r.top+scrollTop,bottom:r.bottom+scrollTop};});
  var from=rows.indexOf(tile),gap=rects[1].top-rects[0].bottom;
  var drag={id:e.pointerId,tile:tile,list:list,scroller:scroller,rects:rects,rows:rows,from:from,to:from,
    space:rects[from].bottom-rects[from].top+gap,y:e.clientY,startY:e.clientY+scrollTop};
  subjectDrag=drag;handle.setPointerCapture(e.pointerId);
  drag.timer=setTimeout(function(){startSubjectDrag(drag);},240);
});
document.addEventListener('pointermove',function(e){
  var drag=subjectDrag;
  if(!drag||drag.id!==e.pointerId)return;
  drag.y=e.clientY;
  if(!drag.active&&e.pointerType==='mouse'&&Math.abs(drag.y+orderScrollTop(drag)-drag.startY)>6){
    clearTimeout(drag.timer);startSubjectDrag(drag);
  }
});
document.addEventListener('pointerup',function(e){
  var drag=subjectDrag;
  if(!drag||drag.id!==e.pointerId)return;
  if(drag.active){drag.y=e.clientY;paintSubjectDrag(drag);}
  endSubjectDrag(drag.list.isConnected);
});
document.addEventListener('pointercancel',function(e){if(subjectDrag&&subjectDrag.id===e.pointerId)endSubjectDrag(false);});
function removeEntry(kind,id){
  if(kind==='plan'){
    S.plans=S.plans.filter(function(plan){return plan.id!==id;});
    var review=linkedPlanReview(id);
    if(review)delete review.planId;
  }
  else{
    S.items=S.items.filter(function(item){return item.id!==id;});
    Object.keys(S.done).forEach(function(date){delete S.done[date][id];if(!Object.keys(S.done[date]).length)delete S.done[date];});
  }
  if(kind==='routine')S.routineOrder=S.routineOrder.filter(function(other){return other!==id;});
  else Object.keys(S.taskOrder).forEach(function(date){
    var order=S.taskOrder[date];
    if(!order||!Array.isArray(order[kind]))return;
    order[kind]=order[kind].filter(function(other){return other!==id;});
    if(!order[kind].length)delete order[kind];
    if(!Object.keys(order).length)delete S.taskOrder[date];
  });
}
function removeEditableEntry(kind,id){
  var entry=scheduleById(kind,id);
  if(!canEditSchedule(entry))return formError('이미 삭제됐거나 수정 권한이 없는 일정이에요.');
  if(entry.managed)return memberScheduleChange(kind,'remove',entry).then(function(){removeEntry(kind,id);});
  removeEntry(kind,id);
}
function showEntryDelete(kind,id,pointer,trigger){
  var entry=scheduleById(kind,id);
  if(!canEditSchedule(entry)||kind!=='plan'&&entry.type!==kind)return;
  var title=kind==='plan'?planLabel(entry):entry.title;
  var label=kind==='routine'?'루틴':'계획';
  var detail=kind==='routine'?'반복 일정과 완료 기록도 함께 삭제돼요.':planEnd(entry)!==entry.date?'기간 전체의 계획이 삭제돼요.':'';
  openSheet(label+' 삭제','<p class="entry-delete-copy"><strong>'+esc(title)+'</strong> 항목을 삭제할까요?</p>'+(detail?'<p class="note">'+detail+'</p>':''),function(){
    return removeEditableEntry(kind,id);
  },null,function(){closeSheet(pointer);toast(label+'을 삭제했어요.');},
  {pointer:pointer,trigger:trigger,confirmLabel:'삭제하기',destructive:true});
}
function focusPlanDay(){var button=$(':is([data-a="planDay"],[data-a="studyDay"])[aria-pressed="true"]');if(button)button.focus({preventScroll:true});}
function focusPlanTransfer(){var title=$('#planTransferTitle');if(title)title.focus();}
function closeCalendarPicker(restoreFocus){
  var options=$('#calendarViewOptions'),button=$('#calendarViewButton');
  if(!options||options.hidden)return;
  options.hidden=true;button.setAttribute('aria-expanded','false');
  if(restoreFocus)button.focus({preventScroll:true});
}
function showPlanMenu(id,pointer,trigger){
  var plan=scheduleById('plan',id),subject=plan&&planSubject(plan);
  if(!dayDate||!subject||!canEditSchedule(plan))return;
  var menu=[{mark:'edit',label:'계획 수정',action:'edit'},
    {mark:'move',label:'날짜 옮기기',action:'startPlanTransfer'},
    {mark:'copy',label:'계획 복제',action:'startPlanTransfer'},
    {mark:'trash',label:'삭제',action:'deleteEntry'}].filter(function(option){
    return option.mark!=='copy'||!studyCatalog().archivedSubjects.has(plan.subjectId);
  }).map(function(option){
    return '<button type="button"'+(option.mark==='trash'?' class="menu-danger"':'')+' data-a="'+option.action+'" data-mode="'+option.mark+'" data-kind="plan" data-id="'+esc(id)+'"><span class="section-mark">'+icon(option.mark)+'</span><span><b>'+option.label+'</b></span>'+icon('right')+'</button>';
  }).join('');
  openSheet(esc(subject.name+' · '+planLabel(plan)),'<div class="menu">'+menu+'</div>',null,null,null,{pointer:pointer,trigger:trigger});
}
function startPlanTransfer(id,mode,pointer){
  if(!dayDate||!canEditSchedule(scheduleById('plan',id))){closeSheet(pointer);toast('이 계획을 옮길 수 없어요.');return;}
  ui.planTransfer={id:id,mode:mode,returnDate:dayDate};
  render();closeSheet(pointer);closeDay(pointer);
}
function previewPlanTransfer(date,pointer,trigger){
  var request=ui.planTransfer,plan=scheduleById('plan',request.id),copy=request.mode==='copy';
  var subject=plan&&planSubject(plan);
  if(!subject){ui.planTransfer=null;render();toast('이 계획을 찾을 수 없어요.');return;}
  if(!copy&&plan.date===date){toast('이미 이 날짜에 있는 계획이에요.');return;}
  var startBefore=plan.date,endBefore=planEnd(plan),label=planLabel(plan);
  var end=addDays(date,diffDays(endBefore,startBefore));
  if(!validPlanDate(end)){toast('이 날짜에는 계획을 배치할 수 없어요.');return;}
  function fullDates(start,last){
    return start.slice(0,4)+'년 '+dateLabel(start)+(last===start?'':' ~ '+(last.slice(0,4)!==start.slice(0,4)?last.slice(0,4)+'년 ':'')+dateLabel(last));
  }
  var origin=pointer&&trigger?trigger.getBoundingClientRect():null;
  var body='<p class="transfer-preview-title">'+esc(subject.name+' · '+label)+'</p><div class="transfer-preview">'+
    '<div><span>기존 일정</span><strong>'+esc(fullDates(startBefore,endBefore))+'</strong></div>'+
    '<div><span>'+(copy?'복제될 일정':'옮겨질 일정')+'</span><strong>'+esc(fullDates(date,end))+'</strong></div></div>';
  openSheet(copy?'계획 복제 확인':'날짜 옮기기 확인',body,function(){
    var current=scheduleById('plan',request.id);
    if(!canEditSchedule(current)||!planSubject(current))return formError('이 계획을 찾을 수 없어요.');
    if(copy&&studyCatalog().archivedSubjects.has(current.subjectId))return formError('삭제된 과목의 계획은 복제할 수 없어요.');
    if(current.date!==startBefore||planEnd(current)!==endBefore||current.subjectId!==subject.id||planLabel(current)!==label){
      return formError('계획이 변경됐어요. 날짜를 다시 선택해 주세요.');
    }
    var target=copy?Object.assign({},current,{id:uid(),done:false}):current;
    target.date=date;
    if(end===date)delete target.endDate;else target.endDate=end;
    if(copy){
      ['managed','origin','editable','version'].forEach(function(key){delete target[key];});
      S.plans.push(target);
    }else if(current.managed){
      target.text=planLabel(current);
      return memberScheduleChange('plan','edit',current,{entry:target}).then(function(){ui.planTransfer=null;ui.planDate=date;});
    }else{
      var review=linkedPlanReview(current.id);
      if(review&&review.studyDate===endBefore&&!review.done.length&&reviewDates(end).every(validPlanDate))review.studyDate=end;
    }
    ui.planTransfer=null;ui.planDate=date;
  },null,function(){
    closeSheet();openDay(date,pointer,origin);toast(copy?'계획을 복제했어요.':'계획을 옮겼어요.');
  },{pointer:pointer,trigger:trigger,confirmLabel:copy?'복제하기':'옮기기'});
}
function cancelPlanTransfer(pointer){
  if(!ui.planTransfer)return;
  var date=ui.planTransfer.returnDate;
  ui.planTransfer=null;
  switchPlanDate(date,pointer);openDay(date,pointer);
}
function finishPlanRange(first,last){
  switchPlanDate(first,true);focusPlanDay();
  openCalendarAdd(first,last,true);
}
function calendarEntryMenu(includeRoutine,attributes){
  var options=[{kind:'plan',mark:'subjects',title:'공부 계획'},{kind:'todo',mark:'task',title:'생활 계획'}];
  if(includeRoutine)options.push({kind:'routine',mark:'repeat',title:'루틴'});
  return '<div class="menu">'+options.map(function(option){
    return '<button type="button" '+attributes(option.kind)+'><span class="section-mark">'+icon(option.mark)+'</span>'+
      '<span><b>'+option.title+'</b></span>'+icon('right')+'</button>';
  }).join('')+'</div>';
}
function openCalendarAdd(date,endDate,pointer,trigger){
  if(S.calendarView!=='all'){
    A.addCalendarEntry({kind:S.calendarView==='life'?'todo':'plan',date:date,endDate:endDate},pointer,trigger);
    return;
  }
  var choices=calendarEntryMenu(false,function(kind){
    return 'data-a="addCalendarEntry" data-kind="'+kind+'" data-date="'+esc(date)+'"'+(endDate?' data-end-date="'+esc(endDate)+'"':'');
  });
  openSheet('일정 추가',scheduleDateChip({date:date,endDate:endDate})+choices,null,null,null,{pointer:pointer,trigger:trigger});
}
var A={
  openNotices:function(d,pointer,trigger){
    var notices=management.notices.map(function(notice){
      return '<article class="member-notice-article"><h3>'+esc(notice.title)+'</h3><span class="sm">'+esc(dateLabel(ymd(new Date(notice.publishedAt))))+'</span>'+noticeContents(notice)+'</article>';
    }).join('');
    openSheet('공지사항',notices||'<div class="empty">게시된 공지가 없어요.</div>',null,null,null,{pointer:pointer,trigger:trigger});
    watchNoticeGalleries(true);
  },
  snoozeNotice:function(d,pointer,trigger){
    var user=fb.user;
    trigger.disabled=true;
    plannerCall('plannerMember',{action:'snoozeNotice',id:d.id}).then(function(){
      if(fb.user!==user)return;
      ++management.noticeSequence;
      var notice=byId(management.notices,d.id);
      if(notice)notice.showOnOpen=false;
      if(trigger.isConnected)closeSheet(pointer);
      toast('24시간 동안 이 공지 팝업을 숨겼어요.');
    }).catch(function(error){
      if(!trigger.isConnected)return;
      if(error.code==='functions/not-found'){closeSheet(pointer);return;}
      trigger.disabled=false;toast('24시간 숨김을 저장하지 못했어요. 다시 시도해 주세요.');
    });
  },
  tab:function(d,pointer){
    var changed=ui.tab!==d.tab;
    var returning=d.tab==='subjects'&&(ui.studyManage||ui.subjectId||ui.studyDate);
    if(changed)ui.planTransfer=null;
    $('#tabbar').classList.toggle('tab-moving',pointer&&changed);
    ui.tab=d.tab;ui.studyDate=null;
    if(d.tab==='subjects'){ui.subjectId=null;ui.studyManage=false;}
    window.scrollTo(0,0);
    renderScreen(pointer&&(changed||returning));
  },
  date:function(d){ui.date=d.d;render();},
  weekShift:function(d){ui.date=addDays(ui.date,+d.n);render();},
  goToday:function(){ui.date=today();render();},
  todayScope:function(d){ui.todayScope=d.id;render();$('[data-a="todayScope"][aria-pressed="true"]').focus();},
  timetableAdd:function(d,pointer,trigger){
    timetableForm({day:new Date().getDay(),start:'09:00',end:'10:00'},pointer,trigger);
  },
  timetableEdit:function(d,pointer,trigger){
    var entry=byId(S.timetable,d.id);
    if(entry)timetableForm(entry,pointer,trigger);
  },
  addReview:function(d,pointer,trigger){reviewForm(null,pointer,trigger);},
  editReview:function(d,pointer,trigger){
    var review=byId(S.reviews,d.id);
    if(review)reviewForm(review,pointer,trigger);
  },
  openReviews:function(d,pointer,trigger){
    var records=S.reviews.slice().sort(function(a,b){return b.studyDate.localeCompare(a.studyDate);});
    var rows=records.map(function(review){
      return '<button type="button" class="hrow review-record" data-a="editReview" data-id="'+esc(review.id)+'" aria-haspopup="dialog">'+
        '<span class="l">'+esc(review.title)+'<small>'+dateLabel(review.studyDate)+' 공부</small></span>'+
        '<span class="r">'+review.done.length+'/'+REVIEW_DAYS.length+' 완료</span>'+icon('right')+'</button>';
    }).join('');
    openSheet('등록한 복습',rows||'<div class="empty">등록한 복습이 없어요.</div>',null,null,null,{pointer:pointer,trigger:trigger});
  },
  openReviewWeek:function(d,pointer,trigger){
    var date=validPlanDate(d.date)?d.date:today();
    var form=openSheet('복습 모아보기','<div id="reviewWeek" data-date="'+date+'"></div>',null,null,null,{pointer:pointer,trigger:trigger});
    renderReviewWeek(form.querySelector('#reviewWeek'));
  },
  selectReviewDay:function(d,pointer,trigger){
    var view=trigger.closest('#reviewWeek'),nav=d.weekNav;
    view.dataset.date=d.date;
    renderReviewWeek(view);
    view.querySelector(nav?'[data-week-nav="'+nav+'"]':'.day[aria-pressed="true"]').focus({preventScroll:true});
  },
  toggleReview:function(d,pointer,trigger){
    var review=byId(S.reviews,d.id),round=Number(d.round);
    if(!review||reviewDates(review.studyDate)[round-1]!==d.date)return;
    var index=review.done.indexOf(round),view=trigger.closest('#reviewWeek,#day-modal')||$('#app');
    if(index<0)review.done.push(round);else review.done.splice(index,1);
    save();
    if(view.id==='reviewWeek')renderReviewWeek(view);else render();
    var buttons=view.querySelectorAll('[data-a="toggleReview"]');
    var button=Array.prototype.find.call(buttons,function(item){return item.dataset.id===d.id&&item.dataset.round===d.round;});
    if(!button)return;
    button.focus({preventScroll:true});
    if(pointer&&index<0)animateUi(button,[{transform:'scale(.88)'},{transform:'scale(1)'}],150);
  },
  toggle:function(d,pointer,trigger){
    var inDay=!!trigger.closest('#day-modal');
    var ringBefore=pointer?$('.ring-value'):null;
    var previous=ringBefore&&ringBefore.getAttribute('stroke-dasharray');
    if(d.kind==='plan'){
      var p=scheduleById('plan',d.id);
      if(!p)return;
      if(p.managed){
        trigger.disabled=true;
        memberScheduleChange('plan','complete',p,{done:!p.done}).then(render,function(error){toast(managementError(error));})
          .then(function(){trigger.disabled=false;});
        return;
      }
      p.done=!p.done;
    }
    else{
      var it=scheduleById(d.kind,d.id),date=d.date||ui.date;
      if(!it||!isSched(it,date))return;
      var key=completionDate(it,date);
      if(!S.done[key])S.done[key]={};
      if(S.done[key][it.id])delete S.done[key][it.id];
      else S.done[key][it.id]=1;
      if(!Object.keys(S.done[key]).length)delete S.done[key];
    }
    save();render();
    var buttons=$(inDay?'#day-modal':'#app').querySelectorAll('[data-a="toggle"]');
    for(var i=0;i<buttons.length;i++)if(buttons[i].dataset.id===d.id&&buttons[i].dataset.kind===d.kind){
      buttons[i].focus();
      if(pointer&&buttons[i].getAttribute('aria-pressed')==='true'){
        animateUi(buttons[i],[{transform:'scale(.88)'},{transform:'scale(1)'}],150);
      }
      break;
    }
    var ring=previous&&$('.ring-value');
    if(ring){
      var target=ring.getAttribute('stroke-dasharray');
      if(target!==previous)animateUi(ring,[{strokeDasharray:previous},{strokeDasharray:target}],230);
    }
  },
  edit:function(d,pointer,trigger){
    var entry=scheduleById(d.kind,d.id);
    if(!canEditSchedule(entry))return;
    if(d.kind==='plan')planForm(entry,{pointer:pointer,trigger:trigger});
    else itemForm(entry.type,entry,{pointer:pointer,trigger:trigger});
  },
  add:function(d,pointer,trigger){
    var choices=ui.todayScope==='study'?[
      {action:'addPlan',mark:'subjects',title:'공부 계획',description:'과목과 진도 정하기'},
      {action:'addReview',mark:'repeat',title:'복습',description:'공부한 내용을 등록해 복습 일정 만들기'}
    ]:[
      {action:'addTodo',mark:'task',title:'생활 계획',description:'선택한 날짜에 한 번 하는 일정'},
      {action:'addRoutine',mark:'repeat',title:'루틴',description:'요일별 또는 일정한 간격으로 반복'}
    ];
    var options=choices.map(function(option){
      return '<button type="button" data-a="'+option.action+'"><span class="section-mark">'+icon(option.mark)+'</span><span><b>'+option.title+'</b><small>'+option.description+'</small></span>'+icon('right')+'</button>';
    }).join('');
    openSheet('일정 추가','<div class="menu">'+options+'</div>',null,null,null,{pointer:pointer,trigger:trigger});
  },
  addTodo:function(d,pointer,trigger){itemForm('todo',null,{composer:true,date:ui.date,pointer:pointer,trigger:trigger});},
  quickAddTodo:function(d,pointer,trigger){itemForm('todo',null,{composer:true,pointer:pointer,trigger:trigger});},
  composerOption:function(d,pointer,trigger){
    if(pointer&&!composerInputFocused(trigger.form))trigger.focus({preventScroll:true});
    showComposerOption(trigger,trigger.getAttribute('aria-expanded')!=='true',pointer);
  },
  togglePlanPicker:function(d,pointer,trigger){
    if(trigger.getAttribute('aria-expanded')==='true')closePlanPicker(trigger.form,pointer);
    else openPlanPicker(trigger,!pointer||!composerInputFocused(trigger.form),pointer);
  },
  choosePlanOption:function(d,pointer,option){
    var form=option.form,field=option.closest('.plan-picker-panel').dataset.field;
    var changed=form.elements[field].value!==d.value;
    setPlanPickerValue(form,field,d.value);
    if(field==='subjectId'&&changed){
      if(option.dataset.unit)setPlanPickerValue(form,'unit',option.dataset.unit);
      var existingName=form.querySelector('[data-existing-subject-name]');
      if(existingName)existingName.hidden=Boolean(option.dataset.unit)||existingName.dataset.fixed==='true';
    }
    var trigger=closePlanPicker(form,pointer);
    syncUnitFields(form);
    if(field==='unit'&&d.value==='custom')form.elements.unitName.focus({preventScroll:true});
    else if(pointer)form.elements.content.focus({preventScroll:true});
    else if(trigger)trigger.focus({preventScroll:true});
  },
  addRoutine:function(d,pointer,trigger){itemForm('routine',null,{date:ui.date,pointer:pointer,trigger:trigger});},
  addPlan:function(d,pointer,trigger){
    planForm(null,{subjectId:d.subject||ui.subjectId,date:dayDate,pointer:pointer,trigger:trigger});
  },
  calendarAdd:function(d,pointer,trigger){
    openCalendarAdd(validPlanDate(d.date)?d.date:ui.planDate,null,pointer,trigger);
  },
  openStudyTime:function(d,pointer){openStudyTimeScreen(pointer,'#studyTimeTitle');},
  backFromStudyTime:function(d,pointer){
    ui.studyDate=null;
    window.scrollTo(0,0);renderScreen(pointer);
    $('[data-a="openStudyTime"]').focus({preventScroll:true});
  },
  studyTimerToggle:function(d,pointer){
    var now=Date.now(),timer=S.studyTime.timer;
    if(!timer){
      S.studyTime.timer={elapsed:0,runningSince:now};
      ui.studyDate=today();
    }else if(timer.runningSince===null){
      timer.runningSince=now;
    }else{
      recordStudyInterval(timer.runningSince,now);
      timer.elapsed=elapsedStudyTime(timer,now);
      timer.runningSince=null;
    }
    save();render();
    if(!pointer)$('[data-a="studyTimerToggle"]').focus({preventScroll:true});
  },
  studyTimerStop:function(){
    var timer=S.studyTime.timer;
    if(!timer)return;
    if(timer.runningSince!==null)recordStudyInterval(timer.runningSince,Date.now());
    S.studyTime.timer=null;save();render();
    $('[data-a="studyTimerToggle"]').focus({preventScroll:true});
    toast('공부 시간을 저장했어요.');
  },
  openStudyTimer:function(d,pointer){
    if(!S.studyTime.timer)return;
    openStudyTimeScreen(pointer,'[data-a="studyTimerToggle"]');
  },
  studyDay:function(d,pointer){
    if(!validPlanDate(d.date))return;
    switchPlanDate(d.date,pointer);
    var date=d.date,trigger=$('[data-a="studyDay"][data-date="'+date+'"]');
    var ms=studyTimeOn(date),minutes=Math.floor(ms/60000);
    var total='<div class="study-day-total"><span class="section-mark">'+icon('clock')+'</span>'+
      '<div><span>저장된 공부 시간</span><strong>'+studyDuration(ms,false)+'</strong></div></div>';
    var fields='<div class="study-day-fields"><label class="fld"><span>시간</span>'+
      '<input type="number" name="hours" inputmode="numeric" min="0" step="1" value="'+Math.floor(minutes/60)+'"></label>'+
      '<label class="fld"><span>분</span><input type="number" name="minutes" inputmode="numeric" min="0" max="59" step="1" value="'+(minutes%60)+'"></label></div>';
    function recordChanged(){
      return studyTimeOn(date)!==ms;
    }
    var form=openSheet(dateLabel(date),total+fields,function(fd){
      var hours=Number(fd.get('hours')),rest=Number(fd.get('minutes'));
      var newMinutes=hours*60+rest,next=newMinutes*60000;
      if(form.elements.hours.validity.badInput||form.elements.minutes.validity.badInput||
        !Number.isInteger(hours)||hours<0||!Number.isInteger(rest)||rest<0||rest>59||!Number.isSafeInteger(next)){
        return formError('시간은 0 이상의 정수로, 분은 0~59로 입력해 주세요.');
      }
      if(newMinutes===minutes)return;
      if(recordChanged())return formError('공부 시간이 변경됐어요. 날짜를 다시 열어 주세요.');
      if(next)S.studyTime.days[date]=next;else delete S.studyTime.days[date];
      toast('공부 시간을 저장했어요.');
    },ms?function(){
      if(recordChanged())return formError('공부 시간이 변경됐어요. 날짜를 다시 열어 주세요.');
      delete S.studyTime.days[date];
      toast('공부 시간을 삭제했어요.');
    }:null,null,{pointer:pointer,trigger:trigger,viewportSheet:true,removePrompt:'이날의 공부 시간을 삭제할까요?'});
  },
  addCalendarEntry:function(d,pointer,trigger){
    var options={date:d.date,endDate:d.endDate,pointer:pointer,trigger:trigger};
    if(d.kind==='plan')planForm(null,options);
    else if(d.kind==='todo'){options.composer=true;itemForm('todo',null,options);}
  },
  toggleCalendarPicker:function(d,pointer,trigger){
    var options=$('#calendarViewOptions');
    if(!options.hidden){closeCalendarPicker(true);return;}
    options.hidden=false;trigger.setAttribute('aria-expanded','true');
    if(!pointer)options.querySelector('[aria-pressed="true"]').focus({preventScroll:true});
  },
  selectCalendarView:function(d,pointer){
    if(!byId(CALENDAR_VIEWS,d.id))return;
    if(S.calendarView===d.id){closeCalendarPicker(true);return;}
    S.calendarView=d.id;save();render();
    $('#calendarViewButton').focus({preventScroll:true});
    if(pointer)animateUi($('.plan-month-grid'),[{opacity:.67,transform:'translateY(3px)'},{opacity:1,transform:'translateY(0)'}],185);
  },
  planMenu:function(d,pointer,trigger){showPlanMenu(d.id,pointer,trigger);},
  startPlanTransfer:function(d,pointer){startPlanTransfer(d.id,d.mode,pointer);},
  cancelPlanTransfer:function(d,pointer){cancelPlanTransfer(pointer);},
  planDay:function(d,pointer,trigger){
    if(ui.planTransfer){previewPlanTransfer(d.date,pointer,trigger);return;}
    var origin=pointer&&trigger&&trigger.isConnected?trigger.getBoundingClientRect():null;
    switchPlanDate(d.date,pointer);
    if(pointer)animateUi($('.plan-month-grid .plan-day[aria-pressed="true"] .plan-day-number'),[{transform:'scale(.96)'},{transform:'scale(1)'}],175);
    openDay(d.date,pointer,origin);
  },
  planMonthShift:function(d,pointer){
    var date=ui.studyDate||ui.planDate,month=monthStart(date,+d.n);
    var end=parseYmd(addDays(monthStart(month,1),-1)).getDate();
    switchPlanDate(addDays(month,Math.min(parseYmd(date).getDate(),end)-1),pointer);
    $('[data-a="planMonthShift"][data-n="'+d.n+'"]').focus({preventScroll:true});
  },
  planToday:function(d,pointer){switchPlanDate(today(),pointer);focusPlanDay();},
  manageStudies:function(d,pointer){ui.planTransfer=null;ui.studyManage=true;renderScreen(pointer);$('[data-a="backPlanCalendar"]').focus();},
  backPlanCalendar:function(d,pointer){ui.studyManage=false;renderScreen(pointer);$('[data-a="manageStudies"]').focus();},
  addSubject:function(d){subjectForm(null,d.category);},
  sortSubject:function(d,pointer,trigger){
    if(pointer&&suppressSubjectClick===d.id){suppressSubjectClick=null;return;}
    orderMenu(trigger);
  },
  sortTask:function(d,pointer,trigger){A.sortSubject(d,pointer,trigger);},
  moveSubject:function(d){closeSheet();moveSubject(d.id,d.target);},
  moveTask:function(d){closeSheet();moveTodayTask(d.id,d.target,d.kind,d.date);},
  editSubject:function(d){var s=subj(d.id);if(s)subjectForm(s);},
  openSubject:function(d,pointer){ui.subjectId=d.id;window.scrollTo(0,0);renderScreen(pointer);},
  backSubjects:function(d,pointer){ui.subjectId=null;renderScreen(pointer);},
  addCategory:function(){categoryForm(null);},
  editCategory:function(d){var c=byId(studyCategories(),d.id);if(c)categoryForm(c);},
  openPalette:function(d,pointer,trigger){openPaletteSheet(pointer,trigger);},
  toggleAlertReception:toggleAlertReception,
  stepPaletteOrder:function(d,pointer,trigger){
    var tile=trigger.closest('.palette-order-row'),target=d.direction==='up'?tile.previousElementSibling:tile.nextElementSibling;
    if(target)moveOrderTile(tile,target);
  },
  closeSheet:function(d,pointer,trigger){
    if(trigger&&trigger.classList.contains('sheet-bg')&&closePlanPicker($('#modal form'),pointer))return;
    closeSheet(pointer);
  },
  closeDay:function(d,pointer){closeDay(pointer);},
  deleteEntry:function(d,pointer,trigger){showEntryDelete(d.kind,d.id,pointer,trigger);},
  sheetDelete:function(d,pointer,trigger){
    var form=trigger.form;
    if(!sheetDel||trigger.disabled||form.getAttribute('aria-busy')==='true'||!confirm(form.dataset.removePrompt||'삭제할까요?'))return;
    var result=sheetDel();
    function finish(value){
      if(value===false||!trigger.isConnected)return;
      closeSheet(pointer);
      if(form.dataset.remote!=='true'){save();render();}
    }
    if(result&&typeof result.then==='function'){
      var submit=form.querySelector('button[type="submit"]');
      form.setAttribute('aria-busy','true');
      trigger.disabled=true;if(submit)submit.disabled=true;
      result.then(finish,function(error){if(trigger.isConnected)formError(managementError(error));})
        .then(function(){form.removeAttribute('aria-busy');trigger.disabled=false;if(submit)submit.disabled=false;});
    }else finish(result);
  },
  login:function(d){
    var id=d.provider==='kakao'?kakaoProvider():'google.com';
    if(fb.ready&&id)authenticate(id,false).catch(authError);
  },
  retryAuth:function(){location.reload();},
  leaveMemberView:leaveMemberView,
  retryMemberView:function(){
    if(!memberView)return;
    if(memberView.conflict){
      if(confirm('저장하지 못한 변경사항을 지우고 회원 화면을 다시 불러올까요?'))location.reload();
    }else flushMemberView();
  },
  logout:function(){logout();},
  askWithdrawal:withdrawalSheet,
  confirmWithdrawal:confirmWithdrawal,
  editNickname:nicknameForm,
  editPhone:function(){phoneForm();},
  askPhoneReset:phoneResetForm,
  sendPhoneCode:sendPhoneCode,
  reauthPhone:reauthPhone,
  clearReminder:function(d,pointer,trigger){
    var input=trigger.form.elements.remindAt;
    input.value='';
    syncComposerTool(input);
    var tool=trigger.form.querySelector('.composer-tool[data-field="remindAt"]');
    (tool||input).focus({preventScroll:true});
  },
  enablePush:enablePush,
  disablePush:function(){
    if(push.busy)return;
    push.busy=true;render();
    disablePush().then(function(){toast('이 기기의 푸시 알림을 껐습니다.');},function(){toast('연결을 확인하고 다시 시도해 주세요.');})
      .then(function(){push.busy=false;render();});
  }
};
var swipeOpen=null,swipeDrag=null,swipeClick=null;
function setSwipeOpen(row,open){
  if(open&&swipeOpen&&swipeOpen!==row)setSwipeOpen(swipeOpen,false);
  row.classList.toggle('swipe-open',open);
  row.style.removeProperty('--swipe-offset');
  var button=row.querySelector('.swipe-delete');
  button.tabIndex=open?0:-1;button.setAttribute('aria-hidden',String(!open));
  if(open)swipeOpen=row;else if(swipeOpen===row)swipeOpen=null;
}
document.addEventListener('pointerdown',function(e){
  if(!e.isPrimary||e.button!==0)return;
  swipeClick=null;
  var row=e.target.closest('.swipe-row'),modal=topModal();
  if(swipeOpen&&(swipeOpen!==row||e.target.closest('.task-handle')))setSwipeOpen(swipeOpen,false);
  if(!row||modal&&!modal.contains(row)||!e.target.closest('.swipe-face')||e.target.closest('.task-handle'))return;
  var action=row.querySelector('.swipe-delete');
  if(!action)return;
  var width=action.offsetWidth;
  swipeDrag={id:e.pointerId,row:row,x:e.clientX,y:e.clientY,width:width,base:row===swipeOpen?-width:0,active:false};
});
document.addEventListener('pointermove',function(e){
  var drag=swipeDrag;
  if(!drag||drag.id!==e.pointerId||!drag.row.isConnected)return;
  var x=e.clientX-drag.x,y=e.clientY-drag.y;
  if(!drag.active){
    if(Math.abs(y)>9&&Math.abs(y)>=Math.abs(x)){swipeDrag=null;return;}
    if(Math.abs(x)<9||Math.abs(x)<Math.abs(y)*1.2)return;
    if(swipeOpen&&swipeOpen!==drag.row)setSwipeOpen(swipeOpen,false);
    drag.active=true;drag.row.classList.add('swipe-dragging');drag.row.setPointerCapture(e.pointerId);
  }
  drag.offset=Math.max(-drag.width,Math.min(0,drag.base+x));
  drag.row.style.setProperty('--swipe-offset',drag.offset+'px');
});
function finishSwipe(e,cancel){
  var drag=swipeDrag;
  if(!drag||drag.id!==e.pointerId)return;
  swipeDrag=null;
  if(!drag.active)return;
  swipeClick=drag.row;drag.row.classList.remove('swipe-dragging');
  var x=e.clientX-drag.x,offset=drag.base+x;
  setSwipeOpen(drag.row,cancel?drag.base<0:offset<-drag.width*.46);
}
document.addEventListener('pointerup',function(e){finishSwipe(e,false);});
document.addEventListener('pointercancel',function(e){finishSwipe(e,true);});
function bindDateRange(root,selector,options){
  var gesture=null,suppressClick=false;
  function dateButton(target){
    var button=target&&target.closest(selector);
    return button&&root.contains(button)?button:null;
  }
  function clear(){
    if(!gesture)return;
    clearTimeout(gesture.timer);
    if(gesture.active)Array.prototype.forEach.call(root.querySelectorAll(selector+'.drag-mark'),function(button){button.classList.remove('drag-mark');});
    gesture=null;
  }
  function paint(){
    var first=gesture.start<gesture.end?gesture.start:gesture.end,last=gesture.start>gesture.end?gesture.start:gesture.end;
    Array.prototype.forEach.call(root.querySelectorAll(selector),function(button){
      button.classList.toggle('drag-mark',button.dataset.date>=first&&button.dataset.date<=last);
    });
  }
  function begin(button,point,pointerId){
    if(!button||options.blocked&&options.blocked())return;
    var date=button.dataset.date;
    gesture={start:date,end:date,button:button,x:point.clientX,y:point.clientY,pointerId:pointerId,active:false,timer:setTimeout(function(){
      if(!root.contains(button)){clear();return;}
      if(pointerId!==undefined){
        try{button.setPointerCapture(pointerId);}catch(e){clear();return;}
      }
      gesture.active=true;paint();
    },360)};
  }
  function update(point,event){
    var x=point.clientX,y=point.clientY;
    if(!gesture.active){
      if(Math.abs(x-gesture.x)>8||Math.abs(y-gesture.y)>8)clear();
      return;
    }
    if(!root.contains(gesture.button)||!event.cancelable){clear();return;}
    event.preventDefault();
    var hit=dateButton(document.elementFromPoint(x,y));
    if(hit&&hit.dataset.date!==gesture.end){gesture.end=hit.dataset.date;paint();}
  }
  function finish(event){
    var selection=gesture;clear();
    if(!selection||!selection.active||!root.contains(selection.button))return;
    event.preventDefault();
    suppressClick=selection.pointerId!==undefined;
    var first=selection.start<selection.end?selection.start:selection.end;
    var last=selection.start>selection.end?selection.start:selection.end;
    options.select(first,last,selection.button);
  }
  root.addEventListener('touchstart',function(e){
    clear();
    if(e.touches.length===1)begin(dateButton(e.target),e.touches[0]);
  },{passive:true});
  root.addEventListener('touchmove',function(e){if(gesture&&gesture.pointerId===undefined)update(e.touches[0],e);},{passive:false});
  root.addEventListener('touchend',finish,{passive:false});
  root.addEventListener('touchcancel',clear);
  root.addEventListener('contextmenu',function(e){if(gesture&&dateButton(e.target))e.preventDefault();});
  if(!options.mouse)return;
  root.addEventListener('pointerdown',function(e){
    suppressClick=false;
    if(e.pointerType==='mouse'&&e.button===0){clear();begin(dateButton(e.target),e,e.pointerId);}
  });
  root.addEventListener('pointermove',function(e){if(gesture&&e.pointerId===gesture.pointerId)update(e,e);});
  root.addEventListener('pointerup',function(e){if(gesture&&e.pointerId===gesture.pointerId)finish(e);});
  function cancelPointer(e){if(gesture&&e.pointerId===gesture.pointerId)clear();}
  root.addEventListener('pointercancel',cancelPointer);
  root.addEventListener('lostpointercapture',cancelPointer);
  root.addEventListener('pointerout',function(e){
    if(gesture&&e.pointerId===gesture.pointerId&&!gesture.active&&!gesture.button.contains(e.relatedTarget))clear();
  });
  root.addEventListener('click',function(e){
    if(suppressClick&&e.detail&&dateButton(e.target)){e.preventDefault();e.stopPropagation();}
    suppressClick=false;
  },true);
}
bindDateRange(document,'.plan-day',{
  blocked:function(){return !!ui.planTransfer;},
  select:function(first,last,button){if(first!==last)finishPlanRange(first,last);else A.planDay({date:first},true,button);}
});
document.addEventListener('contextmenu',function(e){
  if((e.pointerType==='touch'||window.matchMedia('(hover: none)').matches)&&!e.target.closest('input,textarea,select,[contenteditable]'))e.preventDefault();
});
document.addEventListener('click',function(e){
  if(!e.target.closest('.calendar-picker'))closeCalendarPicker();
  var row=e.target.closest('.swipe-row');
  if(row&&row===swipeClick&&!e.target.closest('.swipe-delete')){swipeClick=null;return;}
  if(row&&row===swipeOpen&&e.target.closest('.swipe-face')&&!e.target.closest('.task-handle')){setSwipeOpen(row,false);return;}
  var el=e.target.closest('[data-a]');if(!el)return;
  var modal=topModal();
  if(modal&&(!modal.contains(el)||modal.classList.contains('sheet-closing')||modal.classList.contains('day-closing')))return;
  var fn=A[el.dataset.a];if(fn)fn(el.dataset,e.detail>0||e.pointerType==='touch',el);
});
document.addEventListener('focusin',function(e){if(!e.target.closest('.calendar-picker'))closeCalendarPicker();});
document.addEventListener('keydown',function(e){
  var modal=topModal();
  var row=e.target.closest('.swipe-row');
  if(row&&row.querySelector('.swipe-delete')&&(!modal||modal.contains(row))&&(e.key==='ArrowLeft'||e.key==='ArrowRight')){
    e.preventDefault();
    setSwipeOpen(row,e.key==='ArrowLeft');
    row.querySelector(e.key==='ArrowLeft'?'.swipe-delete':'.row-body').focus({preventScroll:true});return;
  }
  var paletteGrip=modal&&e.target.closest('.palette-order-handle');
  if(paletteGrip&&modal.contains(paletteGrip)&&(e.key==='ArrowUp'||e.key==='ArrowDown')){
    e.preventDefault();
    A.stepPaletteOrder({direction:e.key==='ArrowUp'?'up':'down'},false,paletteGrip);return;
  }
  if(!modal){
    var options=$('#calendarViewOptions');
    if(options&&!options.hidden){
      if(e.key==='Escape'){e.preventDefault();closeCalendarPicker(true);return;}
      if(e.target.closest('.calendar-picker')&&(e.key==='ArrowDown'||e.key==='ArrowUp')){
        var views=Array.prototype.slice.call(options.querySelectorAll('button'));
        var current=views.indexOf(document.activeElement),step=e.key==='ArrowDown'?1:-1;
        e.preventDefault();views[current<0?0:(current+step+views.length)%views.length].focus({preventScroll:true});return;
      }
    }
    if(e.key==='Escape'&&ui.planTransfer){e.preventDefault();cancelPlanTransfer();return;}
    var grip=e.target.closest('.subject-handle,.task-handle');
    if(grip&&(e.key==='ArrowUp'||e.key==='ArrowDown')){
      var tile=grip.closest('.subject-tile,.swipe-row'),other=e.key==='ArrowUp'?tile.previousElementSibling:tile.nextElementSibling;
      e.preventDefault();if(other)moveOrderTile(tile,other);
    }
    return;
  }
  if(e.key==='Escape'){
    if(modal.id==='day-modal'){closeDay();return;}
    var button=modal.querySelector('.composer-tool[aria-expanded="true"]');
    if(!button){closeSheet();return;}
    e.preventDefault();
    showComposerOption(button,false);
    if(!composerInputFocused(button.form))button.focus({preventScroll:true});
    return;
  }
  if(e.key!=='Tab')return;
  var controls=Array.prototype.filter.call(modal.querySelectorAll('button,input,select,[tabindex="0"]'),function(el){return !el.disabled&&el.tabIndex>=0&&!el.closest('[inert]')&&el.getClientRects().length;});
  var first=controls[0],last=controls[controls.length-1];
  var focused=document.activeElement;
  if(e.shiftKey&&(focused===first||controls.indexOf(focused)<0)){e.preventDefault();last.focus();}
  else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}
});
document.addEventListener('input',function(e){
  if(/^(date|endDate|startDate|remindAt|interval)$/.test(e.target.name))syncComposerTool(e.target);
});
document.addEventListener('change',function(e){
  var t=e.target;
  if(t.name==='routineIcon'||t.name==='todoIcon'){
    var selected=itemIconId(t.value),mark=selected||(t.name==='routineIcon'?'repeat':'task');
    var current=t.form.querySelector('.routine-icon-current');
    if(current)current.innerHTML=icon(mark)+(ITEM_ICONS[selected]||'기본');
    updateComposerTool(t.form,t.name,ITEM_ICONS[selected],'아이콘',mark);
  }
  syncComposerTool(t);
  if(t.dataset&&t.dataset.c==='repeat'){
    t.form.querySelector('#repeatDays').hidden=t.value==='interval';
    t.form.querySelector('#repeatInterval').hidden=t.value!=='interval';
  }
  if(t.dataset&&t.dataset.c==='weekStart'){S.weekStart=Number(t.value);save();}
  if(t.dataset&&t.dataset.c==='progressUnit')syncUnitFields(t.form);
});
document.addEventListener('visibilitychange',function(){
  if(document.hidden){if(fb.doc&&fb.timer){pushNow();}}
  else{
    followToday();refreshPush();
    if(!$('#modal .notice-popup')){management.noticeOpening=true;management.noticeReady=false;refreshNotices(true);}
    if($('#modal').hidden)render();
  }
});
window.addEventListener('online',function(){if(memberView)flushMemberView();else if(fb.doc)pushNow();});
window.addEventListener('pageshow',function(event){if(memberViewUid&&event.persisted)location.reload();});
if(window.visualViewport){
  window.visualViewport.addEventListener('resize',positionComposer);
  window.visualViewport.addEventListener('scroll',positionComposer);
}

var lastToday=today();
function followToday(){
  var day=today();if(ui.date===lastToday)ui.date=day;
  if(!dayDate&&ui.planDate===lastToday)ui.planDate=day;
  lastToday=day;
}
setInterval(function(){
  if(!document.hidden)refreshNotices();
  if(lastToday!==today()){followToday();if($('#modal').hidden)render();}
},60000);
if('serviceWorker' in navigator){
  navigator.serviceWorker.register('sw.js').then(refreshPush).catch(function(){});
  navigator.serviceWorker.addEventListener('message',function(e){
    if(e.data==='planner-today'){ui.planTransfer=null;closeSheet();closeDay();ui.tab='today';ui.date=today();ui.todayScope='life';render();window.scrollTo(0,0);}
  });
}
Array.prototype.forEach.call($('#tabbar').querySelectorAll('button'),function(b){b.querySelector('.ti').innerHTML=icon(b.dataset.tab==='subjects'?'calendar':b.dataset.tab);});
$('.study-mini-icon').innerHTML=icon('clock');
initFirebase();
})();
