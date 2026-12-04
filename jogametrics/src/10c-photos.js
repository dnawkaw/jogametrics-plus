/* =====================================================================
   Player photo finder — fills avatars that are still showing initials.
   Any avatar rendered with data-pn (name), data-ps (sport) and optionally
   data-pc (club) is looked up, in order:
     1. TheSportsDB player search — accepted only for the same name, same sport,
        and (when a club is known) the same club, or a single exact-name match
     2. Wikipedia page summary — accepted only for the same name and a description
        that names the sport (e.g. "Austrian footballer"); "<name> (footballer)" etc.
        is tried when the plain title is ambiguous
   Nothing verified → the initials stay. Results are remembered per browser.
   ===================================================================== */
const PH_SPORT={soccer:{tsdb:'Soccer',re:/foot ?ball|soccer/i,dis:['footballer','soccer']},basketball:{tsdb:'Basketball',re:/basketball/i,dis:['basketball']},
  hockey:{tsdb:'Ice Hockey',re:/ice hockey/i,dis:['ice hockey']},tennis:{tsdb:'Tennis',re:/tennis/i,dis:['tennis']},volleyball:{tsdb:'Volleyball',re:/volleyball/i,dis:['volleyball']}};
const PH={mem:new Map(),q:[],busy:0,key:'jm.photos.v1',queued:new Set(),bad:new Set(),req:[],off:{},later:new Map(),timer:0};
/* the proxy allows about 90 requests a minute per visitor: photos may take a third, the rest stays for scores */
const PH_PER_MIN=30,PH_RETRY=5*60e3;
(function(){try{const o=JSON.parse(localStorage.getItem(PH.key)||'{}');const now=Date.now();Object.entries(o).forEach(([k,v])=>{if(v&&(v.u||now-v.t<7*864e5))PH.mem.set(k,v)})}catch(e){}})();
function phSave(){try{const o={};[...PH.mem.entries()].slice(-800).forEach(([k,v])=>o[k]=v);localStorage.setItem(PH.key,JSON.stringify(o))}catch(e){}}
const phKey=(n,s)=>fold(n)+'|'+s;
const phSame=(a,b)=>{const x=fold(a).replace(/[^a-z0-9 ]/g,' ').replace(/\s+/g,' ').trim(),y=fold(b).replace(/[^a-z0-9 ]/g,' ').replace(/\s+/g,' ').trim();return !!x&&x===y};

/* an error other than "no such record" says nothing about the player, so it is marked transient */
async function phGet(route,p){
  const net=dhPeek(route,p)===undefined;
  if(net){if(Date.now()<(PH.off[route]||0))throw Object.assign(new Error('photo source paused'),{transient:true});PH.req.push(Date.now())}
  try{return await dhGet(route,p)}
  catch(e){if(e&&e.status!==404&&e.status!==400){e.transient=true;if(e.status===429||e.status===503)PH.off[route]=Date.now()+60e3}throw e}
}
async function phTsdb(name,sport,club){
  const S=PH_SPORT[sport];if(!S||!/^[\p{L}\p{N} .'-]{2,40}$/u.test(name))return'';
  const d=await phGet('tsdbsearch',{q:name});
  const c=(d.player||[]).filter(p=>p.strSport===S.tsdb&&(phSame(p.strPlayer,name)||(p.strPlayerAlternate&&phSame(p.strPlayerAlternate,name))));
  const withImg=c.filter(p=>p.strCutout||p.strThumb||p.strRender);
  let pick=null;
  if(club)pick=withImg.find(p=>llSim(club,p.strTeam)>=0.5||(p.strTeam2&&llSim(club,p.strTeam2)>=0.5));
  if(!pick&&c.length===1&&withImg.length===1)pick=withImg[0];
  return pick?dhSafeUrl(pick.strCutout||pick.strThumb||pick.strRender):'';
}
async function phWiki(name,sport){
  const S=PH_SPORT[sport];if(!S)return'';
  const titles=[name,...S.dis.map(d=>`${name} (${d})`)];
  for(const t of titles){
    if(!/^[\p{L}\p{N} .'()-]{2,80}$/u.test(t))continue;
    let d;try{d=await phGet('wikisum',{title:t})}catch(e){if(e&&e.transient)throw e;continue}
    if(!d||d.type!=='standard'||!d.thumbnail||!d.thumbnail.source)continue;
    const base=String(d.title||'').replace(/\s*\(.*\)$/,'');
    if(!phSame(base,name))continue;
    if(!S.re.test(d.description||''))continue;
    return dhSafeUrl(d.thumbnail.source);
  }
  return'';
}
async function phLookup(name,sport,club){
  const k=phKey(name,sport);const hit=PH.mem.get(k);if(hit)return hit.u;
  let u='',later=false;
  const failed=e=>{if(e&&e.transient)later=true};
  try{u=await phTsdb(name,sport,club)}catch(e){failed(e)}
  if(!u){try{u=await phWiki(name,sport)}catch(e){failed(e)}}
  /* only a real answer is remembered; after a failed request the player is asked about again later */
  if(u||!later){PH.mem.set(k,{u,t:Date.now()});phSave()}else PH.later.set(k,Date.now()+PH_RETRY);
  return u;
}
function phApply(u,name,sport){
  document.querySelectorAll('[data-pn]').forEach(el=>{
    if(PH.bad.has(u)||el.dataset.ps!==sport||!phSame(el.dataset.pn,name)||el.querySelector('img'))return;
    const img=document.createElement('img');img.src=u;img.alt=name;img.loading='lazy';img.referrerPolicy='no-referrer';img.dataset.onerror='rm';
    el.insertBefore(img,el.firstChild);el.dataset.pfound='1';
  })}
/* no verified photo: draw a club-colour shirt behind the initials, never someone else's face */
function phKit(name,sport){document.querySelectorAll('[data-pn]').forEach(el=>{
  if(el.dataset.ps!==sport||!phSame(el.dataset.pn,name)||el.querySelector('img')||el.classList.contains('kit'))return;
  el.style.setProperty('--kit',el.dataset.pc&&typeof tcol==='function'?tcol(cn(el.dataset.pc))[0]:`var(--${sport})`);el.classList.add('kit')})}
/* milliseconds until another lookup fits into the per-minute budget */
function phWait(){const now=Date.now();PH.req=PH.req.filter(t=>now-t<60e3);return PH.req.length<PH_PER_MIN?0:PH.req[0]+60e3-now}
function phPump(){
  while(PH.busy<2&&PH.q.length){
    const wait=phWait();
    if(wait){if(!PH.timer)PH.timer=setTimeout(()=>{PH.timer=0;phPump()},wait+50);return}
    const it=PH.q.shift(),k=phKey(it.n,it.s);
    /* the visitor has moved on: do not spend requests on avatars that are gone */
    if(![...document.querySelectorAll('[data-pn]')].some(el=>el.dataset.pn===it.n&&el.dataset.ps===it.s)){PH.queued.delete(k);continue}
    PH.busy++;
    phLookup(it.n,it.s,it.c).then(u=>{if(u)phApply(u,it.n,it.s);else phKit(it.n,it.s)}).finally(()=>{PH.busy--;PH.queued.delete(k);phPump()});
  }
}
function phScan(){
  document.querySelectorAll('[data-pn]').forEach(el=>{
    if(el.querySelector('img'))return;
    const n=el.dataset.pn,s=el.dataset.ps,c=el.dataset.pc||'';if(!n||!PH_SPORT[s])return;
    const k=phKey(n,s);const hit=PH.mem.get(k);
    if(hit){if(hit.u)phApply(hit.u,n,s);else phKit(n,s);return}
    if(Date.now()<(PH.later.get(k)||0)){phKit(n,s);return}
    if(PH.queued.has(k))return;PH.queued.add(k);PH.q.push({n,s,c});
  });
  phPump();
}
let _phT=null;const phSoon=()=>{clearTimeout(_phT);_phT=setTimeout(phScan,250)};
new MutationObserver(phSoon).observe(document.body,{childList:true,subtree:true});
/* an image that fails to load is removed by the CSP shim; look for a better one */
document.addEventListener('error',e=>{const t=e.target;if(t&&t.tagName==='IMG'&&t.closest&&t.closest('[data-pn]')){if(t.closest('[data-pfound]'))PH.bad.add(t.src);phSoon()}},true);
phSoon();
const phAttrs=(name,sport,club)=>name&&sport?` data-pn="${esc(name)}" data-ps="${esc(sport)}"${club?` data-pc="${esc(club)}"`:''}`:'';
