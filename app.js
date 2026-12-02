(function(){
'use strict';
var LS_KEY='planner_state_v1', OWNER_KEY='planner_owner_v1';
var WD=['일','월','화','수','목','금','토'];
var UNITS={lecture:{label:'인강 강의',mode:'range'},page:{label:'교재 페이지',mode:'range'},chapter:{label:'단원·챕터',mode:'text'},problem:{label:'문제 수',mode:'count'},round:{label:'회독 수',mode:'count'}};
var UNIT_SUFFIX={lecture:'강',page:'p',chapter:'단원',problem:'문제',round:'회독'};
var COLORS=['#4F6EF7','#22B07D','#F2994A','#E5484D','#9B6EF3','#14A8C4','#E6B800','#6B7280'];
var BLOCK_COLORS={
  blue:{name:'파랑',swatch:'#4F6EF7',fill:'#EAF0FF'},
  sky:{name:'하늘',swatch:'#2695C9',fill:'#E5F5FF'},
  mint:{name:'민트',swatch:'#238C62',fill:'#E4F7EE'},
  violet:{name:'보라',swatch:'#8659D5',fill:'#F0E9FF'},
  pink:{name:'분홍',swatch:'#C75583',fill:'#FCEAF3'},
  peach:{name:'주황',swatch:'#CB6B31',fill:'#FFF0E4'},
  yellow:{name:'노랑',swatch:'#A38126',fill:'#FFF6D8'}
};

function defaultState(){return {v:1,updatedAt:0,
  categories:[{id:'c1',name:'공부',color:'#4F6EF7'},{id:'c2',name:'생활',color:'#22B07D'},{id:'c3',name:'운동',color:'#F2994A'}],
  items:[],done:{},subjects:[],plans:[],sessions:[],ddays:[],timer:null};}
function normalize(o){var d=defaultState();if(!o||typeof o!=='object'||Array.isArray(o))return d;
  Object.keys(d).forEach(function(k){
    if(Array.isArray(d[k])&&!Array.isArray(o[k]))o[k]=d[k];
    if(o[k]===undefined||o[k]===null&&k!=='timer')o[k]=d[k];
  });
  if(!Array.isArray(o.categories)||!o.categories.length)o.categories=d.categories;
  if(typeof o.done!=='object'||Array.isArray(o.done))o.done={};
  return o;}
function loadLocal(){try{return normalize(JSON.parse(localStorage.getItem(LS_KEY)));}catch(e){return defaultState();}}
var S=loadLocal();
var ui={tab:'today',date:today(),cat:'all',subjectId:null};
var fb={ready:false,checked:false,user:null,doc:null,unsub:null,syncedAt:0,timer:null,syncing:null,loading:false,error:false};
var push={enabled:false,busy:false};

/* ---------- helpers ---------- */
function $(s){return document.querySelector(s);}
function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
function uid(){return Date.now().toString(36)+Math.random().toString(36).slice(2,7);}
function pad(n){return (n<10?'0':'')+n;}
function ymd(d){return d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate());}
function today(){return ymd(new Date());}
function parseYmd(s){var p=s.split('-');return new Date(+p[0],+p[1]-1,+p[2]);}
function addDays(s,n){var d=parseYmd(s);d.setDate(d.getDate()+n);return ymd(d);}
function diffDays(a,b){return PlannerSchedule.dayNumber(a)-PlannerSchedule.dayNumber(b);}
function dateLabel(s){var d=parseYmd(s);return (d.getMonth()+1)+'월 '+d.getDate()+'일 ('+WD[d.getDay()]+')';}
function shortDate(s){var d=parseYmd(s);return (d.getMonth()+1)+'/'+d.getDate()+' ('+WD[d.getDay()]+')';}
function fmtDur(sec){sec=Math.floor(sec);var h=Math.floor(sec/3600),m=Math.floor(sec%3600/60);if(h)return h+'시간 '+m+'분';if(m)return m+'분';return sec+'초';}
function fmtClock(sec){sec=Math.floor(sec);return pad(Math.floor(sec/3600))+':'+pad(Math.floor(sec%3600/60))+':'+pad(sec%60);}
function cat(id){for(var i=0;i<S.categories.length;i++)if(S.categories[i].id===id)return S.categories[i];return S.categories[0];}
function subj(id){for(var i=0;i<S.subjects.length;i++)if(S.subjects[i].id===id)return S.subjects[i];return null;}
function byId(arr,id){for(var i=0;i<arr.length;i++)if(arr[i].id===id)return arr[i];return null;}
function categoryScope(c){
  return c.scope||(c.id==='c1'||S.subjects.some(function(s){return s.categoryId===c.id;})?'study':'life');
}
function categoriesFor(scope){return S.categories.filter(function(c){return categoryScope(c)===scope;});}
function categoryColor(c){return c&&/^#[0-9a-f]{6}$/i.test(c.color)?c.color:COLORS[0];}
function subjectName(s){return cat(s.categoryId).name+' · '+s.name;}
function blockColor(key){
  return Object.prototype.hasOwnProperty.call(BLOCK_COLORS,key)?BLOCK_COLORS[key]:null;
}
function blockAttrs(className,key){
  var color=blockColor(key);
  if(!color)return 'class="'+className+'"';
  return 'class="'+className+' tinted" style="--block-fill:'+color.fill+'"';
}
function setBlockColor(entry,key){
  if(blockColor(key))entry.color=key;else delete entry.color;
}
var icons={
  today:'<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4m-14 3h18m-13 5 2 2 5-5"/>',
  subjects:'<path d="M4 20V6a2 2 0 0 1 2-2h13v17H7a3 3 0 0 1 0-6h12M8 8h7m-7 3h5"/>',
  stats:'<path d="M4 4v16h16M8 15v-3m5 3V8m5 7V5"/>',
  settings:'<path d="M4 6h4m4 0h8M4 12h9m4 0h3M4 18h3m4 0h9"/><circle cx="10" cy="6" r="2"/><circle cx="15" cy="12" r="2"/><circle cx="9" cy="18" r="2"/>',
  task:'<rect x="5" y="5" width="14" height="14" rx="4"/><path d="m9 12 2 2 4-4"/>',
  repeat:'<path d="M4 10V8a3 3 0 0 1 3-3h12m-3-3 3 3-3 3m4 6v2a3 3 0 0 1-3 3H5m3-3-3 3 3 3"/>',
  plus:'<path d="M12 5v14M5 12h14"/>',
  close:'<path d="m6 6 12 12M18 6 6 18"/>',
  clock:'<circle cx="12" cy="12" r="8"/><path d="M12 8v4l3 2"/>',
  play:'<path d="m9 6 9 6-9 6Z"/>',
  left:'<path d="m14 6-6 6 6 6"/>',
  right:'<path d="m10 6 6 6-6 6"/>',
  bell:'<path d="M18 9a6 6 0 0 0-12 0c0 6-2 6-2 8h16c0-2-2-2-2-8m-8 11a2 2 0 0 0 4 0"/>'
};
function icon(name){return '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">'+icons[name]+'</svg>';}
var reducedMotion=window.matchMedia('(prefers-reduced-motion: reduce)');
function animateUi(el,frames,duration){
  if(el&&el.animate&&!reducedMotion.matches){
    return el.animate(frames,{duration:duration,easing:'cubic-bezier(.23, 1, .32, 1)'});
  }
}
var toastT;
function toast(msg){var t=$('#toast');t.textContent=msg;t.hidden=false;clearTimeout(toastT);toastT=setTimeout(function(){t.hidden=true;},2400);}

/* ---------- persistence & sync ---------- */
function persistLocal(){try{localStorage.setItem(LS_KEY,JSON.stringify(S));}catch(e){toast('기기 저장 공간이 부족합니다');}}
function save(){
  S.updatedAt=Math.max(Date.now(),(S.updatedAt||0)+1);persistLocal();
  if(fb.doc){clearTimeout(fb.timer);fb.timer=setTimeout(pushNow,1200);}
}
function pushNow(){
  clearTimeout(fb.timer);fb.timer=null;
  if(!fb.doc||fb.loading)return Promise.resolve(false);
  if(fb.syncing)return fb.syncing;
  var ref=fb.doc,version=S.updatedAt,data={json:JSON.stringify(S),updatedAt:version};
  fb.syncing=fb.db.runTransaction(function(tx){
    return tx.get(ref).then(function(snap){
      var remote=snap.exists?snap.data():null;
      if(fb.doc===ref&&(!remote||remote.updatedAt<version))tx.set(ref,data);
    });
  }).then(function(){
    if(fb.doc===ref){fb.syncedAt=Date.now();fb.error=false;}
    return true;
  }).catch(function(){if(fb.doc===ref)fb.error=true;return false;}).then(function(ok){
    if(fb.doc===ref){
      fb.syncing=null;
      if(ok&&S.updatedAt>version)fb.timer=setTimeout(pushNow,1200);
      if(ui.tab==='settings'&&$('#modal').hidden)render();
    }
    return ok;
  });
  return fb.syncing;
}
function adopt(json){try{S=normalize(JSON.parse(json));persistLocal();}catch(e){}}
function configOk(){var c=window.FIREBASE_CONFIG;return !!(c&&c.apiKey&&c.projectId&&c.apiKey.indexOf('여기에')<0);}
function loadFirebase(){
  return ['app','auth','firestore'].reduce(function(p,name){
    return p.then(function(){return new Promise(function(resolve,reject){
      var s=document.createElement('script');s.onload=resolve;s.onerror=reject;
      s.src='https://www.gstatic.com/firebasejs/10.12.2/firebase-'+name+'-compat.js';document.head.appendChild(s);
    });});
  },Promise.resolve());
}
function initFirebase(){
  if(!configOk()){fb.checked=true;render();return;}
  setTimeout(function(){if(!fb.checked){fb.checked=true;render();}},6000);
  loadFirebase().then(function(){
    firebase.initializeApp(window.FIREBASE_CONFIG);
    fb.auth=firebase.auth();fb.db=firebase.firestore();fb.ready=true;
    fb.auth.onAuthStateChanged(onUser);
    fb.auth.getRedirectResult().catch(function(){toast('Google 로그인 연결을 확인해 주세요.');});
  }).catch(function(){fb.ready=false;fb.checked=true;render();});
}
function onUser(user){
  fb.user=user;fb.checked=true;
  if(fb.unsub){fb.unsub();fb.unsub=null;}
  clearTimeout(fb.timer);fb.timer=null;fb.doc=null;fb.syncing=null;fb.syncedAt=0;fb.error=false;fb.loading=false;
  push.enabled=false;
  if(user){
    var owner=localStorage.getItem(OWNER_KEY);
    var first=owner!==user.uid;
    var ref=fb.db.collection('users').doc(user.uid);
    fb.doc=ref;fb.loading=first;
    fb.unsub=fb.doc.onSnapshot({includeMetadataChanges:true},function(snap){
      if(fb.doc!==ref||snap.metadata.hasPendingWrites||snap.metadata.fromCache)return;
      var d=snap.exists?snap.data():null;
      if(first){
        first=false;fb.loading=false;localStorage.setItem(OWNER_KEY,user.uid);
        if(d&&d.json)adopt(d.json);
        else if(owner){S=defaultState();persistLocal();}
        else if(S.updatedAt)pushNow();
        fb.syncedAt=Date.now();
        refreshPush();render();return;
      }
      var ru=d&&d.updatedAt||0, lu=S.updatedAt||0;
      if(d&&d.json&&ru>lu){adopt(d.json);fb.syncedAt=Date.now();if($('#modal').hidden)render();}
      else if(ru<lu&&!fb.timer){pushNow();}
      else{fb.syncedAt=Date.now();}
    },function(){fb.error=true;render();});
    if(!first)refreshPush();
  }
  render();
}
function login(){
  var p=new firebase.auth.GoogleAuthProvider();
  var sameOrigin=window.FIREBASE_CONFIG.authDomain===location.host;
  var standalone=navigator.standalone||window.matchMedia('(display-mode: standalone)').matches;
  function redirect(){return fb.auth.signInWithRedirect(p);}
  (sameOrigin&&standalone?redirect():fb.auth.signInWithPopup(p)).catch(function(e){
    var c=e&&e.code||'';
    if(!standalone&&(c==='auth/popup-blocked'||c==='auth/operation-not-supported-in-this-environment'))return redirect();
    if(c==='auth/popup-closed-by-user'||c==='auth/cancelled-popup-request')return;
    if(c==='auth/unauthorized-domain'){toast('Firebase 승인된 도메인에 이 주소를 추가해 주세요');return;}
    toast('로그인 실패: '+c);
  }).catch(function(){toast('로그인 페이지를 열 수 없습니다.');});
}
function logout(){
  if(!confirm('로그아웃할까요?'))return;
  var version=S.updatedAt;
  pushNow().then(function(ok){
    if(!ok||S.updatedAt!==version)throw new Error();
    return disablePush();
  }).then(function(){
    return fb.auth.signOut();
  }).then(function(){
    S=defaultState();persistLocal();localStorage.removeItem(OWNER_KEY);ui.local=false;render();
  }).catch(function(){toast('동기화를 마친 후 로그아웃해 주세요.');});
}

/* ---------- browser notifications ---------- */
function pushSupported(){return 'serviceWorker' in navigator&&'PushManager' in window&&'Notification' in window&&window.isSecureContext;}
function pushKey(){return (window.FIREBASE_CONFIG||{}).pushPublicKey||'';}
function pushReady(){return pushSupported()&&fb.doc&&/^[\w-]{87}$/.test(pushKey());}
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

/* ---------- domain logic ---------- */
var isSched=PlannerSchedule.isScheduled;
function isDone(it,date){return !!(S.done[date]&&S.done[date][it.id]);}
function tasksFor(date){
  var plans=[],routines=[],todos=[];
  S.plans.forEach(function(p){if(p.date===date){var s=subj(p.subjectId);if(s)plans.push({kind:'plan',ref:p,done:!!p.done,cat:s.categoryId});}});
  S.items.forEach(function(it){if(isSched(it,date)){(it.type==='routine'?routines:todos).push({kind:it.type,ref:it,done:isDone(it,date),cat:it.categoryId});}});
  return {plans:plans,routines:routines,todos:todos,all:plans.concat(routines,todos)};
}
function rateOf(date){var a=tasksFor(date).all;var d=a.filter(function(x){return x.done;}).length;return {done:d,total:a.length,r:a.length?d/a.length:0};}
function streak(it){
  var d=today(),n=0,interval=it.repeat==='interval'?it.interval:0;
  if(interval>0&&d>=it.startDate){
    d=addDays(d,-(diffDays(d,it.startDate)%interval));
    if(d===today()&&!isDone(it,d))d=addDays(d,-interval);
    while(d>=it.startDate&&isDone(it,d)){n++;d=addDays(d,-interval);}
    return n;
  }
  if(!it.days||!it.days.length)return 0;
  if(isSched(it,d)&&!isDone(it,d))d=addDays(d,-1);
  while(d>=it.startDate){
    if(isSched(it,d)){if(isDone(it,d))n++;else break;}
    d=addDays(d,-1);
  }
  return n;
}
function repeatLabel(it){
  if(it.repeat==='interval')return it.interval+'일마다';
  var days=it.days||[];
  return days.length===7?'매일':days.map(function(d){return WD[d];}).join('·');
}
function routineRate(it,days){
  var d=today(),sch=0,dn=0;
  for(var i=0;i<days;i++){if(d<it.startDate)break;if(isSched(it,d)){sch++;if(isDone(it,d))dn++;}d=addDays(d,-1);}
  return sch?Math.round(dn/sch*100):null;
}
function planLabel(p){
  var m=UNITS[p.unit]?UNITS[p.unit].mode:'text';
  if(m==='range'){
    if(p.unit==='page')return 'p.'+p.from+(p.to!==p.from?'~'+p.to:'');
    return p.from+(p.to!==p.from?'~'+p.to:'')+'강';
  }
  if(m==='count')return p.n+UNIT_SUFFIX[p.unit];
  return p.text||'';
}
function planAmount(p){
  var m=UNITS[p.unit]?UNITS[p.unit].mode:'text';
  if(m==='range')return Math.max(0,(+p.to)-(+p.from)+1);
  if(m==='count')return +p.n||0;
  return 1;
}
function subjProgress(s){
  var ps=S.plans.filter(function(p){return p.subjectId===s.id;});
  var doneCnt=ps.filter(function(p){return p.done;}).length;
  var late=ps.filter(function(p){return !p.done&&p.date<today();}).length;
  var res={late:late};
  if(s.total>0){
    var amt=0;ps.forEach(function(p){if(p.done&&p.unit===s.unit)amt+=planAmount(p);});
    res.r=Math.min(1,amt/s.total);res.label='전체 진도율';res.text=amt+' / '+s.total+UNIT_SUFFIX[s.unit];
  }else{
    res.r=ps.length?doneCnt/ps.length:null;res.label='등록한 계획 달성률';
    res.text=ps.length?'등록한 계획 '+ps.length+'개 중 '+doneCnt+'개 완료':'등록한 계획이 없습니다.';
  }
  return res;
}
function studySec(filter){var t=0;S.sessions.forEach(function(x){if(filter(x))t+=x.sec;});return t;}
function timerElapsed(){return S.timer?Math.max(0,(Date.now()-S.timer.start)/1000):0;}
function stopTimer(){
  if(!S.timer)return;
  var sec=Math.floor(timerElapsed());
  if(sec>=1)S.sessions.push({id:uid(),subjectId:S.timer.subjectId,date:ymd(new Date(S.timer.start)),sec:sec});
  S.timer=null;
}
function ddayText(date){var n=diffDays(date,today());return n>0?'D-'+n:(n===0?'D-DAY':'D+'+(-n));}

/* ---------- views ---------- */
function rowHtml(x,opt){
  opt=opt||{};
  var c=cat(x.cat),title,color,meta=[];
  if(x.kind==='plan'){
    var s=subj(x.ref.subjectId);
    color=s.color;
    title=opt.showDate?planLabel(x.ref):s.name+' · '+planLabel(x.ref);
    meta.push(opt.showDate?shortDate(x.ref.date):c.name);
    if(x.ref.memo)meta.push(x.ref.memo);
    if(opt.showDate&&!x.done&&x.ref.date<today())meta.push('지난 계획');
  }else{
    title=x.ref.title;
    if(x.kind==='todo')color=x.ref.color;
    meta.push(c.name);
    if(x.kind==='routine'){
      var st=streak(x.ref);meta.push(repeatLabel(x.ref));
      if(st>0)meta.push(st+'회 연속');
    }
  }
  return '<div '+blockAttrs('row'+(x.done?' done':''),color)+'>'+
    '<button class="chk" data-a="toggle" data-kind="'+x.kind+'" data-id="'+esc(x.ref.id)+'" aria-label="'+esc(title)+' 완료" aria-pressed="'+x.done+'"></button>'+
    '<button class="row-body" data-a="edit" data-kind="'+x.kind+'" data-id="'+esc(x.ref.id)+'">'+
      '<span class="row-title">'+esc(title)+'</span>'+
      '<span class="row-sub">'+esc(meta.join(' · '))+(x.ref.remindAt?' <span class="reminder">'+icon('bell')+' '+esc(x.ref.remindAt)+'</span>':'')+'</span>'+
    '</button>'+
    (x.kind==='plan'&&!opt.noPlay?'<button class="play" data-a="timerStart" data-subject="'+esc(x.ref.subjectId)+'" aria-label="타이머 시작">'+icon('play')+'</button>':'')+
  '</div>';
}
function section(title,list,emptyMsg,addAct,mark){
  return '<section class="checklist"><h2><span class="section-mark">'+icon(mark)+'</span>'+title+'<span class="count">'+list.length+'</span><button aria-label="'+title+' 추가" data-a="'+addAct+'">'+icon('plus')+'추가</button></h2>'+
    (list.length?list.map(function(x){return rowHtml(x);}).join(''):'<div class="empty">'+emptyMsg+'</div>')+'</section>';
}
function viewToday(){
  var date=ui.date,td=today(),t=tasksFor(date);
  var f=function(x){return ui.cat==='all'||x.cat===ui.cat;};
  var r=rateOf(date);
  var start=addDays(date,-parseYmd(date).getDay()),wk='';
  for(var i=0;i<7;i++){
    var d=addDays(start,i),rr=rateOf(d);
    wk+='<button class="day'+(d===date?' sel':'')+(d===td?' today':'')+'" data-a="date" data-d="'+d+'" aria-label="'+dateLabel(d)+'" aria-pressed="'+(d===date)+'">'+WD[i]+'<b>'+parseYmd(d).getDate()+'</b><i class="'+(rr.total?(rr.r>=1?'full':(rr.done?'some':'')):'')+'"></i></button>';
  }
  var dd=S.ddays.slice().sort(function(a,b){return a.date<b.date?-1:1;}).filter(function(x){return diffDays(x.date,td)>=0;})
    .map(function(x){return '<span class="chip dday">'+esc(x.title)+' '+ddayText(x.date)+'</span>';}).join('');
  var activeCats=S.categories.filter(function(c){return c.id===ui.cat||t.all.some(function(x){return x.cat===c.id;});});
  var chips=[{id:'all',name:'전체'}].concat(activeCats).map(function(c){
    return '<button class="chip'+(ui.cat===c.id?' on':'')+'" data-a="cat" data-id="'+esc(c.id)+'" aria-pressed="'+(ui.cat===c.id)+'">'+esc(c.name)+'</button>';
  }).join('');
  var todaySec=studySec(function(x){return x.date===date;});
  var pct=Math.round(r.r*100);
  return '<div class="head today-head"><div><div class="sm">'+(date===td?'오늘':parseYmd(date).getFullYear()+'년')+'</div><h1>'+dateLabel(date)+'</h1></div>'+
      (date!==td?'<button class="link" data-a="goToday">오늘로</button>':'')+'<button class="btn primary new-item" data-a="add">'+icon('plus')+'추가</button></div>'+
    '<div class="day-overview"><div><div class="week"><button class="nav" data-a="weekShift" data-n="-7" aria-label="이전 주">'+icon('left')+'</button>'+wk+'<button class="nav" data-a="weekShift" data-n="7" aria-label="다음 주">'+icon('right')+'</button></div>'+(dd?'<div class="chips countdowns">'+dd+'</div>':'')+'</div>'+
    '<div class="card day-progress"><div class="progress-meta"><div class="cap">하루 달성률</div><div class="progress-count">'+
      (r.total?r.total+'개 중 '+r.done+'개 완료':'등록한 계획이 없어요')+'</div>'+(todaySec?'<div class="cap study-today">'+icon('clock')+'공부 '+fmtDur(todaySec)+'</div>':'')+'</div>'+
      '<div class="progress-ring"><svg viewBox="0 0 72 72" aria-hidden="true">'+
      '<circle class="ring-track" cx="36" cy="36" r="32"></circle><circle class="ring-value" cx="36" cy="36" r="32" pathLength="100" stroke-dasharray="'+pct+' 100"></circle>'+
      '</svg><strong class="big">'+(r.total?pct+'%':'–')+'</strong></div></div></div>'+
    (activeCats.length?'<div class="chips filters">'+chips+'</div>':'')+
    '<div class="checklists">'+section('학습 계획',t.plans.filter(f),'등록한 학습 계획이 없습니다.','addPlan','subjects')+
    section('할 일',t.todos.filter(f),'등록한 할 일이 없습니다.','addTodo','task')+
    section('루틴·습관',t.routines.filter(f),'예정된 루틴이 없습니다.','addRoutine','repeat')+'</div>';
}
function viewSubjects(){
  if(ui.subjectId&&subj(ui.subjectId))return viewSubjectDetail(subj(ui.subjectId));
  ui.subjectId=null;
  var h='<div class="head"><h1>과목 진도</h1><button class="btn primary new-item" data-a="addCategory" data-scope="study">'+icon('plus')+'학습 카테고리</button></div>';
  categoriesFor('study').forEach(function(c){
    var categoryId=esc(c.id);
    h+='<section class="subject-group"><div class="group-head"><span class="section-mark">'+icon('subjects')+'</span><h2>'+esc(c.name)+'</h2><button class="link" data-a="editCategory" data-id="'+categoryId+'" aria-label="'+esc(c.name)+' 수정">수정</button><button class="link tint" data-a="addSubject" data-category="'+categoryId+'">'+icon('plus')+'과목</button></div>';
    var list=S.subjects.filter(function(s){return s.categoryId===c.id;});
    if(!list.length)h+='<div class="empty">과목을 추가하고 날짜별 계획을 세워 보세요.</div>';
    list.forEach(function(s){
    var p=subjProgress(s),sec=studySec(function(x){return x.subjectId===s.id;});
    var pct=Math.round(p.r*100)+'%';
    h+='<button '+blockAttrs('subj',s.color)+' data-a="openSubject" data-id="'+esc(s.id)+'"><span class="t"><span>'+esc(s.name)+'</span>'+
      (p.r===null?'':'<small>'+p.label+' '+pct+'</small>')+'</span>'+
      (p.r===null?'':'<div class="bar"><i style="width:'+pct+'"></i></div>')+
      '<div class="m">'+p.text+(p.late?' · 지난 미완료 '+p.late+'개':'')+(sec?' · 누적 '+fmtDur(sec):'')+'</div></button>';
    });
    h+='</section>';
  });
  return h;
}
function viewSubjectDetail(s){
  var p=subjProgress(s),c=cat(s.categoryId),td=today();
  var pct=Math.round(p.r*100)+'%';
  var ps=S.plans.filter(function(x){return x.subjectId===s.id;}).sort(function(a,b){return a.date<b.date?-1:(a.date>b.date?1:0);});
  var todo=ps.filter(function(x){return !x.done;}),done=ps.filter(function(x){return x.done;}).reverse();
  var mk=function(x){return rowHtml({kind:'plan',ref:x,done:!!x.done,cat:s.categoryId},{showDate:true,noPlay:true});};
  var sec=studySec(function(x){return x.subjectId===s.id;}),wsec=studySec(function(x){return x.subjectId===s.id&&x.date>addDays(td,-7);});
  return '<div class="head"><button class="link" data-a="backSubjects">'+icon('left')+' 과목 목록</button><button class="link" data-a="editSubject" data-id="'+esc(s.id)+'">수정</button></div>'+
    '<div class="head detail-head"><div><div class="sm">'+esc(c.name)+'</div><h1>'+esc(s.name)+'</h1></div></div>'+
    '<div class="card"><div class="cap">'+p.label+'</div>'+
      (p.r===null?'':'<div class="big">'+pct+'</div><div class="bar"><i style="width:'+pct+'"></i></div>')+
      '<div class="cap" style="margin-top:8px">'+p.text+'</div>'+
      '<div class="cap" style="margin-top:10px">공부 시간: 최근 7일 '+fmtDur(wsec)+' · 누적 '+fmtDur(sec)+'</div></div>'+
    '<div class="sheet-foot detail-actions"><button class="btn" data-a="timerStart" data-subject="'+esc(s.id)+'">'+icon('play')+'타이머 시작</button><button class="btn primary" data-a="addPlan" data-subject="'+esc(s.id)+'">'+icon('plus')+'진도 계획</button></div>'+
    panel('남은 계획 ('+todo.length+')',todo.length?todo.map(mk).join(''):'<div class="empty">남은 계획이 없습니다.</div>')+
    panel('완료 ('+done.length+')',done.length?done.map(mk).join(''):'<div class="empty">아직 완료한 계획이 없습니다.</div>');
}
function panel(title,content,action){
  return '<section class="panel"><h2>'+title+(action||'')+'</h2>'+content+'</section>';
}
function viewStats(){
  var td=today(),bars='',i,d,r,sum=0,cnt=0;
  for(i=6;i>=0;i--){d=addDays(td,-i);r=rateOf(d);if(r.total){sum+=r.r;cnt++;}
    bars+='<div class="b'+(r.total?'':' no-data')+'"><span>'+(r.total?Math.round(r.r*100)+'%':'')+'</span><i style="height:'+Math.round(r.r*80)+'%"></i><span>'+WD[parseYmd(d).getDay()]+'</span></div>';}
  var now=parseYmd(td),y=now.getFullYear(),m=now.getMonth(),first=new Date(y,m,1).getDay(),last=new Date(y,m+1,0).getDate();
  var cal=WD.map(function(w){return '<span class="w">'+w+'</span>';}).join('');
  for(i=0;i<first;i++)cal+='<span></span>';
  for(i=1;i<=last;i++){d=y+'-'+pad(m+1)+'-'+pad(i);r=rateOf(d);
    var st='';
    if(r.total&&d<=td){
      st=r.r===1?'background:var(--accent-ink);color:white':'background:rgba(79,110,247,'+(0.08+0.38*r.r).toFixed(2)+');color:var(--text)';
    }
    cal+='<span style="'+st+'">'+i+'</span>';}
  var rout=S.items.filter(function(x){return x.type==='routine';}).map(function(it){var rr=routineRate(it,30);
    return '<div class="hrow"><span class="l">'+esc(it.title)+'</span><span class="r">'+streak(it)+'회 연속 · 최근 30일 '+(rr===null?'–':rr+'%')+'</span></div>';}).join('');
  var wk=function(x){return x.date>addDays(td,-7)&&x.date<=td;};
  var wtotal=studySec(wk),maxs=0,rows=S.subjects.map(function(s){var v=studySec(function(x){return wk(x)&&x.subjectId===s.id;});if(v>maxs)maxs=v;return {s:s,v:v};});
  var study=rows.map(function(o){return '<div class="hrow study-row"><div><span>'+esc(subjectName(o.s))+'</span><span class="r">'+fmtDur(o.v)+'</span></div><div class="bar"><i style="width:'+(maxs?Math.round(o.v/maxs*100):0)+'%"></i></div></div>';}).join('');
  return '<div class="head"><h1>통계</h1></div>'+
    '<div class="card"><div class="cap">최근 7일 평균 달성률</div><div class="big">'+(cnt?Math.round(sum/cnt*100)+'%':'–')+'</div><div class="bars">'+bars+'</div></div>'+
    panel((m+1)+'월 달성 현황','<div class="cal">'+cal+'</div>')+
    panel('루틴 연속 달성',rout||'<div class="empty">등록된 루틴이 없습니다.</div>')+
    panel('공부 시간 (최근 7일 · 총 '+fmtDur(wtotal)+')',study||'<div class="empty">과목을 추가하면 과목별 공부 시간이 표시됩니다.</div>');
}
function viewSettings(){
  var acc;
  if(fb.ready&&fb.user){acc='<div class="hrow"><span class="l">'+esc(fb.user.email||fb.user.displayName||'로그인됨')+'</span><span class="r">'+(!navigator.onLine?'오프라인 · 기기에 저장':fb.error?'동기화 확인 필요':fb.syncedAt?'동기화됨':'동기화 중…')+'</span></div><button class="hrow" data-a="logout"><span style="color:var(--danger)">로그아웃</span></button>';}
  else if(fb.ready){acc='<button class="btn primary block" data-a="login">Google 계정으로 로그인</button>';}
  else{acc='<div class="note">'+(configOk()?'지금은 로그인 서버에 연결할 수 없어 이 기기에만 저장하고 있습니다. 인터넷 연결 후 앱을 다시 열어 주세요.':'Firebase 설정이 아직 입력되지 않아 이 기기에만 저장하고 있습니다. firebase-config.js 파일에 설정값을 넣으면 Google 로그인과 계정 저장이 켜집니다.')+'</div>';}
  var cats=categoriesFor('life').map(function(c){return '<button class="hrow" data-a="editCategory" data-id="'+esc(c.id)+'"><span class="l"><span class="dot" style="background:'+categoryColor(c)+'"></span>'+esc(c.name)+'</span><span class="r">수정</span></button>';}).join('');
  var dds=S.ddays.slice().sort(function(a,b){return a.date<b.date?-1:1;}).map(function(x){return '<button class="hrow" data-a="editDday" data-id="'+x.id+'"><span class="l">'+esc(x.title)+'</span><span class="r">'+x.date+' · '+ddayText(x.date)+' ›</span></button>';}).join('');
  return '<div class="head"><h1>설정</h1></div>'+
    panel('계정',acc)+
    panel('생활 카테고리',cats,'<button data-a="addCategory" data-scope="life" aria-label="생활 카테고리 추가">'+icon('plus')+'추가</button>')+
    panel('푸시 알림',pushSettings())+
    panel('D-day',dds||'<div class="empty">시험일을 등록하면 오늘 화면에 표시됩니다.</div>','<button data-a="addDday" aria-label="D-day 추가">'+icon('plus')+'추가</button>');
}
function viewLogin(){
  return '<div class="login"><img class="logo" src="icons/icon-192.png" alt=""><h1>하루 (Haru)</h1><p>Google 계정으로 로그인하면 계획과 기록을 동기화할 수 있습니다.</p><button class="btn primary block" data-a="login">Google 계정으로 로그인</button><button class="btn block" data-a="localMode">이 기기에서 시작</button></div>';
}
function render(){
  var app=$('#app'),tb=$('#tabbar');
  if(!fb.checked){app.innerHTML='<div class="splash">불러오는 중…</div>';tb.hidden=true;return;}
  if(fb.loading){app.innerHTML='<div class="splash">'+(fb.error?'계정 데이터를 불러올 수 없습니다. 인터넷 연결과 Firebase 설정을 확인하고 다시 열어 주세요.':'계정 데이터를 불러오는 중…')+'</div>';tb.hidden=true;$('#timerbar').hidden=true;return;}
  if(fb.ready&&!fb.user&&!ui.local){app.innerHTML=viewLogin();tb.hidden=true;$('#timerbar').hidden=true;document.body.classList.remove('timing');return;}
  tb.hidden=false;
  var v={today:viewToday,subjects:viewSubjects,stats:viewStats,settings:viewSettings}[ui.tab]||viewToday;
  app.innerHTML=v();
  Array.prototype.forEach.call(tb.querySelectorAll('button'),function(b,i){
    if(b.dataset.tab===ui.tab){
      b.setAttribute('aria-current','page');
      tb.style.setProperty('--active-tab',i);
    }else b.removeAttribute('aria-current');
  });
  renderTimer();
}
var screenMotion;
function renderScreen(pointer){
  if(screenMotion)screenMotion.cancel();
  render();
  if(pointer)screenMotion=animateUi($('#app'),[
    {opacity:.91,transform:'translateY(5px)'},{opacity:1,transform:'translateY(0)'}
  ],170);
}
function renderTimer(){
  var bar=$('#timerbar');
  if(!S.timer){bar.hidden=true;document.body.classList.remove('timing');return;}
  var s=subj(S.timer.subjectId);
  bar.hidden=false;document.body.classList.add('timing');
  bar.innerHTML='<span class="tn">'+esc(s?subjectName(s):'공부')+' 공부 중</span><span class="tt" id="tt">'+fmtClock(timerElapsed())+'</span><button data-a="timerStop">종료</button>';
}
setInterval(function(){var t=document.getElementById('tt');if(t&&S.timer)t.textContent=fmtClock(timerElapsed());},1000);

/* ---------- sheets & forms ---------- */
var sheetDel=null,sheetTrigger=null;
function clearSheet(m){
  m.hidden=true;m.innerHTML='';m.classList.remove('sheet-closing');sheetDel=null;
  document.body.classList.remove('sheet-open');
  if(sheetTrigger&&document.contains(sheetTrigger))sheetTrigger.focus();
  sheetTrigger=null;
}
function closeSheet(pointer){
  var m=$('#modal'),sheet=m.querySelector('.sheet');
  if(!pointer||!sheet||reducedMotion.matches||!sheet.animate){clearSheet(m);return;}
  if(m.classList.contains('sheet-closing'))return;
  m.classList.add('sheet-closing');
  var backdrop=m.querySelector('.sheet-bg'),start=window.getComputedStyle(sheet);
  var exit=animateUi(sheet,[
    {transform:start.transform,opacity:start.opacity},{transform:'translateY(24px)',opacity:.78}
  ],160);
  animateUi(backdrop,[{opacity:window.getComputedStyle(backdrop).opacity},{opacity:0}],160);
  sheet.classList.remove('sheet-enter');
  backdrop.classList.remove('sheet-bg-enter');
  exit.onfinish=function(){if(m.querySelector('.sheet')===sheet)clearSheet(m);};
}
function formError(message){
  var error=$('#formError');error.textContent=message;error.hidden=false;error.focus();return false;
}
function openSheet(title,body,onSubmit,onDelete,quick){
  var m=$('#modal'),active=document.activeElement;
  sheetDel=onDelete||null;
  var enter=m.hidden&&!(active&&active.matches(':focus-visible'));
  if(m.hidden)sheetTrigger=active;
  m.classList.remove('sheet-closing');
  m.innerHTML='<div class="sheet-bg'+(enter?' sheet-bg-enter':'')+'" data-a="closeSheet"></div><form class="sheet'+(enter?' sheet-enter':'')+'" role="dialog" aria-modal="true" aria-labelledby="sheetTitle" novalidate><div class="sheet-head"><h3 id="sheetTitle" tabindex="-1">'+title+'</h3><button type="button" class="x" data-a="closeSheet" aria-label="닫기">'+icon('close')+'</button></div>'+body+
    (onSubmit?'<div id="formError" class="form-error" tabindex="-1" hidden></div><div class="sheet-foot">'+(onDelete?'<button type="button" class="btn danger" data-a="sheetDelete">삭제</button>':'')+(quick?'<button type="submit" class="btn" data-next="true">저장하고 다음</button>':'')+'<button type="submit" class="btn primary">저장</button></div>':'')+'</form>';
  m.hidden=false;
  document.body.classList.add('sheet-open');
  $('#sheetTitle').focus();
  m.querySelector('form').addEventListener('submit',function(e){
    e.preventDefault();if(!onSubmit||m.classList.contains('sheet-closing'))return;
    $('#formError').hidden=true;
    var next=!!(quick&&e.submitter&&e.submitter.dataset.next);
    var result=onSubmit(new FormData(e.target));
    if(result===false)return;
    if(!next){
      var current=document.activeElement;
      closeSheet(current&&!current.matches(':focus-visible'));
    }
    save();render();
    if(next)quick(result);
  });
}
function catSelect(sel,scope){
  var list=S.categories.filter(function(c){return c.id===sel||categoryScope(c)===scope;});
  return '<label class="fld"><span>카테고리</span><select name="categoryId">'+list.map(function(c){return '<option value="'+esc(c.id)+'"'+(c.id===sel?' selected':'')+'>'+esc(c.name)+'</option>';}).join('')+'</select></label>';
}
function blockColorField(selected){
  if(!blockColor(selected))selected='';
  return '<fieldset class="color-field"><legend>블록 색상</legend><div class="color-grid">'+
    [''].concat(Object.keys(BLOCK_COLORS)).map(function(key){
      var color=blockColor(key);
      return '<label class="color-option"><input type="radio" name="blockColor" value="'+key+'"'+(selected===key?' checked':'')+'>'+
        '<span class="color-tile"><i class="color-swatch" aria-hidden="true" style="--swatch:'+(color?color.swatch:'#FFFFFF')+'"></i>'+
        (color?color.name:'기본')+'</span></label>';
    }).join('')+'</div></fieldset>';
}
function defCat(scope){
  var list=categoriesFor(scope),selected=byId(list,ui.cat);
  return selected?selected.id:(list.length?list[0].id:'');
}
function itemForm(type,item){
  var isR=type==='routine';
  var it=item||{title:'',categoryId:defCat('life'),date:ui.date,days:[0,1,2,3,4,5,6],startDate:ui.date};
  var interval=it.repeat==='interval',days=it.days||[];
  var body='<label class="fld"><span>제목</span><input name="title" maxlength="60" value="'+esc(it.title)+'" placeholder="'+(isR?'예: 스트레칭':'예: 원서 접수')+'"></label>'+catSelect(it.categoryId,'life')+
    (isR?'<label class="fld"><span>반복</span><select name="repeat" data-c="repeat"><option value="weekly">요일별</option><option value="interval"'+(interval?' selected':'')+'>N일마다</option></select></label>'+
        '<div class="fld" id="repeatDays"'+(interval?' hidden':'')+'><span>반복 요일</span><div class="days">'+WD.map(function(w,i){return '<label class="daychk"><input type="checkbox" name="days" value="'+i+'"'+(days.indexOf(i)>=0?' checked':'')+'><span>'+w+'</span></label>';}).join('')+'</div></div>'+
        '<label class="fld" id="repeatInterval"'+(interval?'':' hidden')+'><span>반복 간격 (일)</span><input type="number" name="interval" inputmode="numeric" min="1" max="3650" value="'+esc(it.interval||3)+'"></label>'+
        '<label class="fld"><span>시작일</span><input type="date" name="startDate" value="'+esc(it.startDate)+'"></label>'
       :'<label class="fld"><span>날짜</span><input type="date" name="date" value="'+esc(it.date)+'"></label>')+
    '<label class="fld"><span>알림 시간 (선택)</span><input type="time" name="remindAt" value="'+esc(it.remindAt||'')+'"></label>'+
    (push.enabled?'':'<div class="note">알림을 받으려면 설정에서 이 기기의 푸시 알림을 켜세요.</div>')+
    (isR?'':blockColorField(it.color));
  openSheet((isR?'루틴·습관':'할 일')+(item?' 수정':' 추가'),body,function(fd){
    var title=fd.get('title').trim(),repeat=fd.get('repeat'),selected=fd.getAll('days').map(Number);
    var startDate=fd.get('startDate'),date=fd.get('date'),gap=Number(fd.get('interval'));
    if(!title)return formError('제목을 입력해 주세요.');
    if(isR){
      if(!startDate)return formError('시작일을 선택해 주세요.');
      if(repeat==='weekly'&&!selected.length)return formError('요일을 하나 이상 선택해 주세요.');
      if(repeat==='interval'&&(!(gap>=1&&gap<=3650)||gap%1))return formError('반복 간격을 1~3650 사이의 정수로 입력해 주세요.');
    }else if(!date)return formError('날짜를 선택해 주세요.');
    var o=item?byId(S.items,item.id):{id:uid(),type:type};
    if(!o)return formError('이 항목을 찾을 수 없습니다.');
    o.title=title;o.categoryId=fd.get('categoryId');
    if(isR){
      o.startDate=startDate;o.days=selected;
      if(repeat==='interval'){o.repeat='interval';o.interval=gap;}
      else{delete o.repeat;delete o.interval;}
    }else{
      o.date=date;
      setBlockColor(o,fd.get('blockColor'));
    }
    if(fd.get('remindAt'))o.remindAt=fd.get('remindAt');else delete o.remindAt;
    if(!item)S.items.push(o);
  },item?function(){S.items=S.items.filter(function(x){return x.id!==item.id;});Object.keys(S.done).forEach(function(d){delete S.done[d][item.id];});}:null);
}
function unitFields(unit,p){
  p=p||{};var m=UNITS[unit].mode;
  if(m==='range')return '<div class="fld"><span>'+(unit==='page'?'페이지 범위':'강의 범위')+'</span><div class="two"><input type="number" inputmode="numeric" name="from" min="0" value="'+esc(p.from)+'" placeholder="시작" aria-label="범위 시작"><em>~</em><input type="number" inputmode="numeric" name="to" min="0" value="'+esc(p.to)+'" placeholder="끝 (선택)" aria-label="범위 끝 (선택)"></div></div>';
  if(m==='count')return '<label class="fld"><span>'+(unit==='round'?'회독 수':'문제 수')+'</span><input type="number" inputmode="numeric" name="n" min="1" value="'+(p.n!=null?p.n:'')+'" placeholder="'+(unit==='round'?'예: 1':'예: 30')+'"></label>';
  return '<label class="fld"><span>단원·챕터</span><input name="text" maxlength="60" value="'+esc(p.text||'')+'" placeholder="예: 3단원 민법총칙"></label>';
}
function unitSelect(sel,attr){return '<select name="unit"'+(attr||'')+'>'+Object.keys(UNITS).map(function(k){return '<option value="'+k+'"'+(k===sel?' selected':'')+'>'+UNITS[k].label+'</option>';}).join('')+'</select>';}
function planForm(plan,subjectId,nextDate,nextUnit){
  if(!S.subjects.length){toast('먼저 과목을 추가해 주세요');subjectForm();return;}
  var s0=subj(plan?plan.subjectId:subjectId)||S.subjects[0];
  var p=plan||{subjectId:s0.id,date:nextDate||(ui.tab==='today'?ui.date:today()),unit:nextUnit||s0.unit,memo:''};
  var body='<label class="fld"><span>과목</span><select name="subjectId" data-c="planSubject">'+S.subjects.map(function(s){return '<option value="'+esc(s.id)+'"'+(s.id===p.subjectId?' selected':'')+'>'+esc(subjectName(s))+'</option>';}).join('')+'</select></label>'+
    '<label class="fld"><span>날짜</span><input type="date" name="date" value="'+esc(p.date)+'"></label>'+
    '<label class="fld"><span>단위</span>'+unitSelect(p.unit,' data-c="planUnit"')+'</label>'+
    '<div id="unitFields">'+unitFields(p.unit,p)+'</div>'+
    '<label class="fld"><span>메모 (선택)</span><input name="memo" maxlength="80" value="'+esc(p.memo||'')+'" placeholder="예: 기출 위주"></label>';
  openSheet('진도 계획'+(plan?' 수정':' 추가'),body,function(fd){
    var unit=fd.get('unit'),m=UNITS[unit].mode,o=plan?byId(S.plans,plan.id):{id:uid(),done:false};
    if(!fd.get('date'))return formError('날짜를 선택해 주세요.');
    if(!o||!subj(fd.get('subjectId')))return formError('과목 또는 계획을 찾을 수 없습니다.');
    var from,to,n,text;
    if(m==='range'){
      from=Number(fd.get('from'));to=fd.get('to')?Number(fd.get('to')):from;
      if(!fd.get('from')||from<0||from%1||to%1)return formError('범위를 0 이상의 정수로 입력해 주세요.');
      if(to<from)return formError('끝 값은 시작 값 이상이어야 합니다.');
    }else if(m==='count'){
      n=Number(fd.get('n'));if(n<1||n%1)return formError('분량을 1 이상의 정수로 입력해 주세요.');
    }else{text=fd.get('text').trim();if(!text)return formError('단원·챕터를 입력해 주세요.');}
    delete o.from;delete o.to;delete o.n;delete o.text;
    if(m==='range'){o.from=from;o.to=to;}else if(m==='count'){o.n=n;}else{o.text=text;}
    o.subjectId=fd.get('subjectId');o.date=fd.get('date');o.unit=unit;o.memo=(fd.get('memo')||'').trim();
    if(!plan)S.plans.push(o);
    return o;
  },plan?function(){S.plans=S.plans.filter(function(x){return x.id!==plan.id;});}:null,plan?null:function(saved){
    planForm(null,saved.subjectId,addDays(saved.date,1),saved.unit);
    toast('계획을 저장했습니다.');
  });
  if(nextDate)$('#unitFields input').focus();
}
function subjectForm(s,categoryId){
  var o=s||{name:'',categoryId:categoryId||defCat('study'),unit:'lecture',total:''};
  var body='<label class="fld"><span>과목명</span><input name="name" maxlength="40" value="'+esc(o.name)+'" placeholder="예: 민법, 회계원리"></label>'+catSelect(o.categoryId,'study')+
    '<label class="fld"><span>기본 진도 단위</span>'+unitSelect(o.unit)+'</label>'+
    '<label class="fld"><span>전체 분량 (선택)</span><input type="number" inputmode="numeric" name="total" min="0" value="'+(o.total||'')+'" placeholder="예: 총 60강이면 60" aria-describedby="subjectTotalHint"></label>'+
    '<div class="note" id="subjectTotalHint">전체 강의 수나 분량을 모르면 비워 두세요. 과목 수정에서 나중에 입력할 수 있습니다.</div>'+
    blockColorField(o.color);
  openSheet('과목'+(s?' 수정':' 추가'),body,function(fd){
    var name=fd.get('name').trim(),id=fd.get('categoryId'),total=Number(fd.get('total'));
    if(!name)return formError('과목명을 입력해 주세요.');
    if(!byId(S.categories,id))return formError('먼저 학습 카테고리를 추가해 주세요.');
    if(total<0||total%1)return formError('전체 분량을 0 이상의 정수로 입력해 주세요.');
    if(S.subjects.some(function(x){return (!s||x.id!==s.id)&&x.categoryId===id&&x.name===name;}))return formError('이 카테고리에 같은 과목명이 있습니다.');
    var x=s?subj(s.id):{id:uid()};if(!x)return formError('이 과목을 찾을 수 없습니다.');
    x.name=name;x.categoryId=id;x.unit=fd.get('unit');x.total=total;
    setBlockColor(x,fd.get('blockColor'));
    if(!s){S.subjects.push(x);ui.tab='subjects';ui.subjectId=x.id;}
  },s?function(){
    S.subjects=S.subjects.filter(function(x){return x.id!==s.id;});
    S.plans=S.plans.filter(function(x){return x.subjectId!==s.id;});
    S.sessions=S.sessions.filter(function(x){return x.subjectId!==s.id;});
    if(S.timer&&S.timer.subjectId===s.id)S.timer=null;
    ui.subjectId=null;
  }:null);
}
function categoryForm(c,scope){
  scope=c?categoryScope(c):scope;
  var o=c||{name:'',color:COLORS[S.categories.length%COLORS.length]};
  var body='<label class="fld"><span>카테고리 이름</span><input name="name" maxlength="30" value="'+esc(o.name)+'" placeholder="'+(scope==='study'?'예: 백구팀 강의':'예: 건강')+'"></label>';
  var canDelete=c&&categoriesFor(scope).length>1&&!S.items.concat(S.subjects).some(function(x){return x.categoryId===c.id;});
  openSheet((scope==='study'?'학습':'생활')+' 카테고리'+(c?' 수정':' 추가'),body,function(fd){
    var name=fd.get('name').trim();if(!name)return formError('이름을 입력해 주세요.');
    if(categoriesFor(scope).some(function(x){return x.id!==o.id&&x.name===name;}))return formError('이미 사용 중인 이름입니다.');
    var x=c?byId(S.categories,c.id):{id:uid(),color:COLORS[0]};if(!x)return formError('이 카테고리를 찾을 수 없습니다.');
    x.name=name;x.scope=scope;if(!c)S.categories.push(x);
  },canDelete?function(){
    S.categories=S.categories.filter(function(x){return x.id!==c.id;});
    if(ui.cat===c.id)ui.cat='all';
  }:null);
}
function ddayForm(d){
  var o=d||{title:'',date:today()};
  var body='<label class="fld"><span>이름</span><input name="title" maxlength="30" value="'+esc(o.title)+'" placeholder="예: 1차 시험"></label><label class="fld"><span>날짜</span><input type="date" name="date" value="'+o.date+'"></label>';
  openSheet('D-day'+(d?' 수정':' 추가'),body,function(fd){
    var title=(fd.get('title')||'').trim();if(!title||!fd.get('date')){toast('이름과 날짜를 입력해 주세요');return false;}
    var x=d||{id:uid()};x.title=title;x.date=fd.get('date');if(!d)S.ddays.push(x);
  },d?function(){S.ddays=S.ddays.filter(function(x){return x.id!==d.id;});}:null);
}

/* ---------- actions ---------- */
var A={
  tab:function(d,pointer){
    var changed=ui.tab!==d.tab;
    var returning=d.tab==='subjects'&&ui.subjectId;
    $('#tabbar').classList.toggle('tab-moving',pointer&&changed);
    ui.tab=d.tab;
    if(d.tab==='subjects')ui.subjectId=null;
    window.scrollTo(0,0);
    renderScreen(pointer&&(changed||returning));
  },
  date:function(d){ui.date=d.d;render();},
  weekShift:function(d){ui.date=addDays(ui.date,+d.n);render();},
  goToday:function(){ui.date=today();render();},
  cat:function(d){ui.cat=d.id;render();},
  toggle:function(d,pointer){
    var ringBefore=pointer?$('.ring-value'):null;
    var previous=ringBefore&&ringBefore.getAttribute('stroke-dasharray');
    if(d.kind==='plan'){var p=byId(S.plans,d.id);if(p)p.done=!p.done;}
    else{var it=byId(S.items,d.id);if(!it)return;var dt=ui.date;if(!S.done[dt])S.done[dt]={};if(S.done[dt][it.id])delete S.done[dt][it.id];else S.done[dt][it.id]=1;if(!Object.keys(S.done[dt]).length)delete S.done[dt];}
    save();render();
    var buttons=$('#app').querySelectorAll('.chk');
    for(var i=0;i<buttons.length;i++)if(buttons[i].dataset.id===d.id){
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
  edit:function(d){
    if(d.kind==='plan'){var p=byId(S.plans,d.id);if(p)planForm(p);}
    else{var it=byId(S.items,d.id);if(it)itemForm(it.type,it);}
  },
  add:function(){
    var options=[
      {action:'addTodo',mark:'task',title:'할 일',description:'선택한 날짜에 한 번 하는 일'},
      {action:'addRoutine',mark:'repeat',title:'루틴·습관',description:'요일별 또는 일정한 간격으로 반복'},
      {action:'addPlan',mark:'subjects',title:'학습 계획',description:'과목별 강의·페이지·단원·문제·회독 분량'}
    ].map(function(option){
      return '<button type="button" data-a="'+option.action+'"><span class="section-mark">'+icon(option.mark)+'</span><span><b>'+option.title+'</b><small>'+option.description+'</small></span>'+icon('right')+'</button>';
    }).join('');
    openSheet('무엇을 추가할까요?','<div class="menu">'+options+'</div>');
  },
  addTodo:function(){itemForm('todo');},
  addRoutine:function(){itemForm('routine');},
  addPlan:function(d){planForm(null,d.subject||ui.subjectId);},
  addSubject:function(d){subjectForm(null,d.category);},
  editSubject:function(d){var s=subj(d.id);if(s)subjectForm(s);},
  openSubject:function(d,pointer){ui.subjectId=d.id;window.scrollTo(0,0);renderScreen(pointer);},
  backSubjects:function(d,pointer){ui.subjectId=null;renderScreen(pointer);},
  addCategory:function(d){categoryForm(null,d.scope);},
  editCategory:function(d){var c=byId(S.categories,d.id);if(c)categoryForm(c);},
  addDday:function(){ddayForm();},
  editDday:function(d){var x=byId(S.ddays,d.id);if(x)ddayForm(x);},
  timerStart:function(d){
    if(!subj(d.subject))return;
    if(S.timer&&S.timer.subjectId===d.subject){toast('이미 측정 중입니다');return;}
    stopTimer();S.timer={subjectId:d.subject,start:Date.now()};save();render();
    var s=subj(d.subject);toast((s?s.name:'공부')+' 타이머 시작');
  },
  timerStop:function(){var sec=timerElapsed();stopTimer();save();render();toast(sec>=1?'공부 시간 '+fmtDur(sec)+' 기록':'타이머를 종료했습니다.');},
  closeSheet:function(d,pointer){closeSheet(pointer);},
  sheetDelete:function(d,pointer){if(!sheetDel||!confirm('삭제할까요?'))return;sheetDel();closeSheet(pointer);save();render();},
  login:function(){login();},
  logout:function(){logout();},
  localMode:function(){
    if(localStorage.getItem(OWNER_KEY)){
      if(!confirm('이 기기의 계정 사본을 지우고 새 기기 저장을 시작할까요?'))return;
      S=defaultState();persistLocal();localStorage.removeItem(OWNER_KEY);
    }
    ui.local=true;render();
  },
  enablePush:enablePush,
  disablePush:function(){
    if(push.busy)return;
    push.busy=true;render();
    disablePush().then(function(){toast('이 기기의 푸시 알림을 껐습니다.');},function(){toast('연결을 확인하고 다시 시도해 주세요.');})
      .then(function(){push.busy=false;render();});
  }
};
document.addEventListener('click',function(e){
  var el=e.target.closest('[data-a]');if(!el)return;
  if(el.closest('#modal.sheet-closing'))return;
  var fn=A[el.dataset.a];if(fn)fn(el.dataset,e.detail>0);
});
document.addEventListener('keydown',function(e){
  if($('#modal').hidden)return;
  if(e.key==='Escape'){closeSheet();return;}
  if(e.key!=='Tab')return;
  var controls=Array.prototype.filter.call($('#modal').querySelectorAll('button,input,select'),function(el){return !el.disabled&&el.getClientRects().length;});
  var first=controls[0],last=controls[controls.length-1];
  if(e.shiftKey&&(document.activeElement===first||document.activeElement===$('#sheetTitle'))){e.preventDefault();last.focus();}
  else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}
});
document.addEventListener('change',function(e){
  var t=e.target;
  if(t.dataset&&t.dataset.c==='repeat'){$('#repeatDays').hidden=t.value==='interval';$('#repeatInterval').hidden=t.value!=='interval';}
  if(t.dataset&&t.dataset.c==='planUnit'){document.getElementById('unitFields').innerHTML=unitFields(t.value,{});}
  if(t.dataset&&t.dataset.c==='planSubject'){var s=subj(t.value),u=t.form.querySelector('[name=unit]');if(s&&u&&u.value!==s.unit){u.value=s.unit;document.getElementById('unitFields').innerHTML=unitFields(s.unit,{});}}
});
document.addEventListener('visibilitychange',function(){
  if(document.hidden){if(fb.doc&&fb.timer){pushNow();}}
  else{followToday();refreshPush();if($('#modal').hidden)render();}
});
window.addEventListener('online',function(){if(fb.doc)pushNow();if(ui.tab==='settings'&&$('#modal').hidden)render();});
window.addEventListener('offline',function(){if(ui.tab==='settings'&&$('#modal').hidden)render();});

var lastToday=today();
function followToday(){var day=today();if(ui.date===lastToday)ui.date=day;lastToday=day;}
setInterval(function(){if(lastToday!==today()){followToday();if($('#modal').hidden)render();}},60000);
if('serviceWorker' in navigator){
  navigator.serviceWorker.register('sw.js').then(refreshPush).catch(function(){});
  navigator.serviceWorker.addEventListener('message',function(e){
    if(e.data==='planner-today'){ui.tab='today';ui.date=today();ui.cat='all';closeSheet();render();window.scrollTo(0,0);}
  });
}
Array.prototype.forEach.call($('#tabbar').querySelectorAll('button'),function(b){b.querySelector('.ti').innerHTML=icon(b.dataset.tab);});
initFirebase();
})();
