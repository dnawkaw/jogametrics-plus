/* =====================================================================
   Extension hub: the shared base of the newer sections (match centre,
   transfer market, statistics, notifications, news wall).
   - jmPage(route, def)  registers a page; the router and header pick it up
   - jt(en, ru)          label in the current interface language
   - jmNotify(n)         sends a notification to the notification centre
   - jmState(ns, def)    small persisted per-browser state
   - jmFollow / jmIsFollowed   one follow list for the whole site (SD.subs)
   - jm* chart and table helpers (inline SVG / HTML, strict-CSP safe)
   Every string that reaches these helpers is escaped here unless the
   parameter name ends in "Html".
   ===================================================================== */
const JM_PAGES={};
/* def: { view(p)->html, after?(p), title:[en,ru], nav?:'main'|'sub'|'bell', icon?:svgPathD, navKey? , alias?:[routes] } */
function jmPage(route,def){JM_PAGES[route]=Object.assign({route},def);(def.alias||[]).forEach(a=>JM_PAGES[a]=JM_PAGES[route])}

/* LANG is declared by 14-i18n.js further down the bundle; every caller runs at render time, after it. */
function jmLang(){try{return LANG}catch(e){return'en'}}
const jt=(en,ru)=>jmLang()==='en'?en:(ru==null?en:ru);
document.addEventListener('change',e=>{if(e.target&&e.target.id==='lang')setTimeout(()=>{jmNavLabels();render()},0)});

/* ---------- persisted state ---------- */
const _jmSt={};
function jmState(ns,def){if(_jmSt[ns])return _jmSt[ns];const saved=store.get('jm.ext.'+ns,null);
  return(_jmSt[ns]=Object.assign({},def,saved&&typeof saved==='object'?saved:{}))}
function jmSave(ns){if(_jmSt[ns])store.set('jm.ext.'+ns,_jmSt[ns])}

/* ---------- notifications (26-notify.js replaces jmNotify and drains the queue) ----------
   n = { key: unique string (used to de-duplicate), type: 'goal'|'start'|'final'|'transfer'|'injury'|'news'|'value'|'social'|'system',
         title, body, href: '#route', ts: ms, sport } */
const JM_NOTIFY_Q=[];
let jmNotify=n=>{JM_NOTIFY_Q.push(n)};

/* ---------- follows: teams (names), players (embedded ids), competitions (ids) ---------- */
const JM_FKIND={team:'teams',player:'players',comp:'comps'};
const jmFollows=kind=>SD.subs[JM_FKIND[kind]]||[];
const jmIsFollowed=(kind,id)=>jmFollows(kind).includes(kind==='player'?+id:String(id));
function jmFollow(kind,id){const key=JM_FKIND[kind];if(!key)return false;const v=kind==='player'?+id:String(id);const a=SD.subs[key]||(SD.subs[key]=[]);const i=a.indexOf(v);
  if(i>=0)a.splice(i,1);else a.push(v);persist();return i<0}
const jmFollowBtn=(kind,id,cls='sm')=>{const on=jmIsFollowed(kind,id);return `<button class="btn ${cls}${on?' pri':''}" data-jm="follow" data-kind="${kind}" data-id="${esc(id)}" aria-pressed="${on}">${on?'★ '+jt('Following','Подписка'):'☆ '+jt('Follow','Подписаться')}</button>`};

/* ---------- layout helpers ---------- */
const jmShell=(title,sub,bodyHtml,actionsHtml='')=>`<div class="jm"><div class="jm-head"><div><h1>${esc(title)}</h1>${sub?`<div class="muted">${esc(sub)}</div>`:''}</div>${actionsHtml?`<div class="jm-acts">${actionsHtml}</div>`:''}</div>${bodyHtml}</div>`;
const jmCard=(title,bodyHtml,subHtml='',cls='')=>`<section class="card pad jm-card ${cls}">${title?blkH(esc(title),subHtml):''}${bodyHtml}</section>`;
const jmKpi=(label,value,sub='')=>`<div class="card kpi"><div class="l">${esc(label)}</div><div class="v">${esc(value)}</div>${sub?`<div class="s">${esc(sub)}</div>`:''}</div>`;
const jmEmpty=t=>`<div class="card empty">${esc(t)}</div>`;
/* sub-navigation made of real links, so every view has its own URL */
const jmTabs=(route,list,cur)=>`<nav class="tabs jm-tabs">${list.map(([v,l])=>`<a class="${v===cur?'on':''}" href="${lk(route,v)}">${esc(l)}</a>`).join('')}</nav>`;
const jmParts=p=>String(p||'').split('/').filter(Boolean).map(x=>{try{return decodeURIComponent(x)}catch(e){return''}});

/* ---------- charts ---------- */
/* horizontal bars: items [{label, value, href?, sub?, color?, labelHtml?}] */
function jmBars(items,o={}){if(!items.length)return jmEmpty(jt('No data','Нет данных'));const max=o.max||Math.max(...items.map(i=>Math.abs(i.value)),1e-9);const f=o.fmt||(v=>String(Math.round(v*100)/100));
  return `<div class="jm-bars">${items.map(i=>{const lab=i.labelHtml||esc(i.label);return `<div class="jm-bar"><span class="jm-bar-l">${i.href?`<a class="tl" href="${esc(i.href)}">${lab}</a>`:lab}${i.sub?`<em>${esc(i.sub)}</em>`:''}</span><span class="jm-bar-t"><i style="width:${(Math.abs(i.value)/max*100).toFixed(1)}%;background:${i.color||(i.value<0?'var(--neg)':'var(--accent)')}"></i></span><b class="mono">${esc(f(i.value))}</b></div>`}).join('')}</div>`}
/* line chart: series [{name, color?, points:[[x,y],...]}]; o: {fmtX, fmtY, height, yMin, yMax, invert} */
const JM_COLORS=['var(--accent)','var(--basketball)','var(--soccer)','var(--volleyball)','var(--neg)','var(--tennis)'];
function jmLine(series,o={}){const s=series.filter(x=>x.points&&x.points.length);if(!s.length)return jmEmpty(jt('Not enough data for a chart','Мало данных для графика'));
  const W=640,H=o.height||220,L=48,R=12,T=10,B=24;const all=s.flatMap(x=>x.points);
  const x0=Math.min(...all.map(p=>p[0])),x1=Math.max(...all.map(p=>p[0]));let y0=o.yMin!=null?o.yMin:Math.min(...all.map(p=>p[1])),y1=o.yMax!=null?o.yMax:Math.max(...all.map(p=>p[1]));if(y0===y1){y0-=1;y1+=1}
  const X=v=>L+(W-L-R)*(x1===x0?.5:(v-x0)/(x1-x0)),Y=v=>{const k=(v-y0)/(y1-y0);return T+(H-T-B)*(o.invert?k:1-k)};
  const fy=o.fmtY||(v=>String(Math.round(v*10)/10)),fx=o.fmtX||(v=>String(v));let g='';
  for(let k=0;k<=4;k++){const v=y0+(y1-y0)*k/4,y=Y(v).toFixed(1);g+=`<line x1="${L}" x2="${W-R}" y1="${y}" y2="${y}" class="jm-grid"/><text x="${L-6}" y="${+y+4}" text-anchor="end" class="jm-ax">${esc(fy(v))}</text>`}
  g+=`<text x="${L}" y="${H-6}" class="jm-ax">${esc(fx(x0))}</text><text x="${W-R}" y="${H-6}" text-anchor="end" class="jm-ax">${esc(fx(x1))}</text>`;
  s.forEach((x,i)=>{const c=x.color||JM_COLORS[i%JM_COLORS.length];const pts=x.points.map(p=>X(p[0]).toFixed(1)+','+Y(p[1]).toFixed(1)).join(' ');
    g+=`<polyline points="${pts}" fill="none" style="stroke:${c};stroke-width:2;stroke-linejoin:round"/>`;
    if(x.points.length<=40)g+=x.points.map(p=>`<circle cx="${X(p[0]).toFixed(1)}" cy="${Y(p[1]).toFixed(1)}" r="2.6" style="fill:${c}"><title>${esc((x.name?x.name+' · ':'')+fx(p[0])+': '+fy(p[1]))}</title></circle>`).join('')});
  return `<div class="jm-chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(o.label||s.map(x=>x.name||'').join(', ')||'chart')}">${g}</svg>${s.length>1?`<div class="jm-legend">${s.map((x,i)=>`<span><i style="background:${x.color||JM_COLORS[i%JM_COLORS.length]}"></i>${esc(x.name||'')}</span>`).join('')}</div>`:''}</div>`}
/* donut: items [{label, value, color?}] */
function jmDonut(items,o={}){const it=items.filter(i=>i.value>0);const tot=sum(it,i=>i.value);if(!tot)return jmEmpty(jt('No data','Нет данных'));let a=0;const C=2*Math.PI*52;const f=o.fmt||(v=>String(v));
  const segs=it.map((i,n)=>{const len=i.value/tot*C;const s=`<circle r="52" cx="70" cy="70" fill="none" stroke-width="20" style="stroke:${i.color||JM_COLORS[n%JM_COLORS.length]}" stroke-dasharray="${len.toFixed(2)} ${(C-len).toFixed(2)}" stroke-dashoffset="${(-a).toFixed(2)}" transform="rotate(-90 70 70)"><title>${esc(i.label+': '+f(i.value))}</title></circle>`;a+=len;return s}).join('');
  return `<div class="jm-donut"><svg viewBox="0 0 140 140" role="img" aria-label="${esc(o.label||'distribution')}">${segs}<text x="70" y="75" text-anchor="middle" class="jm-donut-t">${esc(o.center!=null?o.center:f(tot))}</text></svg>
    <div class="jm-legend col">${it.map((i,n)=>`<span><i style="background:${i.color||JM_COLORS[n%JM_COLORS.length]}"></i>${esc(i.label)}<b class="mono">${esc(f(i.value))}</b><em>${Math.round(i.value/tot*100)}%</em></span>`).join('')}</div></div>`}
/* heat map: rows/cols labels, val(r,c)->number */
function jmHeat(rows,cols,val,o={}){const vs=rows.flatMap((_,r)=>cols.map((_,c)=>val(r,c)));const max=Math.max(...vs,1e-9);const f=o.fmt||(v=>String(v));
  return `<div class="tblw"><table class="jm-heat"><thead><tr><th>${esc(o.corner||'')}</th>${cols.map(c=>`<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${rows.map((rw,r)=>`<tr><th>${esc(rw)}</th>${cols.map((_,c)=>{const v=val(r,c);return `<td style="background:color-mix(in srgb,var(--accent) ${Math.round(v/max*70)}%,transparent)">${esc(f(v))}</td>`}).join('')}</tr>`).join('')}</tbody></table></div>`}
/* sortable, paged table.
   cols: [{k, label, r?:boolean, hide?:boolean, get(row)->sort value, html(row)->cell html}] */
const _jmTb={};
function jmTable(id,cols,rows,o={}){const st=_jmTb[id]||(_jmTb[id]={k:o.sort||null,d:o.dir||-1,n:o.page||25});_jmTb[id].args=[id,cols,rows,o];
  let rs=rows;const sc=cols.find(c=>c.k===st.k);
  if(sc&&sc.get)rs=rows.slice().sort((a,b)=>{const x=sc.get(a),y=sc.get(b);return(typeof x==='string'?x.localeCompare(y):x-y)*st.d});
  const shown=rs.slice(0,st.n);
  return `<div id="jmt-${id}">${rows.length?`<div class="tblw"><table class="ptbl jm-tbl"><thead><tr>${o.rank?'<th>#</th>':''}${cols.map(c=>`<th class="${c.r?'r':''}${c.hide?' hide-s':''}">${c.get?`<button class="jm-th${st.k===c.k?' on':''}" data-jm="sort" data-t="${id}" data-k="${c.k}">${esc(c.label)}${st.k===c.k?(st.d<0?' ▾':' ▴'):''}</button>`:esc(c.label)}</th>`).join('')}</tr></thead>
    <tbody>${shown.map((row,i)=>`<tr${o.rowClass?` class="${o.rowClass(row)}"`:''}>${o.rank?`<td class="mono faint">${i+1}</td>`:''}${cols.map(c=>`<td class="${c.r?'r mono':''}${c.hide?' hide-s':''}">${c.html(row)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
    ${rs.length>shown.length?`<div class="btns jm-more"><button class="btn sm" data-jm="more" data-t="${id}">${jt('Show more','Показать ещё')} (${rs.length-shown.length})</button></div>`:''}`:jmEmpty(o.empty||jt('Nothing found','Ничего не найдено'))}</div>`}
function jmTableRedraw(id){const st=_jmTb[id],el=document.getElementById('jmt-'+id);if(st&&el)el.outerHTML=jmTable(...st.args)}

document.addEventListener('click',e=>{const b=e.target.closest&&e.target.closest('[data-jm]');if(!b)return;const a=b.dataset.jm;
  if(a==='follow'){e.preventDefault();const on=jmFollow(b.dataset.kind,b.dataset.id);toast(on?jt('Subscribed: you will get notifications','Подписка оформлена: будут приходить уведомления'):jt('Unsubscribed','Подписка отменена'));render()}
  else if(a==='sort'){const st=_jmTb[b.dataset.t];if(!st)return;if(st.k===b.dataset.k)st.d=-st.d;else{st.k=b.dataset.k;st.d=-1}jmTableRedraw(b.dataset.t)}
  else if(a==='more'){const st=_jmTb[b.dataset.t];if(!st)return;st.n+=(st.args[3].page||25);jmTableRedraw(b.dataset.t)}});

/* ---------- header integration (called by 09-router-events.js) ---------- */
const jmTitle=d=>jt(d.title[0],d.title[1]);
function jmMountNav(){const nav=document.getElementById('nav'),acts=document.querySelector('.hdr-acts');if(!nav)return;
  const after=nav.querySelector('[data-r="data"]');let prev=after;
  Object.entries(JM_PAGES).filter(([r,d])=>r===d.route&&d.nav).sort((a,b)=>(a[1].order||50)-(b[1].order||50)).forEach(([r,d])=>{
    const a=document.createElement('a');a.href='#'+r;a.dataset.r=r;a.dataset.jmnav=r;
    const ico=d.icon?`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d.icon}" style="fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round"/></svg>`:'';
    if(d.nav==='bell'&&acts){a.className='icon-btn jm-bell';a.innerHTML=ico+'<b class="jm-badge" id="jmbadge" hidden></b>';acts.insertBefore(a,acts.firstChild)}
    else{a.innerHTML=ico+'<span></span>';if(d.nav==='main'&&prev){prev.after(a);prev=a}else(document.querySelector('.sub-links')||nav).appendChild(a)}});
  jmNavLabels()}
function jmNavLabels(){document.querySelectorAll('[data-jmnav]').forEach(a=>{const d=JM_PAGES[a.dataset.jmnav];if(!d)return;const s=a.querySelector('span');if(s)s.textContent=jmTitle(d);a.setAttribute('aria-label',jmTitle(d));a.title=jmTitle(d)})}
