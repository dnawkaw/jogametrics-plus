/* =====================================================================
   News wall: #wall · #wall/:filter · #wall/post/:key · #wall/tag/:tag · #wall/user/:id
   One feed of live ESPN headlines and results, the embedded records (NEWS)
   and members' posts.
   - guests and under-18 accounts: posts, comments and reactions stay in this browser
   - signed-in adults: posts go to the shared wall on the server (lib/wall.mjs)
   - reactions and comments on news items always stay in this browser
   Item keys: n.<news id> · e.<sport>.<league>.<article> · r.<sport>.<league>.<event>
              l_<local post> · w_<shared post>
   ===================================================================== */
const WL_PAGE=15;
const WL={n:WL_PAGE,path:null,visit:false,since:0,q:'',open:{},pick:{},menu:{},cdraft:{},reply:{},cedit:null,edit:{},hiddenNow:{},
  srv:{owner:'',posts:{},authors:{},feeds:{},comments:{},single:{},gone:{},asked:{}},
  live:{items:new Map(),loading:false,at:0,failed:0,total:0},hold:new Set(),srvNew:0,headAt:0,
  panel:'',att:{type:'match',q:''},busy:false,refocus:null,io:null,embedded:null,pmap:null};

/* leagues kept deliberately small: the gateway allows about 90 requests a minute */
const WL_NEWS=[['soccer','eng.1'],['soccer','uefa.champions'],['soccer','esp.1'],['basketball','nba'],['hockey','nhl'],['tennis','atp'],['volleyball','womens-college-volleyball']];
const WL_RESULTS=[['soccer','eng.1',0],['soccer','uefa.champions',0],['soccer','esp.1',0],['soccer','eng.1',1],['basketball','nba',0],['basketball','nba',1],['hockey','nhl',0],['hockey','nhl',1],['tennis','atp',0],['volleyball','womens-college-volleyball',0]];
const WL_COMP={'eng.1':'epl','uefa.champions':'champions-league','esp.1':'la-liga'};
const WL_REACT=[['like','❤','Like','Нравится'],['fire','🔥','Fire','Огонь'],['clap','👏','Applause','Аплодисменты'],['wow','😮','Wow','Ого'],['sad','😢','Sad','Грустно'],['angry','😡','Angry','Злит']];
const WL_FILTERS=[['all','All','Все'],['following','Following','Подписки'],['news','News','Новости'],['transfers','Transfers','Трансферы'],['results','Results','Результаты'],['posts','Posts','Посты'],['bookmarks','Bookmarks','Закладки']];
const WL_SPORT={soccer:['Football','Футбол'],basketball:['Basketball','Баскетбол'],hockey:['Hockey','Хоккей'],tennis:['Tennis','Теннис'],volleyball:['Volleyball','Волейбол']};
const WL_KIND={transfer:['transfers','transfers'],business:['transfers','valuations'],rumor:['transfers','rumours'],result:['results','results'],scandal:['results','upsets'],injury:['news','injuries'],coach:['news','coaches']};
const WL_GENERIC=new Set(['transfers','valuations','rumours','results','upsets','injuries','coaches','headlines']);
const WL_TAG_RE=/(?<![\p{L}\p{N}_&])#([\p{L}\p{N}_]{2,30})(?![\p{L}\p{N}_])/gu;

/* ---------- who is looking, and what this browser remembers for them ---------- */
const wlMode=()=>{const u=acUser();return u?(u.adult?'shared':'minor'):'guest'};
const wlShared=()=>wlMode()==='shared';
const wlOwner=()=>{const u=acUser();return u?u.id:'guest'};
function wlStore(){const s=jmState('wall',{o:{}});if(!s.o||typeof s.o!=='object')s.o={};const k=wlOwner();let b=s.o[k];
  if(!b||typeof b!=='object')b=s.o[k]={};
  const def={posts:[],react:{},comments:{},votes:{},marks:{},hidden:{},muted:{},seen:0,sport:'all',demo:false,draft:null};
  for(const x in def)if(b[x]===undefined)b[x]=def[x];
  if(!b.draft)b.draft={text:'',sport:'',attach:null,poll:null};
  return b}
const wlSave=()=>jmSave('wall');
const wlMyName=()=>{const u=acUser();return u?u.name:(SD.name&&SD.name!=='You'?SD.name:jt('You','Вы'))};
const wlNewId=p=>p+Date.now().toString(36)+Math.random().toString(36).slice(2,7);

/* ---------- text helpers ---------- */
const wlSportName=s=>WL_SPORT[s]?jt(WL_SPORT[s][0],WL_SPORT[s][1]):'';
const wlTagsOf=t=>uniq([...String(t||'').matchAll(WL_TAG_RE)].map(m=>m[1].toLowerCase())).slice(0,8);
const wlSlugTag=s=>fold(s).replace(/[^\p{L}\p{N}]+/gu,'').slice(0,30);
const wlTagLink=(t,cls='chip')=>`<a class="${cls}" href="${lk('wall','tag',t)}">#${esc(t)}</a>`;
function wlRich(text){const t=String(text||'');let out='',last=0;
  for(const m of t.matchAll(WL_TAG_RE)){out+=esc(t.slice(last,m.index))+`<a class="wl-tag" href="${lk('wall','tag',m[1].toLowerCase())}">${esc(m[0])}</a>`;last=m.index+m[0].length}
  return out+esc(t.slice(last))}
function wlAgo(ts){const m=Math.max(0,Math.floor((Date.now()-ts)/6e4));
  if(m<1)return jt('just now','только что');if(m<60)return m+jt(' min ago',' мин назад');
  const h=Math.floor(m/60);if(h<24)return h+jt(' h ago',' ч назад');
  const d=Math.floor(h/24);if(d<7)return d+jt(' d ago',' дн. назад');
  return new Date(ts).toLocaleDateString(jmLang()==='en'?[]:'ru',{day:'numeric',month:'short',year:'numeric'})}
function wlLabel(l){const tag=(cls,text,title)=>`<span class="${cls}" title="${esc(title)}">${esc(text)}</span>`;
  if(l==='real')return tag('real-tag2',jt('Real data','Реальные данные'),jt('From the records embedded in the site','Из записей, встроенных в сайт'));
  if(l==='derived')return tag('drv-tag',jt('Derived','Расчёт'),jt('Computed from real results by a fixed formula','Вычислено по фиксированной формуле из реальных результатов'));
  if(l==='demo')return tag('demo-tag',jt('Demo','Демо'),jt('Invented demo content with no source behind it','Выдуманный демо-контент без источника'));
  if(l==='live')return tag('dh-src','ESPN · live',jt('Live data from ESPN','Живые данные ESPN'));
  return''}
const wlEspnUrl=u=>{try{const x=new URL(String(u||''));return x.protocol==='https:'&&/(^|\.)espn\.com$/.test(x.hostname)&&x.href.length<=300?x.href:''}catch(e){return''}};

/* ---------- items from the embedded records ---------- */
function wlFromNews(n){const k=WL_KIND[n.kind]||['news','headlines'];
  /* the multi-sport "desk" entries have no feed behind them, so they are labelled like other invented content */
  const demo=!!n.demo||/^ms_/.test(n.id);
  const teams=(n.tm||[]).filter(Boolean);
  return{key:'n.'+n.id,kind:'item',cat:k[0],ts:Math.min(n.ts,Date.now()),sport:n.sport,source:String(n.src||''),srcKey:'s:'+n.src,
    label:demo?'demo':n.kind==='scandal'?'derived':'real',title:n.title,text:n.body,href:lk('news',n.id),ext:'',img:'',
    tags:uniq([k[1],...teams.map(wlSlugTag)]).filter(t=>t.length>1).slice(0,4),teams,players:n.pl||[],comps:n.comp?[n.comp]:[]}}
function wlEmbedded(){return WL.embedded||(WL.embedded=NEWS.map(wlFromNews))}

/* ---------- live ESPN items ---------- */
function wlPlayerId(name){if(!WL.pmap)WL.pmap=new Map(RP.map(p=>[fold(p.n),p.id]));return WL.pmap.get(fold(name))}
function wlFromArticle(a,sport,league){if(!a||!a.headline)return null;
  const raw=String(a.id||a.dataSourceIdentifier||''),id=/^[A-Za-z0-9-]{1,40}$/.test(raw)?raw:'h'+Math.abs(hash(String(a.headline)));
  const cats=a.categories||[],lg=dhLeague(sport,league);
  const teams=uniq(cats.filter(c=>c.type==='team'&&c.description).map(c=>cn(c.description))).slice(0,6);
  const players=uniq(cats.filter(c=>c.type==='athlete'&&c.description).map(c=>wlPlayerId(c.description)).filter(x=>x!=null)).slice(0,6);
  const key='e.'+sport+'.'+league+'.'+id,t=Date.parse(a.published),img=(a.images||[])[0];
  return{key,kind:'item',cat:'news',ts:isFinite(t)?Math.min(t,Date.now()):Date.now(),sport,source:'ESPN · '+(lg?lg.name:league),srcKey:'s:ESPN · '+(lg?lg.name:league),label:'live',
    leagueTag:wlSlugTag(lg?lg.name:league),title:String(a.headline),text:String(a.description||''),href:lk('wall','post',key),ext:wlEspnUrl(a.links&&a.links.web&&a.links.web.href),img:dhSafeUrl(img&&img.url),
    tags:uniq([wlSlugTag(lg?lg.name:league),...teams.slice(0,3).map(wlSlugTag)]).filter(x=>x.length>1),teams,players,comps:WL_COMP[league]?[WL_COMP[league]]:[]}}
function wlResultItem(sport,league,id,ts,title,text,teams,href,logo){const lg=dhLeague(sport,league),key='r.'+sport+'.'+league+'.'+id,src='ESPN · '+(lg?lg.name:league);
  return{key,kind:'item',cat:'results',ts:Math.min(ts,Date.now()),sport,source:src,srcKey:'s:'+src,label:'live',title,text,href,ext:'',img:'',logo:logo||'',
    tags:uniq(['results',wlSlugTag(lg?lg.name:league),...teams.map(wlSlugTag)]).filter(x=>x.length>1).slice(0,4),teams,players:[],comps:WL_COMP[league]?[WL_COMP[league]]:[],attachRef:/^\d{1,12}$/.test(id)&&sport!=='tennis'?sport+'/'+league+'/'+id:''}}
function wlFromEvent(e,sport,league){const v=dhEv(e);if(v.state!=='post'||!/^\d{1,12}$/.test(String(v.id)))return null;
  const H=dhSide(v.h),A=dhSide(v.a),t=Date.parse(v.date);if(!isFinite(t)||H.score===''||A.score==='')return null;
  const lg=dhLeague(sport,league);
  /* the feed gives the start time only; two and a half hours later is about when a result appears */
  return wlResultItem(sport,league,String(v.id),t+9e6,`${H.name} ${H.score}–${A.score} ${A.name}`,[lg?lg.name:'',v.detail,v.venue,v.note].filter(Boolean).join(' · '),
    [cn(H.name),cn(A.name)],lk('dmatch',sport,league,v.id),H.winner?H.logo:A.winner?A.logo:H.logo)}
function wlFromTennis(x,league){const c=x.c,st=(c.status||{}).type||{};if(st.state!=='post')return null;
  const pl=(c.competitors||[]).map(p=>({n:(p.athlete||{}).displayName||'',win:!!p.winner,sets:(p.linescores||[]).map(l=>l.value)}));
  const w=pl.find(p=>p.win),l=pl.find(p=>!p.win),t=Date.parse(c.date),id=String(c.id||'');
  if(!w||!l||!w.n||!l.n||!isFinite(t)||!/^[A-Za-z0-9-]{1,30}$/.test(id))return null;
  const score=w.sets.map((s,i)=>s+'-'+(l.sets[i]==null?'':l.sets[i])).join(', ');
  return wlResultItem('tennis',league,id,t+9e6,`${w.n} d. ${l.n}${score?' '+score:''}`,[x.ev.shortName||x.ev.name,x.g,(c.round&&c.round.displayName)||''].filter(Boolean).join(' · '),[w.n,l.n],lk('data','tennis',league,'matches'))}
function wlLoadLive(){if(WL.live.loading)return Promise.resolve();WL.live.loading=true;
  const jobs=[...WL_NEWS.filter(([s,l])=>dhLeague(s,l)).map(([s,l])=>({kind:'news',s,l,req:['news',{sport:s,league:l,limit:'8'}]})),
    ...WL_RESULTS.filter(([s,l])=>dhLeague(s,l)).map(([s,l,back])=>({kind:'res',s,l,req:['scoreboard',back?{sport:s,league:l,dates:dhYmd(Date.now()-back*DAY)}:{sport:s,league:l}]}))];
  return Promise.allSettled(jobs.map(j=>dhGet(...j.req))).then(res=>{
    const first=!WL.live.at,heads=new Set(),found=[];
    res.forEach((r,i)=>{const j=jobs[i];if(r.status!=='fulfilled'||dhBad(r.value))return;const d=r.value;
      try{if(j.kind==='news')(d.articles||[]).forEach(a=>{const it=wlFromArticle(a,j.s,j.l);if(it&&!heads.has(it.title)){heads.add(it.title);found.push(it)}});
        else if(j.s==='tennis')dhTennisMatches(d).map(x=>wlFromTennis(x,j.l)).filter(Boolean).sort((a,b)=>b.ts-a.ts).slice(0,8).forEach(it=>found.push(it));
        else(d.events||[]).forEach(e=>{const it=wlFromEvent(e,j.s,j.l);if(it)found.push(it)})}catch(e){console.error('[wall]',e)}});
    const titles=new Set([...WL.live.items.values()].map(x=>x.title));
    found.forEach(it=>{if(!first&&!WL.live.items.has(it.key)&&!titles.has(it.title))WL.hold.add(it.key);else if(!WL.live.items.has(it.key)&&titles.has(it.title))return;WL.live.items.set(it.key,it)});
    if(WL.live.items.size>400)WL.live.items=new Map([...WL.live.items].sort((a,b)=>b[1].ts-a[1].ts).slice(0,300));
    WL.live.failed=res.filter(r=>r.status!=='fulfilled').length;WL.live.total=jobs.length;WL.live.at=Date.now();WL.live.loading=false;
    wlPaint()}).catch(e=>{WL.live.loading=false;console.error('[wall]',e)})}

/* ---------- posts: local and shared ones become the same shape ---------- */
function wlEntities(attach,card){let teams=[],players=[],comps=[];
  if(attach){if(attach.type==='team')teams=[attach.ref];else if(attach.type==='player')players=[+attach.ref];
    else if(attach.type==='match'){const m=findMatch(attach.ref);if(m){teams=[m.h,m.a];if(m.comp)comps=[m.comp]}}}
  if(card&&card.key&&card.key.startsWith('n.')){const n=newsById(card.key.slice(2));if(n){teams=teams.concat(n.tm||[]);players=players.concat(n.pl||[])}}
  return{teams,players,comps}}
function wlLocalPost(p){const st=wlStore();const mine=st.votes[p.id];
  let rp=null;if(p.repost){if(p.repost.card)rp={card:p.repost.card};else{const o=st.posts.find(x=>x.id===p.repost.id);rp=o?{post:{id:o.id,ts:o.ts,text:o.text,attach:o.attach,poll:!!o.poll},who:wlMyName()}:{gone:true}}}
  return Object.assign({key:p.id,kind:'local',cat:'posts',ts:p.ts,edited:p.edited||0,sport:p.sport||'',source:wlMyName(),srcKey:'u:local',label:'',title:'',text:p.text||'',href:lk('wall','post',p.id),ext:'',img:'',
    tags:wlTagsOf(p.text),attach:p.attach,repost:rp,poll:p.poll?{options:p.poll.map((t,i)=>({t,n:mine===i?1:0})),total:mine==null?0:1,mine:mine==null?null:mine}:null,own:true},wlEntities(p.attach,p.repost&&p.repost.card))}
function wlServerPost(p){const a=WL.srv.authors[p.by]||{id:p.by,name:jt('Member','Участник'),username:''};
  let rp=null;if(p.repost){if(p.repost.post){const o=WL.srv.authors[p.repost.post.by];rp={post:p.repost.post,who:o?o.name:jt('Member','Участник')}}else rp=p.repost}
  return Object.assign({key:p.id,kind:'server',cat:'posts',ts:p.ts,edited:p.edited,sport:p.sport,source:a.name,srcKey:'u:'+p.by,label:'',title:'',text:p.text,href:lk('wall','post',p.id),ext:'',img:'',
    tags:p.tags||[],attach:p.attach,repost:rp,poll:p.poll,own:p.own,followed:p.followed,author:a},wlEntities(p.attach,p.repost&&p.repost.card))}
function wlItem(key){
  if(key.startsWith('n.')){const n=newsById(key.slice(2));return n?wlFromNews(n):null}
  if(key.startsWith('e.')||key.startsWith('r.'))return WL.live.items.get(key)||null;
  if(key.startsWith('l_')){const p=wlStore().posts.find(x=>x.id===key);return p?wlLocalPost(p):null}
  if(key.startsWith('w_')&&wlShared()){const p=WL.srv.posts[key];return p?wlServerPost(p):null}
  return null}
/* the item, or what was saved when it was bookmarked */
function wlFind(key){const it=wlItem(key);if(it)return it;const m=wlStore().marks[key];return m&&m.snap?Object.assign({kind:'item',teams:[],players:[],comps:[],tags:[],saved:true},m.snap,{key}):null}

/* ---------- shared wall requests ---------- */
function wlFail(e){if(e.status===401){acLeave();acReload('#signin');return true}toast(e.message);return false}
function wlTake(r){const s=WL.srv;Object.assign(s.authors,r.authors||{});(r.posts||[]).forEach(p=>{s.posts[p.id]=p;delete s.gone[p.id]})}
function wlFeed(q){return WL.srv.feeds[q]}
function wlFeedLoad(q,more){if(!wlShared())return Promise.resolve();const s=WL.srv;let f=s.feeds[q]||(s.feeds[q]={ids:[],next:null,loading:false,err:'',at:0});
  if(f.loading||(more&&!f.next))return Promise.resolve();f.loading=true;f.err='';
  const qs=[q,more?'before='+f.next:''].filter(Boolean).join('&');
  return acApi('wall'+(qs?'?'+qs:'')).then(r=>{wlTake(r);const ids=r.posts.map(p=>p.id);f.ids=more?uniq(f.ids.concat(ids)):ids;f.next=r.next;f.at=Date.now();f.loading=false;if(!more&&q==='')WL.srvNew=0;wlPaint()})
    .catch(e=>{f.loading=false;f.err=e.message;f.at=Date.now();if(e.status===401){wlFail(e);return}wlPaint()})}
function wlSingleLoad(id,after){if(!wlShared())return Promise.resolve();const s=WL.srv;const o=s.single[id]||(s.single[id]={loading:false,err:'',at:0});if(o.loading)return Promise.resolve();o.loading=true;o.err='';
  return acApi('wall?id='+id).then(r=>{wlTake(r);s.comments[id]=r.comments||[];o.loading=false;o.at=Date.now();(after||wlPaint)()})
    .catch(e=>{o.loading=false;o.err=e.message;o.at=Date.now();if(e.status===401){wlFail(e);return}if(e.status===404){s.gone[id]=true;delete s.posts[id]}(after||wlPaint)()})}
function wlMarksLoad(){if(!wlShared())return;const s=WL.srv,want=Object.keys(wlStore().marks).filter(k=>k.startsWith('w_')&&!s.posts[k]&&!s.gone[k]&&!s.asked[k]).slice(0,10);
  if(!want.length)return;want.forEach(k=>s.asked[k]=true);
  acApi('wall?ids='+want.join(',')).then(r=>{wlTake(r);want.forEach(k=>{delete s.asked[k];if(!s.posts[k])s.gone[k]=true});wlPaint();wlMarksLoad()}).catch(e=>{if(e.status===401)wlFail(e)})}
function wlNewest(){const f=wlFeed('');return f&&f.ids.length?f.ids[0]:''}
function wlHead(){if(!wlShared()||!wlFeed('')||!wlFeed('').at)return;WL.headAt=Date.now();
  acApi('wallhead'+(wlNewest()?'?after='+wlNewest():'')).then(r=>{WL.srvNew=r.count;(r.followed||[]).forEach(x=>jmNotify({key:'wall:'+x.id,type:'social',title:x.name,body:x.text||jt('New post on the wall','Новая запись в ленте'),href:lk('wall','post',x.id),ts:x.ts,sport:x.sport||undefined}));wlPaintPill()}).catch(()=>{})}

/* ---------- filtering and ordering ---------- */
const wlNorm=n=>{const c=cn(String(n||''));return strip(c)||fold(c)};
function wlFollowSet(){const t=jmFollows('team');return{teams:new Set(t.map(wlNorm)),tags:new Set(t.map(wlSlugTag).filter(x=>x.length>2)),players:new Set(jmFollows('player').map(Number)),comps:new Set(jmFollows('comp'))}}
function wlMine(it,f){return!!it.followed||(it.teams||[]).some(t=>f.teams.has(wlNorm(t)))||(it.players||[]).some(i=>f.players.has(+i))||(it.comps||[]).some(c=>f.comps.has(c))||(it.tags||[]).some(t=>f.tags.has(t))}
const wlPosts=q=>wlShared()?((wlFeed(q)||{}).ids||[]).map(id=>WL.srv.posts[id]).filter(Boolean).map(wlServerPost):wlStore().posts.map(wlLocalPost);
const wlNewsAll=()=>wlEmbedded().concat([...WL.live.items.values()].filter(x=>!WL.hold.has(x.key)));
const wlSeen=(it,st)=>!st.hidden[it.key]&&!st.muted[it.srcKey]&&(it.label!=='demo'||st.demo);
const wlDedupe=list=>{const s=new Set();return list.filter(x=>!s.has(x.key)&&s.add(x.key))};
const wlByTime=(a,b)=>b.ts-a.ts||String(b.key).localeCompare(String(a.key));
const wlText=it=>fold([it.title,it.text,it.source,(it.teams||[]).join(' '),(it.tags||[]).map(t=>'#'+t).join(' '),it.attach?it.attach.title:'',it.repost&&it.repost.card?it.repost.card.title:'',it.repost&&it.repost.post?it.repost.post.text:''].join(' '));
function wlWhere(path){const p=jmParts(path);const v=p[0]||'all';
  if(v==='post')return{view:'post',key:p.slice(1).join('/')};
  if(v==='tag'){const t=String(p[1]||'').toLowerCase();return{view:'tag',tag:/^[\p{L}\p{N}_]{2,30}$/u.test(t)?t:''}}
  if(v==='user')return{view:'user',id:/^u_[0-9a-f]{16}$/.test(p[1]||'')?p[1]:''};
  return{view:WL_FILTERS.some(f=>f[0]===v)||v==='mine'?v:'all'}}
/* which server feeds the current page reads */
function wlQueries(w){if(!wlShared())return[];const me=acUser().id;
  if(w.view==='all'||w.view==='posts')return[''];
  if(w.view==='following')return['','scope=following'];
  if(w.view==='mine')return['by='+me];
  if(w.view==='user')return w.id?['by='+w.id]:[];
  if(w.view==='tag')return w.tag?['tag='+encodeURIComponent(w.tag)]:[];
  return[]}
/* the whole list for a page, and the server feed that can still extend it */
function wlList(w){const st=wlStore();let list=[],pager=null;const qs=wlQueries(w);
  if(w.view==='bookmarks'){list=Object.entries(st.marks).sort((a,b)=>b[1].ts-a[1].ts).map(([k])=>wlFind(k)||{key:k,kind:'missing',ts:0,srcKey:'',source:'',tags:[],teams:[],players:[],comps:[]})}
  else if(w.view==='mine'){list=wlPosts(qs[0]);pager=qs[0]}
  else if(w.view==='user'){list=qs.length?wlPosts(qs[0]):[];pager=qs[0]}
  else if(w.view==='tag'){const posts=qs.length?wlPosts(qs[0]):wlShared()?[]:wlPosts('');list=wlNewsAll().concat(posts).filter(x=>x.tags.includes(w.tag));pager=qs[0]}
  else if(w.view==='posts'){list=wlPosts('');pager=wlShared()?'':null}
  else if(w.view==='following'){const f=wlFollowSet();const posts=wlShared()?wlDedupe(wlPosts('scope=following').concat(wlPosts(''))):wlPosts('');
    list=wlNewsAll().concat(posts).filter(x=>wlMine(x,f));pager=wlShared()?'scope=following':null}
  else if(w.view==='all'){list=wlNewsAll().concat(wlPosts(''));pager=wlShared()?'':null}
  else list=wlNewsAll().filter(x=>x.cat===w.view);
  if(w.view!=='bookmarks'){
    list=list.filter(x=>wlSeen(x,st));
    if(st.sport!=='all'&&w.view!=='mine'&&w.view!=='user')list=list.filter(x=>x.sport===st.sport);
    list.sort(wlByTime)}
  if(WL.q.trim()){const q=fold(WL.q.trim());list=list.filter(x=>wlText(x).includes(q))}
  list=wlDedupe(list);
  /* older shared posts may still be on the server: do not show anything older than what is loaded */
  const f=pager!=null?wlFeed(pager):null;
  if(f&&f.next&&w.view!=='following'){const floor=(WL.srv.posts[f.next]||{}).ts||parseInt(f.next.slice(2,14),16);list=list.filter(x=>x.ts>=floor)}
  return{list,pager,feed:f}}

/* ---------- card parts ---------- */
const wlBtn=(act,key,label,cls='',extra='')=>`<button type="button" class="wl-act ${cls}" data-wl="${act}" data-k="${esc(key)}" ${extra}>${label}</button>`;
function wlAvatar(it){if(it.kind==='server')return prAvatar(it.author,40);if(it.kind==='local')return prAvatar({name:wlMyName(),photo:(acUser()||{}).photo},40);
  if(it.key.startsWith('n.')){const p=it.players&&it.players.length===1?PLI[it.players[0]]:null;if(p)return `<span class="wl-av">${playerAvatar(p,40)}</span>`;if(it.teams&&it.teams[0]&&hasTeam(it.teams[0]))return `<span class="wl-av">${crest(it.teams[0],32)}</span>`}
  if(it.logo&&dhSafeUrl(it.logo))return `<span class="wl-av">${dhLogo(it.logo,it.teams[0],32)}</span>`;
  return `<span class="wl-av">${sportIcon(it.sport||'soccer',22)}</span>`}
function wlWho(it){if(it.kind==='server'){const a=it.author;const name=a.listed?`<a class="tl" href="${lk('u',a.username)}">${esc(a.name)}</a>`:`<b>${esc(a.name)}</b>`;return `${name} <span class="faint">@${esc(a.username)}</span>`}
  if(it.kind==='local')return `<b>${esc(wlMyName())}</b> <span class="bdg mid">${esc(jt('This browser only','Только в этом браузере'))}</span>`;
  return `<b>${esc(it.source)}</b> ${wlLabel(it.label)}`}
function wlAttachParts(a){if(!a)return null;const types={match:jt('Match','Матч'),dmatch:jt('Match','Матч'),team:jt('Team','Команда'),player:jt('Player','Игрок')};
  let title=a.title,href='',icon='';
  if(a.type==='match'){const m=findMatch(a.ref);if(m){title=mTitle(m);href=lk('match',m.id);icon=crest(m.h,22)+crest(m.a,22)}}
  else if(a.type==='dmatch'){const p=String(a.ref).split('/');if(p.length===3&&dhLeague(p[0],p[1])){href=lk('dmatch',...p);icon=sportIcon(p[0],20)}}
  else if(a.type==='team'){title=a.ref;const c=cn(a.ref);if(hasTeam(c)){href=lk('team',c);icon=crest(c,22)}else href=lk('search',a.ref)}
  else if(a.type==='player'){const p=PLI[+a.ref];if(p){title=p.n;href=lk('player',p.id);icon=playerAvatar(p,26)}}
  return{kind:types[a.type]||'',title,href,icon}}
function wlAttachHtml(a){const x=wlAttachParts(a);if(!x)return'';const body=`${x.icon}<span class="wl-att-t"><em>${esc(x.kind)}</em><b>${esc(x.title)}</b></span>`;
  return x.href?`<a class="wl-att" href="${esc(x.href)}">${body}</a>`:`<span class="wl-att">${body}</span>`}
/* a reposted headline: our own record when we have it, otherwise clearly the member's copy */
function wlCardHtml(c){const n=c.key&&c.key.startsWith('n.')?newsById(c.key.slice(2)):null;
  if(n){const it=wlFromNews(n);return `<div class="wl-quote"><div class="wl-quote-h"><b>${esc(it.source)}</b> ${wlLabel(it.label)}</div><a class="wl-quote-t" href="${esc(it.href)}">${esc(it.title)}</a><p>${esc(it.text)}</p></div>`}
  const live=c.key&&WL.live.items.get(c.key);
  if(live)return `<div class="wl-quote"><div class="wl-quote-h"><b>${esc(live.source)}</b> ${wlLabel('live')}</div><a class="wl-quote-t" href="${esc(live.href)}">${esc(live.title)}</a><p>${esc(live.text)}</p>${live.ext?dhExt(live.ext,jt('Read on ESPN','Читать на ESPN')):''}</div>`;
  return `<div class="wl-quote"><div class="wl-quote-h"><b>${esc(c.source||'')}</b> ${c.label==='demo'?wlLabel('demo'):''}<span class="bdg mid" title="${esc(jt('The title was copied by the person who reposted it','Заголовок скопирован тем, кто сделал репост'))}">${esc(jt('Reposted copy','Копия из репоста'))}</span></div><span class="wl-quote-t">${esc(c.title)}</span>${wlEspnUrl(c.url)?dhExt(c.url,jt('Read on ESPN','Читать на ESPN')):''}</div>`}
function wlRepostHtml(r){if(!r)return'';if(r.card)return wlCardHtml(r.card);
  if(r.post){const o=r.post;return `<div class="wl-quote"><div class="wl-quote-h"><b>${esc(r.who)}</b><a class="faint" href="${lk('wall','post',o.id)}">${esc(wlAgo(o.ts))}</a></div><p class="wl-pre">${wlRich(o.text)}</p>${wlAttachHtml(o.attach)}${o.poll?`<a class="faint" href="${lk('wall','post',o.id)}">${esc(jt('Contains a poll: open the original','Есть опрос: откройте оригинал'))}</a>`:''}</div>`}
  return `<div class="wl-quote faint">${esc(jt('The original post is no longer available.','Исходная запись больше недоступна.'))}</div>`}
function wlPollHtml(it){const p=it.poll;if(!p||!p.options)return'';const voted=p.mine!=null;
  return `<div class="wl-poll">${p.options.map((o,i)=>{const pc=p.total?Math.round(o.n/p.total*100):0;
    return voted?`<div class="poll${p.mine===i?' on':''}"><i style="width:${pc}%"></i><span>${esc(o.t)}${p.mine===i?' ✓':''}</span><b class="mono">${pc}% · ${o.n}</b></div>`
      :`<button type="button" class="poll" data-wl="vote" data-k="${esc(it.key)}" data-v="${i}"><span>${esc(o.t)}</span></button>`}).join('')}
    <div class="faint wl-small">${it.kind==='local'?esc(jt('A local poll: only your own vote is counted.','Локальный опрос: учитывается только ваш голос.')):esc(jt('Votes: ','Голосов: ')+p.total+(voted?'':' · '+jt('one vote per member, results after you vote','один голос на участника, итоги после голосования')))}</div></div>`}
function wlReactions(it){if(it.kind==='server')return{counts:it.key&&WL.srv.posts[it.key].reactions||{},mine:WL.srv.posts[it.key].mine||''};
  const m=wlStore().react[it.key]||'';return{counts:m?{[m]:1}:{},mine:m}}
function wlComments(it){if(it.kind==='server'){const l=WL.srv.comments[it.key];return l||null}
  return(wlStore().comments[it.key]||[]).map(c=>Object.assign({own:true,canDelete:true},c))}
function wlCommentCount(it){const l=wlComments(it);return l?l.filter(c=>!c.gone).length:(WL.srv.posts[it.key]||{}).comments||0}
function wlCommentHtml(it,c,list){
  if(c.gone)return `<div class="wl-c gone faint">${esc(jt('Comment removed or unavailable','Комментарий удалён или недоступен'))}</div>`;
  const server=it.kind==='server',a=server?WL.srv.authors[c.by]||{name:jt('Member','Участник')}:{name:wlMyName(),photo:(acUser()||{}).photo};
  const to=c.replyTo?(server?(WL.srv.authors[c.replyTo]||{}).name:wlMyName()):'';
  const editing=WL.cedit&&WL.cedit.key===it.key&&WL.cedit.cid===c.id;
  const data=`data-c="${esc(c.id)}"`;
  return `<div class="wl-c">${prAvatar(a,28)}<div class="wl-c-b"><div><b>${a.listed?`<a class="tl" href="${lk('u',a.username)}">${esc(a.name)}</a>`:esc(a.name)}</b> <span class="faint wl-small">${esc(wlAgo(c.ts))}${c.edited?' · '+esc(jt('edited','изменено')):''}</span></div>
    ${editing?`<form class="wl-cform" data-wlform="cedit" data-k="${esc(it.key)}" data-c="${esc(c.id)}"><textarea data-wlf="ce:${esc(c.id)}" maxlength="600" rows="2" required aria-label="${esc(jt('Edit comment','Изменить комментарий'))}">${esc(WL.cedit.text)}</textarea><div class="btns"><button class="btn sm pri" type="submit">${esc(jt('Save','Сохранить'))}</button>${wlBtn('ccancel',it.key,esc(jt('Cancel','Отмена')))}</div><div class="ac-err" role="alert"></div></form>`
      :`<p class="wl-pre">${to?`<span class="faint">↪ ${esc(to)}: </span>`:''}${wlRich(c.text)}</p>
    <div class="wl-c-a">${wlBtn('reply',it.key,esc(jt('Reply','Ответить')),'',data)}${c.own?wlBtn('cedit',it.key,esc(jt('Edit','Изменить')),'',data):''}${c.canDelete?wlBtn('cdel',it.key,esc(jt('Delete','Удалить')),'',data):''}${server&&!c.own?wlBtn('creport',it.key,esc(jt('Report','Пожаловаться')),'',data):''}</div>`}</div></div>`}
function wlCommentsHtml(it){const l=wlComments(it),server=it.kind==='server';
  if(!l){const o=WL.srv.single[it.key];return `<div class="wl-comments"><div class="faint">${o&&o.err?esc(o.err):esc(jt('Loading comments…','Загружаем комментарии…'))}</div></div>`}
  const roots=l.filter(c=>!c.parent),kids=id=>l.filter(c=>c.parent===id);
  const reply=WL.reply[it.key],rc=reply&&l.find(c=>c.id===reply&&!c.gone);
  const rname=rc?(server?(WL.srv.authors[rc.by]||{}).name||'':wlMyName()):'';
  return `<div class="wl-comments">${roots.map(c=>wlCommentHtml(it,c,l)+(kids(c.id).length?`<div class="wl-kids">${kids(c.id).map(k=>wlCommentHtml(it,k,l)).join('')}</div>`:'')).join('')||`<div class="faint wl-small">${esc(jt('No comments yet.','Комментариев пока нет.'))}</div>`}
    <form class="wl-cform" data-wlform="comment" data-k="${esc(it.key)}">${rc?`<div class="chips"><span class="chip">↪ ${esc(jt('Reply to ','Ответ для '))}${esc(rname)}</span>${wlBtn('noreply',it.key,'✕','',`aria-label="${esc(jt('Cancel reply','Отменить ответ'))}"`)}</div>`:''}
      <textarea data-wlf="c:${esc(it.key)}" maxlength="600" rows="2" required placeholder="${esc(jt('Write a comment','Напишите комментарий'))}" aria-label="${esc(jt('Comment','Комментарий'))}">${esc(WL.cdraft[it.key]||'')}</textarea><div class="btns"><button class="btn sm pri" type="submit">${esc(jt('Send','Отправить'))}</button></div><div class="ac-err" role="alert"></div></form>
    ${server?'':`<div class="faint wl-small">${esc(wlShared()?jt('Your comments on news items stay in this browser. Repost the item to discuss it with others.','Комментарии к новостям остаются в этом браузере. Сделайте репост, чтобы обсудить с другими.'):jt('Saved in this browser only.','Сохраняется только в этом браузере.'))}</div>`}</div>`}
function wlCard(it,o={}){const st=wlStore(),k=it.key;
  if(it.kind==='missing'){const pending=k.startsWith('w_')&&wlShared()&&!WL.srv.gone[k];return `<article class="card wl-card faint" data-wlkey="${esc(k)}">${esc(pending?jt('Loading saved post…','Загружаем сохранённую запись…'):jt('This saved post is no longer available.','Сохранённая запись больше недоступна.'))} ${wlBtn('bm',k,esc(jt('Remove bookmark','Убрать из закладок')))}</article>`}
  if(WL.hiddenNow[k]&&st.hidden[k])return `<article class="card wl-card faint" data-wlkey="${esc(k)}">${esc(jt('Hidden. It will not appear in your feed.','Скрыто. Больше не появится в вашей ленте.'))} ${wlBtn('unhide',k,esc(jt('Undo','Вернуть')))}</article>`;
  const post=it.kind!=='item',rx=wlReactions(it),open=o.single||WL.open[k],marked=!!st.marks[k],isNew=WL.since&&it.ts>WL.since&&!it.own,editing=WL.edit[k]!==undefined;
  const meta=`<a class="faint" href="${lk('wall','post',k)}">${esc(wlAgo(it.ts))}</a>${it.edited?` <span class="faint">· ${esc(jt('edited','изменено'))}</span>`:''}${it.sport&&WL_SPORT[it.sport]?` <span class="faint">· ${esc(wlSportName(it.sport))}</span>`:''}${isNew?` <span class="wl-new">${esc(jt('new','новое'))}</span>`:''}`;
  const text=editing?`<form class="wl-cform" data-wlform="edit" data-k="${esc(k)}"><textarea data-wlf="e:${esc(k)}" maxlength="1200" rows="4" aria-label="${esc(jt('Edit post','Изменить запись'))}">${esc(WL.edit[k])}</textarea><div class="btns"><button class="btn sm pri" type="submit">${esc(jt('Save','Сохранить'))}</button>${wlBtn('ecancel',k,esc(jt('Cancel','Отмена')))}</div><div class="ac-err" role="alert"></div></form>`
    :it.text?(post?`<p class="wl-pre">${wlRich(it.text)}</p>`:`<p class="muted wl-lead${o.single?' full':''}">${esc(it.text)}</p>`):'';
  const entity=post?'':[...(it.players||[]).slice(0,2).map(i=>PLI[i]?`<a class="chip" href="${lk('player',i)}">${esc(PLI[i].n)}</a>`:''),...(it.teams||[]).slice(0,3).map(t=>hasTeam(cn(t))?`<a class="chip" href="${lk('team',cn(t))}">${esc(t)}</a>`:'')].join('');
  const chips=post?'':entity+it.tags.slice(0,4).map(t=>wlTagLink(t)).join('');
  const links=post?'':`<div class="wl-links">${it.key.startsWith('n.')||it.key.startsWith('r.')?`<a href="${esc(it.href)}">${esc(it.key.startsWith('r.')?jt('Match details','Подробности матча'):jt('Open story','Открыть материал'))}</a>`:''}${it.ext?dhExt(it.ext,jt('Read on ESPN','Читать на ESPN')):''}${it.saved?`<span class="faint">${esc(jt('Saved copy','Сохранённая копия'))}</span>`:''}</div>`;
  const total=Object.values(rx.counts).reduce((a,b)=>a+b,0);
  const mine=WL_REACT.find(r=>r[0]===rx.mine);
  const reacts=`${wlBtn('like',k,`<span aria-hidden="true">${mine?mine[1]:'♡'}</span> ${esc(mine?jt(mine[2],mine[3]):jt('Like','Нравится'))}${total?` <b class="mono">${total}</b>`:''}`,rx.mine?'on':'',`aria-pressed="${!!rx.mine}"`)}${wlBtn('pick',k,'＋','',`aria-label="${esc(jt('Choose a reaction','Выбрать реакцию'))}" aria-expanded="${!!WL.pick[k]}"`)}`;
  const picker=WL.pick[k]?`<div class="wl-picker">${WL_REACT.map(r=>wlBtn('react',k,`${r[1]}${rx.counts[r[0]]?` <b class="mono">${rx.counts[r[0]]}</b>`:''}`,rx.mine===r[0]?'on':'',`data-v="${r[0]}" title="${esc(jt(r[2],r[3]))}" aria-label="${esc(jt(r[2],r[3]))}"`)).join('')}</div>`
    :(it.kind==='server'&&total?`<div class="wl-sum faint">${WL_REACT.filter(r=>rx.counts[r[0]]).map(r=>`<span title="${esc(jt(r[2],r[3]))}">${r[1]} ${rx.counts[r[0]]}</span>`).join('')}</div>`:'');
  const n=wlCommentCount(it);
  const menu=WL.menu[k]?`<div class="wl-menu">${it.own?`${wlBtn('edit',k,esc(jt('Edit','Изменить')))}${wlBtn('del',k,esc(jt('Delete','Удалить')),'danger')}`:`${wlBtn('hide',k,esc(jt('Not interested','Не интересно')))}${wlBtn('mute',k,esc(jt('Hide all from ','Скрыть всё от: ')+it.source))}${it.kind==='server'?wlBtn('report',k,esc(jt('Report','Пожаловаться')),'danger'):''}`}</div>`:'';
  return `<article class="card wl-card${isNew?' is-new':''}" data-wlkey="${esc(k)}">
    <div class="wl-h">${wlAvatar(it)}<div class="wl-who"><div>${wlWho(it)}</div><div class="wl-small">${meta}</div></div>${wlBtn('menu',k,'⋯','wl-more',`aria-label="${esc(jt('Post options','Действия с записью'))}" aria-expanded="${!!WL.menu[k]}"`)}</div>
    ${menu}
    ${it.title?`<h3 class="wl-title"><a href="${lk('wall','post',k)}">${esc(it.title)}</a></h3>`:''}${text}
    ${it.img&&dhSafeUrl(it.img)?`<img class="wl-img" src="${esc(dhSafeUrl(it.img))}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" data-onerror="rm">`:''}
    ${it.attach?wlAttachHtml(it.attach):''}${wlRepostHtml(it.repost)}${wlPollHtml(it)}
    ${chips?`<div class="chips wl-chips">${chips}</div>`:''}${links}
    <div class="wl-acts">${reacts}${wlBtn('comments',k,`💬 ${esc(jt('Comments','Комментарии'))}${n?` <b class="mono">${n}</b>`:''}`,open?'on':'',`aria-expanded="${!!open}"`)}${wlBtn('repost',k,`↻ ${esc(jt('Repost','Репост'))}`)}${wlBtn('bm',k,marked?'★ '+esc(jt('Saved','В закладках')):'☆ '+esc(jt('Save','В закладки')),marked?'on':'',`aria-pressed="${marked}"`)}${wlBtn('share',k,`🔗 ${esc(jt('Link','Ссылка'))}`)}</div>
    ${picker}${open?wlCommentsHtml(it):''}</article>`}

/* ---------- composer ---------- */
function wlAttachOptions(){const q=fold(WL.att.q.trim()),type=WL.att.type,now=Date.now();let list=[];
  if(type==='team')list=Object.values(TI).filter(t=>!q||fold(t.name).includes(q)).sort((a,b)=>(a.rank||999)-(b.rank||999)).map(t=>({type:'team',ref:t.name,title:t.name,sub:''}));
  else if(type==='player')list=RP.filter(p=>!q||fold(p.n+' '+p.tk).includes(q)).slice().sort((a,b)=>b.val-a.val).map(p=>({type:'player',ref:String(p.id),title:p.n,sub:p.tk}));
  else{const live=[...WL.live.items.values()].filter(x=>x.attachRef).sort(wlByTime).map(x=>({type:'dmatch',ref:x.attachRef,title:x.title,sub:x.source}));
    const fx=fxMatches().filter(m=>Math.abs(m.ko-now)<21*DAY).sort((a,b)=>Math.abs(a.ko-now)-Math.abs(b.ko-now)).map(m=>({type:'match',ref:m.id,title:mTitle(m),sub:[m.lg,fmtDate(m.ko)].filter(Boolean).join(' · ')}));
    list=(q?live.concat(fx):fx.slice(0,4).concat(live.slice(0,4),fx.slice(4))).filter(x=>!q||fold(x.title+' '+x.sub).includes(q))}
  return list.slice(0,8)}
function wlAttachResults(){const l=wlAttachOptions();return l.map(x=>`<button type="button" class="wl-opt" data-wl="attach" data-type="${x.type}" data-ref="${esc(x.ref)}" data-title="${esc(x.title)}"><b>${esc(x.title)}</b><span class="faint">${esc(x.sub||'')}</span></button>`).join('')||`<div class="faint wl-small">${esc(jt('Nothing found','Ничего не найдено'))}</div>`}
function wlModeNote(){const m=wlMode();
  if(m==='shared')return esc(jt('Posts and comments here are seen by signed-in members aged 18 and over. Plain text only.','Записи и комментарии видят вошедшие участники от 18 лет. Только обычный текст.'));
  if(m==='minor')return esc(jt('The shared wall is for members aged 18 and over. Your posts, comments and reactions are visible only in this browser.','Общая лента доступна участникам от 18 лет. Ваши записи, комментарии и реакции видны только в этом браузере.'));
  return `${esc(jt('You are a guest: posts, comments and reactions are visible only in this browser.','Вы гость: записи, комментарии и реакции видны только в этом браузере.'))} <a href="#signin">${esc(jt('Sign in','Войти'))}</a>`}
function wlComposer(){const d=wlStore().draft;
  return `<form class="card wl-compose" data-wlform="post">
    <div class="wl-h">${prAvatar({name:wlMyName(),photo:(acUser()||{}).photo},40)}<textarea data-wlf="draft" maxlength="1200" rows="3" placeholder="${esc(jt('What is happening? Use #hashtags','Что нового? Можно с #хештегами'))}" aria-label="${esc(jt('New post','Новая запись'))}">${esc(d.text||'')}</textarea></div>
    ${d.attach?`<div class="wl-chosen">${wlAttachHtml(d.attach)}<button type="button" class="wl-act" data-wl="attclear" aria-label="${esc(jt('Remove attachment','Убрать вложение'))}">✕</button></div>`:''}
    ${WL.panel==='att'?`<div class="wl-panel"><div class="jm-filters"><select data-wlf="atype" aria-label="${esc(jt('Attachment type','Тип вложения'))}">${[['match',jt('Match','Матч')],['team',jt('Team','Команда')],['player',jt('Player','Игрок')]].map(([v,l])=>`<option value="${v}" ${WL.att.type===v?'selected':''}>${esc(l)}</option>`).join('')}</select><input type="search" data-wlf="att" maxlength="40" value="${esc(WL.att.q)}" placeholder="${esc(jt('Search','Поиск'))}" aria-label="${esc(jt('Search for an attachment','Поиск вложения'))}"></div><div id="wlatt" class="wl-opts">${wlAttachResults()}</div></div>`:''}
    ${d.poll?`<div class="wl-panel"><div class="wl-small faint">${esc(jt('Poll: the post text is the question. 2 to 4 options.','Опрос: текст записи — это вопрос. От 2 до 4 вариантов.'))}</div>${d.poll.map((o,i)=>`<div class="wl-pollrow"><input data-wlf="p:${i}" maxlength="60" value="${esc(o)}" placeholder="${esc(jt('Option ','Вариант ')+(i+1))}" aria-label="${esc(jt('Poll option ','Вариант опроса ')+(i+1))}">${d.poll.length>2?`<button type="button" class="wl-act" data-wl="pollremove" data-v="${i}" aria-label="${esc(jt('Remove option','Убрать вариант'))}">✕</button>`:''}</div>`).join('')}<div class="btns">${d.poll.length<4?`<button type="button" class="btn sm" data-wl="polladd">${esc(jt('Add option','Добавить вариант'))}</button>`:''}<button type="button" class="btn sm" data-wl="pollclose">${esc(jt('Remove poll','Убрать опрос'))}</button></div></div>`:''}
    <div class="wl-bar"><button type="button" class="btn sm${WL.panel==='att'?' pri':''}" data-wl="attopen" aria-expanded="${WL.panel==='att'}">📎 ${esc(jt('Attach','Прикрепить'))}</button>${d.poll?'':`<button type="button" class="btn sm" data-wl="pollopen">📊 ${esc(jt('Poll','Опрос'))}</button>`}
      <select data-wlf="dsport" aria-label="${esc(jt('Sport of the post','Вид спорта записи'))}"><option value="">${esc(jt('No sport','Без вида спорта'))}</option>${DH_SPORT_ORDER.map(s=>`<option value="${s}" ${d.sport===s?'selected':''}>${esc(wlSportName(s))}</option>`).join('')}</select>
      <span class="faint mono wl-count" id="wlcount">${(d.text||'').length}/1200</span><button class="btn pri" type="submit" ${WL.busy?'disabled':''}>${esc(jt('Post','Опубликовать'))}</button></div>
    <div class="ac-err" role="alert"></div><div class="faint wl-small">${wlModeNote()}</div></form>`}

/* ---------- digest: computed, no AI ---------- */
function wlDigestItems(){const st=wlStore(),f=wlFollowSet(),now=Date.now();
  const all=wlDedupe(wlNewsAll().concat(wlPosts(''),wlShared()?wlPosts('scope=following'):[])).filter(x=>x.label!=='demo'&&wlSeen(x,st)&&!(x.kind==='local')&&wlMine(x,f));
  let span=1,list=all.filter(x=>x.ts>now-DAY);if(!list.length){span=7;list=all.filter(x=>x.ts>now-7*DAY)}
  const W={transfers:3,results:2.5,news:2,posts:1};
  const score=x=>{let s=(W[x.cat]||1)+2*Math.max(0,1-(now-x.ts)/(span*DAY));if(x.kind==='server'){const p=WL.srv.posts[x.key]||{};s+=Math.min(2,((p.total||0)+(p.comments||0))*.25)}return s};
  return{span,total:list.length,items:list.map(x=>({x,s:score(x)})).sort((a,b)=>b.s-a.s||b.x.ts-a.x.ts).slice(0,5).map(o=>o.x)}}
function wlDigest(){const follows=jmFollows('team').length+jmFollows('player').length+jmFollows('comp').length;
  const head=`<div class="blk-h">${esc(jt('News digest','Сводка новостей'))}<span><span class="drv-tag">${esc(jt('Derived','Расчёт'))}</span></span></div>`;
  if(!follows)return `<section class="card pad wl-digest">${head}<p class="muted">${esc(jt('Follow teams or players (see the suggestions) and the top items about them will be collected here.','Подпишитесь на команды или игроков (см. рекомендации) — здесь соберутся главные материалы о них.'))}</p></section>`;
  const d=wlDigestItems();
  return `<section class="card pad wl-digest">${head}${d.items.length?`<div class="wl-small faint">${esc((d.span===1?jt('Last 24 hours','За последние 24 часа'):jt('Nothing in the last 24 hours, so the last 7 days','За сутки ничего нет, поэтому за 7 дней'))+' · '+jt('items about what you follow: ','материалов по вашим подпискам: ')+d.total)}</div>
    <ol>${d.items.map(x=>`<li><a href="${lk('wall','post',x.key)}">${esc(x.title||cut(x.text||(x.attach&&x.attach.title)||jt('Post','Запись'),90))}</a><span class="faint wl-small">${esc(x.source)} · ${esc(wlAgo(x.ts))} ${wlLabel(x.label)}</span></li>`).join('')}</ol>`
    :`<p class="muted">${esc(WL.live.loading&&!WL.live.at?jt('Loading…','Загрузка…'):jt('Nothing about what you follow in the last 7 days.','За 7 дней по вашим подпискам ничего нет.'))}</p>`}
    <div class="wl-small faint">${esc(jt('Ranked by a fixed rule (type of item, age, reactions). No AI; demo items are left out.','Порядок по фиксированному правилу (тип, давность, реакции). Без ИИ; демо-материалы не учитываются.'))}</div></section>`}

/* ---------- sidebar ---------- */
function wlTrending(){const st=wlStore(),now=Date.now(),c=new Map();
  /* scorelines and each headline's league are left out, or league names would fill the list */
  wlNewsAll().concat(wlPosts('')).filter(x=>!(x.kind==='item'&&x.cat==='results')&&wlSeen(x,st)&&x.ts>now-14*DAY&&(st.sport==='all'||x.sport===st.sport)).forEach(x=>x.tags.forEach(t=>{if(!WL_GENERIC.has(t)&&t!==x.leagueTag)c.set(t,(c.get(t)||0)+(x.cat==='posts'?3:1))}));
  return[...c].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0])).slice(0,10)}
function wlSuggest(){const st=wlStore(),teams=new Map(),players=new Map(),f=wlFollowSet();
  wlNewsAll().filter(x=>wlSeen(x,st)&&(st.sport==='all'||x.sport===st.sport)&&x.ts>Date.now()-30*DAY).forEach(x=>{
    x.teams.forEach(t=>{if(!f.teams.has(wlNorm(t))){const n=cn(t);teams.set(n,(teams.get(n)||0)+1)}});x.players.forEach(i=>{if(PLI[i]&&!f.players.has(+i))players.set(i,(players.get(i)||0)+1)})});
  const top=(m,n)=>[...m].sort((a,b)=>b[1]-a[1]).slice(0,n).map(x=>x[0]);
  const members=wlShared()?Object.values(WL.srv.authors).filter(a=>a.listed&&!a.following&&a.id!==acUser().id).slice(0,4):[];
  return{teams:top(teams,5),players:top(players,3),members}}
function wlSide(){const st=wlStore(),tr=wlTrending(),sg=wlSuggest(),hidden=Object.keys(st.hidden).length,muted=Object.entries(st.muted),mine=jmFollows('team');
  const row=(a,b)=>`<div class="wl-row"><span class="wl-row-t">${a}</span>${b}</div>`;
  return `${jmCard(jt('My wall','Моя стена'),`<div class="btns"><a class="btn sm" href="${lk('wall','mine')}">${esc(jt('My posts','Мои записи'))}</a><a class="btn sm" href="${lk('wall','bookmarks')}">${esc(jt('Bookmarks','Закладки'))} (${Object.keys(st.marks).length})</a></div>`)}
  ${jmCard(jt('Trending tags','Популярные теги'),tr.length?`<div class="chips">${tr.map(([t,n])=>`<a class="chip" href="${lk('wall','tag',t)}">#${esc(t)} <b class="mono">${n}</b></a>`).join('')}</div><div class="wl-small faint">${esc(jt('Counted over loaded items of the last 14 days.','Подсчёт по загруженным материалам за 14 дней.'))}</div>`:`<div class="faint">${esc(jt('No tags yet','Тегов пока нет'))}</div>`)}
  ${jmCard(jt('Suggestions to follow','На кого подписаться'),
    (sg.teams.map(t=>row(`${crest(t,20)} ${hasTeam(t)?teamLink(t):esc(t)}`,jmFollowBtn('team',t))).join('')+sg.players.map(i=>row(`${playerAvatar(PLI[i],22)} ${plLink(PLI[i])}`,jmFollowBtn('player',i))).join('')
    +sg.members.map(a=>row(`${prAvatar(a,22)} <a class="tl" href="${lk('u',a.username)}">${esc(a.name)}</a>`,`<button type="button" class="btn sm" data-wl="mfollow" data-v="${esc(a.id)}">☆ ${esc(jt('Follow','Подписаться'))}</button>`)).join(''))||`<div class="faint">${esc(jt('Nothing to suggest right now','Пока нечего предложить'))}</div>`)}
  ${mine.length?jmCard(jt('Followed teams','Команды в подписках'),`<div class="chips">${mine.slice(0,20).map(t=>hasTeam(cn(t))?`<a class="chip" href="${lk('team',cn(t))}">${esc(t)}</a>`:`<span class="chip">${esc(t)}</span>`).join('')}</div>`):''}
  ${hidden||muted.length?jmCard(jt('Hidden by you','Скрыто вами'),`${hidden?row(esc(jt('Hidden items: ','Скрытых материалов: ')+hidden),`<button type="button" class="btn sm" data-wl="unhideall">${esc(jt('Show again','Вернуть'))}</button>`):''}${muted.map(([k,n])=>row(esc(n),`<button type="button" class="btn sm" data-wl="unmute" data-v="${esc(k)}">${esc(jt('Unmute','Вернуть'))}</button>`)).join('')}`):''}`}

/* ---------- feed ---------- */
function wlEmptyText(w){if(w.view==='following')return jt('Nothing from your subscriptions yet. Follow teams, players or members.','По подпискам пока пусто. Подпишитесь на команды, игроков или участников.');
  if(w.view==='bookmarks')return jt('No bookmarks yet. Press "Save" on any post.','Закладок пока нет. Нажмите «В закладки» на любой записи.');
  if(w.view==='posts'||w.view==='mine')return jt('No posts yet. Write the first one.','Записей пока нет. Напишите первую.');
  return jt('Nothing found for these filters.','По этим фильтрам ничего нет.')}
function wlFeedHtml(w){const{list,feed}=wlList(w),shown=list.slice(0,WL.n);
  const errs=wlQueries(w).map(q=>wlFeed(q)).filter(f=>f&&f.err);
  const loading=wlQueries(w).some(q=>!wlFeed(q)||wlFeed(q).loading);
  const notes=[];
  if(errs.length)notes.push(`<div class="note">${esc(jt('The shared wall could not be loaded: ','Общую ленту загрузить не удалось: ')+errs[0].err)} <button type="button" class="btn sm" data-wl="retry">${esc(jt('Retry','Повторить'))}</button></div>`);
  if(['all','news','results','following','tag'].includes(w.view)){
    if(WL.live.loading&&!WL.live.at)notes.push(`<div class="note" role="status">${esc(jt('Loading live headlines and results…','Загружаем свежие заголовки и результаты…'))}</div>`);
    else if(WL.live.at&&WL.live.failed&&WL.live.failed===WL.live.total)notes.push(`<div class="note">${esc(jt('Live ESPN data is unavailable right now; the embedded records are shown.','Живые данные ESPN сейчас недоступны; показаны встроенные записи.'))} <button type="button" class="btn sm" data-wl="retry">${esc(jt('Retry','Повторить'))}</button></div>`)}
  const fresh=WL.since&&w.view==='all'?list.filter(x=>x.ts>WL.since&&!x.own).length:0;
  const more=list.length>shown.length||!!(feed&&feed.next&&!feed.err);
  return `${notes.join('')}${fresh?`<div class="wl-fresh">${esc(jt('New since your last visit: ','Новое с прошлого визита: ')+fresh)}</div>`:''}
    ${shown.map(x=>wlCard(x)).join('')||`<div class="card empty">${esc(loading?jt('Loading…','Загрузка…'):wlEmptyText(w))}</div>`}
    ${more?`<div class="btns wl-morerow" id="wlsent"><button type="button" class="btn" data-wl="more">${esc(feed&&feed.loading?jt('Loading…','Загрузка…'):jt('Show more','Показать ещё'))}</button></div>`:''}`}
function wlToolbar(w){const st=wlStore();
  return `${jmTabs('wall',WL_FILTERS.map(([v,en,ru])=>[v,jt(en,ru)]),w.view)}
    <div class="jm-filters"><div class="chips wl-sports">${['all',...DH_SPORT_ORDER].map(s=>`<button type="button" class="chip${st.sport===s?' on':''}" data-wl="sport" data-v="${s}" aria-pressed="${st.sport===s}">${esc(s==='all'?jt('All sports','Все виды'):wlSportName(s))}</button>`).join('')}</div></div>
    <div class="jm-filters"><input type="search" class="wl-search" data-wlf="q" maxlength="60" value="${esc(WL.q)}" placeholder="${esc(jt('Search the wall: text, team, #tag','Поиск по ленте: текст, команда, #тег'))}" aria-label="${esc(jt('Search the wall','Поиск по ленте'))}"><label class="wl-demo"><input type="checkbox" data-wlf="demo" ${st.demo?'checked':''}> ${esc(jt('Show demo items','Показывать демо-материалы'))}</label></div>`}
function wlPillHtml(){const n=WL.srvNew+WL.hold.size;return n?`<button type="button" class="btn pri sm wl-pill" data-wl="pill" role="status">↑ ${esc(jt('New posts: ','Новых записей: ')+n)}</button>`:''}
function wlSingle(w){const k=w.key,back=`<div class="crumb"><a href="#wall">${esc(jt('Wall','Лента'))}</a> / ${esc(jt('Post','Запись'))}</div>`;
  const it=wlFind(k);if(it)return back+wlCard(it,{single:true});
  let msg=jt('This post was not found.','Запись не найдена.');
  if(k.startsWith('w_')){if(!wlShared())msg=jt('This link points to the shared wall. Sign in with an account aged 18 or over to open it.','Ссылка ведёт в общую ленту. Чтобы открыть её, войдите в аккаунт участника от 18 лет.');
    else{const o=WL.srv.single[k];msg=!o||o.loading?jt('Loading…','Загрузка…'):o.err||msg}}
  else if(k.startsWith('l_'))msg=jt('This post exists only in the browser where it was written.','Эта запись есть только в браузере, где её написали.');
  else if(k.startsWith('e.')||k.startsWith('r.'))msg=WL.live.at&&!WL.live.loading?jt('This item is no longer in the live feed.','Этого материала уже нет в живой ленте.'):jt('Loading…','Загрузка…');
  return `${back}<div class="card empty">${esc(msg)}${k.startsWith('w_')&&!wlShared()?` <a href="#signin">${esc(jt('Sign in','Войти'))}</a>`:''}</div>`}
function wlBody(w){
  if(w.view==='post')return wlSingle(w);
  return wlFeedHtml(w)}

/* ---------- page ---------- */
function wlVisit(){if(WL.visit)return;WL.visit=true;const st=wlStore();WL.since=st.seen||0;st.seen=Date.now();WL.hiddenNow={};wlSave()}
function wlHere(){const{r,p}=parseRoute();return r==='wall'?wlWhere(p):null}
function wlFocusInfo(){const a=document.activeElement,k=a&&a.dataset&&a.dataset.wlf;if(!k)return null;let s=null,e=null;try{s=a.selectionStart;e=a.selectionEnd}catch(x){}return{k,s,e}}
function wlRefocus(f){if(!f)return;const el=[...document.querySelectorAll('[data-wlf]')].find(x=>x.dataset.wlf===f.k);if(!el||el===document.activeElement)return;el.focus({preventScroll:true});if(f.s!=null)try{el.setSelectionRange(f.s,f.e)}catch(x){}}
function wlKeep(fn){const f=wlFocusInfo();fn();wlRefocus(f)}
function wlView(path){const w=wlWhere(path);wlVisit();
  if(WL.srv.owner!==wlOwner()){WL.srv={owner:wlOwner(),posts:{},authors:{},feeds:{},comments:{},single:{},gone:{},asked:{}};WL.srvNew=0}
  if(WL.path!==path){WL.path=path;WL.n=WL_PAGE;WL.menu={};WL.pick={}}
  WL.refocus=wlFocusInfo();
  const title=jt('Wall','Лента'),sub=jt('Live headlines, results, records and members’ posts in one feed','Заголовки, результаты, записи и посты участников в одной ленте');
  let head='';
  if(w.view==='tag')head=w.tag?`<div class="wl-pagehead"><h2>#${esc(w.tag)}</h2><a class="btn sm" href="#wall">${esc(jt('Whole feed','Вся лента'))}</a></div>`:'';
  else if(w.view==='mine')head=`<div class="wl-pagehead"><h2>${esc(jt('My wall','Моя стена'))}</h2><a class="btn sm" href="#wall">${esc(jt('Whole feed','Вся лента'))}</a></div>`;
  else if(w.view==='user'){const a=WL.srv.authors[w.id];head=wlShared()?`<div class="wl-pagehead"><h2>${esc(a?a.name:jt('Member’s wall','Стена участника'))}</h2>${a&&a.listed?`<a class="btn sm" href="${lk('u',a.username)}">${esc(jt('Profile','Профиль'))}</a>`:''}<a class="btn sm" href="#wall">${esc(jt('Whole feed','Вся лента'))}</a></div>`:`<div class="note">${wlModeNote()}</div>`}
  const compose=w.view==='all'||w.view==='posts'||w.view==='mine'||w.view==='following';
  const main=w.view==='post'?`<div id="wlfeed">${wlBody(w)}</div>`
    :`${head}${compose?wlComposer():''}${w.view==='all'||w.view==='following'?`<div id="wldigest">${wlDigest()}</div>`:''}${wlToolbar(w)}<div id="wlfeed">${wlBody(w)}</div>`;
  return jmShell(title,sub,`<div class="wl"><div id="wlpill" class="wl-pillrow">${w.view==='post'?'':wlPillHtml()}</div><div class="wl-grid"><div class="wl-main">${main}</div><aside class="wl-side" id="wlside">${wlSide()}</aside></div></div>`)}
function wlNeed(){const w=wlHere();if(!w)return;
  if(!WL.live.loading&&(!WL.live.at||Date.now()-WL.live.at>3e5))wlLoadLive().then(()=>{});
  wlQueries(w).forEach(q=>{const f=wlFeed(q);if(!f||(Date.now()-f.at>(f.err?3e4:12e4)&&WL.n===WL_PAGE))wlFeedLoad(q)});
  if(w.view==='post'&&w.key.startsWith('w_')&&wlShared()){const o=WL.srv.single[w.key];if(!o||Date.now()-o.at>3e4)wlSingleLoad(w.key)}
  if(w.view==='bookmarks')wlMarksLoad()}
function wlAfter(){wlRefocus(WL.refocus);WL.refocus=null;wlNeed();wlObserve()}
function wlPaintPill(){const w=wlHere(),el=document.getElementById('wlpill');if(w&&el)el.innerHTML=w.view==='post'?'':wlPillHtml()}
/* refresh the parts that depend on data, leaving the composer and the toolbar alone */
function wlPaint(){const w=wlHere(),feed=document.getElementById('wlfeed');if(!w||!feed)return;
  wlKeep(()=>{feed.innerHTML=wlBody(w);const d=document.getElementById('wldigest');if(d)d.innerHTML=wlDigest();const s=document.getElementById('wlside');if(s)s.innerHTML=wlSide();wlPaintPill()});
  wlObserve()}
function wlPaintCard(key){const w=wlHere();if(!w)return;const el=[...document.querySelectorAll('#wlfeed [data-wlkey]')].find(x=>x.dataset.wlkey===key),it=wlFind(key);
  if(!el||!it){wlPaint();return}wlKeep(()=>{el.outerHTML=wlCard(it,{single:w.view==='post'})})}
function wlMore(){const w=wlHere();if(!w||w.view==='post')return;const{list,pager,feed}=wlList(w);
  if(list.length>WL.n){WL.n+=WL_PAGE;wlPaint();return}
  if(feed&&feed.next&&!feed.loading&&!feed.err){WL.n+=WL_PAGE;wlFeedLoad(pager,true)}}
function wlObserve(){if(WL.io){WL.io.disconnect();WL.io=null}const el=document.getElementById('wlsent');if(!el||typeof IntersectionObserver!=='function')return;
  try{WL.io=new IntersectionObserver(es=>{if(es.some(x=>x.isIntersecting)){if(WL.io)WL.io.disconnect();setTimeout(wlMore,150)}},{rootMargin:'200px'});WL.io.observe(el)}catch(e){}}

/* ---------- actions ---------- */
const wlTrim=(obj,max)=>{const k=Object.keys(obj);if(k.length>max)k.slice(0,k.length-max).forEach(x=>delete obj[x])};
async function wlReact(key,kind){const it=wlFind(key);if(!it)return;
  if(it.kind==='server'){try{const r=await acApi('wallreact',{id:key,kind});Object.assign(WL.srv.posts[key],r)}catch(e){wlFail(e)}}
  else{const st=wlStore();if(kind)st.react[key]=kind;else delete st.react[key];wlTrim(st.react,500);wlSave()}
  wlPaintCard(key)}
function wlToggleMark(key){const st=wlStore();if(st.marks[key])delete st.marks[key];else{const it=wlFind(key);if(!it)return;
    const keep=it.kind==='item'?{cat:it.cat,ts:it.ts,sport:it.sport,source:it.source,srcKey:it.srcKey,label:it.label,title:it.title,text:cut(it.text||'',400),href:it.href,ext:it.ext,tags:it.tags,teams:it.teams,players:it.players,comps:it.comps}:null;
    st.marks[key]=keep?{ts:Date.now(),snap:keep}:{ts:Date.now()};wlTrim(st.marks,200);toast(jt('Saved to bookmarks (in this browser)','Добавлено в закладки (в этом браузере)'))}
  wlSave();const w=wlHere();if(w&&w.view==='bookmarks')wlPaint();else{wlPaintCard(key);const s=document.getElementById('wlside');if(s)s.innerHTML=wlSide()}}
function wlShare(key){const url=location.origin+location.pathname+'#wall/post/'+encodeURIComponent(key);
  const local=key.startsWith('l_')?jt('This post exists only in this browser, so the link works only here.','Запись есть только в этом браузере, поэтому ссылка работает только здесь.'):'';
  (navigator.clipboard?navigator.clipboard.writeText(url):Promise.reject()).then(()=>toast(local||jt('Link copied','Ссылка скопирована'))).catch(()=>{window.prompt(local||jt('Copy this link','Скопируйте ссылку'),url)})}
function wlOpenComments(key){const w=wlHere();if(w&&w.view==='post')return;WL.open[key]=!WL.open[key];
  if(WL.open[key]&&key.startsWith('w_')&&wlShared()){const o=WL.srv.single[key];if(!o||Date.now()-o.at>15e3)wlSingleLoad(key,()=>wlPaintCard(key))}
  wlPaintCard(key)}
async function wlDelete(key){if(!window.confirm(jt('Delete this post? This cannot be undone.','Удалить запись? Отменить будет нельзя.')))return;
  if(key.startsWith('w_')){try{await acApi('walldelete',{id:key})}catch(e){wlFail(e);return}delete WL.srv.posts[key];WL.srv.gone[key]=true;Object.values(WL.srv.feeds).forEach(f=>{f.ids=f.ids.filter(x=>x!==key)})}
  else{const st=wlStore();st.posts=st.posts.filter(p=>p.id!==key);delete st.comments[key];delete st.react[key];delete st.votes[key]}
  delete wlStore().marks[key];wlSave();toast(jt('Post deleted','Запись удалена'));const w=wlHere();if(w&&w.view==='post')location.hash='#wall';else wlPaint()}
async function wlDeleteComment(key,cid){if(!window.confirm(jt('Delete this comment?','Удалить комментарий?')))return;
  if(key.startsWith('w_')){try{await acApi('walluncomment',{id:key,comment:cid})}catch(e){wlFail(e);return}await wlSingleLoad(key,()=>{const p=WL.srv.posts[key];if(p)p.comments=(WL.srv.comments[key]||[]).filter(c=>!c.gone).length;wlPaintCard(key)})}
  else{const st=wlStore();let l=(st.comments[key]||[]);const c=l.find(x=>x.id===cid);if(!c)return;
    if(l.some(x=>x.parent===cid))Object.assign(c,{gone:true,text:''});else{l=l.filter(x=>x.id!==cid);if(c.parent){const root=l.find(x=>x.id===c.parent);if(root&&root.gone&&!l.some(x=>x.parent===root.id))l=l.filter(x=>x!==root)}}
    if(l.length)st.comments[key]=l;else delete st.comments[key];wlSave();wlPaintCard(key)}}
async function wlVote(key,i){
  if(key.startsWith('w_')){try{const r=await acApi('wallvote',{id:key,option:i});WL.srv.posts[key].poll=r.poll}catch(e){wlFail(e);if(e.status===409){await wlSingleLoad(key,()=>{})}}}
  else{const st=wlStore();if(st.votes[key]==null){st.votes[key]=i;wlSave()}}
  wlPaintCard(key)}
function wlRepostModal(key){const it=wlFind(key);if(!it)return;
  modal(`<form data-wlform="repost" data-k="${esc(key)}"><div class="blk-h">${esc(jt('Repost to my wall','Репост на мою стену'))}<button type="button" class="icon-btn" data-sh="close" aria-label="${esc(jt('Close','Закрыть'))}">✕</button></div>
    <div class="wl-quote"><div class="wl-quote-h"><b>${esc(it.source)}</b> ${wlLabel(it.label)}</div><p>${esc(cut(it.title||it.text||(it.attach&&it.attach.title)||(it.repost&&it.repost.card&&it.repost.card.title)||'',220))}</p></div>
    <textarea class="wl-modal-t" name="text" maxlength="1200" rows="3" placeholder="${esc(jt('Add a comment (optional)','Ваш комментарий (необязательно)'))}" aria-label="${esc(jt('Repost comment','Комментарий к репосту'))}"></textarea>
    <div class="faint wl-small">${wlModeNote()}</div><div class="ac-err" role="alert"></div><div class="btns"><button class="btn pri" type="submit">${esc(jt('Repost','Репост'))}</button></div></form>`,'wide')}
function wlReportModal(key,cid){modal(`<form data-wlform="report" data-k="${esc(key)}" data-c="${esc(cid||'')}"><div class="blk-h">${esc(cid?jt('Report this comment','Пожаловаться на комментарий'):jt('Report this post','Пожаловаться на запись'))}<button type="button" class="icon-btn" data-sh="close" aria-label="${esc(jt('Close','Закрыть'))}">✕</button></div>
  <label class="wl-block">${esc(jt('What happened?','Что произошло?'))}<textarea class="wl-modal-t" name="reason" required minlength="5" maxlength="500" rows="3"></textarea></label>
  <label class="wl-demo"><input type="checkbox" name="block"> ${esc(jt('Also block this member','Также заблокировать участника'))}</label>
  <div class="ac-err" role="alert"></div><div class="btns"><button class="btn pri" type="submit">${esc(jt('Send report','Отправить жалобу'))}</button></div></form>`,'wide')}
const wlCardOf=it=>({kind:it.key[0]==='n'?'news':it.key[0]==='e'?'espn':'result',key:it.key,title:String(it.title).slice(0,200),source:String(it.source).slice(0,60),label:['real','demo','derived'].includes(it.label)?it.label:'',sport:it.sport||'',url:it.ext||''});
function wlAddLocal(p){const st=wlStore();st.posts.unshift(Object.assign({id:wlNewId('l_'),ts:Date.now(),edited:0,text:'',sport:'',attach:null,poll:null,repost:null},p));
  st.posts.splice(200).forEach(x=>{delete st.comments[x.id];delete st.react[x.id];delete st.votes[x.id]});wlSave()}
async function wlSend(body){const r=await acApi('wallpost',body);wlTake({posts:[r.post],authors:r.authors});const id=r.post.id,me=acUser().id;
  ['', 'by='+me, ...r.post.tags.map(t=>'tag='+encodeURIComponent(t))].forEach(q=>{const f=wlFeed(q);if(f&&!f.ids.includes(id))f.ids.unshift(id)});return r}
async function wlSubmitPost(){const d=wlStore().draft,typed=d.text,text=String(d.text||'').trim();
  const poll=d.poll?d.poll.map(x=>x.trim()).filter(Boolean):null;
  if(!text&&!d.attach)throw new Error(jt('Write something, or attach a match, team or player.','Напишите текст или прикрепите матч, команду или игрока.'));
  if(poll){if(!text)throw new Error(jt('Write the poll question in the post text.','Напишите вопрос опроса в тексте записи.'));if(poll.length<2||new Set(poll.map(x=>x.toLowerCase())).size!==poll.length)throw new Error(jt('A poll needs 2 to 4 different options.','В опросе нужно от 2 до 4 разных вариантов.'))}
  const attach=d.attach?{type:d.attach.type,ref:d.attach.ref,title:String(d.attach.title).slice(0,120)}:null;
  if(wlShared())await wlSend({text,sport:d.sport||'',attach,poll:poll?{options:poll}:null});
  else wlAddLocal({text,sport:d.sport||'',attach,poll});
  const st=wlStore();if(st.draft.text===typed)st.draft={text:'',sport:d.sport||'',attach:null,poll:null};WL.panel='';WL.att.q='';WL.q='';
  if(st.sport!=='all'&&st.sport!==d.sport)st.sport='all';wlSave();
  toast(wlShared()?jt('Posted to the wall','Опубликовано в ленте'):jt('Posted. Visible only in this browser.','Опубликовано. Видно только в этом браузере.'));}
async function wlSubmit(f){const kind=f.dataset.wlform,key=f.dataset.k,cid=f.dataset.c;
  if(kind==='post'){WL.busy=true;try{await wlSubmitPost()}finally{WL.busy=false}render();return}
  if(kind==='comment'){const text=String(WL.cdraft[key]||'').trim();if(!text)return;const parent=WL.reply[key]||'';
    if(key.startsWith('w_')){const r=await acApi('wallcomment',parent?{id:key,text,parent}:{id:key,text});Object.assign(WL.srv.authors,r.authors);(WL.srv.comments[key]||(WL.srv.comments[key]=[])).push(r.comment);if(WL.srv.posts[key])WL.srv.posts[key].comments++}
    else{const st=wlStore(),l=st.comments[key]||(st.comments[key]=[]);const to=parent&&l.find(c=>c.id===parent&&!c.gone);
      l.push({id:wlNewId('lc_'),ts:Date.now(),edited:0,text:text.slice(0,600),parent:to?to.parent||to.id:'',replyTo:to?'me':''});if(l.length>100)l.splice(0,l.length-100);wlTrim(st.comments,200);wlSave()}
    delete WL.cdraft[key];delete WL.reply[key];wlPaintCard(key);return}
  if(kind==='cedit'){const text=String(WL.cedit&&WL.cedit.text||'').trim();if(!text)return;
    if(key.startsWith('w_')){const r=await acApi('walleditcomment',{id:key,comment:cid,text});const l=WL.srv.comments[key]||[];const i=l.findIndex(c=>c.id===cid);if(i>=0)l[i]=r.comment}
    else{const c=(wlStore().comments[key]||[]).find(x=>x.id===cid);if(c){c.text=text.slice(0,600);c.edited=Date.now();wlSave()}}
    WL.cedit=null;wlPaintCard(key);return}
  if(kind==='edit'){const text=String(WL.edit[key]||'').trim();
    if(key.startsWith('w_'))wlTake(await acApi('walledit',{id:key,text}).then(r=>({posts:[r.post],authors:r.authors})));
    else{const p=wlStore().posts.find(x=>x.id===key);if(!p)return;if(!text&&(p.poll||(!p.attach&&!p.repost)))throw new Error(jt('The post cannot be empty.','Запись не может быть пустой.'));p.text=text.slice(0,1200);p.edited=Date.now();wlSave()}
    delete WL.edit[key];wlPaintCard(key);return}
  if(kind==='repost'){const it=wlFind(key);if(!it)return;const text=f.elements.text.value.trim();
    if(wlShared()){if(it.kind==='local')return;await wlSend({text,sport:it.sport||'',repost:it.kind==='server'?{id:key}:{card:wlCardOf(it)}})}
    else{let rp;if(it.kind==='local'){const o=wlStore().posts.find(x=>x.id===key);rp=o.repost&&!o.text?o.repost:{id:key}}else rp={card:wlCardOf(it)};wlAddLocal({text,sport:it.sport||'',repost:rp})}
    closeModal();toast(jt('Reposted to your wall','Репост добавлен на вашу стену'));wlPaint();return}
  if(kind==='report'){const reason=f.elements.reason.value.trim(),block=f.elements.block.checked;
    const r=await acApi('wallreport',cid?{id:key,comment:cid,reason}:{id:key,reason});
    if(block){const name=(WL.srv.authors[r.about]||{}).name||'';await acApi('block',{user:r.about,blocked:true});AC.blocked.push({id:r.about,name});WL.srv.feeds={};WL.srv.posts={};WL.srv.authors={};WL.srv.comments={};WL.srv.single={}}
    else if(!cid){const st=wlStore();st.hidden[key]=Date.now();wlSave()}
    closeModal();toast(block?jt('Reported and blocked','Жалоба отправлена, участник заблокирован'):jt('Report sent. Thank you.','Жалоба отправлена. Спасибо.'));
    const w=wlHere();if(w&&w.view==='post'&&(block||!cid))location.hash='#wall';else{wlPaint();wlNeed()}}}

document.addEventListener('submit',async e=>{const f=e.target.closest&&e.target.closest('[data-wlform]');if(!f)return;e.preventDefault();
  const btn=f.querySelector('[type="submit"]');if(btn&&btn.disabled)return;if(btn)btn.disabled=true;acShowError(f,'');
  try{await wlSubmit(f)}catch(err){if(err.status===401){wlFail(err);return}acShowError(f,err.message)}finally{if(btn)btn.disabled=false}});

document.addEventListener('click',async e=>{const b=e.target.closest&&e.target.closest('[data-wl]');if(!b)return;e.preventDefault();
  const a=b.dataset.wl,key=b.dataset.k,v=b.dataset.v,cid=b.dataset.c,st=wlStore(),d=st.draft;
  if(a==='sport'){st.sport=v;WL.n=WL_PAGE;wlSave();render()}
  else if(a==='more')wlMore();
  else if(a==='pill'){const server=WL.srvNew>0;WL.hold.clear();WL.srvNew=0;WL.n=WL_PAGE;wlPaint();if(server)await wlFeedLoad('');const top=document.getElementById('wlfeed');if(top&&top.scrollIntoView)top.scrollIntoView({behavior:'smooth',block:'start'})}
  else if(a==='retry'){WL.srv.feeds={};WL.live.at=0;DH.mem.clear();wlNeed();wlPaint()}
  else if(a==='menu'){WL.menu[key]=!WL.menu[key];wlPaintCard(key)}
  else if(a==='hide'){st.hidden[key]=Date.now();wlTrim(st.hidden,500);WL.hiddenNow[key]=true;delete WL.menu[key];wlSave();wlPaintCard(key);const s=document.getElementById('wlside');if(s)s.innerHTML=wlSide()}
  else if(a==='unhide'){delete st.hidden[key];delete WL.hiddenNow[key];wlSave();wlPaint()}
  else if(a==='unhideall'){st.hidden={};WL.hiddenNow={};wlSave();wlPaint()}
  else if(a==='mute'){const it=wlFind(key);if(!it)return;st.muted[it.srcKey]=it.source;delete WL.menu[key];wlSave();toast(jt('Hidden. You can undo this in the side panel.','Скрыто. Вернуть можно в боковой панели.'));const w=wlHere();if(w&&w.view==='post')location.hash='#wall';else wlPaint()}
  else if(a==='unmute'){delete st.muted[v];wlSave();wlPaint()}
  else if(a==='bm')wlToggleMark(key);
  else if(a==='share')wlShare(key);
  else if(a==='like'){const it=wlFind(key);if(it)await wlReact(key,wlReactions(it).mine?'':'like')}
  else if(a==='pick'){WL.pick[key]=!WL.pick[key];wlPaintCard(key)}
  else if(a==='react'){const it=wlFind(key);if(!it)return;delete WL.pick[key];await wlReact(key,wlReactions(it).mine===v?'':v)}
  else if(a==='comments')wlOpenComments(key);
  else if(a==='reply'){WL.reply[key]=cid;wlPaintCard(key);wlRefocus({k:'c:'+key})}
  else if(a==='noreply'){delete WL.reply[key];wlPaintCard(key)}
  else if(a==='cedit'){const it=wlFind(key),c=it&&(wlComments(it)||[]).find(x=>x.id===cid);if(c){WL.cedit={key,cid,text:c.text};wlPaintCard(key);wlRefocus({k:'ce:'+cid})}}
  else if(a==='ccancel'){WL.cedit=null;wlPaintCard(key)}
  else if(a==='cdel')await wlDeleteComment(key,cid);
  else if(a==='creport')wlReportModal(key,cid);
  else if(a==='report'){delete WL.menu[key];wlPaintCard(key);wlReportModal(key,'')}
  else if(a==='edit'){const it=wlFind(key);if(it){WL.edit[key]=it.text;delete WL.menu[key];wlPaintCard(key);wlRefocus({k:'e:'+key})}}
  else if(a==='ecancel'){delete WL.edit[key];wlPaintCard(key)}
  else if(a==='del')await wlDelete(key);
  else if(a==='repost')wlRepostModal(key);
  else if(a==='vote')await wlVote(key,+v);
  else if(a==='attopen'){WL.panel=WL.panel==='att'?'':'att';render();wlRefocus({k:'att'})}
  else if(a==='attach'){d.attach={type:b.dataset.type,ref:b.dataset.ref,title:b.dataset.title};WL.panel='';WL.att.q='';wlSave();render()}
  else if(a==='attclear'){d.attach=null;wlSave();render()}
  else if(a==='pollopen'){d.poll=['',''];wlSave();render()}
  else if(a==='polladd'){if(d.poll&&d.poll.length<4){d.poll.push('');wlSave();render()}}
  else if(a==='pollremove'){if(d.poll&&d.poll.length>2){d.poll.splice(+v,1);wlSave();render()}}
  else if(a==='pollclose'){d.poll=null;wlSave();render()}
  else if(a==='mfollow'){b.disabled=true;try{await acApi('follow',{user:v,follow:true});if(WL.srv.authors[v])WL.srv.authors[v].following=true;Object.values(WL.srv.posts).forEach(p=>{if(p.by===v)p.followed=true});delete WL.srv.feeds['scope=following'];toast(jt('Following','Вы подписаны'));wlPaint();wlNeed()}catch(err){b.disabled=false;wlFail(err)}}});

function wlTyped(e){const t=e.target,f=t&&t.dataset&&t.dataset.wlf;if(!f)return;const st=wlStore(),d=st.draft;
  if(f==='draft'){d.text=t.value;wlSave();const c=document.getElementById('wlcount');if(c)c.textContent=t.value.length+'/1200'}
  else if(f==='q'){if(WL.q===t.value)return;WL.q=t.value;WL.n=WL_PAGE;const w=wlHere(),box=document.getElementById('wlfeed');if(w&&box){box.innerHTML=wlBody(w);wlObserve()}}
  else if(f==='att'){WL.att.q=t.value;const box=document.getElementById('wlatt');if(box)box.innerHTML=wlAttachResults()}
  else if(f.startsWith('p:')){if(d.poll){d.poll[+f.slice(2)]=t.value;wlSave()}}
  else if(f.startsWith('c:'))WL.cdraft[f.slice(2)]=t.value;
  else if(f.startsWith('ce:')){if(WL.cedit)WL.cedit.text=t.value}
  else if(f.startsWith('e:'))WL.edit[f.slice(2)]=t.value}
document.addEventListener('input',wlTyped);
document.addEventListener('change',e=>{const t=e.target,f=t&&t.dataset&&t.dataset.wlf;if(!f)return;const st=wlStore();
  if(f==='dsport'){st.draft.sport=t.value;wlSave()}
  else if(f==='atype'){WL.att.type=t.value;const box=document.getElementById('wlatt');if(box)box.innerHTML=wlAttachResults()}
  else if(f==='demo'){st.demo=t.checked;wlSave();wlPaint()}});
document.addEventListener('keydown',e=>{const t=e.target,f=t&&t.dataset&&t.dataset.wlf;if(!f||e.key!=='Enter')return;
  if(f==='att'||f==='q'){e.preventDefault();return}
  if((e.ctrlKey||e.metaKey)&&t.form&&t.form.requestSubmit){e.preventDefault();t.form.requestSubmit()}});
window.addEventListener('hashchange',()=>{if(!/^#\/?wall(\/|$)/.test(location.hash)){WL.visit=false;WL.path=null}});
/* quiet background refresh, only while the wall is open and visible */
setInterval(()=>{if(document.hidden||!wlHere())return;const now=Date.now();
  if(WL.live.at&&now-WL.live.at>3e5)wlLoadLive();
  if(wlShared()&&now-WL.headAt>55e3)wlHead()},30000);

jmPage('wall',{title:['Wall','Лента'],nav:'main',order:8,icon:'M4 4h16v6H4zM4 14h7v6H4zM15 14h5M15 17h5M15 20h5',view:wlView,after:wlAfter});
