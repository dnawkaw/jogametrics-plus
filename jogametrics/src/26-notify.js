/* =====================================================================
   Notification centre: #notifications · #notifications/following · #notifications/settings
   - jmNotify() from any module lands here (de-duplicated by key, capped, persisted)
   - generators use real data only: embedded fixtures and results, ESPN scoreboards
     and news, followed players' records in the dataset, signed-in inbox
   - no push server: everything happens only while the site is open in a tab
   - own events use data-nt* attributes; every external string is escaped on output
   ===================================================================== */
const NT_CAP=300,NT_GONE_CAP=2500,NT_TICK=15000,NT_CYCLE=60000,NT_PER_CYCLE=3,NT_COLD=5*60000,
  NT_FRESH=15*60000,NT_RECENT=48*36e5,NT_NEWS_EVERY=15*60000,NT_LEAD_NOTE=75000;
const NT_TYPES=[['goal','Goals and red cards','Голы и удаления'],['start','Kick-offs and reminders','Начало матчей и напоминания'],['final','Results','Результаты'],
  ['transfer','Transfers','Трансферы'],['injury','Injuries','Травмы'],['news','News','Новости'],['value','Market value','Рыночная стоимость'],
  ['social','Messages and offers','Сообщения и предложения'],['system','System','Системные']];
const NT_SHORT={goal:['Match event','Событие'],start:['Match','Матч'],final:['Result','Результат'],transfer:['Transfer','Трансфер'],injury:['Injury','Травма'],news:['News','Новость'],value:['Value','Стоимость'],social:['Inbox','Входящие'],system:['System','Система']};
/* embedded competition id -> ESPN scoreboard that covers it */
const NT_FX_LEAGUE={epl:['soccer','eng.1'],'la-liga':['soccer','esp.1'],'serie-a':['soccer','ita.1'],bundesliga:['soccer','ger.1'],'ligue-1':['soccer','fra.1'],
  'champions-league':['soccer','uefa.champions'],'europa-league':['soccer','uefa.europa'],nba:['basketball','nba'],nhl:['hockey','nhl']};
const NT_TEAM_SPORTS=['soccer','basketball','hockey','volleyball'];
const NT_BELL='M6 9a6 6 0 0 1 12 0c0 6 2 7.5 2 7.5H4S6 15 6 9M10 20a2.2 2.2 0 0 0 4 0';

const NT={ready:false,id:'t'+Math.random().toString(36).slice(2,9),since:0,busy:false,lastPoll:0,lastCheck:0,lastReq:0,lastErr:'',backoff:0,polled:{},
  pending:[],soon:false,gone:null,filter:{type:'all',status:'all'},n:60,q:'',pq:'',cq:'',lists:{},listSel:'',listState:'',ac:null,beepAt:0,browserBroken:false};

/* ---------- state ---------- */
const NT_CFG_DEF=()=>({popups:true,sound:false,browser:false,poll:true,digest:true,rem24:true,rem1:true,rem15:false,quiet:false,qFrom:'23:00',qTo:'08:00',off:{}});
function ntSt(){const s=jmState('notify',{items:[],gone:[],cfg:NT_CFG_DEF(),live:{},res:{},pl:{},news:{},reg:{},fsince:{},pins:[],social:{},lastVisit:0});
  if(!Array.isArray(s.items))s.items=[];if(!Array.isArray(s.gone))s.gone=[];if(!Array.isArray(s.pins))s.pins=[];
  ['live','res','pl','news','reg','fsince','social'].forEach(k=>{if(!s[k]||typeof s[k]!=='object')s[k]={}});
  if(!s.cfg||typeof s.cfg!=='object')s.cfg={};const d=NT_CFG_DEF();for(const k in d)if(s.cfg[k]===undefined)s.cfg[k]=d[k];
  return s}
const ntCfg=()=>ntSt().cfg;
const ntGoneSet=()=>NT.gone||(NT.gone=new Set(ntSt().gone));
function ntForget(keys){const s=ntSt(),g=ntGoneSet();keys.forEach(k=>{if(!g.has(k)){g.add(k);s.gone.push(k)}});
  if(s.gone.length>NT_GONE_CAP){s.gone=s.gone.slice(-NT_GONE_CAP);NT.gone=null}}

/* ---------- text helpers ---------- */
const ntTx=v=>Array.isArray(v)?jt(v[0],v[1]):String(v==null?'':v);
const ntCut=(v,n)=>Array.isArray(v)?v.map(x=>String(x==null?'':x).slice(0,n)):String(v==null?'':v).slice(0,n);
const ntHref=h=>typeof h==='string'&&/^#[^\s"'<>]*$/.test(h)?h:'#notifications';
const ntType=t=>NT_TYPES.some(x=>x[0]===t)?t:'system';
const ntTypeName=t=>{const x=NT_TYPES.find(y=>y[0]===t);return x?jt(x[1],x[2]):t};
const ntLoc=()=>jmLang()==='en'?'en-GB':'ru-RU';
const ntHM=t=>new Date(t).toLocaleTimeString(ntLoc(),{hour:'2-digit',minute:'2-digit'});
const ntWhen=t=>new Date(t).toLocaleString(ntLoc(),{weekday:'short',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'});
/* one text in both interface languages, with the kick-off written in each */
const ntBoth=(t,en,ru)=>{const d=new Date(t),o={weekday:'short',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'};return[en(d.toLocaleString('en-GB',o)),ru(d.toLocaleString('ru-RU',o))]};
/* comparable team key, so the spellings of the dataset and of ESPN meet */
const NT_KEYS=new Map();
function ntK(n){let k=NT_KEYS.get(n);if(k===undefined){const c=cn(n);k=strip(c)||fold(c);if(NT_KEYS.size>5000)NT_KEYS.clear();NT_KEYS.set(n,k)}return k}
const ntDayKey=t=>{const d=new Date(t);return isNaN(d)?'':d.toISOString().slice(0,10)};
/* the same real match gets the same key whether it comes from the dataset or from ESPN */
const ntMKey=(t,h,a)=>ntDayKey(t)+':'+slug(ntK(h))+':'+slug(ntK(a));
const ntLeagueName=(s,l)=>(dhLeague(s,l)||{}).name||l;

/* =====================================================================
   store: add, deliver
   ===================================================================== */
/* returns true when the notification is new and was kept */
function ntAdd(n,opts={}){
  if(!n||!n.title)return false;
  const s=ntSt(),now=Date.now(),type=ntType(n.type);
  let ts=+n.ts||now;if(ts>now)ts=now;
  const key=String(n.key||(type+':'+ntTx(n.title)+':'+ntDayKey(ts))).slice(0,220);
  if(ntGoneSet().has(key)||s.items.some(i=>i.k===key))return false;
  if(!opts.force&&s.cfg.off[type]){ntForget([key]);return false}
  const it={k:key,ty:type,t:ntCut(n.title,200),b:ntCut(n.body||'',400),href:ntHref(n.href),ts,sp:String(n.sport||'').slice(0,20),r:0};
  if(n.src)it.src=String(n.src).slice(0,12);if(n.ext)it.ext=String(n.ext).slice(0,300);
  /* anything social that arrives while signed in belongs to that account */
  const uid=n.uid||(type==='social'?ntUid():'');if(uid)it.uid=String(uid).slice(0,40);
  s.items.push(it);s.items.sort((a,b)=>b.ts-a.ts);
  if(s.items.length>NT_CAP)ntForget(s.items.splice(NT_CAP).map(i=>i.k));
  if(!s.items.includes(it))return false;
  if(!opts.silent&&now-ts<30*60000)NT.pending.push(it);
  return true}
function ntCommit(){jmSave('notify');ntBadge();ntRefresh();ntFlush()}
function ntSoon(){if(NT.soon)return;NT.soon=true;setTimeout(()=>{NT.soon=false;ntCommit()},0)}
jmNotify=function(n){if(!NT.ready){JM_NOTIFY_Q.push(n);return}try{if(ntAdd(n))ntSoon()}catch(e){console.error('[notify]',e)}};

const ntUnread=()=>ntSt().items.reduce((n,i)=>n+(i.r?0:1),0);
function ntBadge(){const n=ntUnread(),lab=n>99?'99+':String(n),el=document.getElementById('jmbadge');
  if(el){el.textContent=lab;el.hidden=!n;const a=el.parentNode;if(a&&a.setAttribute){const t=jt('Notifications','Уведомления')+(n?' · '+lab+' '+jt('unread','непрочитанных'):'');a.setAttribute('aria-label',t);a.title=t}}
  const cur=typeof document.title==='string'?document.title:'Jogametrics · Sports Analytics';
  const next=(n?'('+lab+') ':'')+cur.replace(/^\(\d+\+?\)\s*/,'');if(next!==cur)document.title=next}

function ntQuiet(cfg,d=new Date()){if(!cfg.quiet)return false;const m=x=>{const p=/^(\d\d?):(\d\d)$/.exec(x||'');return p?+p[1]*60+ +p[2]:null};
  const a=m(cfg.qFrom),b=m(cfg.qTo),t=d.getHours()*60+d.getMinutes();if(a==null||b==null||a===b)return false;return a<b?t>=a&&t<b:t>=a||t<b}
const ntBrowserState=()=>typeof Notification==='undefined'||!Notification.requestPermission?'unsupported':NT.browserBroken?'unsupported':Notification.permission;
const ntBrowserOn=()=>ntCfg().browser&&ntBrowserState()==='granted';

function ntFlush(){const list=NT.pending.splice(0);if(!list.length)return;const cfg=ntCfg();if(ntQuiet(cfg))return;
  if(cfg.popups&&!document.hidden){list.slice(0,3).forEach(ntPopup);if(list.length>3)ntPopup({k:'',ty:'system',t:[`${list.length-3} more notifications`,`Ещё уведомлений: ${list.length-3}`],b:'',href:'#notifications'})}
  if(cfg.sound)ntBeep();
  if(ntBrowserOn()&&(document.hidden||!cfg.popups)){list.slice(0,3).forEach(i=>ntShowBrowser(i));
    if(list.length>3)ntShowBrowser({k:'nt-more',t:[`${list.length-3} more notifications`,`Ещё уведомлений: ${list.length-3}`],b:'',href:'#notifications'})}}

/* ---------- in-app popups ---------- */
function ntPopup(it){let box=document.getElementById('ntpops');
  if(!box||!box.isConnected){box=document.createElement('div');box.id='ntpops';box.className='nt-pops';box.setAttribute('role','region');box.setAttribute('aria-live','polite');box.setAttribute('aria-label',jt('New notifications','Новые уведомления'));document.body.appendChild(box)}
  const el=document.createElement('div');el.className='nt-pop nt-t-'+ntType(it.ty);
  el.innerHTML=`<a class="nt-pop-a" href="${esc(ntHref(it.href))}" data-nt="popopen" data-k="${esc(it.k)}"><span class="nt-tag">${esc(jt(...NT_SHORT[ntType(it.ty)]))}</span><b>${esc(ntTx(it.t))}</b>${it.b?`<span>${esc(ntTx(it.b))}</span>`:''}</a><button type="button" class="nt-x" data-nt="popclose" aria-label="${esc(jt('Close','Закрыть'))}">✕</button>`;
  box.appendChild(el);while(box.children.length>4)box.removeChild(box.children[0]);
  const drop=()=>{if(el.matches&&el.matches(':hover,:focus-within')){setTimeout(drop,3000);return}if(el.remove)el.remove()};setTimeout(drop,8000)}

/* ---------- sound: generated with WebAudio, no files ---------- */
function ntAudio(){const C=window.AudioContext||window.webkitAudioContext;if(!C)return null;try{if(!NT.ac)NT.ac=new C();if(NT.ac.state==='suspended')NT.ac.resume().catch(()=>{});return NT.ac}catch(e){return null}}
function ntBeep(force){if(!force&&Date.now()-NT.beepAt<2000)return false;const ac=ntAudio();if(!ac)return false;NT.beepAt=Date.now();
  try{[[880,0],[1175,.14]].forEach(([f,at])=>{const o=ac.createOscillator(),g=ac.createGain(),t=ac.currentTime+at;o.type='sine';o.frequency.value=f;
    g.gain.setValueAtTime(.0001,t);g.gain.exponentialRampToValueAtTime(.18,t+.02);g.gain.exponentialRampToValueAtTime(.0001,t+.2);o.connect(g);g.connect(ac.destination);o.start(t);o.stop(t+.22)});return true}catch(e){return false}}
/* browsers only start audio after a user gesture */
document.addEventListener('pointerdown',()=>{if(NT.ready&&ntCfg().sound&&(!NT.ac||NT.ac.state==='suspended'))ntAudio()});

/* ---------- browser notifications (permission is requested only from a button click) ---------- */
function ntShowBrowser(it){if(ntBrowserState()!=='granted')return false;
  try{const x=new Notification(ntTx(it.t),{body:ntTx(it.b||''),tag:it.k||undefined});const href=ntHref(it.href);x.onclick=()=>{try{window.focus()}catch(e){}ntRead(it.k,1);location.hash=href;x.close()};return true}
  catch(e){NT.browserBroken=true;return false}}
function ntAskBrowser(){if(ntBrowserState()==='unsupported'){toast(jt('This browser does not support notifications from an open page','Этот браузер не поддерживает уведомления с открытой страницы'));return}
  let done=false;const after=p=>{if(done)return;done=true;if(p==='granted'){ntCfg().browser=true;jmSave('notify');ntShowBrowser({k:'nt-hello',t:['Browser notifications are on','Уведомления браузера включены'],b:['They arrive while the site stays open in a tab.','Они приходят, пока сайт открыт во вкладке.'],href:'#notifications'})}render()};
  try{const r=Notification.requestPermission(after);if(r&&r.then)r.then(after,()=>after('default'))}catch(e){after('denied')}}

/* ---------- self test ---------- */
function ntSelfTest(){const cfg=ntCfg(),key='nt:test:'+Date.now();
  const added=ntAdd({key,type:'system',title:['Test notification','Тестовое уведомление'],body:['This is a test you started yourself. It is not a sports event.','Это проверка, которую вы запустили сами. Это не спортивное событие.'],href:'#notifications/settings'},{force:true,silent:true});
  const it=ntSt().items.find(i=>i.k===key),res={added,popup:false,sound:false,browser:false,quiet:ntQuiet(cfg),permission:ntBrowserState()};
  if(it){ntPopup(it);res.popup=true;if(cfg.sound)res.sound=ntBeep(true);if(cfg.browser)res.browser=ntShowBrowser(it)}
  ntCommit();if(res.quiet)toast(jt('Test sent. Quiet hours are active, so real alerts stay silent now.','Тест отправлен. Сейчас тихие часы: настоящие оповещения не всплывают.'));
  return res}

/* ---------- item actions ---------- */
function ntRead(key,val){const it=ntSt().items.find(i=>i.k===key);if(!it)return;const v=val==null?(it.r?0:1):val;if(it.r===v)return;it.r=v;ntCommit()}
function ntDelete(key){const s=ntSt();s.items=s.items.filter(i=>i.k!==key);ntForget([key]);ntCommit()}
function ntReadAll(){ntSt().items.forEach(i=>i.r=1);ntCommit()}
function ntClear(onlyRead){const s=ntSt(),drop=s.items.filter(i=>!onlyRead||i.r);s.items=s.items.filter(i=>onlyRead&&!i.r);ntForget(drop.map(i=>i.k));ntCommit()}

/* =====================================================================
   who is followed and where it can be watched
   ===================================================================== */
let _ntTs=null;
/* leagues of the non-football fixtures that come from TheSportsDB feeds in the dataset */
function ntTsLeagues(){if(_ntTs)return _ntTs;_ntTs={};MATCHES.forEach(m=>{if(m.src!=='ts'||m.demo)return;const lg=dhLeagues(m.sport).find(l=>l.src==='espn'&&fold(l.name)===fold(m.lg||''));if(!lg)return;[m.h,m.a].forEach(n=>{(_ntTs[ntK(n)]=_ntTs[ntK(n)]||[]).push([m.sport,lg.id])})});return _ntTs}
const ntIsWomen=l=>/\.w\.|wnba|womens/.test(l);
/* women's sides that share a club name are followed as "Name (W)" and matched by their ESPN id */
const ntNeedsW=l=>/\.w\.|womens/.test(l);
const ntBare=n=>String(n).replace(/ \(W\)$/,'');
function ntFollowInfo(name){const reg=(ntSt().reg[name]||[]).filter(r=>dhLeague(r.sport,r.league));
  const women=reg.length>0&&reg.every(r=>ntIsWomen(r.league));const out=new Map();
  reg.forEach(r=>out.set(r.sport+'|'+r.league,{sport:r.sport,league:r.league,id:r.id||''}));
  const t=TI[cn(name)],own=t?t.sport||'soccer':'',fits=sport=>!reg.length||reg.some(r=>r.sport===sport);
  /* an ESPN team id is the same in every competition of its sport */
  const add=(sport,league)=>{if(!out.has(sport+'|'+league)&&fits(sport))out.set(sport+'|'+league,{sport,league,id:(reg.find(r=>r.sport===sport)||{}).id||''})};
  if(!women){if(t)t.comps.forEach(c=>{const m=NT_FX_LEAGUE[c];if(m)add(m[0],m[1])});(ntTsLeagues()[ntK(name)]||[]).forEach(x=>add(x[0],x[1]))}
  return{name,leagues:[...out.values()],dataset:!women,national:!!t&&t.type==='national',sports:reg.length?uniq(reg.map(r=>r.sport)):own?[own]:[]}}
function ntRegister(name,sport,league,id,logo){if(!dhLeague(sport,league)||dhLeague(sport,league).src!=='espn')return;const s=ntSt();const a=s.reg[name]||(s.reg[name]=[]);
  const x=a.find(r=>r.sport===sport&&r.league===league);const row={sport,league,id:DH_ID.test(String(id||''))?String(id):'',logo:dhSafeUrl(logo||'')};if(x)Object.assign(x,row);else a.push(row)}

/* ---------- real fixtures only: demo rows of the dataset never notify ---------- */
const ntRealM=m=>m&&m.real&&!m.demo&&m.ko>0;
function ntFollowIndex(){const idx=new Map();jmFollows('team').forEach(n=>{const i=ntFollowInfo(n);if(i.dataset){const k=ntK(n);if(!idx.has(k))idx.set(k,i)}});return idx}
function ntHit(idx,m,side){const i=idx.get(ntK(side));return i&&(!i.sports.length||i.sports.includes(m.sport))?i:null}
function ntFixRow(m){const comp=m.comp?compName(m.comp):(m.lg||'');return{key:ntMKey(m.ko,m.h,m.a),ko:m.ko,h:m.h,a:m.a,comp,venue:m.venue||'',href:lk('match',m.id),sport:m.sport,src:'data'}}
/* upcoming matches of followed teams: dataset fixtures plus what the scoreboards have shown */
function ntFixtures(from,to,opts={}){const idx=ntFollowIndex(),watch=new Set(SD.mw||[]),out=new Map();
  if(idx.size||watch.size)MATCHES.forEach(m=>{if(!ntRealM(m)||m.st!=='ns'||m.ko<=from||m.ko>to)return;if(!(ntHit(idx,m,m.h)||ntHit(idx,m,m.a)||(!opts.teamsOnly&&watch.has(m.id))))return;const f=ntFixRow(m);out.set(f.key,f)});
  const st=ntSt(),pinned=new Set(st.pins.map(p=>p.sport+'|'+p.league+'|'+p.id)),names=new Set(jmFollows('team'));
  Object.entries(st.live).forEach(([k,e])=>{if(e.s!=='pre'||!(e.d>from&&e.d<=to)||!e.hn)return;if(!((e.fl||[]).some(n=>names.has(n))||(!opts.teamsOnly&&pinned.has(k))))return;
    const[sport,league,id]=k.split('|');const key=ntMKey(e.d,e.hn,e.an),old=out.get(key),row={key,ko:e.d,h:e.hn,a:e.an,comp:ntLeagueName(sport,league),venue:e.v||'',href:lk('dmatch',sport,league,id),sport,src:'espn'};
    out.set(key,old?Object.assign(old,{ko:e.d,href:row.href}):row)});
  return[...out.values()].sort((a,b)=>a.ko-b.ko)}

/* =====================================================================
   generators from the embedded data (no network)
   ===================================================================== */
function ntGenReminders(now=Date.now()){const cfg=ntCfg();const leads=[[15,'rem15'],[60,'rem1'],[1440,'rem24']].filter(x=>cfg[x[1]]).map(x=>x[0]);let n=0;
  if(leads.length)ntFixtures(now,now+864e5).forEach(f=>{const due=leads.filter(L=>now>=f.ko-L*60000);if(!due.length)return;
    if(ntAdd({key:`nt:rem:${due[0]}:${f.key}`,type:'start',sport:f.sport,href:f.href,src:f.src,
      title:[`Reminder: ${f.h} v ${f.a}`,`Напоминание: ${f.h} — ${f.a}`],body:ntBoth(f.ko,w=>`Kick-off ${w}${f.comp?' · '+f.comp:''}`,w=>`Начало ${w}${f.comp?' · '+f.comp:''}`)},{silent:false}))n++;
    ntForget(due.slice(1).map(L=>`nt:rem:${L}:${f.key}`))});
  /* followed competitions: one digest a day instead of a reminder per match */
  if(cfg.digest){const end=new Date(now);end.setHours(23,59,59,999);jmFollows('comp').forEach(id=>{
    const ms=MATCHES.filter(m=>ntRealM(m)&&m.st==='ns'&&m.ko>now&&m.ko<=+end&&matchComp(m)===id).sort((a,b)=>a.ko-b.ko);if(!ms.length)return;
    const list=ms.slice(0,4).map(m=>`${m.h} v ${m.a}`).join('; ')+(ms.length>4?'; …':'');const nm=compName(id);
    if(ntAdd({key:`nt:digest:${id}:${ntDayKey(now)}`,type:'start',sport:ms[0].sport,href:lk('comp',id),src:'data',title:[`${nm}: still to play today: ${ms.length}`,`${nm}: ещё сегодня матчей: ${ms.length}`],body:list}))n++})}
  return n}

/* results that appeared in the dataset since this browser last looked */
function ntGenResults(now=Date.now()){const st=ntSt();let n=0;const names=jmFollows('team');
  Object.keys(st.res).forEach(k=>{if(!names.includes(k))delete st.res[k]});if(!names.length)return 0;
  const idx=ntFollowIndex(),found=new Map();
  MATCHES.forEach(m=>{if(!ntRealM(m)||m.st!=='ft'||m.ko<now-30*DAY||m.ko>now)return;[m.h,m.a].forEach(side=>{const i=ntHit(idx,m,side);if(i){if(!found.has(i.name))found.set(i.name,[]);found.get(i.name).push(m)}})});
  names.forEach(name=>{const ms=(found.get(name)||[]).sort((a,b)=>b.ko-a.ko),keys=ms.map(m=>ntMKey(m.ko,m.h,m.a)),old=st.res[name];
    if(old)ms.filter(m=>!old.includes(ntMKey(m.ko,m.h,m.a))&&m.ko>now-21*DAY).slice(0,5).forEach(m=>{
      if(ntAdd({key:'nt:ft:'+ntMKey(m.ko,m.h,m.a),type:'final',sport:m.sport,href:lk('match',m.id),src:'data',ts:Math.min(now,m.ko+2*36e5),
        title:`${m.h} ${m.hs}–${m.as} ${m.a}`,body:ntBoth(m.ko,w=>`Full time · played ${w}`,w=>`Матч завершён · играли ${w}`)}))n++});
    st.res[name]=uniq(keys.concat(old||[])).slice(0,40)});
  return n}

/* ---------- followed players: differences against what was seen before ---------- */
function ntPlayerSnap(p,now){const d=p.d||{},t=iso(now);const cur=(d.inj||[]).find(r=>r[3]&&r[3]>=t&&r[2]<=t);
  return{v:p.val,as:p.asOf||'',tr:(d.tr||[]).filter(r=>r[0]).slice(0,8).map(r=>r[0]+'|'+r[1]+'|'+r[2]),inj:(d.inj||[]).filter(r=>r[2]).slice(0,8).map(r=>r[2]+'|'+r[1]+'|'+(r[3]||'')),cur:cur?cur[2]+'|'+cur[1]+'|'+cur[3]:''}}
function ntPlayerDiff(prev,p,now=Date.now()){const snap=ntPlayerSnap(p,now),notes=[];if(!prev)return{snap,notes};const base={sport:'soccer',href:lk('player',p.id),src:'data'};
  const newestTr=(prev.tr[0]||'').slice(0,10);
  (p.d.tr||[]).filter(r=>r[0]).slice(0,8).filter(r=>!prev.tr.includes(r[0]+'|'+r[1]+'|'+r[2])&&r[0]>=newestTr).slice(0,2).forEach(r=>{const from=psTeam(r[1]),to=psTeam(r[2]),fee=r[4]?fmtEur(r[4]):String(r[3]||'');
    notes.push(Object.assign({key:`nt:tr:${p.id}:${r[0]}:${r[1]}:${r[2]}`,type:'transfer',title:[`Transfer: ${p.n}`,`Трансфер: ${p.n}`],body:[`${from} → ${to} · ${r[0]}${fee?' · '+fee:''}`,`${from} → ${to} · ${r[0]}${fee?' · '+fee:''}`]},base))});
  const known=new Map(prev.inj.map(x=>{const a=x.split('|');return[a[0]+'|'+a[1],a[2]||'']}));const newestInj=(prev.inj[0]||'').slice(0,10);
  (p.d.inj||[]).filter(r=>r[2]).slice(0,8).forEach(r=>{const id=r[2]+'|'+r[1],end=r[3]||'';
    /* injury and value keys are the ones 23-market.js uses for its watchlist, so one event never alerts twice */
    if(!known.has(id)){if(r[2]>=newestInj)notes.push(Object.assign({key:`mk-inj-${p.id}-${r[2]}`,type:'injury',title:[`Injury record: ${p.n}`,`Травма в базе: ${p.n}`],body:[`${r[1]} from ${r[2]}${end?', expected back '+end:''}`,`${r[1]} с ${r[2]}${end?', ожидаемое возвращение '+end:''}`]},base))}
    else if(end&&known.get(id)!==end)notes.push(Object.assign({key:`nt:injend:${p.id}:${id}:${end}`,type:'injury',title:[`Return date changed: ${p.n}`,`Изменился срок возвращения: ${p.n}`],body:[`${r[1]}: now ${end}`,`${r[1]}: теперь ${end}`]},base))});
  if(prev.cur&&!snap.cur){const[from,type,end]=prev.cur.split('|');if(end&&end<iso(now))notes.push(Object.assign({key:`nt:injback:${p.id}:${from}:${end}`,type:'injury',title:[`Expected return date passed: ${p.n}`,`Срок восстановления истёк: ${p.n}`],body:[`${type}: the record expected a return by ${end}. There is no live injury feed.`,`${type}: по записи в базе возвращение ожидалось к ${end}. Живой ленты травм нет.`]},base))}
  if(prev.v!==p.val){const a=fm(prev.v),b=fm(p.val),up=p.val>prev.v;notes.push(Object.assign({key:`mk-val-${p.id}-${p.asOf}`,type:'value',title:[`Market value ${up?'up':'down'}: ${p.n}`,`Стоимость ${up?'выросла':'снизилась'}: ${p.n}`],body:[`${a} → ${b}${snap.as?' · as of '+snap.as:''}`,`${a} → ${b}${snap.as?' · на '+snap.as:''}`]},base))}
  return{snap,notes}}
function ntGenPlayers(now=Date.now()){const st=ntSt(),ids=jmFollows('player').map(String);let n=0;
  Object.keys(st.pl).forEach(k=>{if(!ids.includes(k))delete st.pl[k]});
  ids.forEach(id=>{const p=PLI[+id];if(!p)return;const r=ntPlayerDiff(st.pl[id],p,now);st.pl[id]=r.snap;r.notes.forEach(x=>{if(ntAdd(x))n++})});
  return n}

/* ---------- signed-in inbox (read only) ---------- */
const ntMine=id=>/^me(-|$)/.test(String(id));
/* data: {messages, offers} as kept by storageAdapter; only rows delivered from real accounts count */
function ntSocialDiff(prev,data,uid,nameOf){const msgs=(data.messages||[]).filter(m=>m.real&&ntMine(m.to)&&!ntMine(m.from));
  const offs=(data.offers||[]).filter(o=>o.real&&(ntMine(o.to)||ntMine(o.from)));
  const snap={m:uniq(msgs.map(m=>m.id).concat(prev?prev.m:[])).slice(0,500),o:Object.assign({},prev?prev.o:{})};offs.forEach(o=>snap.o[o.id]=o.status);
  const notes=[];if(!prev)return{snap,notes};const base={type:'social',uid,src:'account'};
  const by=new Map();msgs.filter(m=>!prev.m.includes(m.id)).sort((a,b)=>a.ts-b.ts).forEach(m=>{if(!by.has(m.from))by.set(m.from,[]);by.get(m.from).push(m)});
  by.forEach((l,from)=>{const last=l[l.length-1],who=nameOf(from);notes.push(Object.assign({key:`nt:msg:${uid}:${last.id}`,ts:last.ts,href:lk('messages',from),
    title:[`New message from ${who}`,`Новое сообщение от ${who}`],body:[l.length>1?`${l.length} new messages`:'Open the conversation to read it.',l.length>1?`Новых сообщений: ${l.length}`:'Откройте переписку, чтобы прочитать.']},base))});
  offs.forEach(o=>{const was=prev.o[o.id];
    if(ntMine(o.to)&&was===undefined){const who=nameOf(o.from);notes.push(Object.assign({key:`nt:offer:${uid}:${o.id}`,ts:o.ts,href:'#offers',title:[`New offer from ${who}`,`Новое предложение от ${who}`],body:`${o.type||''} · ${o.club||''}`},base))}
    else if(ntMine(o.from)&&was!==undefined&&was!==o.status){const who=nameOf(o.to);notes.push(Object.assign({key:`nt:offerst:${uid}:${o.id}:${o.status}`,href:'#offers',title:[`Offer ${String(o.status).toLowerCase()}: ${who}`,`Статус предложения изменён: ${who}`],body:`${o.type||''} · ${o.club||''} · ${o.status}`},base))}});
  return{snap,notes}}
const ntUid=()=>{const u=typeof acUser==='function'?acUser():null;return u?u.id:''};
/* private items never outlive the session they belong to (shared devices) */
function ntPurgeSocial(){const s=ntSt(),uid=ntUid(),n=s.items.length;s.items=s.items.filter(i=>!i.uid||i.uid===uid);Object.keys(s.social).forEach(k=>{if(k!==uid)delete s.social[k]});return n!==s.items.length}
function ntGenSocial(){const uid=ntUid();if(!uid||typeof AC==='undefined'||!AC.sig||!storageAdapter.data)return 0;const st=ntSt();let n=0;
  const r=ntSocialDiff(st.social[uid],storageAdapter.data,uid,id=>jmName(id));st.social[uid]=r.snap;r.notes.forEach(x=>{if(ntAdd(x))n++});return n}

function ntLocal(){const st=ntSt(),now=Date.now(),names=jmFollows('team');
  names.forEach(n=>{if(!st.fsince[n])st.fsince[n]=now});Object.keys(st.fsince).forEach(n=>{if(!names.includes(n))delete st.fsince[n]});
  let n=0;if(ntPurgeSocial())n++;
  [ntGenResults,ntGenReminders,ntGenPlayers,ntGenSocial].forEach(f=>{try{n+=f()}catch(e){console.error('[notify]',e)}});
  return n}

/* =====================================================================
   live checks: ESPN scoreboards and news
   ===================================================================== */
const ntInt=v=>{const n=parseInt(v,10);return isFinite(n)?n:0};
/* scoreboard JSON -> the few fields the comparison needs */
function ntNorm(d){return((d&&d.events)||[]).map(e=>{const v=dhEv(e),c=(e.competitions||[])[0]||{},H=dhSide(v.h),A=dhSide(v.a),ty=((c.status||e.status||{}).type)||{};
  const off=/POSTPONED|CANCEL|ABANDON|SUSPEND|FORFEIT/i.exec(ty.name||'');
  const det=(c.details||[]).filter(x=>x&&!x.shootout&&(x.scoringPlay||x.redCard)).map(x=>({goal:!!x.scoringPlay,red:!!x.redCard,team:String((x.team||{}).id||''),clock:String((x.clock||{}).displayValue||''),who:String((((x.athletesInvolved||[])[0])||{}).displayName||''),pen:!!x.penaltyKick,og:!!x.ownGoal}));
  const side=x=>({id:String(x.id||''),name:x.name,short:x.short,score:ntInt(x.score)});
  return{id:String(v.id||''),date:Date.parse(v.date)||0,state:v.state,done:ty.completed===true||(ty.completed===undefined&&v.state==='post'),off:off?off[0].toLowerCase():'',detail:v.detail,clock:String((c.status||{}).displayClock||''),venue:v.venue,h:side(H),a:side(A),details:det}}).filter(e=>/^\d{1,12}$/.test(e.id))}

const NT_OFF={postpone:['postponed','матч перенесён'],postponed:['postponed','матч перенесён'],cancel:['cancelled','матч отменён'],abandon:['abandoned','матч прерван'],suspend:['suspended','матч приостановлен'],forfeit:['forfeit','техническое поражение']};
const ntReds=(ev,side)=>ev.details.filter(x=>x.red&&x.team===side.id);
const ntGoals=(ev,side)=>ev.details.filter(x=>x.goal&&x.team===side.id);
const ntWho=(x,ru)=>x.who?`${x.who}${x.clock?' '+x.clock:''}${x.pen?(ru?' (пен.)':' (pen.)'):''}${x.og?(ru?' (авт.)':' (o.g.)'):''}`:x.clock;
/* Compare one scoreboard with what was stored before.
   prev: {key: snapshot}; events: ntNorm() rows already limited to followed or pinned matches
   ctx: {sport, league, now, since(ev) -> time from which an unseen finished match counts as news, or 0}
   Returns {snap: new snapshots for these events, notes}. A match seen for the first time stays silent. */
function ntDiff(prev,events,ctx){const snap={},notes=[],now=ctx.now,sp=ctx.sport,lg=ctx.league,ln=ntLeagueName(sp,lg);
  const scoring=sp==='soccer'||sp==='hockey';
  events.forEach(ev=>{const k=sp+'|'+lg+'|'+ev.id,p=prev[k],H=ev.h,A=ev.a;
    const cur={s:ev.state,h:H.score,a:A.score,rh:ntReds(ev,H).length,ra:ntReds(ev,A).length,t:now,d:ev.date,hn:cn(H.name),an:cn(A.name),v:ev.venue||'',rev:p?p.rev||0:0,off:ev.off};
    const mkey=ntMKey(ev.date,H.name,A.name),line=`${H.name} ${H.score}–${A.score} ${A.name}`,href=lk('dmatch',sp,lg,ev.id);
    const push=n=>notes.push(Object.assign({sport:sp,href,src:'espn'},n));
    const final=()=>{const sc=ru=>{const x=scoring?[H,A].map(s=>ntGoals(ev,s).map(g=>ntWho(g,ru)).filter(Boolean).join(', ')).filter(Boolean).join(' | '):'';return x?' · '+x:''};
      push({key:'nt:ft:'+mkey,type:'final',title:line,body:[`Full time · ${ln}${sc(false)}`,`Матч завершён · ${ln}${sc(true)}`]})};
    snap[k]=cur;
    if(!p){if(ev.state==='post'&&ev.done&&!ev.off){const since=ctx.since?ctx.since(ev):0;if(since&&ev.date+2*36e5>since&&now-ev.date<NT_RECENT)final()}return}
    if(ev.off){const w=NT_OFF[ev.off]||NT_OFF.suspend;if(p.off!==ev.off)push({key:`nt:off:${ev.id}:${ev.off}`,type:'start',title:[`${H.name} v ${A.name}: ${w[0]}`,`${H.name} — ${A.name}: ${w[1]}`],body:`${ev.detail?ev.detail+' · ':''}${ln}`});return}
    /* a cached copy can be older than the one already seen: never step back */
    if((p.s==='post'&&ev.state!=='post')||(p.s==='in'&&ev.state==='pre')){snap[k]=Object.assign({},p,{t:now});return}
    const gap=now-p.t,fresh=gap<=NT_FRESH;
    if(fresh&&p.s==='pre'&&ev.state==='in')push({key:'nt:ko:'+mkey,type:'start',title:[`Kick-off: ${H.name} v ${A.name}`,`Матч начался: ${H.name} — ${A.name}`],body:`${ln}${ev.venue?' · '+ev.venue:''}`});
    if(ev.state==='in'&&p.s!=='post'){
      const was={h:p.s==='pre'?0:p.h,a:p.s==='pre'?0:p.a,rh:p.s==='pre'?0:p.rh,ra:p.s==='pre'?0:p.ra};
      if(scoring){
        if(H.score<was.h||A.score<was.a){const mark=H.score+'-'+A.score;
          /* a lower score is only believed when two checks in a row agree */
          if(p.low===mark){cur.rev++;if(fresh)push({key:`nt:corr:${ev.id}:${mark}:${cur.rev}`,type:'goal',title:[`Score corrected: ${line}`,`Счёт исправлен: ${line}`],body:`${ln}${ev.clock?' · '+ev.clock:''}`})}
          else{cur.low=mark;cur.h=was.h;cur.a=was.a}}
        else if(fresh)[['h',H],['a',A]].forEach(([side,T])=>{const added=T.score-was[side];if(added<=0)return;const all=ntGoals(ev,T),fresher=all.length===T.score?all.slice(-added):[];
          const who=ru=>fresher.map(x=>ntWho(x,ru)).filter(Boolean).join(', ');const tail=(ev.clock&&!fresher.length?' · '+ev.clock:'');
          push({key:`nt:goal:${ev.id}:${side}:${H.score}-${A.score}:${cur.rev}`,type:'goal',title:[`Goal! ${line}`,`Гол! ${line}`],
            body:[`${T.name}${who(false)?': '+who(false):''}${tail} · ${ln}`,`${T.name}${who(true)?': '+who(true):''}${tail} · ${ln}`]})})}
      if(sp==='soccer'){[['h',H,'rh'],['a',A,'ra']].forEach(([side,T,f])=>{const have=cur[f];if(have<was[f]){cur[f]=was[f];return}if(!fresh||have===was[f])return;const x=ntReds(ev,T)[have-1]||{};
        push({key:`nt:red:${ev.id}:${side}:${have}`,type:'goal',title:[`Red card: ${T.name}`,`Удаление: ${T.name}`],body:`${x.who?x.who+' '+x.clock+' · ':''}${line} · ${ln}`})})}}
    if(ev.state==='post'&&p.s!=='post'&&ev.done&&now-ev.date<3*DAY)final()});
  return{snap,notes}}

/* news: tell about headlines that were not there at the previous look and name a followed team */
function ntNewsDiff(prevIds,articles,names,ctx){const arts=(articles||[]).filter(a=>a&&a.headline).map(a=>({a,id:String(a.id||slug(a.headline)).slice(0,60)}));
  const ids=uniq(arts.map(x=>x.id).concat(prevIds||[])).slice(0,120),notes=[];if(!prevIds)return{ids,notes};
  const keys=new Map(names.map(n=>[ntK(ntBare(n)),n]));
  arts.forEach(({a,id})=>{if(notes.length>=5||prevIds.includes(id))return;const pub=Date.parse(a.published||a.lastModified||'')||ctx.now;if(ctx.now-pub>NT_RECENT)return;
    let hit=null;(a.categories||[]).forEach(c=>{if(!hit&&c&&c.type==='team'){const n=keys.get(ntK(c.description||(c.team||{}).description||''));if(n)hit=n}});
    if(!hit){const h=' '+fold(a.headline).replace(/[^a-z0-9]+/g,' ')+' ';hit=names.find(n=>{const w=fold(ntBare(n)).replace(/[^a-z0-9]+/g,' ').trim();return w.length>=4&&h.includes(' '+w+' ')})||null}
    if(!hit)return;const url=(((a.links||{}).web)||{}).href||'';
    notes.push({key:'nt:news:'+id,type:'news',ts:pub,sport:ctx.sport,href:lk('data',ctx.sport,ctx.league,'news'),ext:url,src:'espn',title:String(a.headline),body:`${hit} · ESPN ${ntLeagueName(ctx.sport,ctx.league)}`})});
  return{ids,notes}}

/* scoreboards worth asking, built only from follows, pins and the match watchlist */
function ntTargets(now=Date.now()){const st=ntSt(),T=new Map();
  const get=(sport,league)=>{const l=dhLeague(sport,league);if(!l||l.src!=='espn'||!NT_TEAM_SPORTS.includes(sport))return null;const k=sport+'|'+league;
    let t=T.get(k);if(!t)T.set(k,t={k,sport,league,names:[],ids:new Map(),pins:new Set(),hot:false});return t};
  const near=ko=>ko>now-3.5*36e5&&ko<now+20*60000;
  const follow=(t,name,id)=>{if(!t.names.includes(name))t.names.push(name);if(id)t.ids.set(String(id),name)};
  jmFollows('team').forEach(name=>{const info=ntFollowInfo(name),k=ntK(name);
    const soon=info.dataset?MATCHES.filter(m=>ntRealM(m)&&near(m.ko)&&(ntK(m.h)===k||ntK(m.a)===k)):[];
    info.leagues.forEach(l=>{const t=get(l.sport,l.league);if(!t)return;follow(t,name,l.id);
      if(soon.some(m=>{const x=m.comp&&NT_FX_LEAGUE[m.comp];return x?x[1]===l.league:m.sport===l.sport}))t.hot=true})});
  st.pins.forEach(p=>{const t=get(p.sport,p.league);if(!t)return;t.pins.add(p.id);if(!p.date||near(p.date))t.hot=true});
  (SD.mw||[]).forEach(id=>{const m=MATCHES.find(x=>x.id===id);if(!ntRealM(m)||!near(m.ko))return;const x=(m.comp&&NT_FX_LEAGUE[m.comp])||(ntTsLeagues()[ntK(m.h)]||[])[0];if(!x)return;const t=get(x[0],x[1]);if(!t)return;follow(t,m.h);follow(t,m.a);t.hot=true});
  Object.entries(st.live).forEach(([key,e])=>{const[s,l]=key.split('|'),t=T.get(s+'|'+l);if(!t)return;if((e.s==='in'&&now-e.t<36e5)||(e.s==='pre'&&e.d<now+10*60000&&e.d>now-4*36e5))t.hot=true});
  return[...T.values()]}
/* at most NT_PER_CYCLE scoreboards a cycle: busy ones first, quiet ones every few minutes in turn */
function ntPick(targets,polled,now,force){const age=t=>polled[t.k]||0;
  const el=targets.filter(t=>force||now-age(t)>=(t.hot?NT_CYCLE-5000:NT_COLD));const by=(a,b)=>age(a)-age(b);
  const hot=el.filter(t=>t.hot).sort(by),cold=el.filter(t=>!t.hot).sort(by);
  const res=hot.slice(0,cold.length?NT_PER_CYCLE-1:NT_PER_CYCLE);res.push(...cold.slice(0,NT_PER_CYCLE-res.length));
  if(res.length<NT_PER_CYCLE)res.push(...hot.filter(t=>!res.includes(t)).slice(0,NT_PER_CYCLE-res.length));
  return res}
/* followed names that take part in this scoreboard event */
const ntWatchers=(t,ev)=>t.names.filter(n=>{const k=ntK(n);return[ev.h,ev.a].some(s=>(s.id&&t.ids.get(s.id)===n)||ntK(s.name)===k||(!!s.short&&ntK(s.short)===k))});
const ntRelevant=(t,ev)=>t.pins.has(ev.id)||ntWatchers(t,ev).length>0;

function ntApplyBoard(t,data,now=Date.now()){const st=ntSt(),events=ntNorm(data).filter(e=>ntRelevant(t,e));
  const since=ev=>{if(!NT.since)return 0;const mine=ntWatchers(t,ev);if(!mine.length)return 0;
    const from=Math.max(NT.since,Math.min(...mine.map(n=>st.fsince[n]||now)));return from<now?from:0};
  const r=ntDiff(st.live,events,{sport:t.sport,league:t.league,now,since});events.forEach(e=>{const x=r.snap[t.k+'|'+e.id];if(x)x.fl=ntWatchers(t,e)});
  Object.assign(st.live,r.snap);let n=0;r.notes.forEach(x=>{if(ntAdd(x))n++});
  st.pins=st.pins.filter(p=>{if(p.sport!==t.sport||p.league!==t.league)return true;const e=events.find(x=>x.id===p.id);
    if(e){p.date=e.date;p.title=`${e.h.name} v ${e.a.name}`;return!(e.state==='post'&&(e.done||e.off))}return now-p.ts<8*DAY});
  Object.keys(st.live).forEach(k=>{if(now-st.live[k].t>4*DAY)delete st.live[k]});
  return n}

function ntLead(force){const l=store.get('jm.nt.lead',null);if(!force&&l&&l.id!==NT.id&&Date.now()-l.t<NT_LEAD_NOTE)return false;store.set('jm.nt.lead',{id:NT.id,t:Date.now()});return true}
function ntRelease(){const l=store.get('jm.nt.lead',null);if(l&&l.id===NT.id)store.set('jm.nt.lead',null)}
/* why live checks are, or are not, running right now */
function ntPollState(){const cfg=ntCfg();if(!cfg.poll)return'off';if(!ntTargets().length)return'nothing';if(document.hidden&&!ntBrowserOn())return'hidden';
  const l=store.get('jm.nt.lead',null);if(l&&l.id!==NT.id&&Date.now()-l.t<NT_LEAD_NOTE)return'othertab';if(Date.now()<NT.backoff)return'backoff';return'on'}

async function ntPoll(force){const now=Date.now(),cfg=ntCfg();
  if(NT.busy||!cfg.poll||now<NT.backoff||(!force&&now-NT.lastPoll<NT_CYCLE))return 0;
  if(document.hidden&&!ntBrowserOn()){ntRelease();return 0}
  const targets=ntTargets(now);if(!targets.length){ntRelease();return 0}
  if(!ntLead(force))return 0;
  NT.busy=true;NT.lastPoll=now;let added=0,req=0,fail='';
  try{
    for(const t of ntPick(targets,NT.polled,now,force)){NT.polled[t.k]=now;req++;
      try{const d=await dhGet('scoreboard',{sport:t.sport,league:t.league});added+=ntApplyBoard(t,d)}
      catch(e){fail=(e&&e.message)||'error';if(e&&e.status===429){NT.backoff=Date.now()+5*60000;break}}}
    const st=ntSt(),last=t=>(st.news[t.k]||{}).at||0;
    const nt=!cfg.off.news&&Date.now()>=NT.backoff&&targets.filter(t=>t.names.length&&now-last(t)>=NT_NEWS_EVERY).sort((a,b)=>last(a)-last(b))[0];
    if(nt){req++;const old=st.news[nt.k];st.news[nt.k]={ids:old&&old.ids,at:now};
      try{const d=await dhGet('news',{sport:nt.sport,league:nt.league,limit:'20'});const r=ntNewsDiff(old&&old.ids,d.articles,nt.names,{sport:nt.sport,league:nt.league,now:Date.now()});st.news[nt.k]={ids:r.ids,at:now};r.notes.forEach(x=>{if(ntAdd(x))added++})}
      catch(e){fail=(e&&e.message)||'error';if(e&&e.status===429)NT.backoff=Date.now()+5*60000}}
    if(req){NT.lastCheck=Date.now();NT.lastReq=req;NT.lastErr=fail}
  }finally{NT.busy=false}
  ntCommit();ntStatusPaint();return added}

function ntTick(){if(!NT.ready)return;const st=ntSt();if(!document.hidden)st.lastVisit=Date.now();
  ntLocal();ntCommit();ntPoll().catch(e=>console.error('[notify]',e));ntStatusPaint()}
/* a follow made anywhere on the site is picked up at once */
function ntSync(){if(!NT.ready)return;ntLocal();NT.lastPoll=Math.min(NT.lastPoll,Date.now()-NT_CYCLE+3000);ntCommit()}

function ntBoot(){if(NT.ready)return;const st=ntSt();NT.since=+st.lastVisit||0;NT.ready=true;
  JM_NOTIFY_Q.splice(0).forEach(n=>{try{ntAdd(n,{silent:!(n&&n.ts)})}catch(e){console.error('[notify]',e)}});
  ntLocal();st.lastVisit=Date.now();ntCommit();
  if(parseRoute().r==='notifications')render();
  setInterval(ntTick,NT_TICK);setTimeout(()=>ntPoll().catch(e=>console.error('[notify]',e)),4000)}
setTimeout(ntBoot,0);
document.addEventListener('visibilitychange',()=>{if(!NT.ready)return;if(document.hidden){ntSt().lastVisit=Date.now();jmSave('notify');if(!ntBrowserOn())ntRelease()}else ntTick()});
window.addEventListener('pagehide',()=>{if(!NT.ready)return;ntSt().lastVisit=Date.now();jmSave('notify');ntRelease()});
/* keep several open tabs on one list */
window.addEventListener('storage',e=>{if(!NT.ready||e.key!=='jm.ext.notify'||!e.newValue)return;try{const v=JSON.parse(e.newValue);Object.assign(ntSt(),v);NT.gone=null;ntBadge();ntRefresh()}catch(x){}});
window.addEventListener('hashchange',()=>{if(NT.ready)setTimeout(ntBadge,0)});

/* =====================================================================
   calendar export
   ===================================================================== */
const ntIcsEsc=s=>String(s==null?'':s).replace(/\\/g,'\\\\').replace(/;/g,'\\;').replace(/,/g,'\\,').replace(/\r?\n|\r/g,'\\n');
/* lines are folded at 75 octets without cutting a character in half */
function ntIcsFold(line){const enc8=new TextEncoder();let out='',cur='',len=0;for(const ch of line){const l=enc8.encode(ch).length;if(len+l>(out?74:75)){out+=(out?'\r\n ':'')+cur;cur='';len=0}cur+=ch;len+=l}return out+(out?'\r\n ':'')+cur}
const ntIcsTime=t=>new Date(t).toISOString().replace(/[-:]/g,'').replace(/\.\d{3}/,'');
function ntIcs(list,now=Date.now()){const L=['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Jogametrics//Followed fixtures//EN','CALSCALE:GREGORIAN','METHOD:PUBLISH','X-WR-CALNAME:Jogametrics'];
  list.forEach(f=>{L.push('BEGIN:VEVENT','UID:'+f.key.replace(/[^a-z0-9:-]/gi,'').replace(/:/g,'-')+'@jogametrics','DTSTAMP:'+ntIcsTime(now),'DTSTART:'+ntIcsTime(f.ko),'DTEND:'+ntIcsTime(f.ko+2*36e5),
    'SUMMARY:'+ntIcsEsc(`${f.h} - ${f.a}`),'DESCRIPTION:'+ntIcsEsc(`${f.comp||''}\n${jt('Source','Источник')}: ${f.src==='espn'?'ESPN':jt('Jogametrics dataset','база Jogametrics')}. ${jt('The end time is an estimate (2 hours).','Время окончания приблизительное (2 часа).')}`));
    if(f.venue)L.push('LOCATION:'+ntIcsEsc(f.venue));L.push('END:VEVENT')});
  L.push('END:VCALENDAR');return L.map(ntIcsFold).join('\r\n')+'\r\n'}
const ntExportList=()=>ntFixtures(Date.now()-3*36e5,Date.now()+400*DAY);
function ntExport(){const list=ntExportList();if(!list.length){toast(jt('No upcoming fixtures of followed teams to export','Нет предстоящих матчей ваших команд для экспорта'));return}
  const url=URL.createObjectURL(new Blob([ntIcs(list)],{type:'text/calendar;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download='jogametrics-fixtures.ics';document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),4000);
  toast(jt('Calendar file saved. Matches: ','Файл календаря сохранён. Матчей: ')+list.length)}

/* ---------- pinned live matches ---------- */
const ntIsPinned=(sport,league,id)=>ntSt().pins.some(p=>p.sport===sport&&p.league===league&&p.id===String(id));
const ntCanPin=(sport,league,id)=>{const l=dhLeague(sport,league);return!!l&&l.src==='espn'&&NT_TEAM_SPORTS.includes(sport)&&DH_ID.test(String(id||''))};
function ntPinToggle(sport,league,id,title,date){if(!ntCanPin(sport,league,id))return false;const s=ntSt(),on=ntIsPinned(sport,league,id);
  if(on)s.pins=s.pins.filter(p=>!(p.sport===sport&&p.league===league&&p.id===String(id)));
  else{s.pins.push({sport,league,id:String(id),title:String(title||'').slice(0,120),date:+date||0,ts:Date.now()});if(s.pins.length>12)s.pins.shift();delete NT.polled[sport+'|'+league];NT.lastPoll=0}
  jmSave('notify');return!on}
const ntPinLabel=on=>on?'★ '+jt('Alerts on for this match','Оповещения по матчу включены'):'☆ '+jt('Alert me about this match','Следить за этим матчем');
const ntPinBtn=(sport,league,id,cls='sm')=>{if(!ntCanPin(sport,league,id))return'';const on=ntIsPinned(sport,league,id);return `<button type="button" class="btn ${cls}${on?' pri':''}" data-nt="pin" data-sport="${esc(sport)}" data-league="${esc(league)}" data-id="${esc(id)}" aria-pressed="${on}">${esc(ntPinLabel(on))}</button>`};
/* the button itself is placed on the Live Data match page by 24-center.js, next to its match-centre link */

/* =====================================================================
   views
   ===================================================================== */
const ntSrcTag=s=>s==='espn'?'<span class="dh-src">ESPN · live</span>':s==='data'?`<span class="nt-src">${esc(jt('Dataset','База сайта'))}</span>`:s==='account'?`<span class="nt-src">${esc(jt('Your account','Ваш аккаунт'))}</span>`:'';
function ntDayLabel(t){if(t>=dayStart(0))return jt('Today','Сегодня');if(t>=dayStart(-1))return jt('Yesterday','Вчера');return new Date(t).toLocaleDateString(ntLoc(),{weekday:'long',day:'numeric',month:'long',year:new Date(t).getFullYear()===new Date().getFullYear()?undefined:'numeric'})}
const ntFiltered=()=>ntSt().items.filter(i=>(NT.filter.type==='all'||i.ty===NT.filter.type)&&(NT.filter.status==='all'||(NT.filter.status==='unread'?!i.r:!!i.r)));
function ntItemHtml(i){return `<article class="nt-item nt-t-${ntType(i.ty)}${i.r?'':' unread'}">
  <span class="nt-tag">${esc(jt(...NT_SHORT[ntType(i.ty)]))}</span>
  <div class="nt-main"><a class="nt-title" href="${esc(ntHref(i.href))}" data-nt="open" data-k="${esc(i.k)}">${esc(ntTx(i.t))}</a>${i.b&&ntTx(i.b)?`<p>${esc(ntTx(i.b))}</p>`:''}
    <div class="nt-meta"><time class="mono">${esc(ntHM(i.ts))}</time>${ntSrcTag(i.src)}${i.ext?dhExt(i.ext,jt('Article','Статья')):''}</div></div>
  <div class="nt-btns"><button type="button" class="nt-x" data-nt="toggle" data-k="${esc(i.k)}" title="${esc(i.r?jt('Mark as unread','Отметить непрочитанным'):jt('Mark as read','Отметить прочитанным'))}" aria-label="${esc(i.r?jt('Mark as unread','Отметить непрочитанным'):jt('Mark as read','Отметить прочитанным'))}">${i.r?'○':'●'}</button><button type="button" class="nt-x" data-nt="del" data-k="${esc(i.k)}" title="${esc(jt('Delete','Удалить'))}" aria-label="${esc(jt('Delete','Удалить'))}">✕</button></div></article>`}
function ntFeedHtml(){const all=ntSt().items,list=ntFiltered();
  if(!all.length)return jmEmpty(jt('No notifications yet. Follow teams, players or competitions: reminders, goals, results and news will appear here.','Пока нет уведомлений. Подпишитесь на команды, игроков или турниры: здесь появятся напоминания, голы, результаты и новости.'));
  if(!list.length)return jmEmpty(jt('Nothing matches this filter.','По этому фильтру ничего нет.'));
  let day='',out='';list.slice(0,NT.n).forEach(i=>{const d=ntDayLabel(i.ts);if(d!==day){if(day)out+='</div></section>';day=d;out+=`<section class="card nt-day"><h3>${esc(d)}</h3><div>`}out+=ntItemHtml(i)});out+='</div></section>';
  if(list.length>NT.n)out+=`<div class="btns jm-more"><button type="button" class="btn sm" data-nt="more">${esc(jt('Show more','Показать ещё'))} (${list.length-NT.n})</button></div>`;
  return out}
function ntFiltersHtml(){const items=ntSt().items,cnt=t=>items.filter(i=>i.ty===t).length;
  const chip=(v,l,c)=>`<button type="button" class="chip${NT.filter.type===v?' on':''}" data-nt="ftype" data-v="${v}" aria-pressed="${NT.filter.type===v}">${esc(l)} <span class="faint mono">${c}</span></button>`;
  const stat=(v,l)=>`<button type="button" class="btn sm${NT.filter.status===v?' pri':''}" data-nt="fstatus" data-v="${v}" aria-pressed="${NT.filter.status===v}">${esc(l)}</button>`;
  return `<div class="jm-filters nt-chips">${chip('all',jt('All types','Все типы'),items.length)}${NT_TYPES.filter(t=>cnt(t[0])||NT.filter.type===t[0]).map(t=>chip(t[0],jt(t[1],t[2]),cnt(t[0]))).join('')}</div>
  <div class="jm-filters">${stat('all',jt('All','Все'))}${stat('unread',jt('Unread','Непрочитанные')+' · '+ntUnread())}${stat('read',jt('Read','Прочитанные'))}
  <span class="nt-grow"></span><button type="button" class="btn sm" data-nt="clearread">${esc(jt('Delete read','Удалить прочитанные'))}</button><button type="button" class="btn sm" data-nt="clear">${esc(jt('Clear all','Очистить всё'))}</button></div>`}
const ntOnlyOpen=()=>`<div class="note nt-note"><b>${esc(jt('Notifications work only while this site is open in a browser tab.','Уведомления работают, только пока сайт открыт во вкладке браузера.'))}</b> ${esc(jt('There is no push server: nothing arrives after you close the site. Reminders and results that can still be reconstructed are collected on your next visit; missed goals are not replayed.','Push-сервера нет: после закрытия сайта ничего не придёт. Напоминания и результаты, которые ещё можно восстановить, собираются при следующем визите; пропущенные голы задним числом не присылаются.'))}</div>`;
function ntUpcomingHtml(){const list=ntFixtures(Date.now(),Date.now()+45*DAY),any=jmFollows('team').length||(SD.mw||[]).length||ntSt().pins.length;
  const body=list.length?`<div class="nt-fix">${list.slice(0,8).map(f=>`<a href="${esc(f.href)}"><span class="mono faint">${esc(ntWhen(f.ko))}</span><b>${esc(f.h)} — ${esc(f.a)}</b><span class="faint">${esc(f.comp)}${f.src==='espn'?' · ESPN':''}</span></a>`).join('')}</div>`
    :`<div class="faint">${esc(any?jt('No upcoming matches known for your teams in the next 45 days.','Для ваших команд нет известных матчей на ближайшие 45 дней.'):jt('Follow a team to see its next matches here.','Подпишитесь на команду, чтобы видеть здесь её матчи.'))}</div>`;
  return jmCard(jt('Coming up','Ближайшие матчи'),body+`<div class="btns nt-top"><button type="button" class="btn sm" data-nt="ics">${esc(jt('Export calendar (.ics)','Экспорт в календарь (.ics)'))}</button><a class="btn sm nt-a" href="${lk('notifications','following')}">${esc(jt('Manage subscriptions','Управлять подписками'))}</a></div>`)}
function ntFeedView(){const cfg=ntCfg(),bs=ntBrowserState();
  const ask=!cfg.browser&&bs==='default'?`<div class="nt-ask card pad"><span>${esc(jt('Want alerts while this tab is in the background?','Нужны оповещения, когда вкладка в фоне?'))}</span><button type="button" class="btn sm pri" data-nt="ask">${esc(jt('Enable browser notifications','Включить уведомления браузера'))}</button></div>`:'';
  return `${ntOnlyOpen()}<div class="nt-cols"><div class="nt-col"><div id="ntchips">${ntFiltersHtml()}</div><div id="ntfeed">${ntFeedHtml()}</div></div><aside class="nt-col">${ask}${ntStatusCard()}${ntUpcomingHtml()}</aside></div>`}

/* ---------- live check status ---------- */
function ntStatusHtml(){const st=ntPollState(),targets=ntTargets();
  const label={on:jt('Running while the page is visible','Работает, пока страница видна'),off:jt('Switched off in settings','Выключено в настройках'),nothing:jt('Nothing to watch: no followed team with a live source and no pinned match','Следить не за чем: нет команд с живым источником и закреплённых матчей'),hidden:jt('Paused: the tab is hidden and browser notifications are off','Пауза: вкладка скрыта, а уведомления браузера выключены'),othertab:jt('Another open tab of this site is doing the checks','Проверки выполняет другая открытая вкладка сайта'),backoff:jt('Paused for a few minutes: the data gateway asked to slow down','Пауза на несколько минут: шлюз данных попросил притормозить')}[st];
  if(st==='on'&&document.hidden&&ntBrowserOn())return `<div><b>${esc(jt('Running in the background (the browser may slow timers down)','Работает в фоне (браузер может замедлять таймеры)'))}</b></div>`;
  return `<div class="nt-state ${st}"><b>${esc(label)}</b></div>
    <dl class="nt-dl"><dt>${esc(jt('Scoreboards watched','Отслеживаемые табло'))}</dt><dd>${targets.length?esc(targets.map(t=>ntLeagueName(t.sport,t.league)).join(', ')):'—'}</dd>
    <dt>${esc(jt('Last check','Последняя проверка'))}</dt><dd>${NT.lastCheck?esc(ntHM(NT.lastCheck))+' · '+esc(jt('requests: ','запросов: '))+NT.lastReq:esc(jt('not yet in this tab','в этой вкладке ещё не было'))}${NT.lastErr?` · <span class="nt-err">${esc(jt('last request failed','последний запрос не удался'))}</span>`:''}</dd></dl>`}
const ntStatusCard=()=>jmCard(jt('Live checks','Проверка в реальном времени'),`<div id="ntstatus">${ntStatusHtml()}</div><div class="btns nt-top"><button type="button" class="btn sm" data-nt="check">${esc(jt('Check now','Проверить сейчас'))}</button></div><div class="faint nt-small">${esc(jt('Once a minute at most: up to 3 ESPN scoreboards and 1 news list. Quiet leagues are checked every 5 minutes, in turn.','Не чаще раза в минуту: до 3 табло ESPN и 1 списка новостей. Лиги без идущих матчей проверяются раз в 5 минут по очереди.'))}</div>`);
function ntStatusPaint(){const el=document.getElementById('ntstatus');if(el&&el.isConnected)el.innerHTML=ntStatusHtml()}

/* ---------- subscriptions ---------- */
const ntListLeagues=()=>NT_TEAM_SPORTS.flatMap(s=>dhLeagues(s).filter(l=>l.src==='espn').map(l=>({sport:s,league:l.id,name:l.name})));
const ntListTeams=d=>((((((d||{}).sports||[])[0]||{}).leagues||[])[0]||{}).teams||[]).map(x=>x.team).filter(t=>t&&t.displayName);
const ntListParams=(sport,league)=>/college/.test(league)?{sport,league,limit:'400'}:{sport,league};
function ntLoadList(v){const[sport,league]=String(v).split('|');if(!dhLeague(sport,league))return;NT.listSel=v;NT.listState='loading';ntPaintTeams();
  dhGet('teams',ntListParams(sport,league)).then(d=>{const list=ntListTeams(d);NT.lists[v]=list;NT.listState=list.length?'':'empty';
    /* follows made elsewhere without a known league get linked as soon as the list shows them */
    const keys=new Map(list.map(t=>[ntK(ntNeedsW(league)?t.displayName+' (W)':t.displayName),t]));jmFollows('team').forEach(n=>{const t=keys.get(ntK(n));if(t&&!ntFollowInfo(n).leagues.length)ntRegister(n,sport,league,t.id,t.logos&&t.logos[0]&&t.logos[0].href)});jmSave('notify');ntPaintTeams()})
    .catch(()=>{NT.listState='error';ntPaintTeams()})}
function ntSearchTeams(q){const f=fold(q).trim(),out=new Map();
  const add=(name,row)=>{const k=ntK(name)+'|'+row.sport,old=out.get(k);if(!old)out.set(k,Object.assign({name},row));else if(row.league&&!old.league){delete row.elo;Object.assign(old,row)}};
  if(f.length>=2)Object.values(TI).forEach(t=>{if(fold(t.name).includes(f))add(t.name,{sport:t.sport||'soccer',elo:t.elo})});
  Object.entries(NT.lists).forEach(([v,list])=>{const[sport,league]=v.split('|');list.forEach(t=>{if(f.length>=2?!fold(t.displayName).includes(f):v!==NT.listSel)return;
    add(ntNeedsW(league)?t.displayName+' (W)':cn(t.displayName),{sport,league,id:String(t.id||''),logo:t.logos&&t.logos[0]&&t.logos[0].href})})});
  return[...out.values()].sort((a,b)=>(b.league?1:0)-(a.league?1:0)||(b.elo||0)-(a.elo||0)||a.name.localeCompare(b.name)).slice(0,f.length>=2?30:60)}
const ntFollowButton=(kind,id,extra='')=>{const on=jmIsFollowed(kind,id);return `<button type="button" class="btn sm${on?' pri':''}" data-nt="follow" data-kind="${kind}" data-id="${esc(id)}"${extra} aria-pressed="${on}">${esc(on?'★ '+jt('Following','Подписка'):'☆ '+jt('Follow','Подписаться'))}</button>`};
const ntCoverText=info=>info.leagues.length?jt('Live: ','Онлайн: ')+info.leagues.map(l=>ntLeagueName(l.sport,l.league)).join(', '):info.national?jt('No live scoreboard for national teams: reminders and results come from the site\'s dataset','Для сборных нет живого табло: напоминания и результаты берутся из базы сайта'):jt('No live scoreboard linked: pick its ESPN league above to link it','Живое табло не привязано: выберите выше лигу ESPN этой команды');
function ntTeamResults(){const list=ntSearchTeams(NT.q);
  const state=NT.listState==='loading'?dhSkel(2):NT.listState==='error'?`<div class="note">${esc(jt('The ESPN team list could not be loaded. Try again.','Не удалось загрузить список команд ESPN. Попробуйте ещё раз.'))} <button type="button" class="btn sm" data-nt="reload">${esc(jt('Retry','Повторить'))}</button></div>`:NT.listState==='empty'?`<div class="faint">${esc(jt('ESPN lists no teams for this league.','ESPN не отдаёт команды этой лиги.'))}</div>`:'';
  if(!list.length)return state||`<div class="faint nt-small">${esc(NT.q.trim().length>=2?jt('Nothing found. Choose a league to add its ESPN teams to the search.','Ничего не найдено. Выберите лигу, чтобы добавить в поиск её команды из ESPN.'):jt('Type at least 2 letters, or choose a league.','Введите хотя бы 2 буквы или выберите лигу.'))}</div>`;
  return state+`<div class="nt-rows">${list.map(r=>`<div class="nt-row">${r.logo?dhLogo(r.logo,r.name,24):TI[r.name]?crest(r.name,24):dhLogo('',r.name,24)}<div><b>${esc(r.name)}</b><span class="faint">${esc(dhSportName(r.sport))}${r.league?' · '+esc(ntLeagueName(r.sport,r.league))+' · ESPN':' · '+esc(jt('dataset','база сайта'))}</span></div>${ntFollowButton('team',r.name,r.league?` data-sport="${esc(r.sport)}" data-league="${esc(r.league)}" data-tid="${esc(r.id)}" data-logo="${esc(dhSafeUrl(r.logo||''))}"`:'')}</div>`).join('')}</div>`}
function ntFollowedTeams(){const names=jmFollows('team');if(!names.length)return `<div class="faint">${esc(jt('No teams followed yet.','Вы пока не подписаны на команды.'))}</div>`;
  const fx=ntFixtures(Date.now(),Date.now()+200*DAY,{teamsOnly:true});
  return `<div class="nt-rows">${names.map(n=>{const info=ntFollowInfo(n),nx=fx.find(f=>ntK(f.h)===ntK(n)||ntK(f.a)===ntK(n)),reg=(ntSt().reg[n]||[])[0];
    return `<div class="nt-row">${reg&&reg.logo?dhLogo(reg.logo,n,24):crest(n,24)}<div><b>${TI[cn(n)]?teamLink(n):esc(n)}</b><span class="faint">${esc(ntCoverText(info))}</span>${nx?`<a class="faint" href="${esc(nx.href)}">${esc(jt('Next: ','Далее: '))}${esc(nx.h)} — ${esc(nx.a)}, ${esc(ntWhen(nx.ko))}</a>`:''}</div>${ntFollowButton('team',n)}</div>`}).join('')}</div>`}
function ntPlayerResults(){const f=fold(NT.pq).trim();if(f.length<2)return `<div class="faint nt-small">${esc(jt('Search the 500 players of the dataset.','Поиск по 500 игрокам базы сайта.'))}</div>`;
  const list=RP.filter(p=>fold(p.n).includes(f)).sort((a,b)=>b.val-a.val).slice(0,15);if(!list.length)return `<div class="faint">${esc(jt('Nothing found','Ничего не найдено'))}</div>`;
  return `<div class="nt-rows">${list.map(ntPlayerRow).join('')}</div>`}
const ntPlayerRow=p=>`<div class="nt-row">${playerAvatar(p,28)}<div><b>${plLink(p)}</b><span class="faint">${esc(p.tk)} · ${esc(p.pos)} · ${esc(fm(p.val))}</span></div>${ntFollowButton('player',p.id)}</div>`;
const ntFollowedPlayers=()=>{const l=jmFollows('player').map(id=>PLI[+id]).filter(Boolean);return l.length?`<div class="nt-rows">${l.map(ntPlayerRow).join('')}</div>`:`<div class="faint">${esc(jt('No players followed yet.','Вы пока не подписаны на игроков.'))}</div>`};
function ntCompChips(){const f=fold(NT.cq).trim(),all=Object.values(allComps()),followed=jmFollows('comp');
  const list=all.filter(c=>f?fold(c.name).includes(f):followed.includes(c.id)||COMP_W[c.id]).sort((a,b)=>followed.includes(b.id)-followed.includes(a.id)||(COMP_W[b.id]||0)-(COMP_W[a.id]||0)||a.name.localeCompare(b.name)).slice(0,40);
  return list.length?`<div class="chips">${list.map(c=>{const on=followed.includes(c.id);return `<button type="button" class="chip${on?' on':''}" data-nt="follow" data-kind="comp" data-id="${esc(c.id)}" aria-pressed="${on}">${on?'★':'☆'} ${esc(c.name)}</button>`}).join('')}</div>`:`<div class="faint">${esc(jt('Nothing found','Ничего не найдено'))}</div>`}
function ntPinsHtml(){const pins=ntSt().pins,watch=(SD.mw||[]).map(id=>MATCHES.find(m=>m.id===id)).filter(m=>ntRealM(m)&&m.st==='ns'&&m.ko>Date.now());
  if(!pins.length&&!watch.length)return `<div class="faint">${esc(jt('Open a live match in Live Data and press "Alert me about this match", or add a fixture to your watchlist.','Откройте матч в разделе Live-данных и нажмите «Следить за этим матчем» или добавьте матч в список просмотра.'))}</div>`;
  return `<div class="nt-rows">${pins.map(p=>`<div class="nt-row"><div><b><a class="tl" href="${lk('dmatch',p.sport,p.league,p.id)}">${esc(p.title||jt('Match','Матч')+' '+p.id)}</a></b><span class="faint">${esc(ntLeagueName(p.sport,p.league))}${p.date?' · '+esc(ntWhen(p.date)):''}</span></div>${ntPinBtn(p.sport,p.league,p.id)}</div>`).join('')}${watch.map(m=>`<div class="nt-row"><div><b><a class="tl" href="${lk('match',m.id)}">${esc(m.h)} — ${esc(m.a)}</a></b><span class="faint">${esc(jt('Watchlist','Список просмотра'))} · ${esc(ntWhen(m.ko))}</span></div></div>`).join('')}</div>`}
function ntFollowingView(){const sel=ntListLeagues();
  return `${ntOnlyOpen()}<div class="jm-grid2">
  ${jmCard(jt('Find a team','Найти команду'),`<div class="jm-filters"><input type="search" id="ntq" data-ntq="q" maxlength="40" value="${esc(NT.q)}" placeholder="${esc(jt('Team name','Название команды'))}" aria-label="${esc(jt('Team name','Название команды'))}" autocomplete="off">
    <select data-ntload aria-label="${esc(jt('Add an ESPN team list','Добавить список команд ESPN'))}"><option value="">${esc(jt('ESPN league…','Лига ESPN…'))}</option>${sel.map(l=>`<option value="${esc(l.sport+'|'+l.league)}"${NT.listSel===l.sport+'|'+l.league?' selected':''}>${esc(dhSportName(l.sport))} · ${esc(l.name)}</option>`).join('')}</select></div><div id="ntteamres" class="nt-scroll">${ntTeamResults()}</div>`)}
  ${jmCard(jt('Followed teams','Мои команды'),`<div id="ntfollowed" class="nt-scroll">${ntFollowedTeams()}</div><div class="btns nt-top"><button type="button" class="btn sm" data-nt="ics">${esc(jt('Export calendar (.ics)','Экспорт в календарь (.ics)'))}</button></div>`)}
  ${jmCard(jt('Players','Игроки'),`<div class="jm-filters"><input type="search" id="ntpq" data-ntq="pq" maxlength="40" value="${esc(NT.pq)}" placeholder="${esc(jt('Player name','Имя игрока'))}" aria-label="${esc(jt('Player name','Имя игрока'))}" autocomplete="off"></div><div id="ntplres" class="nt-scroll">${ntPlayerResults()}</div><div class="blk-h nt-top">${esc(jt('Followed players','Мои игроки'))}</div><div id="ntplf" class="nt-scroll">${ntFollowedPlayers()}</div><div class="faint nt-small">${esc(jt('Transfers, injury records and market value come from the embedded Transfermarkt dataset: you are told when the dataset changes. It is not a live feed.','Трансферы, травмы и стоимость берутся из встроенной базы Transfermarkt: уведомление приходит, когда меняется сама база. Это не живая лента.'))}</div>`)}
  ${jmCard(jt('Competitions','Турниры'),`<div class="jm-filters"><input type="search" id="ntcq" data-ntq="cq" maxlength="40" value="${esc(NT.cq)}" placeholder="${esc(jt('Competition name','Название турнира'))}" aria-label="${esc(jt('Competition name','Название турнира'))}" autocomplete="off"></div><div id="ntcpres">${ntCompChips()}</div><div class="faint nt-small">${esc(jt('A followed competition sends one digest on days with fixtures in the dataset, not an alert for every match.','По турниру приходит одна сводка в дни, когда в базе есть его матчи, а не оповещение о каждой игре.'))}</div>`)}
  ${jmCard(jt('Matches under watch','Отдельные матчи'),ntPinsHtml())}
  </div>`}
function ntPaintTeams(){const put=(id,h)=>{const el=document.getElementById(id);if(el)el.innerHTML=h()};put('ntteamres',ntTeamResults);put('ntfollowed',ntFollowedTeams)}

/* ---------- settings ---------- */
const ntSw=(k,on,title,sub,attr='data-ntset')=>`<label class="nt-sw"><input type="checkbox" ${attr}="${k}"${on?' checked':''}><span><b>${esc(title)}</b>${sub?`<em>${esc(sub)}</em>`:''}</span></label>`;
function ntBrowserBlock(){const cfg=ntCfg(),s=ntBrowserState();
  if(s==='unsupported')return `<div class="note">${esc(jt('This browser cannot show notifications from an open page (some mobile browsers require an installed app with a service worker, which this site does not have). In-app popups and sound still work.','Этот браузер не умеет показывать уведомления с открытой страницы (некоторым мобильным браузерам нужно приложение с service worker, которого у сайта нет). Всплывающие окна на сайте и звук работают.'))}</div>`;
  if(s==='denied')return `<div class="note">${esc(jt('Browser notifications are blocked for this site. Allow them in the browser\'s site settings, then reload the page.','Уведомления браузера для этого сайта заблокированы. Разрешите их в настройках сайта в браузере и перезагрузите страницу.'))}</div>`;
  if(s==='granted')return ntSw('browser',cfg.browser,jt('Browser notifications','Уведомления браузера'),jt('Shown when the tab is in the background. Live checks then continue while hidden.','Показываются, когда вкладка в фоне. Живые проверки тогда продолжаются и в скрытой вкладке.'));
  return `<div class="nt-sw plain"><span><b>${esc(jt('Browser notifications','Уведомления браузера'))}</b><em>${esc(jt('The browser will ask for permission only after you press the button.','Браузер спросит разрешение только после нажатия кнопки.'))}</em></span><button type="button" class="btn sm pri" data-nt="ask">${esc(jt('Enable','Включить'))}</button></div>`}
function ntSettingsView(){const c=ntCfg();
  return `${ntOnlyOpen()}<div class="jm-grid2">
  ${jmCard(jt('Delivery','Доставка'),`${ntSw('popups',c.popups,jt('Popups on the site','Всплывающие окна на сайте'),jt('Up to three at a time, click to open.','До трёх одновременно, по клику открывается страница.'))}
    ${ntSw('sound',c.sound,jt('Sound','Звук'),jt('A short beep made by the browser, no audio files.','Короткий сигнал, создаётся самим браузером.'))}
    ${ntBrowserBlock()}<div class="btns nt-top"><button type="button" class="btn sm pri" data-nt="test">${esc(jt('Send test notification','Отправить тестовое уведомление'))}</button><button type="button" class="btn sm" data-nt="beep">${esc(jt('Play sound','Проиграть звук'))}</button></div>`)}
  ${jmCard(jt('What to notify about','О чём уведомлять'),NT_TYPES.map(t=>ntSw(t[0],!c.off[t[0]],jt(t[1],t[2]),'','data-nttype')).join('')+`<div class="faint nt-small">${esc(jt('A switched-off type is neither listed nor announced.','Выключенный тип не попадает в список и не озвучивается.'))}</div>`)}
  ${jmCard(jt('Reminders','Напоминания'),`${ntSw('rem24',c.rem24,jt('24 hours before','За 24 часа'),'')}${ntSw('rem1',c.rem1,jt('1 hour before','За 1 час'),'')}${ntSw('rem15',c.rem15,jt('15 minutes before','За 15 минут'),'')}${ntSw('digest',c.digest,jt('Daily digest of followed competitions','Дневная сводка по турнирам'),'')}`)}
  ${jmCard(jt('Quiet hours','Тихие часы'),`${ntSw('quiet',c.quiet,jt('Do not disturb','Не беспокоить'),jt('Notifications are still collected here, without popups, sound or browser alerts.','Уведомления копятся здесь, но без всплывающих окон, звука и уведомлений браузера.'))}
    <div class="jm-filters"><label>${esc(jt('From','С'))} <input type="time" data-ntset="qFrom" value="${esc(c.qFrom)}"></label><label>${esc(jt('to','до'))} <input type="time" data-ntset="qTo" value="${esc(c.qTo)}"></label></div>`)}
  <div>${jmCard(jt('Live data','Живые данные'),ntSw('poll',c.poll,jt('Check live scores and news','Проверять счёт и новости'),jt('Only when you follow a team or watch a match.','Только если есть подписки на команды или отдельные матчи.')))}${ntStatusCard()}</div>
  ${jmCard(jt('Calendar and data','Календарь и данные'),`<p class="muted nt-small">${esc(jt('Followed teams\' upcoming matches as an .ics file for Google Calendar, Apple Calendar or Outlook. The file is a snapshot: export again after changes.','Предстоящие матчи ваших команд в файле .ics для Google Календаря, Apple Calendar или Outlook. Это снимок: после изменений экспортируйте заново.'))}</p>
    <div class="btns"><button type="button" class="btn sm" data-nt="ics">${esc(jt('Export calendar (.ics)','Экспорт в календарь (.ics)'))}</button><button type="button" class="btn sm" data-nt="clear">${esc(jt('Clear all notifications','Очистить все уведомления'))}</button></div>
    <p class="faint nt-small">${esc(jt('Notification history and these settings are stored in this browser only.','История уведомлений и эти настройки хранятся только в этом браузере.'))}</p>`)}
  </div>`}

function ntView(p){const x=jmParts(p)[0];const tab=x==='following'||x==='settings'?x:'';if(NT.ready)ntPurgeSocial();
  const body=tab==='following'?ntFollowingView():tab==='settings'?ntSettingsView():ntFeedView();
  return jmShell(jt('Notifications','Уведомления'),jt('Matches, goals, results, transfers and news for what you follow.','Матчи, голы, результаты, трансферы и новости по вашим подпискам.'),
    jmTabs('notifications',[['',jt('Feed','Лента')],['following',jt('Subscriptions','Подписки')],['settings',jt('Settings','Настройки')]],tab)+body,
    tab?'':`<button type="button" class="btn sm" data-nt="readall">${esc(jt('Mark all read','Прочитать всё'))}</button>`)}
jmPage('notifications',{title:['Notifications','Уведомления'],nav:'bell',order:10,icon:NT_BELL,view:ntView});
function ntRefresh(){if(typeof parseRoute!=='function')return;const f=document.getElementById('ntfeed');if(!f||!f.isConnected||parseRoute().r!=='notifications')return;
  f.innerHTML=ntFeedHtml();const c=document.getElementById('ntchips');if(c)c.innerHTML=ntFiltersHtml()}

/* ---------- events ---------- */
document.addEventListener('click',e=>{const b=e.target.closest&&e.target.closest('[data-nt]');if(!b)return;const a=b.dataset.nt,k=b.dataset.k;
  /* a link must still be in the page when the browser follows it, so redraws wait a tick */
  if(a==='open'){setTimeout(()=>ntRead(k,1),0)}
  else if(a==='popopen'){const el=b.closest('.nt-pop');setTimeout(()=>{if(k)ntRead(k,1);if(el)el.remove()},0)}
  else if(a==='popclose'){const el=b.closest('.nt-pop');if(el)el.remove()}
  else if(a==='toggle')ntRead(k);
  else if(a==='del')ntDelete(k);
  else if(a==='readall'){ntReadAll();toast(jt('All marked as read','Всё отмечено прочитанным'))}
  else if(a==='clearread'){ntClear(true)}
  else if(a==='clear'){if(!ntSt().items.length){toast(jt('The list is already empty','Список уже пуст'));return}if(window.confirm(jt('Delete all notifications? This cannot be undone.','Удалить все уведомления? Отменить это нельзя.'))){ntClear(false);toast(jt('Cleared','Очищено'))}}
  else if(a==='ftype'){NT.filter.type=b.dataset.v;NT.n=60;ntRefresh()}
  else if(a==='fstatus'){NT.filter.status=b.dataset.v;NT.n=60;ntRefresh()}
  else if(a==='more'){NT.n+=60;ntRefresh()}
  else if(a==='follow'){const kind=b.dataset.kind,id=b.dataset.id,on=jmFollow(kind,id);
    if(kind==='team'){if(on&&b.dataset.league)ntRegister(id,b.dataset.sport,b.dataset.league,b.dataset.tid,b.dataset.logo);if(!on)delete ntSt().reg[id]}
    ntSync();toast(on?jt('Subscribed: you will get notifications','Подписка оформлена: будут приходить уведомления'):jt('Unsubscribed','Подписка отменена'));render()}
  else if(a==='pin'){const d=b.dataset,s=dhPeek('summary',{sport:d.sport,league:d.league,id:d.id});const c=s&&(((s.header||{}).competitions||[])[0]);
    const title=c?['home','away'].map(h=>((((c.competitors||[]).find(x=>x.homeAway===h))||{}).team||{}).displayName||'').filter(Boolean).join(' v '):'';
    const on=ntPinToggle(d.sport,d.league,d.id,title,c&&Date.parse(c.date));toast(on?jt('You will get alerts for this match while the site is open','Пока сайт открыт, будут приходить оповещения об этом матче'):jt('Match alerts off','Оповещения по матчу выключены'));
    if(on)ntPoll().catch(()=>{});if(parseRoute().r==='notifications')render();else{b.textContent=ntPinLabel(on);b.classList.toggle('pri',on);b.setAttribute('aria-pressed',String(on))}}
  else if(a==='ics')ntExport();
  else if(a==='ask')ntAskBrowser();
  else if(a==='test')ntSelfTest();
  else if(a==='beep'){if(!ntBeep(true))toast(jt('Sound is not available in this browser','Звук в этом браузере недоступен'))}
  else if(a==='reload'){ntLoadList(NT.listSel)}
  else if(a==='check'){if(!ntCfg().poll){toast(jt('Live checks are switched off in settings','Живые проверки выключены в настройках'));return}if(!ntTargets().length){toast(jt('Nothing to check yet: follow a team or watch a match','Пока нечего проверять: подпишитесь на команду или матч'));return}
    if(Date.now()-NT.lastCheck<20000){toast(jt('Checked a moment ago','Только что проверено'));return}
    ntLocal();NT.backoff=0;ntPoll(true).then(n=>toast(NT.lastErr?jt('Some data could not be loaded','Часть данных не загрузилась'):n?jt('New notifications: ','Новых уведомлений: ')+n:jt('Checked: nothing new','Проверено: ничего нового'))).catch(()=>toast(jt('The check failed','Проверка не удалась')))}});
document.addEventListener('change',e=>{const t=e.target;if(!t||!t.dataset)return;
  if(t.dataset.ntset!==undefined){const c=ntCfg(),k=t.dataset.ntset;if(!(k in NT_CFG_DEF()))return;
    c[k]=t.type==='checkbox'?t.checked:(/^\d\d:\d\d$/.test(t.value)?t.value:c[k]);jmSave('notify');
    if(k==='sound'&&t.checked)ntBeep(true);if(/^rem|digest/.test(k)&&t.checked)ntSync();if(k==='poll'||k==='browser'){if(t.checked)NT.lastPoll=0;ntStatusPaint()}}
  else if(t.dataset.nttype!==undefined){const c=ntCfg();if(t.checked)delete c.off[t.dataset.nttype];else c.off[t.dataset.nttype]=1;jmSave('notify')}
  else if(t.dataset.ntload!==undefined){if(t.value)ntLoadList(t.value)}
  else if(t.id==='lang')setTimeout(ntBadge,0)});
document.addEventListener('input',e=>{const t=e.target;if(!t||!t.dataset||t.dataset.ntq===undefined)return;const k=t.dataset.ntq;if(k!=='q'&&k!=='pq'&&k!=='cq')return;NT[k]=t.value;
  const m={q:['ntteamres',ntTeamResults],pq:['ntplres',ntPlayerResults],cq:['ntcpres',ntCompChips]}[k],el=document.getElementById(m[0]);if(el)el.innerHTML=m[1]()});
/* follow buttons elsewhere: remember the league a team was followed from, then look at once */
document.addEventListener('click',e=>{const b=e.target.closest&&e.target.closest('[data-jm="follow"],[data-sh="subt"],[data-sh="subp"],[data-sh="subc"],[data-sh="mw"]');if(!b)return;
  const{r,p}=parseRoute(),name=b.dataset.jm&&b.dataset.kind==='team'?b.dataset.id:'';
  setTimeout(()=>{if(name&&r==='dteam'&&jmIsFollowed('team',name)){const[sport,league,id]=dhParts(p);ntRegister(name,sport,league,id)}ntSync()},0)},true);
