/* =====================================================================
   Match Center: live scores, match view, player ratings, round teams
   #center[/:sport[/:yyyymmdd]]              scores board
   #center/match/:sport/:league/:id[/:tab]   match view (tennis: /:yyyymmdd)
   #center/leaders/:sport[/:league]          team of the round + season leaders
   #center/calendar                          followed teams, pinned matches, picks
   #center/leagues/:sport                    which competitions the board loads
   Source data is ESPN / TheSportsDB through the gateway (live). Ratings,
   momentum, win probability (except ESPN's own basketball model) and round
   teams are DERIVED here; each formula is printed next to its numbers.
   ===================================================================== */
const MC_DEFSEL={soccer:['eng.1','esp.1','ita.1','ger.1','fra.1','uefa.champions','uefa.europa'],basketball:['nba','wnba','mens-college-basketball'],hockey:['nhl'],tennis:['atp','wta'],volleyball:['womens-college-volleyball','mens-college-volleyball','tsdb-4544']};
const MC_MAXSEL=12,MC_RPM=45,MC_YMD=/^20\d{6}$/;
const MC_SPORT={soccer:['Football','Футбол'],basketball:['Basketball','Баскетбол'],hockey:['Ice Hockey','Хоккей'],tennis:['Tennis','Теннис'],volleyball:['Volleyball','Волейбол']};
const MC_OFF=/postpon|cancel|abandon|suspend/i;
/* in-memory only */
const MC={c:new Map(),req:[],paint:null,last:'',filter:'all',q:'',seen:{},flash:{},idx:{},more:{},open:{},per:{},totr:{},add:{s:'soccer',l:'eng.1',t:''},proj:{},pt:0};

const mcSt=()=>jmState('mc',{sport:'soccer',sel:{},favL:[],pins:{},col:{},votes:{},potm:{},tm:{},alerts:true});
const mcSave=()=>jmSave('mc');
const mcSel=s=>{const v=mcSt().sel[s];return(Array.isArray(v)&&v.length?v:MC_DEFSEL[s]||[]).filter(id=>dhLeague(s,id))};
const mcSportName=s=>{const n=MC_SPORT[s]||[s,s];return jt(n[0],n[1])};

/* ---------------- dates ---------------- */
const mcLoc=()=>{const l=jmLang();return l==='ru'?'ru-RU':l==='kz'?'kk-KZ':'en-GB'};
const mcHM=t=>{const d=new Date(t);return isNaN(d)?'':d.toLocaleTimeString(mcLoc(),{hour:'2-digit',minute:'2-digit'})};
const mcDM=t=>{const d=new Date(t);return isNaN(d)?'':d.toLocaleDateString(mcLoc(),{day:'numeric',month:'short'})};
const mcFull=t=>{const d=new Date(t);return isNaN(d)?'':d.toLocaleString(mcLoc(),{weekday:'short',day:'numeric',month:'long',hour:'2-digit',minute:'2-digit'})};
const mcToday=()=>dhYmd(Date.now());
const mcShift=(ymd,n)=>{const d=dhYmdDate(ymd);d.setDate(d.getDate()+n);return dhYmd(d)};
const mcIso=ymd=>ymd.slice(0,4)+'-'+ymd.slice(4,6)+'-'+ymd.slice(6,8);
function mcDayLabel(ymd){const t=mcToday();if(ymd===t)return jt('Today','Сегодня');if(ymd===mcShift(t,-1))return jt('Yesterday','Вчера');if(ymd===mcShift(t,1))return jt('Tomorrow','Завтра');
  return dhYmdDate(ymd).toLocaleDateString(mcLoc(),{weekday:'short',day:'numeric',month:'short'})}
function mcRel(t){const d=t-Date.now(),a=Math.abs(d),m=Math.round(a/6e4);const dd=Math.floor(m/1440),h=Math.floor(m%1440/60),mm=m%60;
  const s=dd?dd+jt('d ','д ')+h+jt('h','ч'):h?h+jt('h ','ч ')+mm+jt('m','м'):mm+jt('m','м');return d>0?jt('in '+s,'через '+s):jt(s+' ago',s+' назад')}
/* the scoreboard "dates" parameter is ESPN's calendar day (US Eastern); a local day can span two of them */
const MC_ET=(()=>{try{return new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'})}catch(e){return null}})();
const mcEt=t=>MC_ET?MC_ET.format(new Date(t)).replace(/\D/g,''):dhYmd(t);
const mcSrcDays=(sport,day)=>{if(sport==='tennis')return[day];const s=+dhYmdDate(day);return uniq([mcEt(s),mcEt(s+86399e3)])};

/* ---------------- loading: cached, budgeted, repaints when data lands ---------------- */
function mcBudgetOk(){const n=Date.now();MC.req=MC.req.filter(t=>n-t<60e3);return MC.req.length<MC_RPM}
function mcLoad(route,params,maxAge){
  const k=dhKey(route,params);let e=MC.c.get(k);
  if(!e){e={at:0,data:null,err:null,status:0,p:null};MC.c.set(k,e);if(MC.c.size>260)MC.c.delete(MC.c.keys().next().value)}
  const peek=dhPeek(route,params);
  if(peek!==undefined&&e.data!==peek){e.data=peek;e.err=null;e.at=Date.now()}
  const age=typeof maxAge==='function'?maxAge(e):maxAge;
  if(e.p||(e.at&&Date.now()-e.at<(e.err?clamp(age,30e3,120e3):age)))return e;
  if(peek===undefined){if(!mcBudgetOk()){e.wait=true;return e}MC.req.push(Date.now())}
  e.wait=false;
  e.p=dhGet(route,params).then(d=>{e.data=d;e.err=null;e.status=0},x=>{e.err=(x&&x.message)||'error';e.status=x&&x.status}).finally(()=>{e.at=Date.now();e.p=null;mcPaintSoon()});
  return e}
async function mcFetch(route,params){let n=0;while(dhPeek(route,params)===undefined&&!mcBudgetOk()&&n++<40)await new Promise(r=>setTimeout(r,2000));
  if(dhPeek(route,params)===undefined)MC.req.push(Date.now());return dhGet(route,params)}
async function mcPool(items,n,fn){let i=0;await Promise.all(Array.from({length:Math.min(n,items.length)},async()=>{while(i<items.length)await fn(items[i++])}))}
const mcOnRoute=()=>parseRoute().r==='center';
function mcPaintSoon(){if(MC.pt)return;MC.pt=setTimeout(()=>{MC.pt=0;mcPaint()},80)}
function mcPaint(){if(!MC.paint||!mcOnRoute())return;const el=document.getElementById('mc-body');if(!el)return;
  const html=dhSafe(MC.paint);if(html===MC.last)return;MC.last=html;
  const sx=[...el.querySelectorAll('[data-mc-x]')].map(x=>x.scrollLeft);el.innerHTML=html;
  el.querySelectorAll('[data-mc-x]').forEach((x,i)=>{if(sx[i])x.scrollLeft=sx[i]})}
function mcFrame(headHtml,paint){MC.paint=paint;const body=dhSafe(paint);MC.last=body;return `<div class="jm mc">${headHtml}<div id="mc-body">${body}</div></div>`}
const mcErr=e=>{const s=e&&e.status;const msg=s===429?jt('Too many requests: wait a few seconds.','Слишком много запросов: подождите несколько секунд.'):s===404||s===400?jt('The source has no record for this item.','В источнике нет такой записи.'):jt('Live data could not be loaded right now.','Сейчас не удалось загрузить live-данные.');
  return `<div class="dh-err"><b>${jt('Live data unavailable','Live-данные недоступны')}</b><span>${esc(msg)}</span><button class="btn sm" data-mc="retry">${jt('Retry','Повторить')}</button></div>`};
const mcDrv=(en,ru)=>`<span class="drv-tag" title="${esc(jt('Computed by Jogametrics from source data','Рассчитано Jogametrics по данным источника'))}">${jt(en||'Derived',ru||'Расчёт')}</span>`;
const mcNote=t=>`<p class="faint mc-note">${esc(t)}</p>`;
const mcDet=(key,title,bodyHtml)=>`<details class="mc-det" data-mc-det="${esc(key)}"${MC.open[key]?' open':''}><summary>${esc(title)}</summary>${bodyHtml}</details>`;

/* ---------------- navigation ---------------- */
function mcNav(cur,sport){const l=[['board',jt('Scores','Счёт'),lk('center',sport)],['leaders',jt('Rounds & leaders','Туры и лидеры'),lk('center','leaders',sport)],['calendar',jt('My calendar','Мой календарь'),lk('center','calendar')],['leagues',jt('Competitions','Турниры'),lk('center','leagues',sport)]];
  return `<nav class="tabs jm-tabs mc-nav">${l.map(([k,n,h])=>`<a class="${k===cur?'on':''}" href="${h}">${esc(n)}</a>`).join('')}</nav>`}
const mcSports=(cur,href)=>`<div class="mc-sports">${DH_SPORT_ORDER.map(s=>`<a class="mc-sp${s===cur?' on':''}" href="${href(s)}">${sportIcon(s,18)}<span>${esc(mcSportName(s))}</span></a>`).join('')}</div>`;
const mcHead=(title,sub)=>`<div class="jm-head"><div><h1>${esc(title)}</h1>${sub?`<div class="muted">${esc(sub)}</div>`:''}</div></div>`;

/* ---------------- follows, pins, notifications ---------------- */
function mcFollowName(name){const k=llKey(name);if(!k)return null;return jmFollows('team').find(f=>llKey(f)===k)||null}
const mcFollowed=n=>!!mcFollowName(n);
function mcFollowTeamBtn(name,s,l,id){const on=mcFollowed(name);return `<button class="btn sm${on?' pri':''}" data-mc="follow" data-n="${esc(name)}" data-s="${esc(s)}" data-l="${esc(l)}" data-id="${esc(id||'')}" aria-pressed="${on}">${on?'★ '+jt('Following','Подписка'):'☆ '+jt('Follow','Подписаться')}</button>`}
function mcPinData(m){return{s:m.s,l:m.l,id:m.id,ts:m.ts,state:m.state,detail:m.detail,h:m.h.name,a:m.a.name,hl:m.h.logo,al:m.a.logo,hs:m.h.score,as:m.a.score,href:m.href}}
function mcSettleVote(m){const v=mcSt().votes[m.k];if(!v||v.res||m.state!=='post'||m.off)return;
  const hs=parseFloat(m.h.score),as=parseFloat(m.a.score);
  const res=m.h.winner?'h':m.a.winner?'a':isFinite(hs)&&isFinite(as)?(hs>as?'h':as>hs?'a':'d'):null;if(!res)return;
  v.res=res;v.score=`${m.h.score}–${m.a.score}`;mcSave()}
/* the notification module (26-notify) polls its own follows and pins in the background: do not alert the same match twice */
function mcNtCovers(m){if(typeof ntFollowInfo!=='function'||!ntCfg().poll)return false;
  if(ntSt().pins.some(p=>p.sport===m.s&&p.league===m.l&&String(p.id)===String(m.id)))return true;
  return[m.h.name,m.a.name].some(n=>{const f=mcFollowName(n);return!!f&&ntFollowInfo(f).leagues.some(l=>l.sport===m.s&&l.league===m.l)})}
/* tell it which competition and ESPN id a follow made here belongs to */
function mcNtSync(name,s,l,id){if(typeof ntRegister!=='function')return;if(name){ntRegister(name,s,l,id);jmSave('notify')}ntSync()}
/* a pin made here is also watched by the notification module, so alerts keep coming on other pages */
function mcNtPin(p,on){if(typeof ntPinToggle!=='function'||(on&&p.state==='post'))return;if(ntIsPinned(p.s,p.l,p.id)!==on)ntPinToggle(p.s,p.l,p.id,`${p.h} – ${p.a}`,p.ts)}
/* remember every match seen: detects score changes for flashing rows and alerts on pinned / followed matches */
function mcSee(m){
  MC.idx[m.k]=m;const cur={h:String(m.h.score),a:String(m.a.score),st:m.state};const old=MC.seen[m.k];MC.seen[m.k]=cur;
  const st=mcSt();mcSettleVote(m);
  const pin=st.pins[m.k];if(pin&&(pin.state!==m.state||String(pin.hs)!==cur.h||String(pin.as)!==cur.a||pin.ts!==m.ts)){Object.assign(pin,mcPinData(m));mcSave()}
  if(!old||(old.h===cur.h&&old.a===cur.a&&old.st===cur.st))return;
  if(old.h!==cur.h||old.a!==cur.a)MC.flash[m.k]=Date.now();
  if(!st.alerts||!(pin||mcFollowed(m.h.name)||mcFollowed(m.a.name))||mcNtCovers(m))return;
  const base={sport:m.s,href:m.href,ts:Date.now()},vs=`${m.h.name} – ${m.a.name}`,sc=`${m.h.name} ${cur.h}–${cur.a} ${m.a.name}`;
  if(old.st==='pre'&&m.state==='in')jmNotify(Object.assign({key:'mc:start:'+m.k,type:'start',title:vs,body:jt('The match has started','Матч начался')},base));
  else if((m.s==='soccer'||m.s==='hockey')&&old.st==='in'&&(+cur.h>+old.h||+cur.a>+old.a))jmNotify(Object.assign({key:`mc:goal:${m.k}:${cur.h}-${cur.a}`,type:'goal',title:sc,body:jt('Goal!','Гол!')+' '+m.detail},base));
  if(old.st!=='post'&&m.state==='post'&&!m.off)jmNotify(Object.assign({key:'mc:final:'+m.k,type:'final',title:sc,body:jt('Full time','Матч окончен')},base))}

/* ---------------- normalisers for board rows ---------------- */
const mcKey=(s,l,id)=>s+'/'+l+'/'+id;
function mcFromEspn(s,lg,e){const v=dhEv(e),H=dhSide(v.h),A=dhSide(v.a);const id=String(v.id||'');
  return{k:mcKey(s,lg.id,id),s,l:lg.id,id,ts:+new Date(v.date),state:v.state,detail:v.detail,h:H,a:A,note:v.note,off:MC_OFF.test(v.detail),venue:v.venue,
    href:DH_ID.test(id)?lk('center','match',s,lg.id,id):lk('data',s,lg.id)}}
function mcTennisSide(cp){cp=cp||{};const a=cp.athlete||{},r=cp.roster||{},t=cp.team||{},ls=cp.linescores||[];
  const name=a.displayName||r.displayName||(r.athletes||[]).map(x=>x.displayName).join(' / ')||t.displayName||'TBD';
  const flag=(a.flag&&a.flag.href)||((((r.athletes||[])[0]||{}).flag||{}).href)||'';
  return{id:cp.type==='athlete'?cp.id:'',name,short:a.shortName||r.shortDisplayName||name,logo:flag,score:ls.filter(l=>l.winner).length,winner:!!cp.winner,lines:ls.map(l=>l.value),ties:ls.map(l=>l.tiebreak),seed:cp.seed||(cp.curatedRank&&cp.curatedRank.current<=32?cp.curatedRank.current:''),rec:''}}
function mcFromTennis(lg,x,day){const c=x.c,cs=c.competitors||[],st=((c.status||{}).type)||{};
  const H=mcTennisSide(cs.find(p=>p.homeAway==='home')||cs[0]),A=mcTennisSide(cs.find(p=>p.homeAway==='away')||cs[1]);
  if(H.name==='TBD'&&A.name==='TBD')return null;const id=String(c.id||'');if(st.state==='pre'){H.score='';A.score=''}
  return{k:mcKey('tennis',lg.id,id),s:'tennis',l:lg.id,id,ts:+new Date(c.date),state:st.state||'pre',detail:st.shortDetail||st.detail||'',h:H,a:A,off:MC_OFF.test(st.detail||''),
    group:[x.ev.shortName||x.ev.name,x.g,(c.round||{}).displayName].filter(Boolean).join(' · '),href:DH_ID.test(id)?lk('center','match','tennis',lg.id,id,day):lk('data','tennis',lg.id)}}
function mcFromTsdb(s,lg,e){let t=String(e.strTimestamp||(e.dateEvent?e.dateEvent+'T'+(e.strTime||'12:00:00'):''));if(t&&!/(z|[+-]\d\d:?\d\d)$/i.test(t))t+='Z';
  const ts=Date.parse(t);if(!isFinite(ts))return null;const done=e.intHomeScore!=null&&e.intHomeScore!=='';const id=String(e.idEvent||'');
  const side=(n,l,sc,o)=>({id:'',name:n||'TBD',logo:l||'',score:done?sc:'',winner:done&&+sc>+o,lines:[],rec:''});
  return{k:mcKey(s,lg.id,id),s,l:lg.id,id,ts,state:done?'post':'pre',detail:done?'FT':ts<Date.now()-3*36e5?jt('no result yet','нет результата'):'',h:side(e.strHomeTeam,e.strHomeTeamBadge,e.intHomeScore,e.intAwayScore),a:side(e.strAwayTeam,e.strAwayTeamBadge,e.intAwayScore,e.intHomeScore),
    off:!!e.strPostponed&&e.strPostponed==='yes',href:lk('data',s,lg.id,done?'results':'fixtures'),tsdb:true}}

/* ---------------- board ---------------- */
function mcAge(sport,data,sd){if(!data)return 60e3;const now=Date.now();
  const evs=sport==='tennis'?dhTennisMatches(data).map(x=>({st:((x.c.status||{}).type||{}).state,t:+new Date(x.c.date)})):(data.events||[]).map(e=>{const v=dhEv(e);return{st:v.state,t:+new Date(v.date)}});
  if(evs.some(e=>e.st==='in'))return 30e3;
  if(evs.some(e=>e.st==='pre'&&e.t-now<20*60e3&&now-e.t<6*36e5))return 60e3;
  return sd>=mcEt(now)?300e3:1800e3}
function mcBoardParams(sport,lid,sd){const p={sport,league:lid,dates:sd};if(/college/.test(lid)){p.limit='300';if(/basketball/.test(lid))p.groups='50'}return p}
function mcBoardLoad(sport,day){
  const today=day===mcToday(),map=new Map(),r={total:0,pending:0,failed:0,wait:0,at:0,cal:[],empty:[]};
  mcSel(sport).forEach(lid=>{const lg=dhLeague(sport,lid);let n=0,loaded=true;
    const take=m=>{if(m&&(dhYmd(m.ts)===day||(today&&m.state==='in'))){if(!map.has(m.k))n++;map.set(m.k,m)}};
    const track=e=>{r.total++;if(e.data){r.at=Math.max(r.at,e.at)}else{loaded=false;if(e.err)r.failed++;else{r.pending++;if(e.wait)r.wait++}}return e.data};
    if(lg.src==='tsdb')['tsdbpast','tsdbnext'].forEach(rt=>{const d=track(mcLoad(rt,{sport,league:lid},18e5));if(d)(d.events||[]).forEach(ev=>take(mcFromTsdb(sport,lg,ev)))});
    else mcSrcDays(sport,day).forEach(sd=>{const d=track(mcLoad('scoreboard',mcBoardParams(sport,lid,sd),x=>mcAge(sport,x.data,sd)));if(!d)return;
      const cal=((d.leagues||[])[0]||{}).calendar;if(Array.isArray(cal))cal.forEach(c=>{if(typeof c==='string')r.cal.push(c.slice(0,10).replace(/-/g,''))});
      if(sport==='tennis')dhTennisMatches(d).forEach(x=>take(mcFromTennis(lg,x,sd)));else(d.events||[]).forEach(ev=>take(mcFromEspn(sport,lg,ev)))});
    if(!n&&loaded)r.empty.push(lg.name)});
  r.list=[...map.values()];r.list.forEach(mcSee);return r}
function mcDetail(d){return String(d||'').replace(/^FT-Pens$/,jt('FT (pens)','Пен.')).replace(/^FT$/,jt('FT','Конец')).replace(/^AET$/,jt('AET','Доп. вр.')).replace(/^HT$/,jt('HT','Перерыв')).replace(/^Final/,jt('Final','Итог')).replace(/^Postponed/,jt('Postponed','Перенесён')).replace(/^Cancell?ed/,jt('Cancelled','Отменён')).replace(/^Suspended/,jt('Suspended','Приостановлен'))}
function mcRow(m,day){
  const pinned=!!mcSt().pins[m.k],live=m.state==='in',pre=m.state==='pre',flash=MC.flash[m.k]&&Date.now()-MC.flash[m.k]<45e3;
  const team=s=>`<span class="mc-t${s.winner?' w':''}">${m.s==='tennis'?(dhFlag(s.logo,'')||'<i class="mc-noflag"></i>'):dhLogo(s.logo,s.name,18)}<span class="mc-tn">${esc(s.name)}${s.seed?` <sup>${esc(s.seed)}</sup>`:''}</span></span>`;
  const sets=(m.s==='tennis'||m.s==='volleyball')&&!pre&&(m.h.lines.length||m.a.lines.length)?`<span class="mc-lines mono">${[m.h,m.a].map(s=>`<span>${s.lines.map(v=>`<i>${esc(v)}</i>`).join('')}</span>`).join('')}</span>`:'<span></span>';
  const when=pre&&!m.off?`<b>${esc(mcHM(m.ts))}</b>${day&&dhYmd(m.ts)!==day?`<em>${esc(mcDM(m.ts))}</em>`:''}${m.tsdb&&m.detail?`<em>${esc(m.detail)}</em>`:''}`
    :live?`<b class="mc-live">LIVE</b><em>${esc(mcDetail(m.detail))}</em>`:`<b>${esc(mcDetail(m.detail))}</b>${day&&dhYmd(m.ts)!==day?`<em>${esc(mcDM(m.ts))}</em>`:''}`;
  return `<div class="mc-row${live?' live':''}${flash?' flash':''}">
    <button class="mc-star${pinned?' on':''}" data-mc="pin" data-k="${esc(m.k)}" aria-pressed="${pinned}" aria-label="${esc(jt('Pin match','Закрепить матч'))}">${pinned?'★':'☆'}</button>
    <a class="mc-link" href="${m.href}"><span class="mc-when">${when}</span><span class="mc-teams">${team(m.h)}${team(m.a)}</span>${sets}
    <span class="mc-score mono">${pre||m.off?'':`<b class="${m.h.winner?'w':''}">${esc(m.h.score)}</b><b class="${m.a.winner?'w':''}">${esc(m.a.score)}</b>`}</span></a></div>`}
const mcRank=m=>m.state==='in'?0:1;
function mcRows(list,day,key){const sorted=list.slice().sort((a,b)=>mcRank(a)-mcRank(b)||a.ts-b.ts);const all=MC.more[key];const shown=all?sorted:sorted.slice(0,30);let prev='';
  return shown.map(m=>{let h='';if(m.group&&m.group!==prev){prev=m.group;h=`<div class="mc-sub">${esc(m.group)}</div>`}return h+mcRow(m,day)}).join('')+(sorted.length>shown.length?`<div class="mc-moreb"><button class="btn sm" data-mc="more" data-k="${esc(key)}">${jt('Show all','Показать все')} (${sorted.length})</button></div>`:'')}
function mcBoard(sport,day){
  const st=mcSt(),r=mcBoardLoad(sport,day),all=r.list;
  const f={all:()=>true,live:m=>m.state==='in',post:m=>m.state==='post',pre:m=>m.state==='pre'};
  const chips=[['all',jt('All','Все')],['live',jt('Live','Live')],['post',jt('Finished','Завершённые')],['pre',jt('Upcoming','Предстоящие')]];
  const q=fold(MC.q.trim());
  const list=all.filter(f[MC.filter]||f.all).filter(m=>!q||fold(m.h.name+' '+m.a.name+' '+(m.group||'')).includes(q));
  let out=`<div class="mc-filters" role="group">${chips.map(([k,n])=>{const c=all.filter(f[k]).length;return `<button class="chip${MC.filter===k?' on':''}${k==='live'&&c?' hot':''}" data-mc="filter" data-v="${k}" aria-pressed="${MC.filter===k}">${esc(n)} <b class="mono">${c}</b></button>`}).join('')}</div>`;
  if(r.pending)out+=`<div class="mc-status faint">${r.wait?esc(jt('Waiting for the request limit to free up…','Ждём освобождения лимита запросов…')):esc(jt(`Loading ${r.pending} of ${r.total} sources…`,`Загрузка: осталось ${r.pending} из ${r.total} источников…`))}</div>`;
  if(r.failed)out+=`<div class="mc-status"><span class="neg">${esc(jt(`${r.failed} of ${r.total} sources did not answer.`,`${r.failed} из ${r.total} источников не ответили.`))}</span> <button class="btn sm" data-mc="retry">${jt('Retry','Повторить')}</button></div>`;
  const mine=list.filter(m=>st.pins[m.k]||mcFollowed(m.h.name)||mcFollowed(m.a.name));
  if(mine.length)out+=`<section class="card mc-lg mine"><div class="mc-lgh"><span class="mc-star on">★</span><span class="mc-lgn"><b>${jt('Pinned & followed','Закреплённые и подписки')}</b></span><span class="mc-cnt mono">${mine.length}</span></div>${mcRows(mine,day,'mine'+sport)}</section>`;
  const ids=mcSel(sport).slice().sort((a,b)=>st.favL.includes(sport+'/'+b)-st.favL.includes(sport+'/'+a));
  ids.forEach(lid=>{const lg=dhLeague(sport,lid),ms=list.filter(m=>m.l===lid);if(!ms.length)return;const key=sport+'/'+lid,col=!q&&!!st.col[key],fav=st.favL.includes(key),lv=ms.filter(f.live).length;
    out+=`<section class="card mc-lg"><div class="mc-lgh"><button class="mc-star${fav?' on':''}" data-mc="favl" data-k="${esc(key)}" aria-pressed="${fav}" aria-label="${esc(jt('Favourite competition','Избранный турнир'))}">${fav?'★':'☆'}</button>
      <button class="mc-lgn" data-mc="col" data-k="${esc(key)}" aria-expanded="${!col}"><i>${col?'▸':'▾'}</i><b>${esc(lg.name)}</b><span class="faint">${esc(lg.country)}</span></button>
      <span class="mc-cnt mono">${lv?`<b class="mc-live">${lv} LIVE</b> `:''}${ms.length}</span>
      <a class="mc-lga" href="${lg.src==='tsdb'?lk('data',sport,lid):lk('center','leaders',sport,lid)}">${jt('Stats','Лидеры')} →</a></div>${col?'':mcRows(ms,day,key+day)}</section>`});
  if(!list.length&&!r.pending){
    const cal=uniq(r.cal).sort(),next=cal.find(d=>d>day),prev=cal.filter(d=>d<day).pop();
    out+=`<div class="card empty">${esc(all.length?jt('No matches for this filter.','Нет матчей по этому фильтру.'):jt('No matches on this day in the selected competitions.','В выбранных турнирах нет матчей в этот день.'))}
      ${!all.length&&(prev||next)?`<div class="btns mc-center">${prev?`<a class="btn sm" href="${lk('center',sport,prev)}">← ${esc(mcDayLabel(prev))}</a>`:''}${next?`<a class="btn sm pri" href="${lk('center',sport,next)}">${esc(mcDayLabel(next))} →</a>`:''}</div>`:''}</div>`}
  if(r.empty.length&&all.length&&MC.filter==='all'&&!q)out+=`<p class="faint mc-note">${esc(jt('No matches this day: ','Нет матчей в этот день: '))}${esc(r.empty.join(', '))}</p>`;
  if(sport==='volleyball'&&mcSel(sport).some(l=>/^tsdb/.test(l)))out+=mcNote(jt("TheSportsDB's open tier publishes only a few recent and upcoming SuperLega games and no live score.",'Открытый тариф TheSportsDB отдаёт только несколько последних и ближайших матчей SuperLega, без live-счёта.'));
  out+=`<div class="mc-foot faint">${dhTag(mcSel(sport).some(l=>!/^tsdb/.test(l))?'espn':'tsdb')} ${esc(jt('Refreshes automatically while this page is open and visible.','Обновляется автоматически, пока страница открыта и видима.'))}${r.at?' '+esc(jt('Last update ','Обновлено '))+esc(new Date(r.at).toLocaleTimeString(mcLoc())):''}</div>`;
  return out}
function mcBoardView(sport,date){
  const day=date||mcToday(),t=mcToday();const href=d=>d===mcToday()?lk('center',sport):lk('center',sport,d);
  const strip=[-3,-2,-1,0,1,2,3].map(n=>mcShift(day,n));
  const head=`${mcHead(jt('Match Center','Матч-центр'),jt('Live scores, line-ups, ratings and statistics','Live-счёт, составы, оценки и статистика'))}${mcNav('board',sport)}${mcSports(sport,s=>date?lk('center',s,date):lk('center',s))}
    <div class="mc-dates"><a class="btn sm" href="${href(mcShift(day,-1))}" aria-label="${esc(jt('Previous day','Предыдущий день'))}">‹</a><div class="mc-strip" data-mc-x>${strip.map(d=>`<a class="mc-day${d===day?' on':''}${d===t?' today':''}" href="${href(d)}"><b>${esc(mcDayLabel(d))}</b><span class="mono">${esc(d.slice(6,8)+'.'+d.slice(4,6))}</span></a>`).join('')}</div><a class="btn sm" href="${href(mcShift(day,1))}" aria-label="${esc(jt('Next day','Следующий день'))}">›</a></div>
    <div class="jm-filters"><input type="date" data-mc-date="${esc(sport)}" value="${mcIso(day)}" aria-label="${esc(jt('Choose a date','Выбрать дату'))}">${day!==t?`<a class="btn sm" href="${lk('center',sport)}">${jt('Today','Сегодня')}</a>`:''}
      <input type="search" data-mc-q maxlength="40" value="${esc(MC.q)}" placeholder="${esc(jt('Find a team or player','Найти команду или игрока'))}" aria-label="${esc(jt('Filter matches','Фильтр матчей'))}">
      <button class="btn sm${mcSt().alerts?' pri':''}" data-mc="alerts" aria-pressed="${!!mcSt().alerts}">${mcSt().alerts?'● '+jt('Alerts on','Уведомления вкл.'):'○ '+jt('Alerts off','Уведомления выкл.')}</button></div>`;
  return mcFrame(head,()=>mcBoard(sport,date||mcToday()))}

/* =====================================================================
   Match view
   ===================================================================== */
function mcModel(s,lg,id,d){
  const hc=(((d||{}).header||{}).competitions||[])[0];if(!hc)return null;const cs=hc.competitors||[];if(cs.length<2)return null;
  const hcm=cs.find(c=>c.homeAway==='home')||cs[0],acm=cs.find(c=>c.homeAway==='away')||cs[1];const H=dhSide(hcm),A=dhSide(acm);
  H.id=H.id||hcm.id;A.id=A.id||acm.id;
  const stt=hc.status||{},t=stt.type||{};
  const M={s,lg,id:String(id),d,hc,H,A,state:t.state||'pre',detail:t.shortDetail||t.detail||'',clock:stt.displayClock||'',ts:+new Date(hc.date),k:mcKey(s,lg.id,id)};
  M.off=MC_OFF.test(t.detail||t.description||'');
  M.side=tid=>tid==null?null:String(tid)===String(H.id)?'h':String(tid)===String(A.id)?'a':null;
  M.sideName=n=>!n?null:n===H.name?'h':n===A.name?'a':llSim(n,H.name)>llSim(n,A.name)?'h':llSim(n,A.name)>0?'a':null;
  M.row={k:M.k,s,l:lg.id,id:M.id,ts:M.ts,state:M.state,detail:M.detail,h:H,a:A,off:M.off,href:lk('center','match',s,lg.id,id)};
  return M}
function mcMatchAge(d){if(!d)return 60e3;const hc=(((d.header||{}).competitions||[])[0])||{};const st=(((hc.status||{}).type)||{}).state,ts=+new Date(hc.date);
  if(st==='in')return 30e3;if(st==='pre')return ts-Date.now()<75*60e3?60e3:300e3;return Date.now()-ts<5*36e5?120e3:1800e3}
const mcPlayerHref=(s,l,id)=>id&&DH_ID.test(String(id))?lk('dplayer',s,l,id):'';
const mcA=(href,cls,inner,attr='')=>href?`<a class="${cls}" href="${href}"${attr}>${inner}</a>`:`<span class="${cls}"${attr}>${inner}</span>`;
const mcHeadshot=(s,a)=>(a&&a.headshot&&a.headshot.href)||(s==='soccer'&&a&&a.id&&DH_ID.test(a.id)?`https://a.espncdn.com/i/headshots/soccer/players/full/${a.id}.png`:'');

/* ---------- clocks ---------- */
const mcFormat=M=>{const f=M.d.format||{},r=f.regulation||{};const def={basketball:[4,720],hockey:[3,1200],soccer:[2,2700],volleyball:[5,0]}[M.s]||[4,600];return{n:r.periods||def[0],len:r.clock||def[1],ot:(f.overtime&&f.overtime.clock)||300}};
function mcElapsed(M,p){const f=mcFormat(M),q=((p.period||{}).number)||1,c=String((p.clock||{}).displayValue||'0').split(':');
  const sec=c.length>1?+c[0]*60+ +c[1]:+c[0]||0;const len=q<=f.n?f.len:f.ot,start=q<=f.n?(q-1)*f.len:f.n*f.len+(q-f.n-1)*f.ot;
  return start+clamp(M.s==='basketball'?len-sec:sec,0,len)}
function mcMinute(M){const s=String(M.clock||M.detail);if(/^HT|half/i.test(M.detail))return 45;const n=parseInt(s,10);return isFinite(n)?n:0}
const mcPeriodName=(M,i)=>{const f=mcFormat(M);if(M.s==='soccer')return[jt('1H','1Т'),jt('2H','2Т'),jt('ET1','ДВ1'),jt('ET2','ДВ2'),jt('Pen','Пен')][i]||String(i+1);if(M.s==='volleyball'||M.s==='tennis')return'S'+(i+1);
  return i<f.n?String(i+1):M.s==='hockey'&&i>f.n?'SO':'OT'+(i-f.n>0?i-f.n+1:'')};

/* short period label of a play: Q3 / H2 / P1 / OT */
const mcPeriodTag=(M,p)=>{const i=(((p.period||{}).number)||1)-1,n=mcPeriodName(M,i),f=mcFormat(M);return i<f.n?(M.s==='basketball'?(f.n===4?jt('Q','Ч'):jt('H','Т')):jt('P','П'))+n:n};

/* ---------- soccer events ---------- */
function mcSoccerEvents(M){let sh=0,sa=0;const out=[];const re=new RegExp(M.H.name.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'\\s+(\\d+),\\s*'+M.A.name.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'\\s+(\\d+)');
  (M.d.keyEvents||[]).forEach(e=>{const t=String((e.type||{}).type||''),label=(e.type||{}).text||'';
    const kind=e.shootout?'so':/own-goal/.test(t)?'og':(e.scoringPlay||/^goal|penalty---scored/.test(t))?'goal':/red/.test(t)&&/card/.test(t)?'rc':/yellow/.test(t)?'yc':/substitution/.test(t)?'sub':/penalty/.test(t)?'pen':/^var|---var/.test(t)?'var':/^(halftime|start-2nd-half|end-regular-time|full-time|end-match|start-extra|end-extra)/.test(t)?'mark':null;
    if(!kind)return;let side=M.side((e.team||{}).id);
    const p=(e.participants||[]).map(x=>x.athlete||{});const ev={kind,side,min:(e.clock||{}).displayValue||'',sec:+((e.clock||{}).value)||0,p,label,text:e.text||''};
    if(kind==='goal'||kind==='og'){const m=re.exec(e.text||'');const ph=sh,pa=sa;if(m){sh=+m[1];sa=+m[2]}else if(side){const s2=kind==='og'?(side==='h'?'a':'h'):side;s2==='h'?sh++:sa++}
      if(sh>ph)ev.side='h';else if(sa>pa)ev.side='a';ev.score=sh+'–'+sa;ev.pen=/penalty/.test(t)}
    out.push(ev)});
  return out}
function mcScorers(M){if(M.s!=='soccer'||M.state==='pre')return'';const g=mcSoccerEvents(M).filter(e=>(e.kind==='goal'||e.kind==='og'||e.kind==='rc')&&e.side);if(!g.length)return'';
  const col=s=>g.filter(e=>e.side===s).map(e=>`<div>${e.kind==='rc'?'<i class="dh-rc"></i>':'⚽'} ${esc((e.p[0]||{}).displayName||'')} <span class="mono">${esc(e.min)}</span>${e.pen?' '+jt('(pen)','(пен.)'):''}${e.kind==='og'?' '+jt('(OG)','(авт.)'):''}</div>`).join('');
  return `<div class="mc-scorers"><div>${col('h')}</div><div class="r">${col('a')}</div></div>`}

/* ---------- ratings (DERIVED) ---------- */
const mcClampR=v=>Math.round(clamp(v,3,10)*10)/10;
const mcRateCls=r=>r>=8?'r5':r>=7.2?'r4':r>=6.6?'r3':r>=6?'r2':'r1';
const mcBadge=r=>`<b class="mc-rt ${mcRateCls(r)}">${r.toFixed(1)}</b>`;
function mcFormulaText(s){return s==='soccer'?jt('Start 6.4. Goal +1.0, assist +0.6, shot on target +0.15, other shot +0.05, foul won +0.05, foul committed −0.05, offside −0.05, yellow −0.35, red −1.5, own goal −0.9. Goalkeeper: save +0.25, goal conceded −0.2. Defender: goal conceded −0.1. Clean sheet with 60+ minutes: keeper +0.6, defender +0.4. Team win +0.25, defeat −0.25. Under 25 minutes the deviation from 6.4 is scaled down. Range 3–10. The source publishes no passes, duels or xG per player, so they are not included.',
  'База 6.4. Гол +1.0, голевая передача +0.6, удар в створ +0.15, другой удар +0.05, заработанный фол +0.05, свой фол −0.05, офсайд −0.05, жёлтая −0.35, красная −1.5, автогол −0.9. Вратарь: сейв +0.25, пропущенный −0.2. Защитник: пропущенный −0.1. «Сухой» матч при 60+ минутах: вратарь +0.6, защитник +0.4. Победа команды +0.25, поражение −0.25. При игре меньше 25 минут отклонение от 6.4 уменьшается. Диапазон 3–10. Передач, единоборств и xG по игрокам источник не даёт, поэтому они не учитываются.')
 :s==='basketball'?jt('Game Score (Hollinger) = PTS + 0.4·FGM − 0.7·FGA − 0.4·(FTA−FTM) + 0.7·OREB + 0.3·DREB + STL + 0.7·AST + 0.7·BLK − 0.4·PF − TO. Rating = 6 + (Game Score − 8) / 5, win +0.2, defeat −0.2; under 12 minutes the deviation from 6 is scaled down. Range 3–10.',
  'Game Score (Холлинджер) = очки + 0.4·попадания − 0.7·броски − 0.4·(промахи штрафных) + 0.7·подборы в нападении + 0.3·в защите + перехваты + 0.7·передачи + 0.7·блоки − 0.4·фолы − потери. Оценка = 6 + (Game Score − 8) / 5, победа +0.2, поражение −0.2; при игре меньше 12 минут отклонение от 6 уменьшается. Диапазон 3–10.')
 :jt('Skaters: 6.3 + 1.0·G + 0.7·A + 0.1·shots + 0.2·(+/−) + 0.1·blocks + 0.06·hits + 0.2·takeaways − 0.15·giveaways − 0.1·penalty minutes. Goalies: 6.2 + 18·(save % − .900) + 0.03·saves, scaled down below 10 shots faced. Win +0.2, defeat −0.2. Range 3–10.',
  'Полевые: 6.3 + 1.0·голы + 0.7·передачи + 0.1·броски + 0.2·(+/−) + 0.1·блоки + 0.06·силовые + 0.2·отборы − 0.15·потери − 0.1·штрафные минуты. Вратари: 6.2 + 18·(доля сейвов − .900) + 0.03·сейвы, меньше при менее чем 10 бросках. Победа +0.2, поражение −0.2. Диапазон 3–10.')}
function mcResultAdj(M,side,v){const h=+M.H.score,a=+M.A.score;if(M.state!=='post'||h===a)return 0;return((h>a)===(side==='h'))?v:-v}
function mcSoccerRatings(M){const out=[];const now=M.state==='in'?clamp(mcMinute(M),1,120):90;
  (M.d.rosters||[]).forEach(r=>{const side=r.homeAway==='home'?'h':'a',opp=+(side==='h'?M.A:M.H).score||0,team=(side==='h'?M.H:M.A);
    (r.roster||[]).forEach(x=>{if(!x.starter&&!x.subbedIn)return;const a=x.athlete||{},m=dhStatMap(x.stats),n=k=>+m[k]||0;
      const pos=((x.position||{}).abbreviation)||'',gk=pos==='G'||pos==='GK'||(pos==='SUB'&&(n('saves')>0||n('shotsFaced')>0));
      const sp=(x.plays||[]).find(p=>p.substitution),mt=sp?parseInt((sp.clock||{}).displayValue,10):NaN;
      const mins=x.starter?(x.subbedOut&&isFinite(mt)?mt:now):(isFinite(mt)?Math.max(1,now-mt):null);
      const def=!gk&&pos!=='SUB'&&dhPosLine(pos)===1;
      let v=6.4+n('totalGoals')+.6*n('goalAssists')+.15*n('shotsOnTarget')+.05*Math.max(0,n('totalShots')-n('shotsOnTarget'))+.05*Math.min(6,n('foulsSuffered'))-.05*n('foulsCommitted')-.05*n('offsides')-.35*n('yellowCards')-1.5*n('redCards')-.9*n('ownGoals');
      if(gk)v+=.25*n('saves')-.2*n('goalsConceded');if(def)v-=.1*opp;
      if(!opp&&mins>=60&&M.state==='post')v+=gk?.6:def?.4:0;
      v+=mcResultAdj(M,side,.25);if(mins!=null&&mins<25)v=6.4+(v-6.4)*clamp(mins/25,.4,1);
      const line=[n('totalGoals')?`${n('totalGoals')} ${jt('G','гол')}`:'',n('goalAssists')?`${n('goalAssists')} ${jt('A','пас')}`:'',gk?`${jt('saves','сейвы')} ${n('saves')}`:'',n('totalShots')?`${jt('shots','удары')} ${n('totalShots')} (${jt('on target','в створ')} ${n('shotsOnTarget')})`:'',n('foulsCommitted')?`${jt('fouls','фолы')} ${n('foulsCommitted')}`:''].filter(Boolean).join(' · ');
      out.push({id:a.id,name:a.displayName||a.fullName||'',short:a.lastName||a.shortName||a.displayName||'',side,team:team.name,pos:pos==='SUB'?jt('sub','зам.'):pos,rawPos:pos,jersey:x.jersey||'',photo:mcHeadshot('soccer',a),starter:!!x.starter,mins,r:mcClampR(v),line,goals:n('totalGoals'),assists:n('goalAssists'),yc:n('yellowCards'),rc:n('redCards'),subIn:!!x.subbedIn,subOut:!!x.subbedOut,subMin:isFinite(mt)?mt:null})})});
  return out}
/* box-score rows -> {key: value}; "8-18" style pairs are split into made / attempted */
function mcBoxMap(keys,vals){const m={};(keys||[]).forEach((k,i)=>{const v=(vals||[])[i];if(v==null)return;if(k.includes('-')){const ks=k.split('-'),vs=String(v).split(/[-/]/);m[ks[0]]=parseFloat(vs[0])||0;m[ks[1]]=parseFloat(vs[1])||0}else if(/timeOnIce|TimeOnIce/.test(k)){const p=String(v).split(':');m[k]=(+p[0]||0)+(+p[1]||0)/60}else m[k]=parseFloat(v)||0});return m}
function mcBoxRatings(M){const out=[],seen=new Set();
  (((M.d.boxscore||{}).players)||[]).forEach(tp=>{const side=M.side((tp.team||{}).id);if(!side)return;const team=side==='h'?M.H:M.A;
    (tp.statistics||[]).forEach(g=>(g.athletes||[]).forEach(x=>{const a=x.athlete||{};if(!a.displayName||x.didNotPlay||!(x.stats||[]).length||seen.has(a.id||a.displayName))return;
      const m=mcBoxMap(g.keys||g.names,x.stats),n=k=>m[k]||0;let v,line,mins,pts=0;
      if(M.s==='basketball'){mins=n('minutes');if(!mins&&!n('points')&&!n('rebounds'))return;pts=n('points');
        const gs=pts+.4*n('fieldGoalsMade')-.7*n('fieldGoalsAttempted')-.4*(n('freeThrowsAttempted')-n('freeThrowsMade'))+.7*n('offensiveRebounds')+.3*n('defensiveRebounds')+n('steals')+.7*n('assists')+.7*n('blocks')-.4*n('fouls')-n('turnovers');
        v=6+(gs-8)/5+mcResultAdj(M,side,.2);if(mins<12)v=6+(v-6)*clamp(mins/12,.25,1);
        line=`${pts} ${jt('PTS','очк')} · ${n('rebounds')} ${jt('REB','подб')} · ${n('assists')} ${jt('AST','пер')}${n('steals')?` · ${n('steals')} ${jt('STL','перехв')}`:''}${n('blocks')?` · ${n('blocks')} ${jt('BLK','блок')}`:''}`}
      else if(M.s==='hockey'){mins=n('timeOnIce');if(!mins)return;
        if(('saves' in m)||('savePct' in m)){const sa=n('shotsAgainst'),sv=n('saves');if(!sa)return;v=6.2+18*(sv/sa-.9)+.03*sv;if(sa<10)v=6.2+(v-6.2)*sa/10;line=`${sv}/${sa} ${jt('saves','сейв.')} (${(sv/sa*100).toFixed(1)}%)`}
        else{v=6.3+n('goals')+.7*n('assists')+.1*n('shotsTotal')+.2*n('plusMinus')+.1*n('blockedShots')+.06*n('hits')+.2*n('takeaways')-.15*n('giveaways')-.1*n('penaltyMinutes');pts=n('goals')+n('assists');
          line=`${n('goals')} ${jt('G','гол')} ${n('assists')} ${jt('A','пас')} · ${n('plusMinus')>0?'+':''}${n('plusMinus')} · ${jt('shots','броски')} ${n('shotsTotal')}`}
        v+=mcResultAdj(M,side,.2)}
      else return;
      seen.add(a.id||a.displayName);const pos=a.position||x.position||{};
      out.push({id:a.id,name:a.displayName,short:a.shortName||a.displayName,side,team:team.name,pos:pos.abbreviation||pos.name||'',rawPos:pos.abbreviation||pos.name||'',grp:g.name||'',jersey:a.jersey||'',photo:mcHeadshot(M.s,a),starter:!!x.starter,mins:Math.round(mins),r:mcClampR(v),line,pts})}))});
  return out}
function mcRatings(M){if(M.state==='pre'||M.off)return[];const l=M.s==='soccer'?mcSoccerRatings(M):M.s==='basketball'||M.s==='hockey'?mcBoxRatings(M):[];
  return l.sort((a,b)=>b.r-a.r||(M[b.side==='h'?'H':'A'].winner-M[a.side==='h'?'H':'A'].winner)||(b.goals||b.pts||0)-(a.goals||a.pts||0))}
const mcPlayerCell=(s,l,p,sub)=>mcA(mcPlayerHref(s,l,p.id),'mc-pcell',`${dhPic(p.photo,p.name,30,'',{s,c:p.team})}<span><b>${esc(p.name)}</b><em>${esc(sub||'')}</em></span>`);

/* ---------- standings, records ---------- */
const mcStandGroups=d=>(((d.standings||{}).groups)||[]).map(g=>({name:g.header||g.divisionHeader||g.conferenceHeader||'',entries:((g.standings||{}).entries)||[]})).filter(g=>g.entries.length);
const mcEntryStats=e=>{const m={};(e.stats||[]).forEach(s=>{if(s.name)m[s.name]=s;if(s.type&&!m[s.type])m[s.type]=s});return m};
function mcFindEntry(d,id){for(const g of mcStandGroups(d)){const e=g.entries.find(x=>String(x.id)===String(id));if(e)return mcEntryStats(e)}return null}
const mcNum=(m,k)=>m&&m[k]&&m[k].value!=null?+m[k].value:NaN;

/* ---------- win probability ---------- */
function mcPois(l,k){let p=Math.exp(-l);for(let i=1;i<=k;i++)p*=l/i;return p}
function mcGoalsModel(sh,sa,lh,la){let h=0,d=0,a=0;for(let i=0;i<=12;i++){const pi=mcPois(lh,i);for(let j=0;j<=12;j++){const p=pi*mcPois(la,j),x=sh+i,y=sa+j;if(x>y)h+=p;else if(x<y)a+=p;else d+=p}}const t=h+d+a||1;return{h:h/t,d:d/t,a:a/t}}
function mcRecPct(s){const p=String(s.rec||'').split('-').map(Number);if(p.length<2||p.some(x=>!isFinite(x))||p[0]+p[1]<1)return null;return(p[0]+1)/(p[0]+p[1]+2)}
function mcLog5(M,edge){const h=mcRecPct(M.H),a=mcRecPct(M.A);const has=h!=null&&a!=null;const base=has?h*(1-a)/(h*(1-a)+a*(1-h)):.5;const lo=Math.log(base/(1-base))+(M.hc.neutralSite?0:edge);return{p:clamp(1/(1+Math.exp(-lo)),.03,.97),has}}
const mcBest5=(p,a,b)=>a>=3?1:b>=3?0:p*mcBest5(p,a+1,b)+(1-p)*mcBest5(p,a,b+1);
function mcFinal(M){const h=+M.H.score,a=+M.A.score;return M.H.winner||h>a?{h:1,d:0,a:0}:M.A.winner||a>h?{h:0,d:0,a:1}:{h:0,d:1,a:0}}
function mcWinProb(M){
  if(M.off)return null;
  if(M.d.winprobability&&M.d.winprobability.length){const at={};(M.d.plays||[]).forEach(p=>at[p.id]=p);
    let pts=M.d.winprobability.map(w=>{const p=at[w.playId];return p?[mcElapsed(M,p)/60,(+w.homeWinPercentage)*100]:null}).filter(x=>x&&isFinite(x[1]));
    if(pts.length>1){const step=Math.ceil(pts.length/140);const last=pts[pts.length-1];pts=pts.filter((_,i)=>i%step===0);pts.push(last);const w=M.d.winprobability[M.d.winprobability.length-1];const h=+w.homeWinPercentage,d=+w.tiePercentage||0;
      return{espn:true,p:{h,d,a:Math.max(0,1-h-d)},series:[{name:M.H.name,points:pts}],draw:false,note:jt("ESPN's own in-game win probability for the home side, as published with the match.",'Собственная модель ESPN: вероятность победы хозяев по ходу игры, как опубликована вместе с матчем.')}}}
  if(M.s==='soccer'){const eh=mcFindEntry(M.d,M.H.id),ea=mcFindEntry(M.d,M.A.id);const gd=m=>mcNum(m,'gamesPlayed')>=3&&isFinite(mcNum(m,'pointDifferential'))?mcNum(m,'pointDifferential')/mcNum(m,'gamesPlayed'):null;
    const gh=gd(eh),ga=gd(ea),has=gh!=null&&ga!=null,diff=has?clamp(gh-ga,-2.5,2.5):0,n=!!M.hc.neutralSite;const lh=(n?1.32:1.5)*Math.exp(.3*diff),la=(n?1.32:1.15)*Math.exp(-.3*diff);
    const ev=mcSoccerEvents(M),goals=ev.filter(e=>(e.kind==='goal'||e.kind==='og')&&e.side),reds=ev.filter(e=>e.kind==='rc'&&e.side);
    const calc=(t,sh,sa)=>{let mh=1,ma=1;reds.filter(e=>e.sec/60<=t).forEach(e=>{if(e.side==='h'){mh*=.67;ma*=1.2}else{ma*=.67;mh*=1.2}});const f=Math.max(t>=90?.03:0,(90-t)/90);return mcGoalsModel(sh,sa,lh*f*mh,la*f*ma)};
    const pre=mcGoalsModel(0,0,lh,la);let p=pre,series=null;
    if(M.state!=='pre'){const end=M.state==='post'?90:clamp(mcMinute(M),0,90);const pts=[];
      for(let t=0;t<end;t+=3){const g=goals.filter(e=>e.sec/60<=t);pts.push([t,calc(t,g.filter(e=>e.side==='h').length,g.filter(e=>e.side==='a').length)])}
      if(M.state==='in'){p=calc(mcMinute(M),+M.H.score||0,+M.A.score||0);pts.push([end,p])}else pts.push([90,mcFinal(M)]);
      if(pts.length>1)series=[['h',M.H.name],['d',jt('Draw','Ничья')],['a',M.A.name]].map(([k,name],i)=>({name,color:['var(--accent)','var(--ink-3)','var(--basketball)'][i],points:pts.map(x=>[x[0],x[1][k]*100])}))}
    return{p,series,draw:true,prematch:M.state==='post',note:(has?jt('Poisson model: base expected goals 1.50 home / 1.15 away (1.32 each on neutral ground), adjusted by the goal-difference-per-game gap in the current table; during the match only the remaining minutes are simulated, a red card cuts that side’s rate by a third.','Модель Пуассона: базовые ожидаемые голы 1.50 у хозяев / 1.15 у гостей (по 1.32 на нейтральном поле) с поправкой на разницу мячей за игру по текущей таблице; по ходу матча моделируются только оставшиеся минуты, удаление снижает темп команды на треть.'):jt('Poisson model with home advantage only: no usable table for these teams.','Модель Пуассона только с учётом своего поля: пригодной таблицы по этим командам нет.'))+(M.state==='post'?' '+jt('Bars show the pre-match estimate; it uses the current table, which already includes this result.','Полосы показывают предматчевую оценку; она использует текущую таблицу, где этот результат уже учтён.'):'')}}
  if(M.s==='hockey'){const pc=id=>{const e=mcFindEntry(M.d,id);const g=mcNum(e,'wins')+mcNum(e,'losses')+(mcNum(e,'otLosses')||0);return g>=3&&isFinite(mcNum(e,'points'))?mcNum(e,'points')/(2*g):null};
    const ph=pc(M.H.id),pa=pc(M.A.id),has=ph!=null&&pa!=null,diff=has?ph-pa:0;const lh=3.15*Math.exp(.9*diff),la=2.9*Math.exp(-.9*diff);
    const calc=(sec,sh,sa)=>{const f=Math.max(0,(3600-sec)/3600);const r=mcGoalsModel(sh,sa,lh*f,la*f);const w=lh/(lh+la);return{h:r.h+r.d*w,d:0,a:r.a+r.d*(1-w)}};
    const goals=(M.d.plays||[]).filter(x=>x.scoringPlay);let p=calc(0,0,0),series=null;
    if(M.state!=='pre'){const last=(M.d.plays||[]).slice(-1)[0];const now=M.state==='post'?3600:last?Math.min(3600,mcElapsed(M,last)):0;const pts=[];
      for(let t=0;t<now;t+=120){const g=goals.filter(x=>mcElapsed(M,x)<=t).slice(-1)[0];pts.push([t/60,calc(t,g?+g.homeScore:0,g?+g.awayScore:0).h*100])}
      if(M.state==='in'){const live=calc(now,+M.H.score||0,+M.A.score||0);pts.push([now/60,live.h*100]);p=live}else pts.push([60,mcFinal(M).h*100]);
      if(pts.length>1)series=[{name:M.H.name,points:pts}]}
    return{p,series,draw:false,prematch:M.state==='post',note:(has?jt('Poisson goals model (3.15 home / 2.90 away per 60 min) adjusted by the points-percentage gap in the standings; a level score after 60 minutes is split in proportion to the scoring rates.','Модель Пуассона по голам (3.15 хозяева / 2.90 гости за 60 минут) с поправкой на разницу процента набранных очков; ничья после 60 минут делится пропорционально темпу.'):jt('Poisson goals model with home advantage only: no usable standings.','Модель Пуассона только с учётом своей площадки: пригодной таблицы нет.'))}}
  if(M.s==='basketball'){if(M.state!=='pre')return null;const r=mcLog5(M,.35);return{p:{h:r.p,d:0,a:1-r.p},draw:false,note:r.has?jt('Log5 formula on season win-loss records plus a home-court edge.','Формула Log5 по балансу побед и поражений в сезоне плюс преимущество своей площадки.'):jt('Home-court edge only: no season records yet.','Только преимущество своей площадки: баланса за сезон ещё нет.')}}
  if(M.s==='volleyball'){const r=mcLog5(M,.2);let lo=0,hi=1;for(let i=0;i<30;i++){const q=(lo+hi)/2;mcBest5(q,0,0)<r.p?lo=q:hi=q}
    const p=M.state==='in'?mcBest5(lo,+M.H.score||0,+M.A.score||0):r.p;
    return{p:{h:p,d:0,a:1-p},draw:false,prematch:M.state==='post',note:(r.has?jt('Log5 on season records plus home edge, converted to a per-set probability for a best-of-five match; live value uses sets won, not points inside the current set.','Log5 по балансу сезона плюс своя площадка, пересчитано в вероятность выигрыша сета в матче до трёх побед; live-значение учитывает выигранные сеты, но не очки текущего сета.'):jt('Home edge only: no season records.','Только своя площадка: баланса за сезон нет.'))}}
  return null}
function mcWinCard(M){const w=mcWinProb(M);if(!w)return'';const pc=v=>Math.round(v*100);
  const segs=[['h',M.H.abbr||M.H.name,w.p.h],...(w.draw?[['d',jt('Draw','Ничья'),w.p.d]]:[]),['a',M.A.abbr||M.A.name,w.p.a]];
  return jmCard(w.prematch?jt('Win probability before the match','Вероятность победы до матча'):jt('Win probability','Вероятность победы'),
    `<div class="mc-wp">${segs.map(([k,,v])=>`<i class="${k}" style="width:${(v*100).toFixed(1)}%"></i>`).join('')}</div><div class="mc-wpl">${segs.map(([k,n,v])=>`<span class="${k}">${esc(n)} <b class="mono">${pc(v)}%</b></span>`).join('')}</div>
    ${w.series?jmLine(w.series,{yMin:0,yMax:100,height:200,fmtX:v=>Math.round(v)+"'",fmtY:v=>Math.round(v)+'%',label:jt('Win probability over time','Вероятность победы по ходу матча')}):''}${mcNote(w.note)}`,
    w.espn?`<span class="dh-src">${jt('ESPN model','Модель ESPN')}</span>`:mcDrv())}

/* ---------- momentum (DERIVED) ---------- */
function mcMomentum(M){
  if(M.state==='pre')return null;const raw={h:[],a:[]};let radius=3,note,marks=[],maxMin=0;
  const add=(side,min,w)=>{if(!side||!w)return;min=clamp(Math.floor(min),0,199);raw[side][min]=(raw[side][min]||0)+w;maxMin=Math.max(maxMin,min)};
  if(M.s==='soccer'){const W={'shot-on-target':3,'shot-hit-woodwork':3,'shot-off-target':2,'shot-blocked':1.5,'corner-awarded':1.2,'penalty---scored':4,'penalty---saved':3,'penalty---missed':3,offside:.5};
    (M.d.commentary||[]).forEach(c=>{const p=c.play;if(!p||!p.type)return;const t=String(p.type.type);add(M.sideName((p.team||{}).displayName),((p.clock||{}).value||0)/60,/^goal/.test(t)?4:W[t]||0)});
    marks=mcSoccerEvents(M).filter(e=>(e.kind==='goal'||e.kind==='og')&&e.side).map(e=>({min:e.sec/60,side:e.side,t:e.min+' '+((e.p[0]||{}).displayName||'')}));
    note=jt('Attacking pressure per minute from the live commentary: goal 4, shot on target 3, off target 2, blocked 1.5, corner 1.2, offside 0.5; smoothed over ±3 minutes. Dots mark goals.','Атакующее давление по минутам из текстовой трансляции: гол 4, удар в створ 3, мимо 2, заблокированный 1.5, угловой 1.2, офсайд 0.5; сглажено по ±3 минутам. Точки — голы.')}
  else if(M.s==='basketball'){(M.d.plays||[]).forEach(p=>{if(p.scoringPlay)add(M.side((p.team||{}).id),mcElapsed(M,p)/60,+p.scoreValue||0)});radius=2;
    note=jt('Net points per minute from the play-by-play, smoothed over ±2 minutes.','Разница набранных очков по минутам из протокола, сглажена по ±2 минутам.')}
  else if(M.s==='hockey'){const W={Shot:1,Goal:2,Missed:.6,Blocked:.6};(M.d.plays||[]).forEach(p=>{const t=(p.type||{}).text;let s=M.side((p.team||{}).id);if(!W[t]||!s)return;if(t==='Blocked')s=s==='h'?'a':'h';const m=mcElapsed(M,p)/60;add(s,m,W[t]);if(t==='Goal')marks.push({min:m,side:s,t:p.text||''})});
    note=jt('Shot pressure per minute: goal 2, shot on goal 1, missed or blocked attempt 0.6 (credited to the shooting side); smoothed over ±3 minutes.','Давление бросками по минутам: гол 2, бросок в створ 1, мимо или заблокированный 0.6 (в пользу бросающей команды); сглажено по ±3 минутам.')}
  else return null;
  const th=sum(raw.h.map(x=>x||0)),ta=sum(raw.a.map(x=>x||0));if(th+ta<4)return null;
  const f=mcFormat(M),n=Math.max(maxMin+1,M.state==='post'?Math.round(f.n*f.len/60):0);const v=[];
  for(let i=0;i<n;i++){let s=0;for(let j=-radius;j<=radius;j++)s+=((raw.h[i+j]||0)-(raw.a[i+j]||0))*(1-Math.abs(j)/(radius+1));v.push(s)}
  const div=[];for(let i=1;i<f.n;i++)div.push(i*f.len/60);
  return{v,marks,div,share:th/(th+ta),note}}
function mcMomCard(M){const m=mcMomentum(M);if(!m)return'';const n=m.v.length,W=640,H=150,mid=H/2,bw=W/n,max=Math.max(...m.v.map(Math.abs),1e-9);
  const bars=m.v.map((v,i)=>{const h=Math.abs(v)/max*(mid-14);return h<.5?'':`<rect class="${v>0?'mc-mh':'mc-ma'}" x="${(i*bw+.6).toFixed(1)}" y="${(v>0?mid-h:mid).toFixed(1)}" width="${Math.max(1,bw-1.2).toFixed(1)}" height="${h.toFixed(1)}"/>`}).join('');
  return jmCard(M.s==='basketball'?jt('Momentum','Ход игры (momentum)'):jt('Attack momentum','Давление (momentum)'),
    `<div class="mc-moml"><span class="h">▲ ${esc(M.H.name)}</span><span class="mono faint">${Math.round(m.share*100)}% : ${100-Math.round(m.share*100)}%</span><span class="a">▼ ${esc(M.A.name)}</span></div>
    <svg class="mc-mom" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(jt('Momentum chart','График давления'))}">${m.div.map(d=>`<line x1="${(d*bw).toFixed(1)}" x2="${(d*bw).toFixed(1)}" y1="0" y2="${H}" class="mc-div"/>`).join('')}<line x1="0" x2="${W}" y1="${mid}" y2="${mid}" class="mc-div"/>${bars}
    ${m.marks.map(g=>`<circle class="${g.side==='h'?'mc-mh':'mc-ma'} mc-goal" cx="${(Math.min(n-1,g.min)*bw+bw/2).toFixed(1)}" cy="${g.side==='h'?7:H-7}" r="5"><title>${esc(g.t)}</title></circle>`).join('')}</svg>${mcNote(m.note)}`,mcDrv())}

/* ---------- timeline ---------- */
function mcTimeline(M){
  if(M.s==='soccer'){let ev=mcSoccerEvents(M);if(!ev.length)return'';if(M.state==='in')ev=ev.slice().reverse();
    const who=a=>mcA(mcPlayerHref(M.s,M.lg.id,a&&a.id),'mc-who',esc((a&&a.displayName)||''));
    const body=e=>{if(e.kind==='goal'||e.kind==='og')return `<span class="mc-ic">⚽</span><span><b>${who(e.p[0])}</b> <b class="mono">${esc(e.score||'')}</b><em>${e.kind==='og'?esc(jt('own goal','автогол')):e.pen?esc(jt('penalty','пенальти')):e.p[1]?esc(jt('assist: ','пас: '))+esc(e.p[1].displayName||''):''}</em></span>`;
      if(e.kind==='yc'||e.kind==='rc')return `<span class="mc-ic"><i class="dh-${e.kind}"></i></span><span>${who(e.p[0])}<em>${esc(e.kind==='rc'?jt('red card','красная карточка'):jt('yellow card','жёлтая карточка'))}</em></span>`;
      if(e.kind==='sub')return `<span class="mc-ic">⇄</span><span><span class="pos">↑</span> ${who(e.p[0])}<em><span class="neg">↓</span> ${esc((e.p[1]||{}).displayName||'')}</em></span>`;
      return `<span class="mc-ic">•</span><span>${who(e.p[0])}<em>${esc(e.label)}</em></span>`};
    const mark=e=>/^half/i.test(e.label)?jt('Half-time','Перерыв'):/2nd/i.test(e.label)?jt('Second half','Второй тайм'):/end/i.test(e.label)?jt('End of regular time','Конец основного времени'):e.label;
    return jmCard(jt('Timeline','Хронология'),`<div class="mc-tl">${ev.map(e=>e.kind==='mark'?`<div class="mc-ev mark">${esc(mark(e))}</div>`:`<div class="mc-ev ${e.side||'n'} ${e.kind}"><div class="mc-ev-h">${e.side!=='a'?body(e):''}</div><span class="mc-min mono">${esc(e.min)}</span><div class="mc-ev-a">${e.side==='a'?body(e):''}</div></div>`).join('')}</div>`,dhTag('espn'))}
  if(M.s==='hockey'){let ev=(M.d.plays||[]).filter(p=>p.scoringPlay||(p.type||{}).penaltyMinutes);if(!ev.length)return'';if(M.state==='in')ev=ev.slice().reverse();let per=0;
    return jmCard(jt('Goals and penalties','Голы и удаления'),`<div class="mc-tl">${ev.map(p=>{const q=(p.period||{}).number;let h='';if(q!==per){per=q;h=`<div class="mc-ev mark">${esc(jt('Period ','Период ')+mcPeriodName(M,(q||1)-1))}</div>`}
      const s=M.side((p.team||{}).id),body=`<span class="mc-ic">${p.scoringPlay?'🚨':'⏱'}</span><span>${p.scoringPlay?`<b class="mono">${esc(p.homeScore)}–${esc(p.awayScore)}</b> `:''}${esc(p.text||'')}${p.scoringPlay?'':`<em>${esc((p.type||{}).penaltyMinutes)} ${esc(jt('min','мин'))}</em>`}</span>`;
      return h+`<div class="mc-ev ${s||'n'}"><div class="mc-ev-h">${s!=='a'?body:''}</div><span class="mc-min mono">${esc((p.clock||{}).displayValue||'')}</span><div class="mc-ev-a">${s==='a'?body:''}</div></div>`}).join('')}</div>`,dhTag('espn'))}
  return''}
function mcFlowCard(M){if(M.s!=='basketball'||M.state==='pre')return'';const pl=(M.d.plays||[]).filter(p=>p.scoringPlay&&M.side((p.team||{}).id));if(pl.length<10)return'';
  let run=null,sign=0,changes=0,ties=0,mh=0,ma=0;const runs=[],pts=[[0,0]];
  pl.forEach(p=>{const s=M.side(p.team.id),v=+p.scoreValue||0;if(run&&run.s===s){run.n+=v;run.to=p}else{if(run)runs.push(run);run={s,n:v,from:p,to:p}}
    const m=(+p.homeScore)-(+p.awayScore);if(!m)ties++;else{const g=Math.sign(m);if(sign&&g!==sign)changes++;sign=g}mh=Math.max(mh,m);ma=Math.max(ma,-m);pts.push([mcElapsed(M,p)/60,m])});
  if(run)runs.push(run);const top=runs.filter(r=>r.n>=7).sort((a,b)=>b.n-a.n).slice(0,5);
  const at=p=>`${mcPeriodTag(M,p)} ${(p.clock||{}).displayValue||''}`;
  return jmCard(jt('Game flow','Течение игры'),`<div class="kpis mc-kpis">${jmKpi(jt('Lead changes','Смены лидера'),changes)}${jmKpi(jt('Ties','Ничьи по ходу'),ties)}${jmKpi(jt('Biggest home lead','Макс. отрыв хозяев'),mh)}${jmKpi(jt('Biggest away lead','Макс. отрыв гостей'),ma)}</div>
    <div class="faint mc-note">${esc(jt('Score margin: above zero the home side leads.','Разница в счёте: выше нуля ведут хозяева.'))}</div>${jmLine([{name:jt('Margin','Разница'),points:pts}],{height:180,fmtX:v=>Math.round(v)+"'",fmtY:v=>(v>0?'+':'')+Math.round(v)})}
    ${top.length?`<div class="mc-sub plain">${esc(jt('Biggest unanswered runs','Самые крупные рывки без ответа'))}</div>${top.map(r=>`<div class="mc-run"><b class="mono ${r.s}">${r.n}–0</b><span>${esc(r.s==='h'?M.H.name:M.A.name)}</span><span class="faint mono">${esc(at(r.from))} → ${esc(at(r.to))}</span></div>`).join('')}`:''}`,mcDrv())}

/* ---------- shot map: coordinates come from the source ---------- */
function mcShots(M){const out=[];
  if(M.s==='soccer')(M.d.commentary||[]).forEach(c=>{const p=c.play;if(!p||!p.type)return;const t=String(p.type.type);if(!/^(shot|goal|penalty---)/.test(t))return;const s=M.sideName((p.team||{}).displayName);const x=+p.fieldPositionX,y=+p.fieldPositionY;if(!s||!(x>0&&x<=100&&y>=0&&y<=100))return;
    out.push({s,goal:/^goal|scored/.test(t),on:/on-target|saved|woodwork/.test(t),x:s==='h'?x:100-x,y:(s==='h'?y:100-y)*.64,t:((p.clock||{}).displayValue||'')+' '+(p.shortText||p.text||'')})});
  else if(M.s==='hockey'){const pl=(M.d.plays||[]).filter(p=>/^(Shot|Missed|Goal)$/.test((p.type||{}).text)&&p.coordinate&&Math.abs(p.coordinate.x)<=100&&Math.abs(p.coordinate.y)<=43&&M.side((p.team||{}).id));
    const dir={};pl.forEach(p=>{const k=p.team.id+'/'+(p.period||{}).number;dir[k]=(dir[k]||0)+Math.sign(p.coordinate.x)});
    pl.forEach(p=>{const s=M.side(p.team.id),sg=(dir[p.team.id+'/'+(p.period||{}).number]<0?-1:1)*(s==='h'?1:-1),t=p.type.text;out.push({s,goal:t==='Goal',on:t!=='Missed',x:p.coordinate.x*sg,y:p.coordinate.y*sg,t:mcPeriodTag(M,p)+' '+((p.clock||{}).displayValue||'')+' '+(p.text||'')})})}
  else if(M.s==='basketball')(M.d.plays||[]).forEach(p=>{const c=p.coordinate,s=M.side((p.team||{}).id);if(!p.shootingPlay||!c||!s||/free throw/i.test(((p.type||{}).text||'')+' '+(p.text||''))||!(c.x>=0&&c.x<=50&&c.y>=-3&&c.y<=45))return;
    out.push({s,goal:!!p.scoringPlay,on:true,x:c.x+(s==='h'?0:54),y:c.y+3,t:p.text||''})});
  return out}
function mcShotCard(M){if(M.state==='pre')return'';const sh=mcShots(M);if(sh.length<3)return'';
  const dot=(p,r)=>`<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${p.goal&&M.s!=='basketball'?r*1.35:r}" class="mc-shot ${p.s}${p.goal?' goal':p.on?' on':' off'}"><title>${esc(p.t)}</title></circle>`;
  let vb,court,r;
  if(M.s==='soccer'){vb='0 0 100 64';r=1.2;court='<rect x=".5" y=".5" width="99" height="63"/><line x1="50" y1=".5" x2="50" y2="63.5"/><circle cx="50" cy="32" r="8.7"/><rect x=".5" y="13" width="16" height="38"/><rect x="83.5" y="13" width="16" height="38"/><rect x=".5" y="23" width="5.5" height="18"/><rect x="94" y="23" width="5.5" height="18"/>'}
  else if(M.s==='hockey'){vb='-101 -44 202 88';r=1.7;court='<rect x="-100" y="-42.5" width="200" height="85" rx="26"/><line x1="0" y1="-42.5" x2="0" y2="42.5"/><circle cx="0" cy="0" r="15"/><line x1="-25" y1="-42.5" x2="-25" y2="42.5"/><line x1="25" y1="-42.5" x2="25" y2="42.5"/><line x1="-89" y1="-36" x2="-89" y2="36"/><line x1="89" y1="-36" x2="89" y2="36"/><rect x="-89" y="-4" width="4" height="8"/><rect x="85" y="-4" width="4" height="8"/>'}
  else{vb='-1 -1 106 52';r=.8;court=[0,54].map(o=>`<rect x="${o}" y="0" width="50" height="50"/><rect x="${o+17}" y="0" width="16" height="19"/><circle cx="${o+25}" cy="19" r="6"/><circle cx="${o+25}" cy="3.6" r=".8"/><path d="M${o+3} 0 V12 A23.75 23.75 0 0 0 ${o+47} 12 V0"/>`).join('')}
  const stat=s=>{const l=sh.filter(x=>x.s===s),g=l.filter(x=>x.goal).length;return M.s==='basketball'?`${jt('made','попадания')} ${g}/${l.length}`:`${M.s==='hockey'?jt('unblocked attempts','броски без блоков'):jt('attempts','попытки')}: ${l.length}, ${jt('goals','голы')}: ${g}`};
  return jmCard(M.s==='basketball'?jt('Shot chart','Карта бросков'):jt('Shot map','Карта ударов'),
    `<div class="mc-moml"><span class="h">● ${esc(M.H.name)} · ${esc(stat('h'))}</span><span class="a">● ${esc(M.A.name)} · ${esc(stat('a'))}</span></div><svg class="mc-field ${M.s}" viewBox="${vb}" role="img" aria-label="${esc(jt('Shot map','Карта ударов'))}"><g class="mc-court">${court}</g>${sh.sort((a,b)=>a.goal-b.goal).map(p=>dot(p,r)).join('')}</svg>
    ${mcNote(M.s==='basketball'?jt('Filled dot = made, hollow = missed. Free throws excluded. Home court on the left, away on the right.','Закрашенная точка — попадание, пустая — промах. Штрафные не показаны. Слева хозяева, справа гости.'):M.s==='hockey'?jt('Large filled dot = goal, ring = on target, faint = missed. Blocked shots are not plotted (the source gives the block location). Home attacks to the right. Hover a dot for the description.','Крупная точка — гол, кольцо — в створ, бледная — мимо. Заблокированные броски не показаны (источник даёт место блока). Хозяева атакуют вправо. Наведите на точку для описания.'):jt('Large filled dot = goal, ring = on target, faint = off target or blocked. Home attacks to the right. Hover a dot for the description.','Крупная точка — гол, кольцо — в створ, бледная — мимо или блок. Хозяева атакуют вправо. Наведите на точку для описания.'))}`,`<span class="dh-src">${jt('ESPN coordinates','Координаты ESPN')}</span>`)}

/* ---------- votes, man of the match ---------- */
function mcVoteCard(M){if(M.off)return'';const st=mcSt(),v=st.votes[M.k],draw=M.s==='soccer';
  if(!v&&M.state!=='pre')return'';
  const opts=[['h',M.H.name],...(draw?[['d',jt('Draw','Ничья')]]:[]),['a',M.A.name]];const nm=k=>(opts.find(o=>o[0]===k)||[,''])[1];
  let body;
  if(M.state==='pre')body=`<div class="mc-vote">${opts.map(([k,n])=>`<button class="btn${v&&v.v===k?' pri':''}" data-mc="vote" data-k="${esc(M.k)}" data-v="${k}" aria-pressed="${!!v&&v.v===k}">${esc(n)}</button>`).join('')}</div>${mcNote(v?jt('Saved. You can change it until kick-off.','Сохранено. Можно изменить до начала матча.'):jt('Your pick is stored only in this browser.','Ваш выбор хранится только в этом браузере.'))}`;
  else body=`<div>${esc(jt('Your pick: ','Ваш прогноз: '))}<b>${esc(nm(v.v))}</b> ${v.res?(v.res===v.v?`<span class="pos">✓ ${esc(jt('correct','угадали'))}</span>`:`<span class="neg">✕ ${esc(jt('missed','не угадали'))}</span>`):`<span class="faint">${esc(jt('voting closed at kick-off','голосование закрыто с началом матча'))}</span>`}</div>`;
  const all=Object.values(st.votes).filter(x=>x.res),ok=all.filter(x=>x.res===x.v).length;
  return jmCard(jt('Who will win?','Кто победит?'),body,all.length?esc(jt(`your record ${ok}/${all.length}`,`ваш счёт ${ok}/${all.length}`)):'')}
function mcMotmCard(M,R){if(!R.length)return'';const b=R[0],pick=mcSt().potm[M.k];
  return jmCard(M.state==='in'?jt('Best player so far','Лучший игрок на данный момент'):jt('Player of the match','Игрок матча'),
    `<div class="mc-motm">${mcPlayerCell(M.s,M.lg.id,b,b.team+(b.line?' · '+b.line:''))}${mcBadge(b.r)}</div>
    <div class="mc-sub plain">${esc(jt('Your player of the match','Ваш игрок матча'))}${pick?`: ${esc(pick.name)}`:''}</div>
    <div class="mc-potm">${R.slice(0,6).map(p=>`<button class="chip${pick&&pick.name===p.name?' on':''}" data-mc="potm" data-k="${esc(M.k)}" data-n="${esc(p.name)}" aria-pressed="${!!pick&&pick.name===p.name}">${esc(p.short||p.name)} <b class="mono">${p.r.toFixed(1)}</b></button>`).join('')}</div>
    ${mcNote(jt('Highest derived rating (formula on the Ratings tab). Your vote stays in this browser.','Максимальная расчётная оценка (формула на вкладке «Оценки»). Ваш голос остаётся в этом браузере.'))}`,mcDrv())}
function mcInjuries(M){const l=(M.d.injuries||[]).filter(t=>(t.injuries||[]).length);if(!l.length||M.state==='post')return'';
  return jmCard(jt('Injury report','Травмированные'),`<div class="jm-grid2">${l.map(t=>`<div><div class="mc-sub plain">${esc((t.team||{}).displayName||'')}</div>${t.injuries.slice(0,14).map(i=>{const a=i.athlete||{};return `<div class="mc-inj">${mcA(mcPlayerHref(M.s,M.lg.id,a.id),'',esc(a.displayName||''))}<span class="faint">${esc([i.status,(i.details||{}).type].filter(Boolean).join(' · '))}</span></div>`}).join('')}</div>`).join('')}</div>`,dhTag('espn'))}
function mcStandSnippet(M){const gs=mcStandGroups(M.d);const rows=[];gs.forEach(g=>mcSorted(M.s,g.entries).forEach((e,i)=>{const side=M.side(e.id);if(side)rows.push({g,e,i,side})}));
  if(!rows.length||!rows.some(r=>(r.e.stats||[]).length))return'';
  return jmCard(jt('In the standings','Положение в таблице'),mcStandTable(M,[...rows].sort((a,b)=>a.i-b.i).map(r=>({e:r.e,pos:r.i+1}))),`<a href="${lk('center','match',M.s,M.lg.id,M.id,'table')}">${jt('Full table','Вся таблица')} →</a>`)}

/* ---------- tabs ---------- */
function mcSummaryTab(M){const R=mcRatings(M),pre=M.state==='pre';
  const main=[mcMomCard(M),mcTimeline(M),mcFlowCard(M),mcShotCard(M),pre?mcSeasonCompare(M):''].join('');
  const side=[mcVoteCard(M),mcMotmCard(M,R),mcWinCard(M),mcStandSnippet(M),pre?mcLeadersCard(M):''].join('');
  return `<div class="mc-cols"><div>${main}${mcInjuries(M)}${!main&&!side?jmEmpty(jt('The source has not published events or statistics for this match.','Источник не опубликовал события и статистику этого матча.')):''}</div><div>${side}</div></div>`}
function mcLeadersCard(M){const L=(M.d.leaders||[]).filter(t=>(t.leaders||[]).some(c=>(c.leaders||[])[0]));if(!L.length)return'';
  return jmCard(jt('Team leaders (season)','Лидеры команд (сезон)'),L.map(t=>`<div class="mc-sub plain">${esc((t.team||{}).displayName||'')}</div>${(t.leaders||[]).filter(c=>(c.leaders||[])[0]).slice(0,3).map(c=>{const x=c.leaders[0],a=x.athlete||{};return `<div class="mc-motm sm">${mcPlayerCell(M.s,M.lg.id,{id:a.id,name:a.displayName||'',photo:mcHeadshot(M.s,a),team:(t.team||{}).displayName},(c.displayName||'')+(x.summary?' · '+x.summary:''))}<span class="mono faint">${esc(x.mainStat&&x.mainStat.value!=null?x.mainStat.value:x.shortDisplayValue||x.displayValue||'')}</span></div>`}).join('')}`).join(''),dhTag('espn'))}
const MC_STAT={possessionPct:['Possession %','Владение %'],totalShots:['Shots','Удары'],shotsOnTarget:['Shots on target','Удары в створ'],blockedShots:['Blocked shots','Заблокированные удары'],wonCorners:['Corners','Угловые'],offsides:['Offsides','Офсайды'],saves:['Saves','Сейвы'],foulsCommitted:['Fouls','Фолы'],yellowCards:['Yellow cards','Жёлтые карточки'],redCards:['Red cards','Красные карточки'],
  accuratePasses:['Accurate passes','Точные передачи'],totalPasses:['Passes','Передачи'],accurateCrosses:['Accurate crosses','Точные навесы'],totalCrosses:['Crosses','Навесы'],accurateLongBalls:['Accurate long balls','Точные длинные передачи'],totalLongBalls:['Long balls','Длинные передачи'],effectiveTackles:['Tackles won','Удачные отборы'],totalTackles:['Tackles','Отборы'],interceptions:['Interceptions','Перехваты'],effectiveClearance:['Clearances','Выносы'],penaltyKickGoals:['Penalty goals','Голы с пенальти'],penaltyKickShots:['Penalties taken','Пенальти пробито'],
  'fieldGoalsMade-fieldGoalsAttempted':['Field goals','С игры'],fieldGoalPct:['Field goal %','% с игры'],'threePointFieldGoalsMade-threePointFieldGoalsAttempted':['Three-pointers','Трёхочковые'],threePointFieldGoalPct:['Three-point %','% трёхочковых'],'freeThrowsMade-freeThrowsAttempted':['Free throws','Штрафные'],freeThrowPct:['Free throw %','% штрафных'],totalRebounds:['Rebounds','Подборы'],offensiveRebounds:['Offensive rebounds','Подборы в нападении'],defensiveRebounds:['Defensive rebounds','Подборы в защите'],assists:['Assists','Передачи'],steals:['Steals','Перехваты'],blocks:['Blocks','Блок-шоты'],turnovers:['Turnovers','Потери'],fouls:['Fouls','Фолы'],technicalFouls:['Technical fouls','Технические фолы'],flagrantFouls:['Flagrant fouls','Неспортивные фолы'],turnoverPoints:['Points conceded off turnovers','Пропущено после потерь'],fastBreakPoints:['Fast break points','Очки в быстрых отрывах'],pointsInPaint:['Points in the paint','Очки из краски'],largestLead:['Largest lead','Максимальный отрыв'],leadChanges:['Lead changes','Смены лидера'],leadPercentage:['Time in the lead %','Время впереди %'],
  hits:['Hits','Силовые приёмы'],takeaways:['Takeaways','Отборы шайбы'],shotsTotal:['Shots','Броски'],powerPlayGoals:['Power-play goals','Голы в большинстве'],powerPlayOpportunities:['Power plays','Большинство'],powerPlayPct:['Power-play %','Реализация большинства %'],shortHandedGoals:['Short-handed goals','Голы в меньшинстве'],shootoutGoals:['Shootout goals','Буллиты'],faceoffsWon:['Faceoffs won','Выигранные вбрасывания'],faceoffPercent:['Faceoff %','% вбрасываний'],giveaways:['Giveaways','Потери шайбы'],penalties:['Penalties','Удаления'],penaltyMinutes:['Penalty minutes','Штрафное время'],
  totalGoals:['Goals','Голы'],goalAssists:['Assists','Голевые передачи'],goalDifference:['Goal difference','Разница мячей'],goalsConceded:['Goals conceded','Пропущено']};
const MC_LOW=new Set(['foulsCommitted','yellowCards','redCards','offsides','turnovers','fouls','technicalFouls','flagrantFouls','turnoverPoints','giveaways','penalties','penaltyMinutes','goalsConceded']);
const MC_GROUPS=[[['Overview','Основное'],['possessionPct','totalShots','shotsOnTarget','blockedShots','wonCorners','saves','offsides']],[['Passing','Передачи'],['totalPasses','accuratePasses','totalCrosses','accurateCrosses','totalLongBalls','accurateLongBalls']],[['Defending','Оборона'],['totalTackles','effectiveTackles','interceptions','effectiveClearance']],[['Discipline','Дисциплина'],['foulsCommitted','yellowCards','redCards']]];
const mcStatLabel=s=>{const n=MC_STAT[s.name];return n?jt(n[0],n[1]):s.label||s.displayName||s.name};
function mcCmp(label,hd,ad,hn,an,low){const t=Math.abs(hn||0)+Math.abs(an||0),hp=t>0&&hn!=null&&an!=null?Math.abs(hn)/t*100:0,ap=t>0&&hn!=null&&an!=null?Math.abs(an)/t*100:0;
  const diff=hn!=null&&an!=null&&hn!==an,hw=diff&&(hn>an)!==!!low,aw=diff&&!hw;
  return `<div class="mc-cmp"><b class="mono${hw?' on':''}">${esc(hd)}</b><span>${esc(label)}</span><b class="mono r${aw?' on':''}">${esc(ad)}</b><div class="mc-cbar h${hw?' on':''}"><i style="width:${hp.toFixed(1)}%"></i></div><div class="mc-cbar a${aw?' on':''}"><i style="width:${ap.toFixed(1)}%"></i></div></div>`}
function mcTeamStatMaps(M){const ts=((M.d.boxscore||{}).teams)||[];if(ts.length<2)return null;
  const pick=(side,ha)=>ts.find(t=>M.side((t.team||{}).id)===side)||ts.find(t=>t.homeAway===ha);const h=pick('h','home'),a=pick('a','away');if(!h||!a)return null;
  const map=t=>{const m={};(t.statistics||[]).forEach(s=>{if(s.name)m[s.name]=s});return m};return{h:map(h),a:map(a),order:(h.statistics||[]).map(s=>s.name)}}
function mcStatRows(S,names){return names.filter(n=>S.h[n]&&S.a[n]).map(n=>{const x=S.h[n],y=S.a[n];return mcCmp(mcStatLabel(x),x.displayValue,y.displayValue,dhNum(x.displayValue),dhNum(y.displayValue),MC_LOW.has(n))}).join('')}
const mcTeamsLine=M=>`<div class="mc-moml"><span class="h">${dhLogo(M.H.logo,M.H.name,18)} ${esc(M.H.name)}</span><span class="a">${esc(M.A.name)} ${dhLogo(M.A.logo,M.A.name,18)}</span></div>`;
function mcSeasonCompare(M){const S=mcTeamStatMaps(M);if(!S)return'';const rows=mcStatRows(S,uniq(S.order.filter(Boolean)).slice(0,14));if(!rows)return'';
  return jmCard(jt('Season so far','Сезон до этого матча'),mcTeamsLine(M)+rows,dhTag('espn'))}
function mcStatsTab(M){const S=mcTeamStatMaps(M);const none=jmEmpty(M.s==='volleyball'?jt('The source publishes only set scores for NCAA volleyball, no team statistics.','Для волейбола NCAA источник публикует только счёт по партиям, без командной статистики.'):jt('Statistics are not published yet.','Статистика пока не опубликована.'));
  if(!S)return none;if(M.state==='pre')return mcSeasonCompare(M)||none;
  if(M.s==='soccer'){const out=MC_GROUPS.map(([n,keys])=>{const rows=mcStatRows(S,keys);return rows?jmCard(jt(n[0],n[1]),mcTeamsLine(M)+rows):''}).join('');
    const v=(m,k)=>m[k]?dhNum(m[k].displayValue):null;const ratio=(m,a,b)=>v(m,a)!=null&&v(m,b)>0?v(m,a)/v(m,b)*100:null;
    const der=[[jt('Shot accuracy','Точность ударов'),'shotsOnTarget','totalShots'],[jt('Shot conversion (score / shots)','Реализация (голы / удары)'),null,'totalShots'],[jt('Pass accuracy','Точность передач'),'accuratePasses','totalPasses'],[jt('Tackle success','Успешность отборов'),'effectiveTackles','totalTackles']].map(([l,a,b])=>{
      const f=(m,side)=>a?ratio(m,a,b):v(m,b)>0?(+M[side].score||0)/v(m,b)*100:null;const x=f(S.h,'H'),y=f(S.a,'A');return x==null||y==null?'':mcCmp(l,Math.round(x)+'%',Math.round(y)+'%',x,y)}).join('');
    return out?`<div class="jm-grid2">${out}${der?jmCard(jt('Efficiency','Эффективность'),mcTeamsLine(M)+der,mcDrv()):''}</div>`:none}
  const names=uniq(S.order.filter(n=>n&&!/^(totalTurnovers|teamTurnovers|totalTechnicalFouls)$/.test(n)));const rows=mcStatRows(S,names);
  return rows?jmCard(jt('Team statistics','Командная статистика'),mcTeamsLine(M)+rows,dhTag('espn')):none}
/* pitch from the source's official XI; ratings (if any) overlaid */
function mcPitch(s,lid,rosters,R,best){const sides=['home','away'].map(h=>rosters.find(r=>r.homeAway===h));if(sides.some(r=>!r||!(r.roster||[]).some(x=>x.starter)))return'';
  const byId=new Map(R.map(p=>[String(p.id),p]));
  const nodes=sides.map((r,si)=>{const rows=dhLineRows(r);return rows.map((arr,li)=>{const xp=rows.length>1?6+li*(39/(rows.length-1)):10,X=si?100-xp:xp;
    return arr.map((x,i)=>{let y=(i+1)/(arr.length+1)*100;if(si)y=100-y;const a=x.athlete||{},p=byId.get(String(a.id)),m=dhStatMap(x.stats);
      const ic=(+m.totalGoals?'⚽'+(+m.totalGoals>1?+m.totalGoals:''):'')+(+m.yellowCards?'<i class="dh-yc"></i>':'')+(+m.redCards?'<i class="dh-rc"></i>':'')+(x.subbedOut?'<span class="mc-off">▾</span>':'');
      return mcA(mcPlayerHref(s,lid,a.id),'mc-pl'+(si?' away':''),`<span class="mc-plp">${dhPic(mcHeadshot(s,a),a.displayName||'',34,'',{s,c:(r.team||{}).displayName})}${p?mcBadge(p.r):''}${best&&String(best.id)===String(a.id)?'<span class="mc-best">★</span>':''}</span><span class="mc-pln">${esc(x.jersey||'')} ${esc(a.lastName||a.shortName||a.displayName||'')}</span><span class="mc-pli">${ic}</span>`,` style="--x:${X.toFixed(1)};--y:${y.toFixed(1)}" title="${esc(a.displayName||'')}"`)}).join('')}).join('')}).join('');
  const head=r=>`<span>${dhLogo((r.team||{}).logo||(((r.team||{}).logos||[])[0]||{}).href,(r.team||{}).displayName,20)} <b>${esc((r.team||{}).displayName||'')}</b> <em class="mono">${esc(r.formation||'')}</em></span>`;
  return `<div class="card mc-pitchc"><div class="mc-pitchh">${head(sides[0])}${head(sides[1])}</div><div class="mc-pitch">
    <svg class="wide" viewBox="0 0 100 60" preserveAspectRatio="none" aria-hidden="true"><rect x="1" y="1" width="98" height="58"/><line x1="50" y1="1" x2="50" y2="59"/><circle cx="50" cy="30" r="7"/><rect x="1" y="16" width="13" height="28"/><rect x="86" y="16" width="13" height="28"/></svg>
    <svg class="tall" viewBox="0 0 60 100" preserveAspectRatio="none" aria-hidden="true"><rect x="1" y="1" width="58" height="98"/><line x1="1" y1="50" x2="59" y2="50"/><circle cx="30" cy="50" r="7"/><rect x="16" y="1" width="28" height="13"/><rect x="16" y="86" width="28" height="13"/></svg>${nodes}</div></div>`}
function mcPlayerRow(M,p,x){const sub=[p.jersey?'#'+p.jersey:'',p.pos,x||''].filter(Boolean).join(' · ');return `<div class="mc-motm sm">${mcPlayerCell(M.s,M.lg.id,p,sub)}${p.r!=null?mcBadge(p.r):''}</div>`}
function mcSideCards(M,render){return `<div class="jm-grid2">${['h','a'].map(side=>{const t=side==='h'?M.H:M.A;return jmCard(t.name,render(side)||`<div class="faint">${esc(jt('Nothing published','Не опубликовано'))}</div>`)}).join('')}</div>`}
function mcBench(M,rosters,R){return mcSideCards(M,side=>{const r=rosters.find(x=>x.homeAway===(side==='h'?'home':'away'));if(!r)return'';const t=side==='h'?M.H:M.A;
  const bench=(r.roster||[]).filter(x=>!x.starter).sort((a,b)=>!!b.subbedIn-!!a.subbedIn);
  const c=typeof coachOf==='function'?coachOf(cn(t.name)):null;
  return (c&&c.name&&(!c.sport||c.sport===M.s)?`<div class="mc-coach">${esc(jt('Head coach','Главный тренер'))}: <b>${esc(c.name)}</b> <span class="faint">${esc(jt('(embedded dataset)','(встроенные данные)'))}</span></div>`:'')+
    (bench.length?`<div class="mc-sub plain">${esc(jt('Substitutes','Запасные'))}</div>`:'')+bench.map(x=>{const a=x.athlete||{},p=R.find(q=>String(q.id)===String(a.id));
      return mcPlayerRow(M,{id:a.id,name:a.displayName||'',photo:mcHeadshot(M.s,a),team:t.name,jersey:x.jersey,pos:'',r:p?p.r:null},x.subbedIn?'↑ '+(p&&p.subMin!=null?p.subMin+"'":jt('came on','вышел')):'')}).join('')})}
function mcProjected(M){if(!MC.proj[M.k])return `<div class="card pad mc-center"><p>${esc(jt('Official line-ups are usually published about an hour before kick-off.','Официальные составы обычно появляются примерно за час до начала.'))}</p><button class="btn pri" data-mc="proj" data-k="${esc(M.k)}">${jt("Show each team's last starting XI",'Показать последние стартовые составы')}</button></div>`;
  const rs=[],info=[];let wait=false;
  [['home',M.H],['away',M.A]].forEach(([ha,t])=>{if(!DH_ID.test(String(t.id)))return;const s=mcLoad('schedule',{sport:M.s,league:M.lg.id,id:String(t.id)},9e5);if(!s.data){wait=wait||!s.err;return}
    const last=(s.data.events||[]).filter(e=>dhEv(e).state==='post').sort((a,b)=>new Date(b.date)-new Date(a.date))[0];if(!last)return;
    const sm=mcLoad('summary',{sport:M.s,league:M.lg.id,id:String(last.id)},36e5);if(!sm.data){wait=wait||!sm.err;return}
    const r=(sm.data.rosters||[]).find(x=>String((x.team||{}).id)===String(t.id)&&(x.roster||[]).some(y=>y.starter));if(!r)return;
    rs.push(Object.assign({},r,{homeAway:ha,roster:r.roster.map(x=>Object.assign({},x,{stats:[],subbedOut:false,subbedIn:false}))}));info.push(`${t.name}: ${last.shortName||last.name||''}, ${mcDM(last.date)}`)});
  if(rs.length<2)return wait?dhSkel(5):jmEmpty(jt('No recent line-ups are published for one of these teams.','Для одной из команд нет опубликованных недавних составов.'));
  return `<div class="note card pad"><b>${esc(jt('Projected: last match XI','Прогноз: состав прошлого матча'))}</b><div class="faint">${esc(info.join(' · '))}</div></div>${mcPitch(M.s,M.lg.id,rs,[],null)}`}
function mcLineupsTab(M){const R=mcRatings(M);
  if(M.s==='soccer'){const ro=M.d.rosters||[];const pitch=mcPitch(M.s,M.lg.id,ro,R,R[0]);
    if(!pitch)return M.state==='pre'?mcProjected(M):jmEmpty(jt('The source has not published line-ups for this match.','Источник не опубликовал составы этого матча.'));
    return pitch+(R.length?`<p class="faint mc-note">${mcDrv()} ${esc(jt('Badges are derived ratings; ★ marks the best one.','Значки — расчётные оценки; ★ — лучшая.'))}</p>`:'')+mcBench(M,ro,R)}
  if(!R.length)return jmEmpty(M.s==='volleyball'?jt('The source publishes no player data for this volleyball competition.','Для этого волейбольного турнира источник не публикует данные об игроках.'):M.state==='pre'?jt('Line-ups appear once the game starts.','Составы появятся с началом игры.'):jt('No player data published.','Данные об игроках не опубликованы.'));
  return mcSideCards(M,side=>{const l=R.filter(p=>p.side===side);
    const groups=M.s==='basketball'?[[jt('Starters','Старт'),l.filter(p=>p.starter)],[jt('Bench','Скамейка'),l.filter(p=>!p.starter)]]:[[jt('Forwards','Нападающие'),l.filter(p=>/^(C|LW|RW|F|W)$/.test(p.rawPos))],[jt('Defencemen','Защитники'),l.filter(p=>/^D/.test(p.rawPos))],[jt('Goaltenders','Вратари'),l.filter(p=>/^G/.test(p.rawPos))],[jt('Other','Прочие'),l.filter(p=>!/^(C|LW|RW|F|W|D|LD|RD|G)$/.test(p.rawPos))]];
    return groups.filter(g=>g[1].length).map(([n,ps])=>`<div class="mc-sub plain">${esc(n)}</div>${ps.map(p=>mcPlayerRow(M,p,p.line)).join('')}`).join('')})}
function mcRatingsTab(M){const R=mcRatings(M);if(!R.length)return jmEmpty(M.s==='volleyball'?jt('No player statistics are published, so no ratings can be computed.','Статистики игроков нет, поэтому оценки посчитать нельзя.'):jt('Ratings appear once the match has player statistics.','Оценки появятся, когда будет статистика игроков.'));
  const avgS=s=>avg(R.filter(p=>p.side===s),p=>p.r);
  return `<div class="kpis mc-kpis">${jmKpi(M.H.name,avgS('h').toFixed(2),jt('average rating','средняя оценка'))}${jmKpi(M.A.name,avgS('a').toFixed(2),jt('average rating','средняя оценка'))}</div>
    ${mcMotmCard(M,R)}
    <div class="card">${jmTable('mcr'+M.id,[{k:'n',label:jt('Player','Игрок'),get:p=>p.name,html:p=>mcPlayerCell(M.s,M.lg.id,p,[p.team,p.pos].filter(Boolean).join(' · '))},{k:'m',label:jt('Min','Мин'),r:1,hide:1,get:p=>p.mins||0,html:p=>p.mins!=null?esc(Math.round(p.mins))+(M.s==='soccer'?'′':''):'—'},{k:'s',label:jt('Match line','Показатели'),hide:1,html:p=>`<span class="faint">${esc(p.line)}</span>`},{k:'r',label:jt('Rating','Оценка'),r:1,get:p=>p.r,html:p=>mcBadge(p.r)}],R,{sort:'r',rank:true,page:30})}</div>
    ${mcDet('formula'+M.s,jt('How the rating is computed','Как считается оценка'),`<p>${esc(mcFormulaText(M.s))}</p>${M.s==='soccer'?`<p class="faint">${esc(jt('Minutes are estimated from substitution times.','Минуты оценены по времени замен.'))}</p>`:''}`)}`}
function mcPlaysTab(M){const soc=M.s==='soccer';let items=soc?(M.d.commentary||[]).slice().reverse():(M.d.plays||[]).slice().reverse();
  if(!items.length)return jmEmpty(jt('No text feed is published for this match.','Текстовая трансляция этого матча не опубликована.'));
  const key='pl'+M.k,per=MC.per[M.k]||'all';let chips='';
  if(!soc){const ps=uniq(items.map(p=>(p.period||{}).number).filter(Boolean)).sort((a,b)=>a-b);
    chips=`<div class="mc-filters">${[['all',jt('All','Все')],['score',jt('Scoring only','Только взятия')],...ps.map(n=>[String(n),mcPeriodName(M,n-1)])].map(([v,n])=>`<button class="chip${per===v?' on':''}" data-mc="per" data-k="${esc(M.k)}" data-v="${esc(v)}">${esc(n)}</button>`).join('')}</div>`;
    if(per==='score')items=items.filter(p=>p.scoringPlay);else if(per!=='all')items=items.filter(p=>String((p.period||{}).number)===per)}
  const n=MC.more[key]?items.length:60;
  return `${chips}<div class="card mc-feed">${items.slice(0,n).map(p=>soc?`<div class="mc-play${/^goal/.test((((p.play||{}).type)||{}).type||'')?' hot':''}"><span class="mono">${esc((p.time||{}).displayValue||'')}</span><span>${esc(p.text||'')}</span></div>`:`<div class="mc-play${p.scoringPlay?' hot':''}"><span class="mono">${esc(((p.period||{}).number?mcPeriodName(M,p.period.number-1)+' ':'')+((p.clock||{}).displayValue||''))}</span><span>${esc(p.text||'')}</span><b class="mono">${p.homeScore!=null?esc(p.homeScore)+'–'+esc(p.awayScore):''}</b></div>`).join('')}</div>
    ${items.length>n?`<div class="mc-moreb"><button class="btn sm" data-mc="more" data-k="${esc(key)}">${jt('Show all','Показать все')} (${items.length})</button></div>`:''}${mcNote(jt('Text feed by ESPN, in English.','Текст трансляции — ESPN, на английском.'))}`}
const mcWdl=o=>o==='W'||o==='L'||o==='D'?`<span class="mc-wdl ${o}">${jt(o,o==='W'?'В':o==='L'?'П':'Н')}</span>`:'<span class="mc-wdl">–</span>';
function mcResultRow(date,h,a,score,extra,lead,href){return mcA(href||'','mc-hr',`${lead||''}<span class="mono faint">${esc(date)}</span><span class="mc-hrt">${esc(h)} <b class="mono">${esc(score)}</b> ${esc(a)}</span><span class="faint">${esc(extra||'')}</span>`)}
/* lastFiveGames scores are home-first at the source; show them from the card team's side */
const mcOwnScore=(t,e)=>{const id=String((t.team||{}).id),h=e.homeTeamScore,a=e.awayTeamScore;if(h==null||a==null||h===''||a==='')return e.score||'';return String(e.homeTeamId)===id?`${h}–${a}`:String(e.awayTeamId)===id?`${a}–${h}`:e.score||''};
const mcShortDate=t=>{const d=new Date(t);return isNaN(d)?'':d.toLocaleDateString(mcLoc(),{day:'2-digit',month:'2-digit',year:'2-digit'})};
function mcH2hTab(M){let out='';
  (M.d.seasonseries||[]).forEach(s=>{const ev=(s.events||[]).filter(e=>(e.competitors||[]).length>1);if(!ev.length)return;
    out+=jmCard(s.type==='head-to-head'?jt('Head to head','Личные встречи'):s.title||jt('Series','Серия'),ev.map(e=>{const h=e.competitors.find(c=>c.homeAway==='home')||e.competitors[0],a=e.competitors.find(c=>c!==h);const done=((e.statusType||{}).state)==='post'||e.status==='post';
      return mcResultRow(mcShortDate(e.date),(h.team||{}).displayName||(h.team||{}).abbreviation||(M.side((h.team||{}).id)==='h'?M.H.abbr:M.A.abbr),(a.team||{}).displayName||(a.team||{}).abbreviation||(M.side((a.team||{}).id)==='h'?M.H.abbr:M.A.abbr),done?`${h.score}–${a.score}`:'vs','')}).join(''),esc(s.summary||''))});
  if(M.s==='soccer'&&typeof RES!=='undefined'){const h=cn(M.H.name),a=cn(M.A.name);const l=RES.filter(r=>(r.h===h&&r.a===a)||(r.h===a&&r.a===h)).sort((x,y)=>y.t-x.t);
    if(l.length){const wh=l.filter(r=>(r.h===h?r.hs-r.as:r.as-r.hs)>0).length,dr=l.filter(r=>r.hs===r.as).length;
      out+=jmCard(jt('Meetings since 2022','Встречи с 2022 года'),`<div class="kpis mc-kpis">${jmKpi(M.H.abbr||h,wh,jt('wins','побед'))}${jmKpi(jt('Draws','Ничьи'),dr)}${jmKpi(M.A.abbr||a,l.length-wh-dr,jt('wins','побед'))}</div>${l.slice(0,10).map(r=>mcResultRow(mcShortDate(r.t),r.h,r.a,`${r.hs}–${r.as}`,r.short||r.comp)).join('')}`,`${REAL}`)}}
  const lf=(M.d.lastFiveGames||[]).filter(t=>(t.events||[]).length);
  if(lf.length)out+=`<div class="jm-grid2">${lf.map(t=>jmCard((t.team||{}).displayName||'',`<div class="mc-formline">${t.events.slice().sort((a,b)=>new Date(a.gameDate)-new Date(b.gameDate)).map(e=>mcWdl(e.gameResult)).join('')}</div>${t.events.slice().sort((a,b)=>new Date(b.gameDate)-new Date(a.gameDate)).map(e=>mcResultRow(mcShortDate(e.gameDate),(e.atVs==='@'?'@ ':'vs ')+((e.opponent||{}).displayName||''),'',mcOwnScore(t,e),e.leagueAbbreviation||e.competitionName||'',mcWdl(e.gameResult))).join('')}`,jt('last matches','последние матчи'))).join('')}</div>`;
  else out+=mcScheduleForm(M);
  return out||jmEmpty(jt('No history published for these teams.','Истории встреч этих команд нет.'))}
function mcScheduleForm(M){const cards=[M.H,M.A].map((t,i)=>{if(!DH_ID.test(String(t.id)))return'';const e=mcLoad('schedule',{sport:M.s,league:M.lg.id,id:String(t.id)},9e5);if(!e.data)return e.err?jmCard(t.name,mcErr(e)):jmCard(t.name,dhSkel(4));
  const done=(e.data.events||[]).map(x=>mcFromEspn(M.s,M.lg,x)).filter(m=>m.state==='post'&&!m.off&&m.id!==M.id&&m.ts<=M.ts+1).sort((a,b)=>b.ts-a.ts);if(!done.length)return jmCard(t.name,`<div class="faint">${esc(jt('No completed games yet','Завершённых игр ещё нет'))}</div>`);
  const info=m=>{const me=String(m.h.id)===String(t.id)?m.h:m.a,op=me===m.h?m.a:m.h;return{m,me,op,home:me===m.h,res:me.winner?'W':op.winner?'L':'D'}};
  const l=done.slice(0,5).map(info),versus=done.map(info).filter(x=>String(x.op.id)===String((i?M.H:M.A).id));
  const row=x=>mcResultRow(mcShortDate(x.m.ts),(x.home?'vs ':'@ ')+x.op.name,'',`${x.me.score}–${x.op.score}`,'',mcWdl(x.res),x.m.href);
  return jmCard(t.name,`<div class="mc-formline">${l.slice().reverse().map(x=>mcWdl(x.res)).join('')}</div>${l.map(row).join('')}<div class="faint mc-note">${esc(jt('Average score in these games: ','Средний счёт в этих играх: '))}<b class="mono">${avg(l,x=>+x.me.score||0).toFixed(1)}–${avg(l,x=>+x.op.score||0).toFixed(1)}</b> ${mcDrv()}</div>${!i&&versus.length?`<div class="mc-sub plain">${esc(jt('Against this opponent this season','С этим соперником в сезоне'))}</div>${versus.slice(0,6).map(row).join('')}`:''}`,jt('last five','последние пять'))}).join('');
  return cards?`<div class="jm-grid2">${cards}</div>`:''}
const MC_COLS={soccer:[['gamesPlayed','GP','И'],['wins','W','В'],['ties','D','Н'],['losses','L','П'],['pointDifferential','GD','РМ'],['points','Pts','О']],basketball:[['wins','W','В'],['losses','L','П'],['winPercent','PCT','%'],['gamesBehind','GB','Отст.'],['streak','Strk','Серия']],hockey:[['wins','W','В'],['losses','L','П'],['otLosses','OTL','ПОТ'],['points','Pts','О']],volleyball:[['wins','W','В'],['losses','L','П'],['winPercent','PCT','%']]};
function mcSorted(sport,entries){const m=entries.map(e=>({e,m:mcEntryStats(e)}));const v=(x,k)=>{const n=mcNum(x.m,k);return isFinite(n)?n:null};
  m.sort((a,b)=>{const ra=v(a,'rank'),rb=v(b,'rank');if(ra>0&&rb>0&&ra!==rb)return ra-rb;for(const k of sport==='basketball'||sport==='volleyball'?['winPercent','wins']:['points','pointDifferential','wins']){const x=v(a,k),y=v(b,k);if(x!=null&&y!=null&&x!==y)return y-x}return 0});
  return m.map(x=>x.e)}
function mcStandTable(M,rows){const cols=(MC_COLS[M.s]||[]).filter(c=>rows.some(r=>mcEntryStats(r.e)[c[0]]));
  return `<div class="tblw"><table class="ptbl mc-stand"><thead><tr><th>#</th><th>${jt('Team','Команда')}</th>${cols.map(c=>`<th class="r">${esc(jt(c[1],c[2]))}</th>`).join('')}</tr></thead><tbody>${rows.map(r=>{const m=mcEntryStats(r.e),side=M.side(r.e.id);const logo=((r.e.logo||[])[0]||{}).href;
    return `<tr class="${side?'sel':''}"><td class="mono faint">${r.pos}</td><td>${mcA(DH_ID.test(String(r.e.id))?lk('dteam',M.s,M.lg.id,r.e.id):'','mc-tm',`${dhLogo(logo,r.e.team,18)}<span>${esc(r.e.team||'')}</span>`)}</td>${cols.map(c=>`<td class="r mono">${esc(m[c[0]]?m[c[0]].displayValue:'')}</td>`).join('')}</tr>`}).join('')}</tbody></table></div>`}
function mcTableTab(M){const gs=mcStandGroups(M.d).filter(g=>g.entries.some(e=>(e.stats||[]).length));const link=`<a class="btn sm" href="${lk('data',M.s,M.lg.id,'table')}">${jt('Competition page','Страница турнира')} →</a>`;
  if(!gs.length)return `<div class="card empty">${esc(jt('No standings are published with this match.','Вместе с этим матчем таблица не публикуется.'))}<div class="btns mc-center">${link}</div></div>`;
  return gs.map(g=>jmCard(g.name||jt('Standings','Таблица'),mcStandTable(M,mcSorted(M.s,g.entries).map((e,i)=>({e,pos:i+1}))),dhTag('espn'))).join('')+`<div class="btns">${link}</div>`}

/* ---------- header ---------- */
function mcActions(M){const pinned=!!mcSt().pins[M.k];
  return `<div class="mc-acts"><button class="btn sm${pinned?' pri':''}" data-mc="pin" data-k="${esc(M.k)}" aria-pressed="${pinned}">${pinned?'★ '+jt('Pinned','Закреплён'):'☆ '+jt('Pin match','Закрепить')}</button>
    <button class="btn sm" data-mc="share">${jt('Share','Поделиться')}</button><button class="btn sm" data-mc="copy">${jt('Copy link','Копировать ссылку')}</button>
    ${M.s!=='tennis'?`<a class="btn sm" href="${lk('dmatch',M.s,M.lg.id,M.id)}">${jt('Raw match page','Страница матча (Live Data)')} →</a>`:''}</div>`}
const mcCrumb=(M)=>`<div class="crumb"><a href="${lk('center',M.s)}">${jt('Match Center','Матч-центр')}</a> › <a href="${lk('center','leaders',M.s,M.lg.id)}">${esc(M.lg.name)}</a> › ${jt('Match','Матч')}</div>`;
function mcScoreboard(M){const pre=M.state==='pre',live=M.state==='in';const gi=M.d.gameInfo||{},ven=gi.venue||{};
  const team=(t,r)=>`<div class="mc-sbt${r?' r':''}">${mcA(DH_ID.test(String(t.id))?lk('dteam',M.s,M.lg.id,t.id):'','mc-sbl',`${dhLogo(t.logo,t.name,60)}<b>${esc(t.name)}</b>`)}${t.rec?`<span class="faint mono">${esc(t.rec)}</span>`:''}${mcFollowTeamBtn(t.name,M.s,M.lg.id,t.id)}</div>`;
  const n=Math.max(M.H.lines.length,M.A.lines.length);
  const lines=n&&!pre?`<div class="tblw mc-ls" data-mc-x><table class="ptbl"><thead><tr><th></th>${Array.from({length:n},(_,i)=>`<th class="r">${esc(mcPeriodName(M,i))}</th>`).join('')}<th class="r">${jt('T','Итог')}</th></tr></thead><tbody>${[M.H,M.A].map(t=>`<tr><td>${esc(t.abbr||t.name)}</td>${Array.from({length:n},(_,i)=>`<td class="r mono">${esc(t.lines[i]==null?'':t.lines[i])}</td>`).join('')}<td class="r mono"><b>${esc(t.score)}</b></td></tr>`).join('')}</tbody></table></div>`:'';
  const info=[ven.fullName,(ven.address||{}).city,gi.attendance?Number(gi.attendance).toLocaleString(mcLoc())+' '+jt('spectators','зрителей'):'',(gi.officials||[]).length?jt('referee: ','судья: ')+((gi.officials[0]||{}).displayName||(gi.officials[0]||{}).fullName||''):''].filter(Boolean).join(' · ');
  const note=((M.hc.notes||[])[0]||{}).headline||M.hc.altGameNote||'';
  return `<section class="card mc-sb${live?' live':''}"><div class="mc-sbtop">${sportIcon(M.s,16)}<b>${esc(M.lg.name)}</b><span class="faint">${esc(mcFull(M.ts))}</span>${dhTag('espn')}</div>
    ${note?`<div class="mc-sbnote faint">${esc(note)}</div>`:''}
    <div class="mc-sbrow">${team(M.H)}<div class="mc-sbc">${live?'<b class="mc-live">LIVE</b>':''}<div class="mc-sbsc mono">${pre?esc(mcHM(M.ts)):M.off?'—':`${esc(M.H.score)}<em>–</em>${esc(M.A.score)}`}</div><div class="${live?'mc-sbst on':'mc-sbst'}">${esc(pre&&!M.off?mcRel(M.ts):mcDetail(M.detail))}</div></div>${team(M.A,true)}</div>
    ${mcScorers(M)}${lines}${info?`<div class="mc-sbinfo faint">${esc(info)}</div>`:''}${mcActions(M)}</section>`}
function mcMatchBody(s,lg,id,tab){
  const e=mcLoad('summary',{sport:s,league:lg.id,id},x=>mcMatchAge(x.data));
  if(!e.data)return e.err?mcErr(e):dhSkel(8);
  const M=mcModel(s,lg,id,e.data);if(!M)return jmEmpty(jt('The source has no data for this match.','В источнике нет данных об этом матче.'));
  mcSee(M.row);
  const tabs=[['summary',jt('Summary','Обзор')],['stats',jt('Statistics','Статистика')],...(s!=='volleyball'?[['lineups',jt('Line-ups','Составы')],['ratings',jt('Player ratings','Оценки')]]:[]),...((M.d.plays||[]).length||(M.d.commentary||[]).length?[['plays',s==='soccer'?jt('Commentary','Трансляция'):jt('Play-by-play','Протокол')]]:[]),['h2h',jt('H2H & form','Встречи и форма')],['table',jt('Table','Таблица')]];
  const t=tabs.some(x=>x[0]===tab)?tab:'summary';
  const body={summary:mcSummaryTab,stats:mcStatsTab,lineups:mcLineupsTab,ratings:mcRatingsTab,plays:mcPlaysTab,h2h:mcH2hTab,table:mcTableTab}[t];
  return `${mcCrumb(M)}${mcScoreboard(M)}<nav class="tabs jm-tabs mc-tabs" data-mc-x>${tabs.map(([k,n])=>`<a class="${k===t?'on':''}" href="${k==='summary'?lk('center','match',s,lg.id,id):lk('center','match',s,lg.id,id,k)}">${esc(n)}</a>`).join('')}</nav>${e.err?`<div class="mc-status neg">${esc(jt('The last refresh failed; showing the previous data.','Последнее обновление не удалось; показаны предыдущие данные.'))}</div>`:''}${body(M)}
    ${M.state==='in'?mcNote(jt('Live match: refreshes every 30 seconds while this tab is visible.','Матч идёт: обновление каждые 30 секунд, пока вкладка видима.')):''}`}

/* ---------- tennis: the source has no per-match summary, the scoreboard carries the sets ---------- */
function mcTennisBody(lg,id,day){
  const p={sport:'tennis',league:lg.id};if(day)p.dates=day;
  const e=mcLoad('scoreboard',p,x=>mcAge('tennis',x.data,day||mcEt(Date.now())));
  if(!e.data)return e.err?mcErr(e):dhSkel(6);
  const x=dhTennisMatches(e.data).find(y=>String(y.c.id)===id);
  const m=x&&mcFromTennis(lg,x,day||mcEt(Date.now()));
  if(!m)return `<div class="card empty">${esc(jt('This match is not on the scoreboard for that day.','Этого матча нет в расписании на этот день.'))}<div class="btns mc-center"><a class="btn sm" href="${lk('center','tennis')}">${jt('Back to tennis scores','К теннисным матчам')}</a></div></div>`;
  if(!day)m.href=lk('center','match','tennis',lg.id,id);
  mcSee(m);
  const c=x.c,H=m.h,A=m.a,pre=m.state==='pre',live=m.state==='in';
  const M={s:'tennis',lg,id,k:m.k,H,A,state:m.state,off:m.off,hc:{},d:{}};
  const n=Math.max(H.lines.length,A.lines.length);
  const row=t=>`<tr class="${t.winner?'sel':''}"><td>${mcA(mcPlayerHref('tennis',lg.id,t.id),'mc-tm',`${dhFlag(t.logo,'')}<span><b>${esc(t.name)}</b></span>`)}${t.seed?` <sup class="faint">${esc(t.seed)}</sup>`:''}</td>${Array.from({length:n},(_,i)=>`<td class="r mono">${esc(t.lines[i]==null?'':t.lines[i])}${t.ties[i]!=null?`<sup>${esc(t.ties[i])}</sup>`:''}</td>`).join('')}<td class="r mono mc-big">${pre?'':esc(t.score)}</td></tr>`;
  const games=t=>sum(t.lines,v=>+v||0),tb=t=>t.ties.filter((v,i)=>v!=null&&+t.lines[i]===7).length;
  const note=((c.notes||[])[0]||{}).text||'';const v=c.venue||{};
  return `<div class="crumb"><a href="${lk('center','tennis')}">${jt('Match Center','Матч-центр')}</a> › ${esc(lg.name)} › ${jt('Match','Матч')}</div>
    <section class="card mc-sb${live?' live':''}"><div class="mc-sbtop">${sportIcon('tennis',16)}<b>${esc(m.group)}</b><span class="faint">${esc(mcFull(m.ts))}</span>${dhTag('espn')}</div>
      <div class="mc-center">${live?'<b class="mc-live">LIVE</b> ':''}<span class="mc-sbst${live?' on':''}">${esc(pre?mcRel(m.ts):mcDetail(m.detail))}</span></div>
      <div class="tblw" data-mc-x><table class="ptbl mc-tennis"><thead><tr><th>${jt('Player','Игрок')}</th>${Array.from({length:n},(_,i)=>`<th class="r">S${i+1}</th>`).join('')}<th class="r">${jt('Sets','Сеты')}</th></tr></thead><tbody>${row(H)}${row(A)}</tbody></table></div>
      ${note?`<div class="mc-sbinfo">${esc(note)}</div>`:''}<div class="mc-sbinfo faint">${esc([v.fullName,v.court].filter(Boolean).join(' · '))}</div>${mcActions(M)}</section>
    <div class="mc-cols"><div>${!pre&&n?jmCard(jt('Match numbers','Цифры матча'),`<div class="mc-moml"><span class="h">${esc(H.name)}</span><span class="a">${esc(A.name)}</span></div>${mcCmp(jt('Sets won','Выиграно сетов'),H.score,A.score,+H.score,+A.score)}${mcCmp(jt('Games won','Выиграно геймов'),games(H),games(A),games(H),games(A))}${mcCmp(jt('Tie-breaks won','Выиграно тай-брейков'),tb(H),tb(A),tb(H),tb(A))}${games(H)+games(A)?mcCmp(jt('Share of games %','Доля геймов %'),Math.round(games(H)/(games(H)+games(A))*100),Math.round(games(A)/(games(H)+games(A))*100),games(H),games(A)):''}`,mcDrv()):''}
      ${mcNote(jt('ESPN publishes set scores for tennis but no serve statistics, point-by-point feed or head-to-head, so they are not shown.','Для тенниса ESPN публикует счёт по сетам, но не статистику подачи, ход розыгрышей и личные встречи, поэтому их здесь нет.'))}</div><div>${mcVoteCard(M)}</div></div>`}
function mcMatchView(parts){
  const[,s,lid,id,x]=parts;const lg=dhLeague(s,lid);
  if(!lg||lg.src!=='espn'||!DH_ID.test(id||''))return notFound('Match','#center');
  if(s==='tennis')return mcFrame('',()=>mcTennisBody(lg,id,MC_YMD.test(x||'')?x:''));
  return mcFrame('',()=>mcMatchBody(s,lg,id,x||'summary'))}

/* =====================================================================
   Rounds & leaders
   ===================================================================== */
const MC_SLOTS={soccer:[['F',['FWD','Нападение'],3],['M',['Midfield','Полузащита'],3],['D',['Defence','Защита'],4],['G',['Goalkeeper','Вратарь'],1]],basketball:[['C',['Center','Центровой'],1],['F',['Forwards','Форварды'],2],['G',['Guards','Защитники'],2]],hockey:[['F',['Forwards','Нападающие'],3],['D',['Defence','Защитники'],2],['G',['Goaltender','Вратарь'],1]]};
function mcSlot(s,p){const a=String(p.rawPos||'').toUpperCase();
  if(s==='soccer'){if(a==='SUB'||!a)return null;const l=dhPosLine(a);return l===0?'G':l===1?'D':l===5?'F':'M'}
  if(s==='basketball')return/^C|CENTER/.test(a)?'C':/G|GUARD/.test(a)?'G':/F|FORWARD/.test(a)?'F':null;
  return/^G/.test(a)?'G':/^(D|LD|RD)/.test(a)?'D':/^(C|LW|RW|F|W)/.test(a)?'F':null}
function mcPickXi(s,players){const used=new Set();return MC_SLOTS[s].map(([k,n,count])=>({k,n,list:players.filter(p=>!used.has(p)&&mcSlot(s,p)===k).slice(0,count).map(p=>(used.add(p),p))}))}
/* ESPN calendar days grouped into rounds: consecutive days (max four) form a football round, other sports go day by day */
function mcRounds(s,cal){const today=mcEt(Date.now());const days=uniq(cal.filter(d=>d<=today)).sort();if(s!=='soccer')return days.map(d=>[d]).reverse();
  const out=[];days.forEach(d=>{const g=out[out.length-1];if(g&&g.length<4&&mcShift(g[g.length-1],1)===d)g.push(d);else out.push([d])});return out.reverse()}
async function mcBuildRound(s,lid,off,date){
  const key=s+'/'+lid;const prev=MC.totr[key];if(prev&&prev.status==='loading')return;
  const T=MC.totr[key]={status:'loading',done:0,total:0,off:off||0,date:date||''};mcPaint();
  const lg=dhLeague(s,lid);
  const finished=async days=>{const out=[];for(const d of days){const sb=await mcFetch('scoreboard',mcBoardParams(s,lid,d));(sb.events||[]).forEach(e=>{const m=mcFromEspn(s,lg,e);if(m.state==='post'&&!m.off&&DH_ID.test(m.id))out.push(m)})}return out};
  try{
    let days=[],list=[];
    if(date){days=[date];list=await finished(days)}
    else{const base=await mcFetch('scoreboard',{sport:s,league:lid});const cal=(((base.leagues||[])[0]||{}).calendar||[]).filter(x=>typeof x==='string').map(x=>x.slice(0,10).replace(/-/g,''));
      const rounds=mcRounds(s,cal);
      if(rounds.length){let skip=T.off;for(let i=0;i<rounds.length&&i<T.off+5;i++){const l=await finished(rounds[i]);if(!l.length)continue;if(skip-->0)continue;days=rounds[i];list=l;break}}
      else{let skip=T.off,d=mcEt(Date.now());for(let i=0;i<24&&!list.length;i++,d=mcShift(d,-1)){const l=await finished([d]);if(!l.length)continue;const more=s==='soccer'?await finished([mcShift(d,-1)]):[];
        if(skip-->0){if(more.length){d=mcShift(d,-1);i++}continue}days=more.length?[mcShift(d,-1),d]:[d];list=more.concat(l)}}}
    if(!list.length){T.status='empty';mcPaint();return}
    list.sort((a,b)=>b.ts-a.ts);const take=list.slice(0,12);T.total=take.length;const players=[];let used=0;mcPaint();
    await mcPool(take,3,async m=>{try{const d=await mcFetch('summary',{sport:s,league:lid,id:m.id});const M=mcModel(s,lg,m.id,d);if(M){const R=mcRatings(M);if(R.length)used++;
      R.forEach(p=>players.push(Object.assign(p,{matchHref:M.row.href,match:`${M.H.abbr||M.H.name} ${M.H.score}–${M.A.score} ${M.A.abbr||M.A.name}`})))}}catch(e){console.warn('[center]',e.message)}T.done++;mcPaint()});
    players.sort((a,b)=>b.r-a.r||(b.goals||b.pts||0)-(a.goals||a.pts||0));
    Object.assign(T,{status:players.length?'done':'empty',days,players,used,found:list.length});
  }catch(e){T.status='err';T.err={status:e&&e.status}}
  mcPaint()}
function mcRoundCard(s,lg){
  if(!MC_SLOTS[s]||lg.src!=='espn')return jmCard(jt('Team of the round','Сборная тура'),`<div class="faint">${esc(jt('Needs per-player box scores, which the source does not publish for this sport.','Нужна статистика игроков, а для этого вида спорта источник её не публикует.'))}</div>`);
  const key=s+'/'+lg.id,T=MC.totr[key],title=s==='soccer'?jt('Team of the round','Сборная тура'):jt('Team of the day','Сборная дня');
  const btn=(off,label,pri)=>`<button class="btn sm${pri?' pri':''}" data-mc="round" data-s="${s}" data-l="${esc(lg.id)}" data-v="${off}">${esc(label)}</button>`;
  const picker=`<input type="date" data-mc-rdate="${esc(key)}" value="${T&&T.date?mcIso(T.date):''}" aria-label="${esc(jt('Pick a match day','Выбрать игровой день'))}">`;
  let body;
  if(!T)body=`<p class="muted">${esc(jt('Loads the finished matches of the latest round (up to 12), rates every player and picks the best by position. This takes a few requests, so it runs only when you ask.','Загружает завершённые матчи последнего тура (до 12), оценивает каждого игрока и выбирает лучших по позициям. Это несколько запросов, поэтому запускается по кнопке.'))}</p><div class="jm-filters">${btn(0,jt('Build from the latest matches','Собрать по последним матчам'),true)}${picker}</div>`;
  else if(T.status==='loading')body=`<div class="mc-status">${esc(T.total?jt(`Rating players: ${T.done} of ${T.total} matches…`,`Оцениваем игроков: ${T.done} из ${T.total} матчей…`):jt('Looking for finished matches…','Ищем завершённые матчи…'))}</div>${dhSkel(5)}`;
  else if(T.status==='err')body=mcErr(T.err)+`<div class="jm-filters">${btn(T.off,jt('Try again','Ещё раз'),true)}</div>`;
  else if(T.status==='empty')body=`<div class="faint">${esc(jt('No finished matches with player statistics were found.','Завершённых матчей со статистикой игроков не найдено.'))}</div><div class="jm-filters">${btn(0,jt('Latest round','Последний тур'))}${picker}</div>`;
  else{const xi=mcPickXi(s,T.players);const card=p=>mcA(p.matchHref,'mc-xip',`<span class="mc-plp">${dhPic(p.photo,p.name,44,'',{s,c:p.team})}${mcBadge(p.r)}</span><b>${esc(p.short||p.name)}</b><em>${esc(p.match)}</em>`,` title="${esc(p.name+' · '+p.team+' · '+p.line)}"`);
    body=`<div class="mc-status faint">${esc(jt('Match days (source calendar): ','Игровые дни (календарь источника): '))}<b>${esc(T.days.map(d=>mcDM(dhYmdDate(d))).join(', '))}</b> · ${esc(jt(`${T.used} of ${T.found} finished matches rated`,`оценено матчей: ${T.used} из ${T.found}`))}</div>
      <div class="mc-xi ${s}">${xi.map(g=>`<div class="mc-xir" aria-label="${esc(jt(g.n[0],g.n[1]))}">${g.list.map(card).join('')}</div>`).join('')}</div>
      <div class="jm-filters">${T.date?'':btn(T.off+1,'‹ '+jt('Earlier round','Предыдущий тур'))}${T.off||T.date?btn(0,jt('Latest round','Последний тур')):''}${picker}</div>
      <div class="mc-sub plain">${esc(jt('Best performers','Лучшие игроки'))}</div>${T.players.slice(0,15).map((p,i)=>`<div class="mc-motm sm"><span class="mono faint">${i+1}</span>${mcPlayerCell(s,lg.id,p,p.match+' · '+p.line)}${mcBadge(p.r)}</div>`).join('')}
      ${mcDet('formula'+s,jt('How the rating is computed','Как считается оценка'),`<p>${esc(mcFormulaText(s))}</p>`)}`}
  return jmCard(title,body,mcDrv())}
function mcLeaderTable(id,rows,valueLabel,s,lid){return jmTable(id,[{k:'p',label:jt('Player','Игрок'),get:r=>r.name,html:r=>mcPlayerCell(s,lid,r,r.team)},{k:'g',label:jt('GP','И'),r:1,hide:1,get:r=>r.gp,html:r=>esc(r.gp||'')},{k:'v',label:valueLabel,r:1,get:r=>r.v,html:r=>`<b>${esc(r.disp)}</b>`}],rows,{sort:'v',rank:true,page:10})}
function mcSeasonLeaders(s,lg){
  if(lg.src!=='espn'||s==='volleyball')return jmCard(jt('Season leaders','Лидеры сезона'),`<div class="faint">${esc(jt('The source publishes no season leaders for this competition.','Источник не публикует лидеров сезона для этого турнира.'))}</div>`);
  if(s==='tennis'){const e=mcLoad('rankings',{sport:s,league:lg.id},36e5);if(!e.data)return e.err?mcErr(e):dhSkel(6);const r=(e.data.rankings||[])[0];if(!r||!r.ranks)return jmEmpty(jt('Rankings unavailable','Рейтинг недоступен'));
    return jmCard(jt('Ranking','Рейтинг'),`${r.ranks.slice(0,25).map(x=>{const a=x.athlete||{};return `<div class="mc-motm sm"><span class="mono faint">${esc(x.current)}</span>${mcPlayerCell(s,lg.id,{id:a.id,name:a.displayName||'',photo:(a.headshot&&a.headshot.href)||'',team:''},(a.flag&&a.flag.alt)||'')}<b class="mono">${esc(x.points!=null?Number(x.points).toLocaleString(mcLoc()):'')}</b></div>`}).join('')}`,dhTag('espn'))}
  if(s==='soccer'){const e=mcLoad('leaders',{sport:s,league:lg.id},18e5);if(!e.data)return e.err?mcErr(e):dhSkel(8);
    const blocks=[['goalsLeaders',jt('Top scorers','Бомбардиры'),jt('Goals','Голы')],['assistsLeaders',jt('Top assists','Ассистенты'),jt('Assists','Пасы')]].map(([n,title,v])=>{const c=(Array.isArray(e.data.stats)?e.data.stats:[]).find(x=>x.name===n);if(!c||!(c.leaders||[]).length)return'';
      const rows=c.leaders.map(l=>{const a=l.athlete||{},st=dhStatMap(a.statistics);return{id:a.id,name:a.displayName||'',team:(a.team||{}).displayName||'',photo:mcHeadshot(s,a),gp:+st.appearances||0,v:+l.value||0,disp:String(l.value)}});
      return jmCard(title,mcLeaderTable('mcl'+n+lg.id,rows,v,s,lg.id),dhTag('espn'))}).join('');
    return blocks?`<div class="jm-grid2">${blocks}</div>`:jmEmpty(jt('No season leaders published yet.','Лидеры сезона ещё не опубликованы.'))}
  const cats=s==='basketball'?[['offensive','avgPoints',jt('Points per game','Очки за игру')],['general','avgRebounds',jt('Rebounds per game','Подборы за игру')],['offensive','avgAssists',jt('Assists per game','Передачи за игру')]]:[['offensive','points',jt('Points','Очки (гол+пас)')],['offensive','goals',jt('Goals','Голы')],['offensive','assists',jt('Assists','Передачи')]];
  return `<div class="jm-grid2">${cats.map(([cat,stat,title])=>{const e=mcLoad('athletestats',{sport:s,league:lg.id,limit:'20',sort:`${cat}.${stat}:desc`},18e5);if(!e.data)return jmCard(title,e.err?mcErr(e):dhSkel(5));
    const defs=e.data.categories||[];const val=(a,c,n)=>{const d=defs.find(x=>x.name===c),i=d?(d.names||[]).indexOf(n):-1,own=(a.categories||[]).find(x=>x.name===c);return i>=0&&own?{v:+(own.values||[])[i],disp:(own.totals||[])[i]}:null};
    const rows=(e.data.athletes||[]).map(a=>{const p=a.athlete||{},v=val(a,cat,stat),gp=val(a,'general','gamesPlayed')||val(a,'general','games');return v&&isFinite(v.v)?{id:p.id,name:p.displayName||'',team:p.teamName||p.teamShortName||'',photo:(p.headshot||{}).href||'',gp:gp?gp.v:0,v:v.v,disp:v.disp}:null}).filter(Boolean);
    return jmCard(title,rows.length?mcLeaderTable('mcl'+stat+lg.id,rows,jt('Value','Значение'),s,lg.id):`<div class="faint">${esc(jt('No data yet','Данных пока нет'))}</div>`,dhTag('espn'))}).join('')}</div>`}
const MC_FLAG={soccer:'eng.1',basketball:'nba',hockey:'nhl',tennis:'atp',volleyball:'womens-college-volleyball'};
function mcLeadersView(parts){const st=mcSt(),s=DH_SPORT_ORDER.includes(parts[1])?parts[1]:st.sport;const lg=dhLeague(s,parts[2])||dhLeague(s,MC_FLAG[s])||dhLeagues(s)[0];
  const head=`${mcHead(jt('Rounds & leaders','Туры и лидеры'),lg.name)}${mcNav('leaders',s)}${mcSports(s,x=>lk('center','leaders',x))}
    <div class="mc-comps chips" data-mc-x>${dhLeagues(s).filter(l=>l.src==='espn').map(l=>`<a class="chip${l.id===lg.id?' on':''}" href="${lk('center','leaders',s,l.id)}">${esc(l.name)}</a>`).join('')}</div>`;
  return mcFrame(head,()=>s==='tennis'?mcSeasonLeaders(s,lg):mcRoundCard(s,lg)+mcSeasonLeaders(s,lg))}

/* =====================================================================
   My calendar: followed teams, pinned matches, picks
   ===================================================================== */
function mcTeamList(s,lg,data){return((((data.sports||[])[0]||{}).leagues||[])[0]||{}).teams||[]}
const mcTeamsParams=(s,l)=>{const p={sport:s,league:l};if(/college/.test(l))p.limit='400';return p};
function mcResolve(names){const st=mcSt();const todo=names.filter(n=>!st.tm[n]);if(!todo.length)return{pending:false,unresolved:[]};
  const lgs=[];['soccer','basketball','hockey','volleyball'].forEach(s=>mcSel(s).forEach(l=>{if(dhLeague(s,l).src==='espn')lgs.push([s,l])}));lgs.sort((a,b)=>/^uefa/.test(a[1])-/^uefa/.test(b[1]));
  let pending=false;const lists=lgs.map(([s,l])=>{const e=mcLoad('teams',mcTeamsParams(s,l),864e5);if(!e.data){if(!e.err)pending=true;return null}return{s,l,t:mcTeamList(s,l,e.data)}}).filter(Boolean);
  if(pending)return{pending,unresolved:[]};
  const un=[];let changed=false;todo.forEach(n=>{let best=null;lists.forEach(L=>L.t.forEach(({team:t})=>{if(!t)return;const sc=llSim(n,t.displayName);if(sc>=.66&&(!best||sc>best.sc))best={sc,s:L.s,l:L.l,id:String(t.id)}}));
    if(best){st.tm[n]={s:best.s,l:best.l,id:best.id};changed=true}else un.push(n)});
  if(changed)mcSave();return{pending:false,unresolved:un}}
function mcUpcoming(){const st=mcSt(),names=jmFollows('team').slice(0,15);const r=mcResolve(names);const map=new Map();let pending=r.pending;
  names.forEach(n=>{const t=st.tm[n];if(!t||!DH_ID.test(t.id))return;const lg=dhLeague(t.s,t.l);if(!lg||lg.src!=='espn')return;
    const add=ev=>{const m=mcFromEspn(t.s,lg,ev);if(m.ts>Date.now()-4*36e5&&m.state!=='post')map.set(m.k,m)};
    const a=mcLoad('team',{sport:t.s,league:t.l,id:t.id},9e5);if(a.data)((a.data.team||{}).nextEvent||[]).forEach(add);else if(!a.err)pending=true;
    if(t.s!=='soccer'){const b=mcLoad('schedule',{sport:t.s,league:t.l,id:t.id},9e5);if(b.data)(b.data.events||[]).filter(e=>dhEv(e).state!=='post'&&+new Date(e.date)>Date.now()-4*36e5).slice(0,6).forEach(add);else if(!b.err)pending=true}});
  const list=[...map.values()].sort((a,b)=>a.ts-b.ts);list.forEach(mcSee);return{list,pending,unresolved:r.unresolved,names}}
const mcFromPin=(k,p)=>({k,s:p.s,l:p.l,id:p.id,ts:p.ts,state:p.state,detail:p.detail,h:{name:p.h,logo:p.hl,score:p.hs,lines:[]},a:{name:p.a,logo:p.al,score:p.as,lines:[]},href:p.href,off:MC_OFF.test(p.detail||'')});
function mcCalendar(){const st=mcSt(),u=mcUpcoming();let out='';
  const follow=u.names.length?`<div class="chips">${jmFollows('team').map(n=>`<button class="chip on" data-mc="unfollow" data-n="${esc(n)}" title="${esc(jt('Unfollow','Отписаться'))}">${esc(n)} ✕</button>`).join('')}</div>`:`<div class="faint">${esc(jt('You do not follow any team yet. Add one below or use the Follow button on a match.','Вы ещё не подписаны ни на одну команду. Добавьте ниже или нажмите «Подписаться» на странице матча.'))}</div>`;
  const a=MC.add,lg=dhLeague(a.s,a.l),e=lg?mcLoad('teams',mcTeamsParams(a.s,a.l),864e5):null;const teams=e&&e.data?mcTeamList(a.s,a.l,e.data).map(x=>x.team).filter(Boolean).sort((x,y)=>String(x.displayName).localeCompare(y.displayName)):[];
  const opt=(v,n,cur)=>`<option value="${esc(v)}"${v===cur?' selected':''}>${esc(n)}</option>`;
  out+=jmCard(jt('Followed teams','Команды в подписках'),`${follow}<div class="jm-filters"><select data-mc-add="s" aria-label="${esc(jt('Sport','Вид спорта'))}">${['soccer','basketball','hockey','volleyball'].map(s=>opt(s,mcSportName(s),a.s)).join('')}</select>
    <select data-mc-add="l" aria-label="${esc(jt('Competition','Турнир'))}">${dhLeagues(a.s).filter(l=>l.src==='espn').map(l=>opt(l.id,l.name,a.l)).join('')}</select>
    <select data-mc-add="t" aria-label="${esc(jt('Team','Команда'))}">${opt('',teams.length?jt('Choose a team…','Выберите команду…'):e&&e.err?jt('Teams unavailable','Команды недоступны'):jt('Loading…','Загрузка…'),a.t)}${teams.map(t=>opt(String(t.id),t.displayName,a.t)).join('')}</select>
    <button class="btn sm pri" data-mc="addfollow">${jt('Follow','Подписаться')}</button></div>
    ${u.unresolved.length?`<p class="faint mc-note">${esc(jt('Not found in the competitions the board loads: ','Не найдены в загружаемых турнирах: '))}${esc(u.unresolved.join(', '))}</p>`:''}${jmFollows('team').length>15?`<p class="faint mc-note">${esc(jt('The calendar shows the first 15 followed teams.','В календаре показаны первые 15 команд из подписок.'))}</p>`:''}`);
  const days={};u.list.forEach(m=>{const d=dhYmd(m.ts);(days[d]=days[d]||[]).push(m)});
  out+=`<div class="mc-h2"><h2>${jt('Next matches','Ближайшие матчи')}</h2>${u.list.length||Object.keys(st.pins).length?`<button class="btn sm" data-mc="ics">${jt('Export to calendar (.ics)','Экспорт в календарь (.ics)')}</button>`:''}</div>`;
  if(u.pending)out+=dhSkel(4);
  out+=Object.keys(days).sort().map(d=>`<section class="card mc-lg"><div class="mc-lgh"><span class="mc-lgn"><b>${esc(mcDayLabel(d))}</b><span class="faint">${esc(mcRel(days[d][0].ts))}</span></span></div>${days[d].map(m=>`<div class="mc-sub">${esc(mcSportName(m.s))} · ${esc((dhLeague(m.s,m.l)||{}).name||'')}</div>${mcRow(m,d)}`).join('')}</section>`).join('');
  if(!u.pending&&!u.list.length&&u.names.length)out+=jmEmpty(jt('The source lists no upcoming matches for these teams.','Источник не показывает ближайших матчей этих команд.'));
  if(u.names.some(n=>(st.tm[n]||{}).s==='soccer'))out+=mcNote(jt('For football clubs the source gives only the next match in the resolved league.','Для футбольных клубов источник отдаёт только ближайший матч в найденном турнире.'));
  const pins=Object.entries(st.pins).sort((x,y)=>y[1].ts-x[1].ts);pins.forEach(([k,p])=>{if(!MC.idx[k])MC.idx[k]=mcFromPin(k,p)});
  if(pins.length)out+=`<div class="mc-h2"><h2>${jt('Pinned matches','Закреплённые матчи')}</h2></div><section class="card mc-lg">${pins.slice(0,30).map(([k,p])=>mcRow(mcFromPin(k,p),mcToday())).join('')}</section>${mcNote(jt('Scores here are from the last time the match was loaded; open it to refresh.','Счёт здесь — на момент последней загрузки матча; откройте его, чтобы обновить.'))}`;
  const votes=Object.entries(st.votes).sort((x,y)=>y[1].ts-x[1].ts),done=votes.filter(v=>v[1].res),ok=done.filter(v=>v[1].res===v[1].v).length,open=votes.filter(([,v])=>!v.res&&v.ts<Date.now()-2*36e5);
  if(votes.length)out+=`<div class="mc-h2"><h2>${jt('My picks','Мои прогнозы')}</h2>${open.length?`<button class="btn sm" data-mc="check">${jt('Check results','Проверить результаты')} (${open.length})</button>`:''}</div>
    <div class="kpis mc-kpis">${jmKpi(jt('Picks','Прогнозов'),votes.length)}${jmKpi(jt('Settled','Рассчитано'),done.length)}${jmKpi(jt('Correct','Угадано'),ok)}${jmKpi(jt('Accuracy','Точность'),done.length?Math.round(ok/done.length*100)+'%':'—')}</div>
    <div class="card">${votes.slice(0,30).map(([,v])=>mcResultRow(mcShortDate(v.ts),v.h,v.a,v.score||'vs',(v.v==='h'?v.h:v.v==='a'?v.a:jt('Draw','Ничья'))+(v.res?(v.res===v.v?' ✓':' ✕'):' …'),'',v.href)).join('')}</div>`;
  return out}
function mcCalendarView(){return mcFrame(`${mcHead(jt('My calendar','Мой календарь'),jt('Followed teams, pinned matches and your picks','Подписки, закреплённые матчи и ваши прогнозы'))}${mcNav('calendar',mcSt().sport)}`,mcCalendar)}
function mcLeaguesView(parts){const st=mcSt(),s=DH_SPORT_ORDER.includes(parts[1])?parts[1]:st.sport;
  const head=`${mcHead(jt('Competitions on the board','Турниры на табло'),jt('Fewer competitions load faster and stay within the source limits','Чем меньше турниров, тем быстрее загрузка и меньше нагрузка на источник'))}${mcNav('leagues',s)}${mcSports(s,x=>lk('center','leagues',x))}`;
  return mcFrame(head,()=>{const sel=mcSel(s);return jmCard(mcSportName(s),`<div class="mc-lglist">${dhLeagues(s).map(l=>{const on=sel.includes(l.id),fav=st.favL.includes(s+'/'+l.id);
    return `<div class="mc-lgopt"><button class="mc-star${fav?' on':''}" data-mc="favl" data-k="${esc(s+'/'+l.id)}" aria-pressed="${fav}" aria-label="${esc(jt('Favourite','Избранное'))}">${fav?'★':'☆'}</button><button class="chip${on?' on':''}" data-mc="lsel" data-s="${s}" data-l="${esc(l.id)}" aria-pressed="${on}">${on?'✓ ':''}${esc(l.name)}</button><span class="faint">${esc(l.country)}${l.src==='tsdb'?' · TheSportsDB':''}</span></div>`}).join('')}</div>
    <div class="jm-filters"><button class="btn sm" data-mc="lreset" data-s="${s}">${jt('Reset to default','Сбросить по умолчанию')}</button><a class="btn sm pri" href="${lk('center',s)}">${jt('Back to scores','К матчам')}</a></div>`,esc(jt(`${sel.length} of max ${MC_MAXSEL} selected · ★ moves a competition to the top`,`выбрано ${sel.length}, максимум ${MC_MAXSEL} · ★ поднимает турнир наверх`)))})}

/* ---------------- router entry ---------------- */
function mcView(p){const parts=jmParts(p),st=mcSt();
  if(parts[0]==='match')return mcMatchView(parts);
  if(parts[0]==='leaders')return mcLeadersView(parts);
  if(parts[0]==='calendar')return mcCalendarView();
  if(parts[0]==='leagues')return mcLeaguesView(parts);
  const sport=DH_SPORT_ORDER.includes(parts[0])?parts[0]:DH_SPORT_ORDER.includes(st.sport)?st.sport:'soccer';
  if(sport!==st.sport){st.sport=sport;mcSave()}
  return mcBoardView(sport,MC_YMD.test(parts[1]||'')?parts[1]:'')}
jmPage('center',{title:['Match Center','Матч-центр'],nav:'main',order:5,icon:'M4 5h16v11H4zM8 20h8M12 16v4M10 8l5 2.5-5 2.5z',view:mcView});

/* link from the Live Data match page to the full match view, with the match alert button of 26-notify */
const mcSumState=d=>((((((d||{}).header||{}).competitions||[])[0]||{}).status||{}).type||{}).state;
function mcAlertBtn(s,l,id){if(typeof ntPinBtn!=='function'||!ntCanPin(s,l,id))return'';const p={sport:s,league:l,id};
  const over=d=>mcSumState(d)==='post'&&!ntIsPinned(s,l,id);const d=dhPeek('summary',p);if(d)return over(d)?'':ntPinBtn(s,l,id);
  dhGet('summary',p).then(x=>{if(over(x))document.querySelectorAll('.mc-xlink [data-nt="pin"]').forEach(b=>b.remove())}).catch(()=>{});return ntPinBtn(s,l,id)}
const _mcDMatch=vDMatch;
vDMatch=function(p){const[s,l,id]=dhParts(p);const lg=dhLeague(s,l);const html=_mcDMatch(p);
  if(!lg||lg.src!=='espn'||s==='tennis'||!DH_ID.test(id||''))return html;
  return `<div class="mc-xlink card"><span>${esc(jt('Ratings, momentum, shot map, head-to-head and more for this match','Оценки игроков, давление, карта ударов, личные встречи и другое по этому матчу'))}</span>${mcAlertBtn(s,lg.id,id)}<a class="btn sm pri" href="${lk('center','match',s,lg.id,id)}">${jt('Open in Match Center','Открыть в матч-центре')} →</a></div>${html}`};

/* ---------------- events ---------------- */
const mcUrl=()=>String(location.href).split('#')[0]+location.hash;
function mcCopy(){const u=mcUrl();const fail=()=>toast(u);try{navigator.clipboard.writeText(u).then(()=>toast(jt('Link copied','Ссылка скопирована')),fail)}catch(e){fail()}}
function mcIcsText(items){const f=t=>new Date(t).toISOString().replace(/[-:]/g,'').replace(/\.\d{3}/,''),q=s=>String(s||'').replace(/[\\;,]/g,'\\$&').replace(/[\r\n]+/g,' ');
  return['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Jogametrics//Match Center//EN',...items.flatMap(m=>['BEGIN:VEVENT','UID:'+m.k.replace(/\//g,'-')+'@jogametrics','DTSTAMP:'+f(Date.now()),'DTSTART:'+f(m.ts),'DTEND:'+f(m.ts+2*36e5),'SUMMARY:'+q(m.h.name+' – '+m.a.name),'DESCRIPTION:'+q((dhLeague(m.s,m.l)||{}).name),'END:VEVENT']),'END:VCALENDAR'].map(ntIcsFold).join('\r\n')+'\r\n'}
function mcExport(){const map=new Map();mcUpcoming().list.forEach(m=>map.set(m.k,m));Object.entries(mcSt().pins).forEach(([k,p])=>{if(p.ts>Date.now()-4*36e5&&!map.has(k))map.set(k,mcFromPin(k,p))});
  const items=[...map.values()].filter(m=>isFinite(m.ts));if(!items.length){toast(jt('No upcoming matches to export','Нет предстоящих матчей для экспорта'));return}
  const a=document.createElement('a'),u=URL.createObjectURL(new Blob([mcIcsText(items)],{type:'text/calendar;charset=utf-8'}));a.href=u;a.download='jogametrics-matches.ics';document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),4000)}
async function mcCheckVotes(){const open=Object.entries(mcSt().votes).filter(([,v])=>!v.res&&v.ts<Date.now()-2*36e5).slice(0,8);
  for(const[k,v]of open){try{if(v.s==='tennis')continue;const[s,l,id]=k.split('/');const lg=dhLeague(s,l);if(!lg||!DH_ID.test(id))continue;const M=mcModel(s,lg,id,await mcFetch('summary',{sport:s,league:l,id}));if(M)mcSee(M.row)}catch(e){console.warn('[center]',e.message)}}
  mcPaint();toast(jt('Results checked','Результаты проверены'))}
const mcToggle=(arr,v)=>{const i=arr.indexOf(v);if(i>=0)arr.splice(i,1);else arr.push(v)};
document.addEventListener('click',e=>{
  const b=e.target.closest&&e.target.closest('[data-mc]');if(!b)return;e.preventDefault();
  const a=b.dataset.mc,k=b.dataset.k,v=b.dataset.v,st=mcSt();
  if(a==='filter')MC.filter=v;
  else if(a==='pin'){if(st.pins[k]){mcNtPin(st.pins[k],false);delete st.pins[k]}else{const m=MC.idx[k];if(!m)return;st.pins[k]=mcPinData(m);mcNtPin(st.pins[k],true);const keys=Object.keys(st.pins);if(keys.length>60)delete st.pins[keys[0]];toast(jt('Match pinned','Матч закреплён'))}mcSave()}
  else if(a==='col'){if(st.col[k])delete st.col[k];else st.col[k]=1;mcSave()}
  else if(a==='favl'){mcToggle(st.favL,k);mcSave()}
  else if(a==='more')MC.more[k]=true;
  else if(a==='retry'){MC.c.forEach((x,key)=>{if(x.err)MC.c.delete(key)})}
  else if(a==='alerts'){st.alerts=!st.alerts;mcSave();render();return}
  else if(a==='follow'){const n=b.dataset.n,old=mcFollowName(n);const on=jmFollow('team',old||n);if(on){st.tm[n]={s:b.dataset.s,l:b.dataset.l,id:b.dataset.id}}else delete st.tm[old||n];mcSave();mcNtSync(on?n:'',b.dataset.s,b.dataset.l,b.dataset.id);toast(on?jt('Subscribed to ','Подписка: ')+n:jt('Unsubscribed','Подписка отменена'))}
  else if(a==='unfollow'){const n=b.dataset.n;if(jmIsFollowed('team',n))jmFollow('team',n);delete st.tm[n];mcSave();mcNtSync('')}
  else if(a==='addfollow'){const x=MC.add;const e2=x.t&&mcLoad('teams',mcTeamsParams(x.s,x.l),864e5);const t=e2&&e2.data&&mcTeamList(x.s,x.l,e2.data).map(y=>y.team).find(y=>y&&String(y.id)===x.t);
    if(!t){toast(jt('Choose a team first','Сначала выберите команду'));return}if(!mcFollowed(t.displayName))jmFollow('team',t.displayName);const fn=mcFollowName(t.displayName);st.tm[fn]={s:x.s,l:x.l,id:x.t};x.t='';mcSave();mcNtSync(fn,x.s,x.l,String(t.id))}
  else if(a==='vote'){const m=MC.idx[k];if(!m||m.state!=='pre')return;st.votes[k]={v,s:m.s,h:m.h.name,a:m.a.name,ts:m.ts,href:m.href};const keys=Object.keys(st.votes);if(keys.length>200)delete st.votes[keys[0]];mcSave()}
  else if(a==='potm'){const n=b.dataset.n;if(st.potm[k]&&st.potm[k].name===n)delete st.potm[k];else st.potm[k]={name:n};const keys=Object.keys(st.potm);if(keys.length>200)delete st.potm[keys[0]];mcSave()}
  else if(a==='share'){if(navigator.share)navigator.share({title:'Jogametrics',url:mcUrl()}).catch(()=>{});else mcCopy();return}
  else if(a==='copy'){mcCopy();return}
  else if(a==='lsel'){const s=b.dataset.s,l=b.dataset.l,sel=mcSel(s).slice();if(!sel.includes(l)&&sel.length>=MC_MAXSEL){toast(jt('Maximum reached: remove one first','Достигнут максимум: сначала уберите один'));return}
    mcToggle(sel,l);if(!sel.length){toast(jt('Keep at least one competition','Нужен хотя бы один турнир'));return}st.sel[s]=dhLeagues(s).map(x=>x.id).filter(x=>sel.includes(x));mcSave()}
  else if(a==='lreset'){delete st.sel[b.dataset.s];mcSave()}
  else if(a==='per')MC.per[k]=v;
  else if(a==='proj')MC.proj[k]=true;
  else if(a==='round'){mcBuildRound(b.dataset.s,b.dataset.l,+v||0);return}
  else if(a==='ics'){mcExport();return}
  else if(a==='check'){mcCheckVotes();return}
  mcPaint()});
document.addEventListener('input',e=>{const t=e.target;if(t&&t.dataset&&t.dataset.mcQ!==undefined){MC.q=String(t.value||'').slice(0,40);mcPaint()}});
document.addEventListener('change',e=>{const t=e.target;if(!t||!t.dataset)return;const d=t.dataset,ymd=String(t.value||'').replace(/-/g,'');
  if(d.mcDate!==undefined){if(MC_YMD.test(ymd))location.hash=ymd===mcToday()?lk('center',d.mcDate):lk('center',d.mcDate,ymd)}
  else if(d.mcRdate!==undefined){const[s,l]=d.mcRdate.split('/');if(MC_YMD.test(ymd)&&dhLeague(s,l))mcBuildRound(s,l,0,ymd)}
  else if(d.mcAdd!==undefined){const x=MC.add;if(d.mcAdd==='s'){x.s=t.value;x.l=(mcSel(x.s).find(i=>dhLeague(x.s,i).src==='espn'))||dhLeagues(x.s).find(i=>i.src==='espn').id;x.t=''}else if(d.mcAdd==='l'){x.l=t.value;x.t=''}else x.t=t.value;mcPaint()}});
document.addEventListener('toggle',e=>{const t=e.target;if(t&&t.dataset&&t.dataset.mcDet)MC.open[t.dataset.mcDet]=t.open},true);
/* auto-refresh: repainting asks the loaders again, and they only refetch what has gone stale */
function mcTick(){if(document.hidden||!mcOnRoute())return;const el=document.activeElement;if(el&&el.tagName==='SELECT'&&el.dataset&&el.dataset.mcAdd)return;mcPaint()}
setInterval(mcTick,10000);
document.addEventListener('visibilitychange',mcTick);
