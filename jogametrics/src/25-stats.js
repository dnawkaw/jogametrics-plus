/* =====================================================================
   Statistics (#stats): league analytics, tables, team profiles and
   comparison, player leaderboards, season simulator, match predictor,
   records, and live standings / leaders for other sports.
   Football numbers are computed from the embedded results (RES) plus any
   results synced at runtime; player numbers come from the embedded
   season statistics (PS) of the tracked players. Everything modelled
   (Elo, Poisson, simulations) is tagged DERIVED.
   ===================================================================== */
const ST2_LEAGUES=['epl','la-liga','serie-a','bundesliga','ligue-1'];
const ST2_EURO=['champions-league','europa-league'];
const ST2_NAT=['nations-league','world-cup','copa-america'];
const ST2_ICON='M3 20h18M6 20v-8M11 20V5M16 20v-11M21 20v-5';
const ST2={d:null,pl:new Map(),sim:new Map(),jobs:new Map(),typing:null};
const st2S=()=>jmState('st2',{comp:'epl',season:'',team:'',a:'',b:'',h:'',w:'',scomp:'epl',simn:5000,sigma:40,what:{},prog:{},formN:6,
  plseason:'',plcomp:'all',plpos:'all',plage:'all',plmin:10,plmetric:'g',plq:'',sport:'basketball',league:{},sm:{}});

/* ---------------- small helpers ---------------- */
const st2Fx=(v,d=2)=>isFinite(v)?v.toFixed(d):'–';
const st2Pc=(x,n,d=0)=>n?(x/n*100).toFixed(d)+'%':'–';
const st2Pp=(p,d=0)=>isFinite(p)?(p*100).toFixed(d)+'%':'–';
const st2Sg=(v,d=0)=>!isFinite(v)?'–':(v>0?'+':v<0?'−':'')+Math.abs(v).toFixed(d);
const st2Cls=v=>v>0?'pos':v<0?'neg':'faint';
const st2Date=t=>new Date(t).toLocaleDateString(jmLang()==='en'?'en-GB':'ru-RU',{day:'numeric',month:'short',year:'2-digit'});
const st2TL=n=>`<a class="tl" href="${lk('stats','teams',n)}">${esc(n)}</a>`;
const st2Team=(n,s=18)=>`<span class="st2-team">${crest(n,s)}${st2TL(n)}</span>`;
const st2Note=h=>`<div class="note st2-note">${h}</div>`;
const st2Median=a=>{if(!a.length)return NaN;const s=a.slice().sort((x,y)=>x-y),m=s.length>>1;return s.length%2?s[m]:(s[m-1]+s[m])/2};
const st2Dow=()=>jmLang()==='en'?['Mon','Tue','Wed','Thu','Fri','Sat','Sun']:['Пн','Вт','Ср','Чт','Пт','Сб','Вс'];
const st2SeasonLabel=s=>s==='all'?jt('All seasons','Все сезоны'):s;
const st2Season=()=>(FX&&FX.season)||'';

/* ---------------- data layer (cached until the results change) ---------------- */
function st2Data(){
  const key=RES.length+':'+MATCHES.length+':'+(typeof LL_SYNC!=='undefined'?LL_SYNC.at:0);
  if(ST2.d&&ST2.d.key===key)return ST2.d;
  const res=RES.map(r=>({t:r.t,h:r.h,a:r.a,hs:r.hs,as:r.as,comp:r.comp,cid:compCodeByName[r.comp]||'',short:r.short,season:r.season,
    eh:r.eh!==undefined?r.eh:eloOf(r.h),ea:r.ea!==undefined?r.ea:eloOf(r.a),neutral:r.short==='WC'||r.short==='CA'}));
  /* results synced after load are not in RES: add them and carry the same Elo formula forward */
  const elo=Object.assign({},ELO);const eg2=n=>elo[n]===undefined?1500:elo[n];
  MATCHES.filter(m=>m.src==='fx'&&m.synced&&m.st==='ft'&&!RESBY[m.ko+'|'+m.h+'|'+m.a]).sort((a,b)=>a.ko-b.ko).forEach(m=>{
    const eh=eg2(m.h),ea=eg2(m.a),e=1/(1+Math.pow(10,-(eh-ea+60)/400)),s=m.hs>m.as?1:m.hs<m.as?0:.5,gd=Math.abs(m.hs-m.as),k=20*(gd<=1?1:gd===2?1.5:(11+gd)/8);
    elo[m.h]=eh+k*(s-e);elo[m.a]=ea-k*(s-e);
    res.push({t:m.ko,h:m.h,a:m.a,hs:m.hs,as:m.as,comp:m.lg,cid:m.comp,short:m.short,season:st2Season(),eh,ea,neutral:false,mid:m.id})});
  res.sort((a,b)=>a.t-b.t);
  const byTeam={},cnt={};
  res.forEach(r=>{r.nh=cnt[r.h]||0;r.na=cnt[r.a]||0;cnt[r.h]=r.nh+1;cnt[r.a]=r.na+1;(byTeam[r.h]||(byTeam[r.h]=[])).push(r);(byTeam[r.a]||(byTeam[r.a]=[])).push(r)});
  const remaining=MATCHES.filter(m=>m.src==='fx'&&m.st!=='ft').sort((a,b)=>a.ko-b.ko);
  const teams=uniq(Object.keys(byTeam).concat(remaining.flatMap(m=>[m.h,m.a]))).sort((a,b)=>a.localeCompare(b));
  ST2.sim.clear();ST2.jobs.clear();
  return(ST2.d={key,res,byTeam,elo,remaining,teams,memo:new Map()});
}
function st2Memo(k,fn){const d=st2Data();let v=d.memo.get(k);if(v===undefined){v=fn(d);d.memo.set(k,v)}return v}
const st2Elo=n=>{const d=st2Data();return d.elo[n]!==undefined?d.elo[n]:1500};
const st2Type=n=>(TI[n]&&TI[n].type)||'club';
const st2TeamRows=n=>st2Data().byTeam[n]||[];

/* ---------------- competitions and seasons ---------------- */
const st2CompIds=()=>st2Memo('compids',d=>uniq(d.res.map(r=>r.cid).filter(Boolean)).sort((a,b)=>{
  const o=ST2_LEAGUES.concat(ST2_EURO,ST2_NAT);const i=x=>{const k=o.indexOf(x);return k<0?99:k};return i(a)-i(b)}));
const st2CompName=c=>c==='top5'?jt('Top-5 leagues','Топ-5 лиг'):c==='all'?jt('All competitions','Все турниры'):compName(c);
const st2InComp=(r,c)=>c==='all'?true:c==='top5'?ST2_LEAGUES.includes(r.cid):r.cid===c;
const st2CompRows=c=>st2Memo('c|'+c,d=>d.res.filter(r=>st2InComp(r,c)));
const st2Seasons=c=>st2Memo('s|'+c,()=>uniq(st2CompRows(c).map(r=>r.season)).filter(Boolean).sort().reverse());
const st2Rows=(c,s)=>s==='all'?st2CompRows(c):st2Memo('cs|'+c+'|'+s,()=>st2CompRows(c).filter(r=>r.season===s));
function st2PickComp(v,list){return list.includes(v)?v:list.includes(st2S().comp)?st2S().comp:list[0]}
function st2PickSeason(v,list,allowAll){if(list.includes(v))return v;if(v==='all'&&allowAll)return v;const s=st2S().season;if(s&&(list.includes(s)||(s==='all'&&allowAll)))return s;return list[0]||'all'}

/* ---------------- controls ---------------- */
const st2Sel=(label,opts)=>`<label class="st2-sel"><span>${esc(label)}</span><select data-st2="go">${opts.map(([h,l,on])=>`<option value="${esc(h)}"${on?' selected':''}>${esc(l)}</option>`).join('')}</select></label>`;
const st2Opt=(label,k,opts,cur)=>`<label class="st2-sel"><span>${esc(label)}</span><select data-st2="opt" data-k="${k}">${opts.map(([v,l])=>`<option value="${esc(v)}"${String(v)===String(cur)?' selected':''}>${esc(l)}</option>`).join('')}</select></label>`;
const st2Chips=list=>`<div class="chips st2-chips">${list.map(([h,l,on])=>`<a class="chip${on?' on':''}" href="${esc(h)}">${esc(l)}</a>`).join('')}</div>`;
function st2CompBar(tab,comps,comp,seasons,season,allowAll,extra=''){
  return `<div class="jm-filters">${st2Sel(jt('Competition','Турнир'),comps.map(c=>[lk('stats',tab,c,season,...(extra?[extra]:[])),st2CompName(c),c===comp]))}
    ${seasons?st2Sel(jt('Season','Сезон'),(allowAll?seasons.concat('all'):seasons).map(s=>[lk('stats',tab,comp,s,...(extra?[extra]:[])),st2SeasonLabel(s),s===season])):''}</div>`}
const st2TeamList=()=>st2Memo('dl',d=>`<datalist id="st2-teams">${d.teams.map(t=>`<option value="${esc(t)}"></option>`).join('')}</datalist>`);
function st2Pick(label,value,slot,a='',b='',c=''){
  return `<label class="st2-sel st2-pick"><span>${esc(label)}</span><input data-st2="team" data-slot="${slot}" data-a="${esc(a)}" data-b="${esc(b)}" data-c="${esc(c)}" list="st2-teams" value="${esc(value)}" placeholder="${esc(jt('Type a team name','Введите название команды'))}" autocomplete="off"></label>`}
function st2Resolve(v){const f=fold(v).trim();if(!f)return'';const t=st2Data().teams;
  return t.find(x=>x===v)||t.find(x=>fold(x)===f)||t.find(x=>fold(x).startsWith(f))||(f.length>2?t.find(x=>fold(x).includes(f)):'')||''}

/* ---------------- Poisson model fitted on the embedded results ---------------- */
function st2Solve(A,b){const n=b.length,M=A.map((r,i)=>r.concat(b[i]));
  for(let i=0;i<n;i++){let p=i;for(let k=i+1;k<n;k++)if(Math.abs(M[k][i])>Math.abs(M[p][i]))p=k;[M[i],M[p]]=[M[p],M[i]];if(!M[i][i])return b.map(()=>0);
    for(let k=0;k<n;k++){if(k===i)continue;const f=M[k][i]/M[i][i];for(let j=i;j<=n;j++)M[k][j]-=f*M[i][j]}}
  return M.map((r,i)=>r[n]/r[i])}
/* log(home goals rate) = ch + b·x, log(away) = ca − b·x, x = pre-match Elo difference / 400; Newton-Raphson maximum likelihood */
function st2Fit(rows){let ch=Math.log(1.5),ca=Math.log(1.15),b=.5;if(rows.length<50)return{ch,ca,b,n:rows.length};
  for(let it=0;it<12;it++){let g0=0,g1=0,g2=0,h00=0,h11=0,h02=0,h12=0,h22=0;
    for(const r of rows){const x=(r.eh-r.ea)/400,lh=Math.exp(ch+b*x),la=Math.exp(ca-b*x);g0+=r.hs-lh;g1+=r.as-la;g2+=x*(r.hs-lh)-x*(r.as-la);h00+=lh;h11+=la;h02+=x*lh;h12-=x*la;h22+=x*x*(lh+la)}
    const s=st2Solve([[h00,0,h02],[0,h11,h12],[h02,h12,h22]],[g0,g1,g2]);ch+=s[0];ca+=s[1];b+=s[2];if(Math.abs(s[0])+Math.abs(s[1])+Math.abs(s[2])<1e-7)break}
  return{ch,ca,b,n:rows.length}}
const st2Club=r=>(ST2_LEAGUES.includes(r.cid)||ST2_EURO.includes(r.cid))&&r.nh>=10&&r.na>=10;
const st2Model=()=>st2Memo('model',d=>st2Fit(d.res.filter(r=>st2Club(r)&&r.t>=Date.UTC(2023,6,1))));
function st2Lambda(m,eh,ea,neutral){const x=(eh-ea)/400;const c=(m.ch+m.ca)/2;const lh=Math.exp((neutral?c:m.ch)+m.b*x),la=Math.exp((neutral?c:m.ca)-m.b*x);return[clamp(lh,.08,6),clamp(la,.08,6)]}
function st2Dist(l,n=10){const a=[Math.exp(-l)];for(let i=1;i<=n;i++)a.push(a[i-1]*l/i);return a}
function st2Probs(lh,la){const A=st2Dist(lh),B=st2Dist(la);let h=0,d=0,a=0,s=0,btts=0;const tot=new Array(21).fill(0),mat=[];
  for(let i=0;i<=10;i++){mat.push([]);for(let j=0;j<=10;j++){const p=A[i]*B[j];mat[i].push(p);s+=p;if(i>j)h+=p;else if(i<j)a+=p;else d+=p;if(i&&j)btts+=p;tot[i+j]+=p}}
  const over=line=>tot.reduce((x,p,g)=>x+(g>line?p:0),0)/s;
  return{lh,la,h:h/s,d:d/s,a:a/s,btts:btts/s,over,mat:mat.map(r=>r.map(p=>p/s)),csH:B[0],csA:A[0]}}
function st2Hist(r){const d=st2Data();let c=d.memo.get(r);if(!c){const[lh,la]=st2Lambda(st2Model(),r.eh,r.ea,r.neutral);c=st2Probs(lh,la);d.memo.set(r,c)}return c}
function st2Backtest(){return st2Memo('bt',d=>{const cut=Date.UTC(2025,6,1);
  const train=d.res.filter(r=>st2Club(r)&&r.t>=Date.UTC(2023,6,1)&&r.t<cut),test=d.res.filter(r=>st2Club(r)&&r.t>=cut);
  if(train.length<200||test.length<100)return null;const m=st2Fit(train);
  const f=[0,0,0];train.forEach(r=>f[r.hs>r.as?0:r.hs===r.as?1:2]++);const base=f.map(x=>x/train.length);
  let hit=0,bhit=0,br=0,bbr=0;const bins=[0,1,2,3,4].map(()=>({n:0,p:0,y:0}));const bi=base.indexOf(Math.max(...base));
  test.forEach(r=>{const[lh,la]=st2Lambda(m,r.eh,r.ea,false),p=st2Probs(lh,la),v=[p.h,p.d,p.a],o=r.hs>r.as?0:r.hs===r.as?1:2;
    if(v.indexOf(Math.max(...v))===o)hit++;if(bi===o)bhit++;for(let k=0;k<3;k++){br+=(v[k]-(k===o))**2;bbr+=(base[k]-(k===o))**2}
    const b=bins[Math.min(4,Math.floor(p.h*5))];b.n++;b.p+=p.h;b.y+=o===0?1:0});
  return{train:train.length,test:test.length,acc:hit/test.length,bacc:bhit/test.length,brier:br/test.length,bbrier:bbr/test.length,bins}})}

/* ---------------- league analytics ---------------- */
function st2LeagueStats(rows){const o={n:rows.length,g:0,hg:0,ag:0,h:0,d:0,a:0,btts:0,nil:0,cs:0,margin:0,tot:new Array(8).fill(0),lines:[0,0,0,0,0,0],sc:{},month:{},dow:Array.from({length:7},()=>({n:0,g:0,h:0,d:0})),teams:{}};
  const tm=n=>o.teams[n]||(o.teams[n]={t:n,p:0,cs:0,fts:0,btts:0,o25:0,gf:0,ga:0,w:0});
  for(const r of rows){const g=r.hs+r.as;o.g+=g;o.hg+=r.hs;o.ag+=r.as;const out=r.hs>r.as?'h':r.hs<r.as?'a':'d';o[out]++;const both=r.hs>0&&r.as>0;if(both)o.btts++;if(!g)o.nil++;if(!r.hs||!r.as)o.cs++;o.margin+=Math.abs(r.hs-r.as);
    o.tot[Math.min(7,g)]++;for(let k=0;k<6;k++)if(g>k+.5)o.lines[k]++;
    const sk=Math.min(5,r.hs)+'-'+Math.min(5,r.as);o.sc[sk]=(o.sc[sk]||0)+1;
    const dt=new Date(r.t),mk=dt.getFullYear()*12+dt.getMonth();const mm=o.month[mk]||(o.month[mk]={n:0,g:0,h:0});mm.n++;mm.g+=g;if(out==='h')mm.h++;
    const w=o.dow[(dt.getDay()+6)%7];w.n++;w.g+=g;if(out==='h')w.h++;if(out==='d')w.d++;
    [[r.h,r.hs,r.as],[r.a,r.as,r.hs]].forEach(([n,f,a])=>{const x=tm(n);x.p++;x.gf+=f;x.ga+=a;if(!a)x.cs++;if(!f)x.fts++;if(both)x.btts++;if(g>2.5)x.o25++;if(f>a)x.w++})}
  return o}
const st2Stats=(c,s)=>st2Memo('ls|'+c+'|'+s,()=>st2LeagueStats(st2Rows(c,s)));
const st2Biggest=(rows,n=8)=>rows.slice().sort((a,b)=>Math.abs(b.hs-b.as)-Math.abs(a.hs-a.as)||(b.hs+b.as)-(a.hs+a.as)||b.t-a.t).slice(0,n);
const st2Goalfests=(rows,n=8)=>rows.slice().sort((a,b)=>(b.hs+b.as)-(a.hs+a.as)||b.t-a.t).slice(0,n);
function st2Upsets(rows,n=8){return rows.filter(r=>r.hs!==r.as&&r.nh>=10&&r.na>=10).map(r=>{const p=st2Hist(r);return{r,p:r.hs>r.as?p.h:p.a}}).sort((a,b)=>a.p-b.p||b.r.t-a.r.t).slice(0,n)}
function st2Results(list,o={}){if(!list.length)return jmEmpty(jt('No matches','Нет матчей'));
  return `<div class="st2-results">${list.map(x=>{const r=x.r||x;return `<a class="st2-res" href="${lk('match',r.mid||'h~'+r.t+'~'+r.h+'~'+r.a)}"><span class="mono faint">${esc(st2Date(r.t))} · ${esc(r.short)}</span>
    <span class="st2-res-m"><span class="${r.hs>r.as?'w':''}">${esc(r.h)}</span><b class="mono">${r.hs}–${r.as}</b><span class="${r.as>r.hs?'w':''}">${esc(r.a)}</span></span>${o.right?`<span class="mono st2-res-x">${esc(o.right(x))}</span>`:''}</a>`}).join('')}</div>`}

function st2VLeague(parts){
  const S=st2S(),comps=['top5','all'].concat(st2CompIds());const comp=st2PickComp(parts[0],comps),seasons=st2Seasons(comp),season=st2PickSeason(parts[1],seasons,true);
  S.comp=comp;S.season=season;jmSave('st2');
  const rows=st2Rows(comp,season),o=st2Stats(comp,season),n=o.n;
  const bar=st2CompBar('league',comps,comp,seasons,season,true);
  if(!n)return bar+jmEmpty(jt('No results for this selection','Нет результатов для этого выбора'));
  /* the previous season of the same kind: a club season is not compared with a summer tournament */
  const prevS=season!=='all'?seasons.slice(seasons.indexOf(season)+1).find(s=>s.length===season.length):null;const prev=prevS?st2Stats(comp,prevS):null;
  const delta=(cur,pv,unit,d)=>prev&&prev.n?`${st2Sg(cur-pv,d)}${unit} ${jt('vs','к')} ${prevS}`:'';
  const kpis=`<div class="kpis">${jmKpi(jt('Matches','Матчи'),String(n),st2CompName(comp))}
    ${jmKpi(jt('Goals per game','Голов за матч'),st2Fx(o.g/n),delta(o.g/n,prev&&prev.g/prev.n,'',2))}
    ${jmKpi(jt('Home wins','Победы хозяев'),st2Pc(o.h,n),delta(o.h/n*100,prev&&prev.h/prev.n*100,jt(' pt',' п.п.'),1))}
    ${jmKpi(jt('Draws','Ничьи'),st2Pc(o.d,n),delta(o.d/n*100,prev&&prev.d/prev.n*100,jt(' pt',' п.п.'),1))}
    ${jmKpi(jt('Away wins','Победы гостей'),st2Pc(o.a,n),delta(o.a/n*100,prev&&prev.a/prev.n*100,jt(' pt',' п.п.'),1))}
    ${jmKpi(jt('Both teams scored','Обе забили'),st2Pc(o.btts,n),jt('share of matches','доля матчей'))}
    ${jmKpi(jt('Over 2.5 goals','Тотал больше 2,5'),st2Pc(o.lines[2],n),jt('share of matches','доля матчей'))}
    ${jmKpi(jt('With a clean sheet','С «сухим» матчем'),st2Pc(o.cs,n),jt('goalless draws','0:0')+': '+st2Pc(o.nil,n,1))}</div>`;
  const donut=jmDonut([{label:jt('Home win','Победа хозяев'),value:o.h},{label:jt('Draw','Ничья'),value:o.d,color:'var(--ink-3)'},{label:jt('Away win','Победа гостей'),value:o.a,color:'var(--basketball)'}],{center:String(n),label:jt('Match outcomes','Исходы матчей')});
  const dist=jmBars(o.tot.map((v,g)=>({label:g===7?jt('7+ goals','7+ голов'):jt('Goals','Голов')+': '+g,value:v,sub:st2Pc(v,n,1)})),{fmt:v=>String(v)});
  let trend;
  if(season==='all'){
    const ss=seasons.slice().reverse(),ids=comp==='top5'?ST2_LEAGUES:[comp];
    const mk=f=>ids.map(id=>({name:st2CompName(id),points:ss.map((s,i)=>{const x=st2Stats(id,s);return x.n>=20?[i,f(x),s]:null}).filter(Boolean)}));
    const fx=i=>ss[Math.round(i)]||'';
    trend=`<div class="jm-grid2">${jmCard(jt('Goals per game by season','Голов за матч по сезонам'),jmLine(mk(x=>x.g/x.n),{fmtX:fx,fmtY:v=>v.toFixed(2)}),REAL)}${jmCard(jt('Home win share by season, %','Доля побед хозяев по сезонам, %'),jmLine(mk(x=>x.h/x.n*100),{fmtX:fx,fmtY:v=>v.toFixed(0)}),REAL)}</div>`;
  }else{
    const keys=Object.keys(o.month).map(Number).sort((a,b)=>a-b);const fx=k=>{const m=Math.round(k);return String(m%12+1).padStart(2,'0')+'/'+String(Math.floor(m/12)).slice(2)};
    let cg=0,cn2=0;const cum=keys.map(k=>{cg+=o.month[k].g;cn2+=o.month[k].n;return[k,cg/cn2]});
    trend=`<div class="jm-grid2">${jmCard(jt('Goals per game by month','Голов за матч по месяцам'),jmLine([{name:jt('Month','Месяц'),points:keys.map(k=>[k,o.month[k].g/o.month[k].n])},{name:jt('Season to date','С начала сезона'),points:cum}],{fmtX:fx,fmtY:v=>v.toFixed(2)}),REAL)}
      ${jmCard(jt('Home win share by month, %','Доля побед хозяев по месяцам, %'),jmLine([{name:jt('Home wins %','Победы хозяев, %'),points:keys.map(k=>[k,o.month[k].h/o.month[k].n*100])}],{fmtX:fx,fmtY:v=>v.toFixed(0),yMin:0}),REAL)}</div>`;
  }
  const lab=['0','1','2','3','4','5+'];
  const heat=`<div class="st2-heat">${jmHeat(lab,lab,(r,c)=>(o.sc[r+'-'+c]||0)/n*100,{corner:jt('H \\ A','Х \\ Г'),fmt:v=>v?v.toFixed(1):'·'})}</div><div class="faint st2-sm">${jt('% of matches · rows: home goals, columns: away goals','% матчей · строки: голы хозяев, столбцы: голы гостей')}</div>`;
  const ou=`<div class="tblw"><table class="ptbl st2-tbl"><thead><tr><th>${jt('Total line','Линия тотала')}</th><th class="r">${jt('Over','Больше')}</th><th class="r">${jt('Under','Меньше')}</th><th class="st2-barcell"></th></tr></thead><tbody>
    ${o.lines.map((v,k)=>`<tr><td class="mono">${k+.5}</td><td class="r mono">${st2Pc(v,n,1)}</td><td class="r mono">${st2Pc(n-v,n,1)}</td><td class="st2-barcell"><span class="st2-split"><i style="width:${(v/n*100).toFixed(1)}%"></i></span></td></tr>`).join('')}</tbody></table></div>`;
  const dows=st2Dow();
  const week=`<div class="tblw"><table class="ptbl st2-tbl"><thead><tr><th>${jt('Day','День')}</th><th class="r">${jt('Matches','Матчи')}</th><th class="r">${jt('Goals/g','Гол/матч')}</th><th class="r">${jt('Home %','Хоз. %')}</th><th class="r">${jt('Draw %','Нич. %')}</th></tr></thead><tbody>
    ${o.dow.map((w,i)=>`<tr><td>${dows[i]}</td><td class="r mono">${w.n}</td><td class="r mono">${w.n?st2Fx(w.g/w.n):'–'}</td><td class="r mono">${st2Pc(w.h,w.n)}</td><td class="r mono">${st2Pc(w.d,w.n)}</td></tr>`).join('')}</tbody></table></div><div class="faint st2-sm">${jt('Kick-off weekday in your time zone. Small samples are noisy.','День недели начала матча по вашему часовому поясу. Малые выборки шумные.')}</div>`;
  const tmin=Math.max(3,Math.min(15,Math.floor(n*2/Math.max(1,Object.keys(o.teams).length)*.5)));
  const trows=Object.values(o.teams).filter(x=>x.p>=tmin);
  const rate=(k,l,hide)=>({k,label:l,r:true,hide,get:x=>x[k]/x.p,html:x=>st2Pc(x[k],x.p)});
  const trends=jmTable('st2-trends',[{k:'t',label:jt('Team','Команда'),get:x=>x.t,html:x=>st2Team(x.t)},{k:'p',label:jt('P','И'),r:true,get:x=>x.p,html:x=>x.p},
    {k:'gf',label:jt('Scored/g','Заб./матч'),r:true,get:x=>x.gf/x.p,html:x=>st2Fx(x.gf/x.p)},{k:'ga',label:jt('Conceded/g','Проп./матч'),r:true,get:x=>x.ga/x.p,html:x=>st2Fx(x.ga/x.p)},
    rate('cs',jt('Clean sheets','Сухие')),rate('fts',jt('Failed to score','Не забили'),true),rate('btts',jt('Both scored','Обе забили')),rate('o25',jt('Over 2.5','ТБ 2,5'),true),rate('w',jt('Wins','Победы'),true)],trows,{sort:'cs',page:20});
  const cs=jmBars(trows.slice().sort((a,b)=>b.cs-a.cs||a.p-b.p).slice(0,10).map(x=>({label:x.t,value:x.cs,sub:jt('of','из')+' '+x.p,href:lk('stats','teams',x.t)})),{fmt:v=>String(v)});
  const cmpRows=(season==='all'?st2CompIds():st2CompIds().filter(c=>st2Rows(c,season).length)).map(c=>({c,o:st2Stats(c,season)})).filter(x=>x.o.n);
  const share=(k,l,get,hide)=>({k,label:l,r:true,hide,get:x=>get(x.o),html:x=>st2Pp(get(x.o))});
  const compare=jmTable('st2-comps',[{k:'c',label:jt('Competition','Турнир'),get:x=>compName(x.c),html:x=>`<a class="tl" href="${lk('stats','league',x.c,season)}">${esc(compName(x.c))}</a>`},
    {k:'n',label:jt('Matches','Матчи'),r:true,get:x=>x.o.n,html:x=>x.o.n},{k:'g',label:jt('Goals/g','Гол/матч'),r:true,get:x=>x.o.g/x.o.n,html:x=>st2Fx(x.o.g/x.o.n)},
    share('h',jt('Home','Хоз.'),x=>x.h/x.n),share('d',jt('Draw','Нич.'),x=>x.d/x.n),share('a',jt('Away','Гости'),x=>x.a/x.n),share('b',jt('BTTS','ОЗ'),x=>x.btts/x.n,true),share('o',jt('O2.5','ТБ2,5'),x=>x.lines[2]/x.n,true),share('z','0:0',x=>x.nil/x.n,true)],cmpRows,{sort:'g'});
  return bar+kpis+`<div class="jm-grid2">${jmCard(jt('Outcomes','Исходы'),donut,REAL)}${jmCard(jt('Total goals per match','Всего голов в матче'),dist,REAL)}</div>`+trend+
    `<div class="jm-grid2">${jmCard(jt('Scoreline matrix','Матрица счетов'),heat,REAL)}${jmCard(jt('Over / under','Тоталы'),ou,REAL)}</div>
     <div class="jm-grid2">${jmCard(jt('Weekday patterns','Дни недели'),week,REAL)}${jmCard(jt('Most clean sheets','Больше всего «сухих» матчей'),cs,REAL)}</div>
     ${jmCard(jt('Team trends','Тенденции команд'),trends,jt('click a header to sort','сортировка по клику'))}
     <div class="jm-grid2">${jmCard(jt('Biggest wins','Самые крупные победы'),st2Results(st2Biggest(rows)),REAL)}
     ${jmCard(jt('Biggest upsets','Главные сенсации'),st2Results(st2Upsets(rows),{right:x=>st2Pp(x.p,1)}),DERIVED)}</div>
     ${st2Note(jt('Upsets: the percentage is the winner’s pre-match chance in the Elo-Poisson model (teams with at least 10 earlier matches).','Сенсации: процент — шанс победителя до матча по модели Elo-Пуассона (команды минимум с 10 предыдущими матчами).'))}
     ${jmCard(season==='all'?jt('Competitions compared (all seasons)','Сравнение турниров (все сезоны)'):jt('Competitions compared','Сравнение турниров')+' · '+season,compare,REAL)}`;
}

/* ---------------- tables ---------------- */
const st2TableComps=()=>ST2_LEAGUES.concat(ST2_EURO).filter(c=>st2CompIds().includes(c));
const st2TableSeasons=c=>st2Seasons(c).filter(s=>ST2_LEAGUES.includes(c)||s>='2024-25');
/* from 2024-25 the European cups play a single league phase that ends in January; later games are knockouts */
const st2TableRows=(c,s)=>ST2_LEAGUES.includes(c)?st2Rows(c,s):st2Memo('lp|'+c+'|'+s,()=>st2Rows(c,s).filter(r=>r.t<Date.UTC(+s.slice(0,4)+1,1,1)));
function st2Seqs(c,s){return st2Memo('sq|'+c+'|'+s,d=>{const m={};const g=n=>m[n]||(m[n]=[]);
  st2TableRows(c,s).forEach(r=>{g(r.h).push({r,t:r.t,opp:r.a,home:true,gf:r.hs,ga:r.as,pts:r.hs>r.as?3:r.hs===r.as?1:0});g(r.a).push({r,t:r.t,opp:r.h,home:false,gf:r.as,ga:r.hs,pts:r.as>r.hs?3:r.as===r.hs?1:0})});
  if(s===st2Season())d.remaining.forEach(x=>{if(x.comp===c){g(x.h);g(x.a)}});
  return m})}
function st2Agg(t,list){const x={t,p:list.length,w:0,d:0,l:0,gf:0,ga:0,gd:0,pts:0,form:[]};
  for(const m of list){x.gf+=m.gf;x.ga+=m.ga;x.pts+=m.pts;if(m.pts===3)x.w++;else if(m.pts===1)x.d++;else x.l++;x.form.push(m.pts===3?'W':m.pts===1?'D':'L')}
  x.gd=x.gf-x.ga;return x}
const st2Order=(a,b)=>b.pts-a.pts||b.gd-a.gd||b.gf-a.gf||a.t.localeCompare(b.t);
function st2Standing(c,s,pick){const m=st2Seqs(c,s);return Object.keys(m).map(t=>st2Agg(t,pick?pick(m[t]):m[t])).sort(st2Order).map((x,i)=>(x.pos=i+1,x))}
function st2Zones(c,n){
  if(ST2_EURO.includes(c))return[{from:1,to:8,cls:'top',label:jt('Top 8: straight to the last 16','Топ-8: сразу в 1/8')},{from:9,to:24,cls:'mid',label:jt('9–24: knockout play-off','9–24: стыки')},{from:25,to:n,cls:'rel',label:jt('25+: eliminated','25+: вылет')}];
  const z=[{from:1,to:4,cls:'top',label:jt('Top 4','Топ-4')}];
  if(c==='bundesliga'||(c==='ligue-1'&&n<=18))z.push({from:n-2,to:n-2,cls:'mid',label:jt('Relegation play-off','Стыки за выживание')},{from:n-1,to:n,cls:'rel',label:jt('Relegation','Вылет')});
  else z.push({from:n-2,to:n,cls:'rel',label:jt('Relegation','Вылет')});
  return z}
const st2Forms=f=>`<span class="st2-form">${f.slice(-5).map(pill).join('')}</span>`;
function st2StandCols(extra=[]){const n=(k,l,hide)=>({k,label:l,r:true,hide,get:x=>x[k],html:x=>x[k]});
  return[{k:'pos',label:'#',get:x=>x.pos,html:x=>`<span class="mono faint">${x.pos}</span>`},{k:'t',label:jt('Team','Команда'),get:x=>x.t,html:x=>st2Team(x.t)},
    n('p',jt('P','И')),n('w',jt('W','В')),n('d',jt('D','Н'),true),n('l',jt('L','П'),true),n('gf',jt('GF','ЗМ'),true),n('ga',jt('GA','ПМ'),true),
    {k:'gd',label:jt('GD','РМ'),r:true,get:x=>x.gd,html:x=>st2Sg(x.gd)},{k:'pts',label:jt('Pts','О'),r:true,get:x=>x.pts*1e6+x.gd*1e3+x.gf,html:x=>`<b>${x.pts}</b>`},
    {k:'ppg',label:jt('PPG','О/матч'),r:true,get:x=>x.p?x.pts/x.p:0,html:x=>x.p?st2Fx(x.pts/x.p):'–'},...extra,
    {k:'form',label:jt('Form','Форма'),hide:true,html:x=>st2Forms(x.form)}]}
const st2RowCls=zones=>x=>{const z=zones&&zones.find(z=>x.pos>=z.from&&x.pos<=z.to);return(z?'st2-z-'+z.cls:'')+(jmIsFollowed('team',x.t)?' st2-fav':'')};
const st2ZoneKey=z=>`<div class="jm-legend st2-zkey">${z.map(x=>`<span><i class="st2-zk-${x.cls}"></i>${esc(x.label)}</span>`).join('')}</div>`;
function st2Progress(c,s){return st2Memo('pr|'+c+'|'+s,()=>{const m=st2Seqs(c,s),teams=Object.keys(m);const max=Math.max(0,...teams.map(t=>m[t].length));const pos={},pts={};
  teams.forEach(t=>{pos[t]=[];pts[t]=[]});const cur={};teams.forEach(t=>cur[t]={t,pts:0,gd:0,gf:0});
  for(let k=0;k<max;k++){teams.forEach(t=>{const g=m[t][k];if(g){const x=cur[t];x.pts+=g.pts;x.gd+=g.gf-g.ga;x.gf+=g.gf;pts[t].push([k+1,x.pts])}});
    teams.map(t=>cur[t]).sort(st2Order).forEach((x,i)=>{if(m[x.t].length>k)pos[x.t].push([k+1,i+1])})}
  return{teams,pos,pts,max}})}

function st2VTables(parts){
  const S=st2S(),comps=st2TableComps();const comp=st2PickComp(parts[0],comps),seasons=st2TableSeasons(comp),season=st2PickSeason(parts[1],seasons,false);
  S.comp=comp;S.season=season;jmSave('st2');
  const modes=[['total',jt('Total','Общая')],['home',jt('Home','Дома')],['away',jt('Away','В гостях')],['form',jt('Form','Форма')],['first',jt('1st half','1-й круг')],['second',jt('2nd half','2-й круг')],['halves',jt('Halves compared','Круги в сравнении')],['model',jt('Expected points','Ожидаемые очки')],['race',jt('Position & points race','Гонка по турам')]];
  const mode=modes.some(m=>m[0]===parts[2])?parts[2]:'total';
  const bar=st2CompBar('tables',comps,comp,seasons,season,false,mode)+st2Chips(modes.map(([v,l])=>[lk('stats','tables',comp,season,v),l,v===mode]));
  const total=st2Standing(comp,season);if(!total.length)return bar+jmEmpty(jt('No results for this selection','Нет результатов для этого выбора'));
  const nTeams=total.length,half=ST2_EURO.includes(comp)?4:nTeams-1,zones=st2Zones(comp,nTeams);
  const tbl=(id,rows,o={})=>jmTable(id,st2StandCols(o.extra),rows,{sort:'pos',dir:1,page:40,rowClass:st2RowCls(o.zones)});
  const note=st2Note((ST2_EURO.includes(comp)?jt('League phase only (matches before February). ','Только общий этап (матчи до февраля). '):'')+jt('Computed from the results in this page: points, goal difference, goals scored. Official deductions and head-to-head tie-breaks are not applied.','Рассчитано по результатам из базы: очки, разница мячей, забитые. Официальные штрафы и тай-брейки по личным встречам не учитываются.'));
  let body='';
  if(mode==='total')body=jmCard(jt('Table','Таблица'),tbl('st2-t-total',total,{zones})+st2ZoneKey(zones),REAL);
  else if(mode==='home'||mode==='away')body=jmCard(mode==='home'?jt('Home table','Таблица домашних матчей'):jt('Away table','Таблица гостевых матчей'),tbl('st2-t-'+mode,st2Standing(comp,season,l=>l.filter(m=>m.home===(mode==='home')))),REAL);
  else if(mode==='form'){const N=+S.formN||6;
    body=`<div class="jm-filters">${st2Opt(jt('Last matches','Последние матчи'),'formN',[3,5,6,8,10,15].map(v=>[v,String(v)]),N)}</div>`+jmCard(jt('Form table','Таблица формы')+' · '+jt('last','последние')+' '+N,tbl('st2-t-form',st2Standing(comp,season,l=>l.slice(-N))),REAL)}
  else if(mode==='first'||mode==='second'){const rows=st2Standing(comp,season,l=>mode==='first'?l.slice(0,half):l.slice(half));
    body=rows.every(x=>!x.p)?jmEmpty(jt('The second half of this season has not started yet.','Вторая половина сезона ещё не началась.')):jmCard((mode==='first'?jt('First half of the season','Первая половина сезона'):jt('Second half of the season','Вторая половина сезона'))+' · '+(mode==='first'?'1–'+half:(half+1)+'+'),tbl('st2-t-'+mode,rows),REAL)}
  else if(mode==='halves'){const m=st2Seqs(comp,season);const rows=total.map(x=>{const f=st2Agg(x.t,m[x.t].slice(0,half)),s=st2Agg(x.t,m[x.t].slice(half));return{t:x.t,pos:x.pos,f,s,delta:s.p&&f.p?s.pts/s.p-f.pts/f.p:null}});
    body=jmCard(jt('First half against second half','Первая и вторая половины сезона'),jmTable('st2-t-halves',[{k:'pos',label:'#',get:x=>x.pos,html:x=>x.pos},{k:'t',label:jt('Team','Команда'),get:x=>x.t,html:x=>st2Team(x.t)},
      {k:'f',label:jt('1st: pts / P','1-й: О / И'),r:true,get:x=>x.f.pts,html:x=>x.f.pts+' / '+x.f.p},{k:'s',label:jt('2nd: pts / P','2-й: О / И'),r:true,get:x=>x.s.pts,html:x=>x.s.p?x.s.pts+' / '+x.s.p:'–'},
      {k:'fg',label:jt('1st GD','1-й РМ'),r:true,hide:true,get:x=>x.f.gd,html:x=>st2Sg(x.f.gd)},{k:'sg',label:jt('2nd GD','2-й РМ'),r:true,hide:true,get:x=>x.s.gd,html:x=>x.s.p?st2Sg(x.s.gd):'–'},
      {k:'delta',label:jt('Δ points/game','Δ очков за матч'),r:true,get:x=>x.delta==null?-99:x.delta,html:x=>x.delta==null?'–':`<span class="${st2Cls(x.delta)}">${st2Sg(x.delta,2)}</span>`}],rows,{sort:'pos',dir:1,page:40}),REAL)}
  else if(mode==='model'){const m=st2Seqs(comp,season);const rows=total.map(x=>{let xp=0,xf=0,xa=0;m[x.t].forEach(g=>{const p=st2Hist(g.r);xp+=g.home?3*p.h+p.d:3*p.a+p.d;xf+=g.home?p.lh:p.la;xa+=g.home?p.la:p.lh});return Object.assign({},x,{xp,xf,xa,diff:x.pts-xp})});
    const c=(k,l,hide)=>({k,label:l,r:true,hide,get:x=>x[k],html:x=>st2Fx(x[k],1)});
    body=jmCard(jt('Actual against expected points','Реальные и ожидаемые очки'),jmTable('st2-t-model',[{k:'pos',label:'#',get:x=>x.pos,html:x=>x.pos},{k:'t',label:jt('Team','Команда'),get:x=>x.t,html:x=>st2Team(x.t)},{k:'p',label:jt('P','И'),r:true,get:x=>x.p,html:x=>x.p},{k:'pts',label:jt('Pts','О'),r:true,get:x=>x.pts,html:x=>x.pts},c('xp',jt('Model pts','Очки по модели')),
      {k:'diff',label:'Δ',r:true,get:x=>x.diff,html:x=>`<span class="${st2Cls(x.diff)}">${st2Sg(x.diff,1)}</span>`},{k:'gf',label:jt('GF','ЗМ'),r:true,hide:true,get:x=>x.gf,html:x=>x.gf},c('xf',jt('Model GF','ЗМ по модели'),true),{k:'ga',label:jt('GA','ПМ'),r:true,hide:true,get:x=>x.ga,html:x=>x.ga},c('xa',jt('Model GA','ПМ по модели'),true)],rows,{sort:'diff',page:40}),DERIVED)
      +st2Note(jt('Model points come from pre-match Elo ratings run through the Poisson model. This is NOT shot-based xG. A positive Δ means the team has taken more points than its rating suggested.','Очки по модели получены из Elo до матча и модели Пуассона. Это НЕ xG по ударам. Положительная Δ означает, что команда набрала больше, чем предполагал рейтинг.'))}
  else{const pr=st2Progress(comp,season),key=comp+'|'+season;let sel=(S.prog[key]||total.slice(0,4).map(x=>x.t)).filter(t=>pr.pos[t]);
    const chips=`<div class="chips st2-chips">${total.map(x=>{const i=sel.indexOf(x.t);return `<button type="button" class="chip st2-chip${i>=0?' on':''}" data-st2="chip" data-key="${esc(key)}" data-v="${esc(x.t)}" aria-pressed="${i>=0}">${i>=0?`<i style="background:${JM_COLORS[i%6]}"></i>`:''}${esc(x.t)}</button>`}).join('')}</div>`;
    const fx=k=>jt('GP ','И ')+Math.round(k);
    body=jmCard(jt('Choose up to six teams','Выберите до шести команд'),chips)
      +jmCard(jt('Position after each game','Место после каждого матча'),jmLine(sel.map(t=>({name:t,points:pr.pos[t]})),{invert:true,yMin:1,yMax:Math.max(2,nTeams),height:280,fmtX:fx,fmtY:v=>String(Math.round(v))}),REAL)
      +jmCard(jt('Points race','Гонка за очками'),jmLine(sel.map(t=>({name:t,points:pr.pts[t]})),{yMin:0,height:260,fmtX:fx,fmtY:v=>String(Math.round(v))}),REAL)
      +st2Note(jt('The x axis counts each team’s own matches, not calendar matchdays, so postponed games do not distort the lines.','По оси X — порядковый номер матча команды, а не календарный тур, поэтому переносы не искажают линии.'))}
  return bar+body+(mode==='race'?'':note);
}

/* ---------------- team profile ---------------- */
function st2View(t,r){const home=r.h===t,gf=home?r.hs:r.as,ga=home?r.as:r.hs;return{r,t:r.t,home,gf,ga,opp:home?r.a:r.h,elo:home?r.eh:r.ea,oelo:home?r.ea:r.eh,pts:gf>ga?3:gf===ga?1:0}}
const st2Games=(t,season)=>st2Memo('tg|'+t+'|'+season,()=>st2TeamRows(t).filter(r=>season==='all'||r.season===season).map(r=>st2View(t,r)));
const ST2_STREAKS=[['win',['Winning','Побед подряд'],g=>g.pts===3],['unbeaten',['Unbeaten','Без поражений'],g=>g.pts>0],['loss',['Losing','Поражений подряд'],g=>g.pts===0],['winless',['Without a win','Без побед'],g=>g.pts<3],
  ['scored',['Scoring','Забивали подряд'],g=>g.gf>0],['blank',['Without scoring','Без голов'],g=>g.gf===0],['cs',['Clean sheets','Сухие матчи подряд'],g=>g.ga===0],['conceded',['Conceding','Пропускали подряд'],g=>g.ga>0]];
/* games must be oldest first; with gap=true a silence of more than 200 days (a season out of the data) ends a run */
function st2Streak(games,test,gap){let cur=0,from=0,best={n:0,from:0,to:0},last=0;
  for(const g of games){if(gap&&last&&g.t-last>200*DAY)cur=0;last=g.t;if(test(g)){if(!cur)from=g.t;cur++;if(cur>best.n)best={n:cur,from,to:g.t}}else cur=0}
  return{cur,best,curFrom:cur?from:0}}
const st2Split=g=>st2Agg('',g);
function st2DefaultTeam(){const S=st2S();if(S.team&&st2Data().byTeam[S.team])return S.team;const f=jmFollows('team').map(cn).find(t=>st2Data().byTeam[t]);if(f)return f;
  return Object.values(TI).filter(t=>t.type==='club'&&t.rank===1).map(t=>t.name)[0]||st2Data().teams[0]}
const st2TopClubs=(n=10)=>st2Memo('top|'+n,d=>Object.keys(d.byTeam).filter(t=>st2Type(t)==='club'&&d.byTeam[t].length>=20&&d.remaining.some(m=>m.h===t||m.a===t)).sort((a,b)=>st2Elo(b)-st2Elo(a)).slice(0,n));
const st2LeagueOf=t=>{const l=st2TeamRows(t).filter(r=>ST2_LEAGUES.includes(r.cid));return l.length?l[l.length-1].cid:''};
function st2Schedule(comp){return st2Memo('sos|'+comp,d=>{const m={};d.remaining.forEach(x=>{if(x.comp!==comp)return;(m[x.h]||(m[x.h]=[])).push(st2Elo(x.a));(m[x.a]||(m[x.a]=[])).push(st2Elo(x.h))});
  return Object.keys(m).map(t=>({t,n:m[t].length,v:avg(m[t])})).sort((a,b)=>b.v-a.v)})}
function st2FixtureRow(m){const[lh,la]=st2Lambda(st2Model(),st2Elo(m.h),st2Elo(m.a),false),p=st2Probs(lh,la);
  return `<a class="st2-fx" href="${lk('stats','predict',m.h,m.a)}"><span class="mono faint">${esc(fmtDT(m.ko))} · ${esc(m.short||'')}${m.ko<Date.now()?' · '+jt('result pending','ждём результат'):''}</span><span class="st2-fx-t">${esc(m.h)} <em>—</em> ${esc(m.a)}</span>${st2Prob(p)}</a>`}
const st2Prob=p=>`<span class="st2-prob" title="${esc(jt('Home / draw / away','Хозяева / ничья / гости'))}"><i class="h" style="flex:${Math.max(p.h,.06).toFixed(3)}">${st2Pp(p.h)}</i><i class="d" style="flex:${Math.max(p.d,.06).toFixed(3)}">${st2Pp(p.d)}</i><i class="a" style="flex:${Math.max(p.a,.06).toFixed(3)}">${st2Pp(p.a)}</i></span>`;

function st2VTeams(parts){
  const S=st2S(),d=st2Data();const t=parts[0]?st2Resolve(parts[0]):st2DefaultTeam();
  const top=st2Chips(uniq(jmFollows('team').map(cn).filter(x=>d.byTeam[x]).slice(0,6).concat(st2TopClubs(8))).slice(0,12).map(x=>[lk('stats','teams',x),x,x===t]));
  if(!t||!d.byTeam[t])return st2TeamList()+`<div class="jm-filters">${st2Pick(jt('Team','Команда'),'','team')}</div>`+top+jmEmpty(jt('No results on record for this team. Pick another from the list.','По этой команде нет результатов. Выберите другую из списка.'));
  S.team=t;jmSave('st2');
  const seasons=uniq(st2TeamRows(t).map(r=>r.season)).sort().reverse(),season=seasons.includes(parts[1])?parts[1]:'all';
  const games=st2Games(t,season),n=games.length,all=st2Split(games),home=st2Split(games.filter(g=>g.home&&!g.r.neutral)),away=st2Split(games.filter(g=>!g.home&&!g.r.neutral));
  const ti2=TI[t]||{},elo=Math.round(st2Elo(t));
  const head=st2TeamList()+`<div class="jm-filters">${st2Pick(jt('Team','Команда'),t,'team',season)}${st2Sel(jt('Window','Период'),['all'].concat(seasons).map(s=>[lk('stats','teams',t,s),st2SeasonLabel(s),s===season]))}</div>`+top+
    `<div class="card pad st2-hero">${crest(t,52)}<div class="st2-hero-t"><h2>${esc(t)}</h2><div class="muted">${esc(st2Type(t)==='national'?jt('National team','Сборная'):jt('Club','Клуб'))}${st2LeagueOf(t)?' · '+esc(compName(st2LeagueOf(t))):''} · ${jt('form','форма')} ${st2Forms(st2Games(t,'all').map(g=>g.pts===3?'W':g.pts===1?'D':'L'))}</div></div>
      <div class="st2-acts">${jmFollowBtn('team',t)}<a class="btn sm" href="${lk('team',t)}">${jt('Team page','Страница команды')}</a><a class="btn sm" href="${lk('stats','compare',t)}">${jt('Compare','Сравнить')}</a></div></div>`;
  const csN=games.filter(g=>g.ga===0).length;
  const kpis=`<div class="kpis">${jmKpi('Elo',String(elo),ti2.rank?'#'+ti2.rank+' '+(st2Type(t)==='national'?jt('national teams','среди сборных'):jt('clubs','среди клубов')):'')}
    ${jmKpi(jt('Points per game','Очков за матч'),st2Fx(all.pts/n),jt('matches','матчей')+': '+n)}
    ${jmKpi(jt('Won · drawn · lost','Победы · ничьи · поражения'),all.w+'·'+all.d+'·'+all.l,st2Pc(all.w,n)+' '+jt('wins','побед'))}
    ${jmKpi(jt('Goals per game','Голы за матч'),st2Fx(all.gf/n)+' : '+st2Fx(all.ga/n),jt('clean sheets','сухие')+': '+st2Pc(csN,n))}</div>`;
  const hist=games.map(g=>[g.t,Math.round(g.elo)]);if(season==='all')hist.push([Date.now(),elo]);
  const eloChart=jmCard(jt('Elo history','История рейтинга Elo'),jmLine([{name:'Elo',points:hist}],{fmtX:x=>st2Date(x),fmtY:v=>String(Math.round(v)),height:240})+`<div class="faint st2-sm">${jt('Rating before each match; teams enter the data at 1500, so early values are still settling.','Рейтинг перед каждым матчем; команды стартуют с 1500, поэтому ранние значения ещё не устоялись.')}</div>`,DERIVED);
  const streaks=`<div class="tblw"><table class="ptbl st2-tbl"><thead><tr><th>${jt('Run','Серия')}</th><th class="r">${jt('Current','Текущая')}</th><th class="r">${jt('Record','Рекорд')}</th><th class="hide-s">${jt('Record dates','Даты рекорда')}</th></tr></thead><tbody>
    ${ST2_STREAKS.map(([,l,f])=>{const x=st2Streak(games,f);return `<tr><td>${esc(jt(l[0],l[1]))}</td><td class="r mono${x.cur>=3?' st2-hot':''}">${x.cur}</td><td class="r mono">${x.best.n}</td><td class="hide-s faint mono">${x.best.n?esc(st2Date(x.best.from)+' — '+st2Date(x.best.to)):'–'}</td></tr>`}).join('')}</tbody></table></div>`;
  const hn=home.p||1,an=away.p||1,count=(side,f)=>games.filter(g=>g.home===side&&!g.r.neutral&&f(g)).length;
  const hva=`<div class="st2-vs"><b>${jt('Home','Дома')} (${home.p})</b><b>${jt('Away','В гостях')} (${away.p})</b></div>`+
    cmpRow(jt('Points per game','Очков за матч'),+(home.pts/hn).toFixed(2),+(away.pts/an).toFixed(2))+
    cmpRow(jt('Win %','Победы, %'),Math.round(home.w/hn*100),Math.round(away.w/an*100))+
    cmpRow(jt('Scored per game','Забито за матч'),+(home.gf/hn).toFixed(2),+(away.gf/an).toFixed(2))+
    cmpRow(jt('Conceded per game','Пропущено за матч'),+(home.ga/hn).toFixed(2),+(away.ga/an).toFixed(2),null,true)+
    cmpRow(jt('Clean sheet %','Сухие матчи, %'),Math.round(count(true,g=>!g.ga)/hn*100),Math.round(count(false,g=>!g.ga)/an*100));
  const gd=(f,l)=>`<div><div class="st2-sub">${esc(l)}</div>${jmBars([0,1,2,3,4].map(k=>{const v=games.filter(g=>k===4?f(g)>=4:f(g)===k).length;return{label:(k===4?'4+':String(k))+' '+jt('goals','гол.'),value:v,sub:st2Pc(v,n)}}),{fmt:v=>String(v)})}</div>`;
  const goals=`<div class="st2-two">${gd(g=>g.gf,jt('Scored in a match','Забито в матче'))}${gd(g=>g.ga,jt('Conceded in a match','Пропущено в матче'))}</div>`;
  const tiers=[[jt('Stronger opponents (+75 Elo)','Соперники сильнее (+75 Elo)'),g=>g.oelo-g.elo>75],[jt('Similar strength','Равные'),g=>Math.abs(g.oelo-g.elo)<=75],[jt('Weaker opponents (−75 Elo)','Соперники слабее (−75 Elo)'),g=>g.elo-g.oelo>75]];
  const tierT=`<div class="tblw"><table class="ptbl st2-tbl"><thead><tr><th>${jt('Opponent level','Уровень соперника')}</th><th class="r">${jt('P','И')}</th><th class="r">${jt('W-D-L','В-Н-П')}</th><th class="r">${jt('PPG','О/м')}</th></tr></thead><tbody>
    ${tiers.map(([l,f])=>{const x=st2Split(games.filter(f));return `<tr><td>${esc(l)}</td><td class="r mono">${x.p}</td><td class="r mono">${x.w}-${x.d}-${x.l}</td><td class="r mono">${x.p?st2Fx(x.pts/x.p):'–'}</td></tr>`}).join('')}</tbody></table></div>`;
  const bySeason=seasons.filter(s=>season==='all'||s===season).map(s=>{const g=st2Games(t,s),x=st2Split(g);let xp=0;g.forEach(v=>{const p=st2Hist(v.r);xp+=v.home?3*p.h+p.d:3*p.a+p.d});return{s,x,sos:avg(g,v=>v.oelo),xp,comps:uniq(g.map(v=>v.r.short)).join(', ')}});
  const sos=jmTable('st2-sos',[{k:'s',label:jt('Season','Сезон'),get:x=>x.s,html:x=>`<a class="tl" href="${lk('stats','teams',t,x.s)}">${esc(x.s)}</a>`},{k:'c',label:jt('Competitions','Турниры'),hide:true,html:x=>`<span class="faint">${esc(x.comps)}</span>`},{k:'p',label:jt('P','И'),r:true,get:x=>x.x.p,html:x=>x.x.p},
    {k:'ppg',label:jt('PPG','О/м'),r:true,get:x=>x.x.pts/x.x.p,html:x=>st2Fx(x.x.pts/x.x.p)},{k:'xp',label:jt('Model PPG','О/м по модели'),r:true,get:x=>x.xp/x.x.p,html:x=>st2Fx(x.xp/x.x.p)},{k:'g',label:jt('Goals','Мячи'),r:true,hide:true,get:x=>x.x.gd,html:x=>x.x.gf+'–'+x.x.ga},{k:'sos',label:jt('Avg opponent Elo','Средний Elo соперников'),r:true,get:x=>x.sos,html:x=>Math.round(x.sos)}],bySeason,{sort:'s'});
  const opp={};games.forEach(g=>(opp[g.opp]||(opp[g.opp]=[])).push(g));
  const opps=Object.keys(opp).map(o=>{const x=st2Split(opp[o]);return{o,p:x.p,w:x.w,d:x.d,l:x.l,gf:x.gf,ga:x.ga,ppg:x.pts/x.p,gd:x.gd/x.p}});
  const minM=opps.filter(x=>x.p>=3).length>=6?3:2,often=opps.filter(x=>x.p>=minM);
  const obars=list=>list.length?jmBars(list.map(x=>({label:x.o,value:+x.ppg.toFixed(2),sub:x.w+'-'+x.d+'-'+x.l+' · '+x.gf+':'+x.ga,href:lk('stats','compare',t,x.o)})),{max:3,fmt:v=>v.toFixed(2)}):jmEmpty(jt('Not enough repeat meetings in this window','Мало повторных встреч за этот период'));
  const best=often.slice().sort((a,b)=>b.ppg-a.ppg||b.gd-a.gd).slice(0,5),worst=often.slice().sort((a,b)=>a.ppg-b.ppg||a.gd-b.gd).filter(x=>!best.includes(x)).slice(0,5);
  const oppT=jmTable('st2-opps',[{k:'o',label:jt('Opponent','Соперник'),get:x=>x.o,html:x=>st2Team(x.o,16)},{k:'p',label:jt('P','И'),r:true,get:x=>x.p*100+x.ppg,html:x=>x.p},{k:'w',label:jt('W','В'),r:true,get:x=>x.w,html:x=>x.w},{k:'d',label:jt('D','Н'),r:true,hide:true,get:x=>x.d,html:x=>x.d},{k:'l',label:jt('L','П'),r:true,get:x=>x.l,html:x=>x.l},{k:'g',label:jt('Goals','Мячи'),r:true,hide:true,get:x=>x.gf-x.ga,html:x=>x.gf+'–'+x.ga},{k:'ppg',label:jt('PPG','О/м'),r:true,get:x=>x.ppg,html:x=>st2Fx(x.ppg)}],opps,{sort:'p',page:10});
  const next=d.remaining.filter(m=>m.h===t||m.a===t),lg=st2LeagueOf(t),sched=lg?st2Schedule(lg):[],si=sched.findIndex(x=>x.t===t);
  const upcoming=next.length?`${si>=0?`<div class="st2-line">${jt('Remaining league schedule: average opponent Elo','Оставшееся расписание лиги: средний Elo соперников')} <b class="mono">${Math.round(sched[si].v)}</b> · ${jt('difficulty rank','место по сложности')} <b class="mono">${si+1}/${sched.length}</b> ${jt('(1 = hardest)','(1 = самое тяжёлое)')}</div>`:''}${next.slice(0,6).map(st2FixtureRow).join('')}`:jmEmpty(jt('No upcoming fixtures in the schedule','В расписании нет предстоящих матчей'));
  const full=st2FullSeason(),squad=plTeamPlayers(t).map(p=>({p,L:pseasons(p).find(g=>g.s===full)})).filter(x=>x.L&&x.L.apps).sort((a,b)=>(b.L.g+b.L.a)-(a.L.g+a.L.a)).slice(0,8);
  const squadH=squad.length?jmCard(jt('Current tracked players: goals + assists','Нынешние отслеживаемые игроки: голы + передачи')+' · '+fmtSeason(full),jmBars(squad.map(x=>({label:x.p.n,value:x.L.g+x.L.a,sub:x.L.g+' + '+x.L.a+' · '+x.L.teams[0],href:lk('player',x.p.id)})),{fmt:v=>String(v)})+`<div class="faint st2-sm">${jt('Last complete season in the player data. Only players among the 500 tracked; a newcomer’s figures come from his previous club.','Последний полный сезон в данных об игроках. Только игроки из 500 отслеживаемых; у новичков цифры из прежнего клуба.')}</div>`,REAL):'';
  return head+kpis+eloChart+`<div class="jm-grid2">${jmCard(jt('Streaks','Серии'),streaks,REAL)}${jmCard(jt('Home against away','Дома и в гостях'),hva,REAL)}</div>
    <div class="jm-grid2">${jmCard(jt('Goals distribution','Распределение голов'),goals,REAL)}${jmCard(jt('Results by opponent strength','Результаты по силе соперника'),tierT,DERIVED)}</div>
    ${jmCard(jt('Seasons and strength of schedule','Сезоны и сложность календаря'),sos,DERIVED)}
    <div class="jm-grid2">${jmCard(jt('Favourite opponents','Удобные соперники'),obars(best),jt('points per game','очков за матч'))}${jmCard(jt('Bogey opponents','Неудобные соперники'),obars(worst),jt('points per game','очков за матч'))}</div>
    <div class="jm-grid2">${jmCard(jt('All opponents','Все соперники'),oppT,REAL)}${jmCard(jt('Next fixtures','Ближайшие матчи'),upcoming,DERIVED)}</div>
    ${squadH}`;
}

/* ---------------- team comparison ---------------- */
const ST2_AXES=[['Elo','Elo',x=>x.elo],['Points','Очки',x=>x.ppg],['Attack','Атака',x=>x.gf],['Defence','Оборона',x=>-x.ga],['Clean sheets','Сухие',x=>x.cs],['Wins','Победы',x=>x.win]];
function st2Profile(t,season){const g=st2Games(t,season),n=g.length;if(!n)return null;const x=st2Split(g),h=st2Split(g.filter(v=>v.home)),a=st2Split(g.filter(v=>!v.home));
  const elo=season==='all'?st2Elo(t):(()=>{const l=st2TeamRows(t),last=g[n-1].r,i=l.indexOf(last),nx=l[i+1];return nx?(nx.h===t?nx.eh:nx.ea):st2Elo(t)})();
  return{t,n,elo,ppg:x.pts/n,win:x.w/n,gf:x.gf/n,ga:x.ga/n,cs:g.filter(v=>!v.ga).length/n,btts:g.filter(v=>v.gf&&v.ga).length/n,o25:g.filter(v=>v.gf+v.ga>2).length/n,hppg:h.p?h.pts/h.p:0,appg:a.p?a.pts/a.p:0}}
function st2Pool(type,season){return st2Memo('pool|'+type+'|'+season,d=>{const all=Object.keys(d.byTeam).filter(t=>st2Type(t)===type).map(t=>st2Profile(t,season)).filter(Boolean);
  const big=all.filter(x=>x.n>=(type==='national'?4:10));return big.length>=12?big:all})}
const st2Rank=(pool,f,x)=>{const v=f(x);let below=0,eq=0;pool.forEach(p=>{const w=f(p);if(w<v)below++;else if(w===v)eq++});return pool.length?(below+eq/2)/pool.length*100:50};
function st2Radar(labels,series){const n=labels.length,W=340,H=270,cx=W/2,cy=H/2,R=92;
  const pt=(i,k)=>{const a=-Math.PI/2+i*2*Math.PI/n;return[cx+Math.cos(a)*R*k,cy+Math.sin(a)*R*k]};
  const poly=f=>labels.map((_,i)=>pt(i,f(i)).map(v=>v.toFixed(1)).join(',')).join(' ');
  const grid=[.25,.5,.75,1].map(k=>`<polygon points="${poly(()=>k)}" fill="none" class="st2-rg"/>`).join('')+labels.map((_,i)=>{const p=pt(i,1);return `<line x1="${cx}" y1="${cy}" x2="${p[0].toFixed(1)}" y2="${p[1].toFixed(1)}" class="st2-rg"/>`}).join('');
  const sh=series.map(s=>`<polygon points="${poly(i=>clamp(s.vals[i]/100,.04,1))}" style="fill:${s.color};fill-opacity:.2;stroke:${s.color};stroke-width:2;stroke-linejoin:round"><title>${esc(s.name)}</title></polygon>`+
    s.vals.map((v,i)=>{const p=pt(i,clamp(v/100,.04,1));return `<circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="3" style="fill:${s.color}"><title>${esc(s.name+' · '+labels[i]+': '+Math.round(v))}</title></circle>`}).join('')).join('');
  const lab=labels.map((l,i)=>{const p=pt(i,1.2),c=Math.cos(-Math.PI/2+i*2*Math.PI/n),an=c>.3?'start':c<-.3?'end':'middle';return `<text x="${p[0].toFixed(1)}" y="${(p[1]+4).toFixed(1)}" text-anchor="${an}" class="st2-rl">${esc(l)}</text>`}).join('');
  return `<div class="st2-radar"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(series.map(s=>s.name).join(' / '))}">${grid}${sh}${lab}</svg><div class="jm-legend">${series.map(s=>`<span><i style="background:${s.color}"></i>${esc(s.name)}</span>`).join('')}</div></div>`}

function st2VCompare(parts){
  const S=st2S(),d=st2Data(),tops=st2TopClubs(10);
  let a=parts[0]?st2Resolve(parts[0]):(S.a||tops[0]),b=parts[1]?st2Resolve(parts[1]):(S.b||tops[1]);
  if(!d.byTeam[a])a=tops[0];if(!d.byTeam[b]||b===a)b=tops.find(x=>x!==a);
  if(!a||!b)return jmEmpty(jt('Not enough data','Недостаточно данных'));
  S.a=a;S.b=b;jmSave('st2');
  const seasons=uniq(st2TeamRows(a).concat(st2TeamRows(b)).map(r=>r.season)).sort().reverse(),season=seasons.includes(parts[2])?parts[2]:'all';
  const bar=st2TeamList()+`<div class="jm-filters">${st2Pick(jt('Team A','Команда A'),a,'cmpa',b,season)}${st2Pick(jt('Team B','Команда B'),b,'cmpb',a,season)}${st2Sel(jt('Window','Период'),['all'].concat(seasons).map(s=>[lk('stats','compare',a,b,s),st2SeasonLabel(s),s===season]))}<a class="btn sm" href="${lk('stats','compare',b,a,season)}">⇄ ${jt('Swap','Поменять')}</a></div>`;
  const A=st2Profile(a,season),B=st2Profile(b,season);
  if(!A||!B)return bar+jmEmpty(jt('One of the teams has no matches in this window','У одной из команд нет матчей за этот период'));
  const score=x=>ST2_AXES.map(ax=>st2Rank(st2Pool(st2Type(x.t),season),ax[2],x));
  const radarH=st2Radar(ST2_AXES.map(x=>jt(x[0],x[1])),[{name:a,vals:score(A),color:'var(--accent)'},{name:b,vals:score(B),color:'var(--basketball)'}])+
    `<div class="faint st2-sm">${jt('Each axis is a percentile (0–100) among teams of the same type in this window.','Каждая ось — перцентиль (0–100) среди команд того же типа за период.')}</div>`;
  const f2=v=>v.toFixed(2),fp=v=>Math.round(v)+'%';
  const squad=t=>sum(plTeamPlayers(t),p=>p.val);
  const rows=`<div class="st2-vs"><b>${crest(a,20)} ${esc(a)}</b><b>${esc(b)} ${crest(b,20)}</b></div>`+
    cmpRow(season==='all'?'Elo':jt('Elo at the end of the window','Elo на конец периода'),Math.round(A.elo),Math.round(B.elo))+cmpRow(jt('Matches','Матчи'),A.n,B.n)+cmpRow(jt('Points per game','Очков за матч'),A.ppg,B.ppg,f2)+cmpRow(jt('Win rate','Доля побед'),A.win*100,B.win*100,fp)+
    cmpRow(jt('Scored per game','Забито за матч'),A.gf,B.gf,f2)+cmpRow(jt('Conceded per game','Пропущено за матч'),A.ga,B.ga,f2,true)+cmpRow(jt('Clean sheets','Сухие матчи'),A.cs*100,B.cs*100,fp)+cmpRow(jt('Both teams scored','Обе забили'),A.btts*100,B.btts*100,fp)+cmpRow(jt('Over 2.5','ТБ 2,5'),A.o25*100,B.o25*100,fp)+
    cmpRow(jt('Home points per game','Очков за матч дома'),A.hppg,B.hppg,f2)+cmpRow(jt('Away points per game','Очков за матч в гостях'),A.appg,B.appg,f2)+
    (squad(a)&&squad(b)?cmpRow(jt('Value of tracked players','Стоимость отслеживаемых игроков'),squad(a),squad(b),v=>esc(fm(v))):'');
  const meet=st2TeamRows(a).filter(r=>(r.h===b||r.a===b)&&(season==='all'||r.season===season)).slice().reverse();
  const mv=meet.map(r=>st2View(a,r)),ms=st2Split(mv);
  const h2h=meet.length?`<div class="kpis st2-k3">${jmKpi(a,String(ms.w),jt('wins','побед'))}${jmKpi(jt('Draws','Ничьи'),String(ms.d),jt('meetings','встреч')+': '+meet.length)}${jmKpi(b,String(ms.l),jt('wins','побед'))}</div><div class="st2-line">${jt('Aggregate score','Общий счёт')}: <b class="mono">${ms.gf}–${ms.ga}</b></div>${st2Results(meet.slice(0,12))}`:jmEmpty(jt('No meetings on record in this window','За этот период личных встреч нет'));
  const ga=st2Games(a,season),gb=st2Games(b,season),oa={},ob={};ga.forEach(g=>(oa[g.opp]||(oa[g.opp]=[])).push(g));gb.forEach(g=>(ob[g.opp]||(ob[g.opp]=[])).push(g));
  const common=Object.keys(oa).filter(o=>ob[o]&&o!==a&&o!==b).map(o=>{const x=st2Split(oa[o]),y=st2Split(ob[o]);return{o,x,y,diff:x.pts/x.p-y.pts/y.p}});
  const commonT=common.length?`<div class="st2-line">${jt('Common opponents','Общих соперников')}: <b class="mono">${common.length}</b> · ${esc(a)}: <b class="mono">${st2Fx(sum(common,c=>c.x.pts)/sum(common,c=>c.x.p))}</b> ${jt('points per game','очков за матч')}, ${esc(b)}: <b class="mono">${st2Fx(sum(common,c=>c.y.pts)/sum(common,c=>c.y.p))}</b></div>`+
    jmTable('st2-common',[{k:'o',label:jt('Opponent','Соперник'),get:x=>x.o,html:x=>st2Team(x.o,16)},{k:'a',label:a,r:true,get:x=>x.x.pts/x.x.p,html:x=>x.x.w+'-'+x.x.d+'-'+x.x.l},{k:'b',label:b,r:true,get:x=>x.y.pts/x.y.p,html:x=>x.y.w+'-'+x.y.d+'-'+x.y.l},{k:'diff',label:jt('Δ PPG','Δ О/м'),r:true,get:x=>x.diff,html:x=>`<span class="${st2Cls(x.diff)}">${st2Sg(x.diff,2)}</span>`}],common,{sort:'diff',page:10}):jmEmpty(jt('No common opponents','Нет общих соперников'));
  const m=st2Model(),mini=[[a,b],[b,a]].map(([h,w])=>{const[lh,la]=st2Lambda(m,st2Elo(h),st2Elo(w),false);return `<a class="st2-fx" href="${lk('stats','predict',h,w)}"><span class="st2-fx-t">${esc(h)} <em>—</em> ${esc(w)}</span>${st2Prob(st2Probs(lh,la))}</a>`}).join('');
  const eloS=[a,b].map(t=>({name:t,points:st2Games(t,season).map(g=>[g.t,Math.round(g.elo)])}));
  return bar+`<div class="jm-grid2">${jmCard(jt('Profile radar','Радар профиля'),radarH,DERIVED)}${jmCard(jt('Side by side','Бок о бок'),rows,REAL)}</div>
    ${jmCard(jt('Elo history','История рейтинга Elo'),jmLine(eloS,{fmtX:x=>st2Date(x),fmtY:v=>String(Math.round(v)),height:240}),DERIVED)}
    <div class="jm-grid2">${jmCard(jt('Head to head','Личные встречи'),h2h,REAL)}<div>${jmCard(jt('If they played now','Если сыграют сейчас'),mini+(st2Type(a)!==st2Type(b)?st2Note(jt('A club and a national team have separate rating pools: treat this as meaningless.','Клуб и сборная имеют разные пулы рейтингов: такой прогноз не имеет смысла.')):''),DERIVED)}${jmCard(jt('Against common opponents','Против общих соперников'),commonT,REAL)}</div></div>`;
}

/* ---------------- match predictor ---------------- */
function st2DefaultMatch(){const d=st2Data(),soon=d.remaining.filter(m=>m.ko>Date.now()).slice(0,60);
  const m=soon.sort((x,y)=>(st2Elo(y.h)+st2Elo(y.a))-(st2Elo(x.h)+st2Elo(x.a)))[0];if(m)return[m.h,m.a];const t=st2TopClubs(2);return[t[0],t[1]]}
function st2VPredict(parts){
  const S=st2S(),d=st2Data();let h,a;
  if(parts[0]){h=st2Resolve(parts[0]);a=parts[1]?st2Resolve(parts[1]):''}else if(S.h&&S.w){h=S.h;a=S.w}else[h,a]=st2DefaultMatch();
  if(!d.byTeam[h]&&!TI[h])h=st2DefaultMatch()[0];
  if(!a||a===h)a=st2TopClubs(10).find(x=>x!==h);
  if(!h||!a)return jmEmpty(jt('Not enough data','Недостаточно данных'));
  S.h=h;S.w=a;jmSave('st2');
  const neutral=parts[2]==='n';
  const bar=st2TeamList()+`<div class="jm-filters">${st2Pick(jt('Home team','Хозяева'),h,'ph',a,neutral?'n':'')}${st2Pick(jt('Away team','Гости'),a,'pa',h,neutral?'n':'')}
    <a class="btn sm${neutral?' pri':''}" href="${neutral?lk('stats','predict',h,a):lk('stats','predict',h,a,'n')}">${jt('Neutral venue','Нейтральное поле')}${neutral?' ✓':''}</a><a class="btn sm" href="${lk('stats','predict',a,h,...(neutral?['n']:[]))}">⇄ ${jt('Swap','Поменять')}</a></div>`;
  const m=st2Model(),eh=st2Elo(h),ea=st2Elo(a),[lh,la]=st2Lambda(m,eh,ea,neutral),p=st2Probs(lh,la);
  const warn=[];if(st2Type(h)!==st2Type(a))warn.push(jt('A club against a national team: the two rating pools never meet, so the numbers mean nothing.','Клуб против сборной: пулы рейтингов не пересекаются, цифры не имеют смысла.'));
  if(Math.min(st2TeamRows(h).length,st2TeamRows(a).length)<15)warn.push(jt('One team has fewer than 15 matches in the data, so its rating is unreliable.','У одной из команд меньше 15 матчей в базе — рейтинг ненадёжен.'));
  if(st2Type(h)==='national'&&st2Type(a)==='national')warn.push(jt('The model is fitted on club football; for national teams treat it as a rough guide.','Модель подобрана на клубном футболе; для сборных это грубый ориентир.'));
  const hero=`<div class="card pad st2-match"><div class="st2-side">${crest(h,46)}${st2TL(h)}<span class="faint mono">Elo ${Math.round(eh)}</span></div>
    <div class="st2-xg"><b class="mono">${lh.toFixed(2)} : ${la.toFixed(2)}</b><span class="faint">${jt('model expected goals','ожидаемые голы по модели')} ${DERIVED}</span></div>
    <div class="st2-side">${crest(a,46)}${st2TL(a)}<span class="faint mono">Elo ${Math.round(ea)}</span></div><div class="st2-wide">${st2Prob(p)}</div></div>`;
  const kpis=`<div class="kpis">${jmKpi(jt('Home win','Победа хозяев'),st2Pp(p.h,1),h)}${jmKpi(jt('Draw','Ничья'),st2Pp(p.d,1))}${jmKpi(jt('Away win','Победа гостей'),st2Pp(p.a,1),a)}${jmKpi(jt('Both teams score','Обе забьют'),st2Pp(p.btts,1))}</div>`;
  const lab=['0','1','2','3','4','5','6'];
  const heat=`<div class="st2-heat">${jmHeat(lab,lab,(r,c)=>p.mat[r][c]*100,{corner:jt('H \\ A','Х \\ Г'),fmt:v=>v>=.05?v.toFixed(1):'·'})}</div><div class="faint st2-sm">${jt('% chance of each exact score · rows: home goals','Вероятность точного счёта, % · строки: голы хозяев')}</div>`;
  const scores=[];p.mat.forEach((r,i)=>r.forEach((v,j)=>scores.push({label:i+' : '+j,value:v*100})));scores.sort((x,y)=>y.value-x.value);
  const lines=`<div class="tblw"><table class="ptbl st2-tbl"><thead><tr><th>${jt('Market','Показатель')}</th><th class="r">${jt('Probability','Вероятность')}</th></tr></thead><tbody>
    ${[1.5,2.5,3.5].map(l=>`<tr><td>${jt('Over','Больше')} ${l} ${jt('goals','гол.')}</td><td class="r mono">${st2Pp(p.over(l),1)}</td></tr>`).join('')}
    <tr><td>${esc(h)}: ${jt('clean sheet','сухой матч')}</td><td class="r mono">${st2Pp(p.csH,1)}</td></tr><tr><td>${esc(a)}: ${jt('clean sheet','сухой матч')}</td><td class="r mono">${st2Pp(p.csA,1)}</td></tr>
    <tr><td>${esc(h)} ${jt('does not lose','не проиграют')}</td><td class="r mono">${st2Pp(p.h+p.d,1)}</td></tr><tr><td>${esc(a)} ${jt('does not lose','не проиграют')}</td><td class="r mono">${st2Pp(p.a+p.d,1)}</td></tr></tbody></table></div>`;
  const form=[h,a].map(t=>{const g=st2Games(t,'all').slice(-6);return `<div class="st2-line">${st2Team(t)} ${g.map(v=>pill(v.pts===3?'W':v.pts===1?'D':'L')).join('')}</div>`}).join('');
  const meet=st2TeamRows(h).filter(r=>r.h===a||r.a===a).slice().reverse().slice(0,6);
  const bt=st2Backtest();
  const card=`<div class="st2-line">${jt('Home rate','Темп хозяев')} = exp(${m.ch.toFixed(3)} + ${m.b.toFixed(3)}·ΔElo/400) · ${jt('away rate','темп гостей')} = exp(${m.ca.toFixed(3)} − ${m.b.toFixed(3)}·ΔElo/400) · ${jt('fitted on club matches','подобрано на клубных матчах')}: <b class="mono">${m.n}</b></div>`+
    (bt?`<div class="st2-line">${jt('Out-of-sample check: fitted before July 2025, tested on','Проверка вне выборки: подбор до июля 2025, тест на матчах')}: <b class="mono">${bt.test}</b>. ${jt('Most likely outcome correct','Самый вероятный исход угадан')}: <b class="mono">${st2Pp(bt.acc,1)}</b> (${jt('always picking the commonest outcome','всегда самый частый исход')}: ${st2Pp(bt.bacc,1)}). ${jt('Brier score','Оценка Брайера')}: <b class="mono">${bt.brier.toFixed(3)}</b> ${jt('against','против')} ${bt.bbrier.toFixed(3)} ${jt('for fixed frequencies (lower is better).','у постоянных частот (меньше — лучше).')}</div>
    <div class="tblw"><table class="ptbl st2-tbl"><thead><tr><th>${jt('Forecast home win','Прогноз победы хозяев')}</th><th class="r">${jt('Matches','Матчи')}</th><th class="r">${jt('Average forecast','Средний прогноз')}</th><th class="r">${jt('Actually happened','Случилось')}</th></tr></thead><tbody>
    ${bt.bins.map((b,i)=>`<tr><td class="mono">${i*20}–${(i+1)*20}%</td><td class="r mono">${b.n}</td><td class="r mono">${b.n?st2Pp(b.p/b.n):'–'}</td><td class="r mono">${b.n?st2Pp(b.y/b.n):'–'}</td></tr>`).join('')}</tbody></table></div>`:'')+
    `<div class="faint st2-sm">${jt('The model sees only ratings and venue: no injuries, line-ups, rest or motivation. Not betting advice.','Модель видит только рейтинги и поле: без травм, составов, отдыха и мотивации. Это не совет для ставок.')}</div>`;
  const comps=uniq(d.remaining.map(x=>x.comp)).sort((x,y)=>(COMP_W[y]||0)-(COMP_W[x]||0));
  const fc=comps.includes(S.scomp)?S.scomp:comps[0];
  const future=d.remaining.filter(x=>x.comp===fc);const upcoming=future.filter(x=>x.ko>Date.now());
  const list=comps.length?`<div class="jm-filters">${st2Opt(jt('Competition','Турнир'),'scomp',comps.map(c=>[c,compName(c)]),fc)}</div>${(upcoming.length?upcoming:future).slice(0,12).map(st2FixtureRow).join('')}`:jmEmpty(jt('No upcoming fixtures','Нет предстоящих матчей'));
  return bar+warn.map(w=>st2Note(esc(w))).join('')+hero+kpis+`<div class="jm-grid2">${jmCard(jt('Score probability matrix','Матрица вероятностей счёта'),heat,DERIVED)}${jmCard(jt('Most likely scores, %','Самые вероятные счета, %'),jmBars(scores.slice(0,8),{fmt:v=>v.toFixed(1)}),DERIVED)}</div>
    <div class="jm-grid2">${jmCard(jt('Goals and clean sheets','Тоталы и сухие матчи'),lines,DERIVED)}${jmCard(jt('Form and recent meetings','Форма и последние встречи'),form+(meet.length?st2Results(meet):jmEmpty(jt('No meetings on record','Личных встреч нет'))),REAL)}</div>
    ${jmCard(jt('Fixture forecasts','Прогнозы на ближайшие матчи'),list,DERIVED)}${jmCard(jt('How the model works and how good it is','Как работает модель и насколько она точна'),card,DERIVED)}`;
}

/* ---------------- season simulator (Monte Carlo) ---------------- */
const st2SimComps=()=>st2Memo('simc',d=>st2TableComps().filter(c=>d.remaining.some(m=>m.comp===c)));
function st2SimZones(c,n){
  if(ST2_EURO.includes(c))return[['win',jt('Finish 1st','1-е место'),1,1],['top',jt('Top 8','Топ-8'),1,8],['po',jt('Play-off (9–24)','Стыки (9–24)'),9,24],['out',jt('Out (25+)','Вылет (25+)'),25,n]];
  const z=[['win',jt('Title','Чемпионство'),1,1],['top',jt('Top 4','Топ-4'),1,4],['six',jt('Top 6','Топ-6'),1,6]];
  if(c==='bundesliga'||(c==='ligue-1'&&n<=18))z.push(['po',jt('Rel. play-off','Стыки'),n-2,n-2],['out',jt('Direct relegation','Прямой вылет'),n-1,n]);
  else z.push(['out',jt('Relegation','Вылет'),n-2,n]);
  return z}
const st2WhatFor=c=>{const S=st2S(),open=new Set(st2Data().remaining.filter(m=>m.comp===c).map(m=>m.id));const o={};Object.keys(S.what||{}).sort().forEach(id=>{if(open.has(id))o[id]=S.what[id]});return o};
function st2SimKey(c){const S=st2S();return[c,+S.simn||5000,+S.sigma,JSON.stringify(st2WhatFor(c)),st2Data().key].join('|')}
function st2SimJob(c){const S=st2S(),d=st2Data(),season=st2Season(),base=st2Standing(c,season),teams=base.map(x=>x.t),ix={};teams.forEach((t,i)=>ix[t]=i);
  const what=st2WhatFor(c),fx=d.remaining.filter(m=>m.comp===c&&ix[m.h]!==undefined&&ix[m.a]!==undefined).map(m=>({h:ix[m.h],a:ix[m.a],f:what[m.id]||''}));
  const n=teams.length,key=st2SimKey(c);
  return{key,comp:c,total:+S.simn||5000,sigma:+S.sigma||0,done:0,running:false,teams,base,fx,model:st2Model(),elo:teams.map(st2Elo),rand:mulberry32(hash(key)),
    pos:teams.map(()=>new Array(n).fill(0)),pts:new Array(n).fill(0),cut:{first:[],fourth:[],safe:[]},overdue:d.remaining.filter(m=>m.comp===c&&m.ko<Date.now()-2*3600e3).length}}
function st2Poisson(l,rand){const L=Math.exp(-l);let k=0,p=rand();while(p>L&&k<15){k++;p*=rand()}return k}
function st2SimStep(j,count){const n=j.teams.length,R=j.rand,m=j.model;const P=new Array(n),G=new Array(n),F=new Array(n),E=new Array(n),T=new Array(n),order=j.teams.map((_,i)=>i);
  /* index of the last place that is still safe: 24th in the cups, otherwise just above the bottom three */
  const safeAt=ST2_EURO.includes(j.comp)?Math.min(n,24)-1:n-4;
  for(let it=0;it<count&&j.done<j.total;it++,j.done++){
    for(let i=0;i<n;i++){const b=j.base[i];P[i]=b.pts;G[i]=b.gd;F[i]=b.gf;T[i]=R();
      E[i]=j.elo[i]+(j.sigma?j.sigma*Math.sqrt(-2*Math.log(R()||1e-9))*Math.cos(2*Math.PI*R()):0)}
    for(const f of j.fx){const x=(E[f.h]-E[f.a])/400,lh=Math.min(6,Math.exp(m.ch+m.b*x)),la=Math.min(6,Math.exp(m.ca-m.b*x));let hs=st2Poisson(lh,R),as=st2Poisson(la,R);
      if(f.f){let k=0;const ok=()=>f.f==='h'?hs>as:f.f==='a'?hs<as:hs===as;while(!ok()&&k++<60){hs=st2Poisson(lh,R);as=st2Poisson(la,R)}if(!ok()){hs=f.f==='h'?1:0;as=f.f==='a'?1:0}}
      G[f.h]+=hs-as;G[f.a]+=as-hs;F[f.h]+=hs;F[f.a]+=as;if(hs>as)P[f.h]+=3;else if(hs<as)P[f.a]+=3;else{P[f.h]++;P[f.a]++}}
    order.sort((a,b)=>P[b]-P[a]||G[b]-G[a]||F[b]-F[a]||T[a]-T[b]);
    for(let r=0;r<n;r++){j.pos[order[r]][r]++;j.pts[order[r]]+=P[order[r]]}
    j.cut.first.push(P[order[0]]);j.cut.fourth.push(P[order[Math.min(n-1,ST2_EURO.includes(j.comp)?7:3)]]);j.cut.safe.push(P[order[Math.max(0,safeAt)]])}
  return j.done>=j.total}
function st2SimFinish(j){const n=j.teams.length,N=j.done;
  const rows=j.teams.map((t,i)=>{const d=j.pos[i].map(v=>v/N);return{t,now:j.base[i].pts,played:j.base[i].p,left:j.fx.filter(f=>f.h===i||f.a===i).length,elo:j.elo[i],xpts:j.pts[i]/N,xpos:d.reduce((s,v,k)=>s+v*(k+1),0),dist:d}}).sort((a,b)=>a.xpos-b.xpos);
  const res={key:j.key,comp:j.comp,n:N,fixtures:j.fx.length,overdue:j.overdue,sigma:j.sigma,rows,teams:n,cut:{first:st2Median(j.cut.first),fourth:st2Median(j.cut.fourth),safe:st2Median(j.cut.safe)}};
  ST2.sim.set(j.key,res);if(ST2.sim.size>30)ST2.sim.delete(ST2.sim.keys().next().value);ST2.jobs.delete(j.key);return res}
/* synchronous run (tests and small jobs) */
function st2SimNow(c){const key=st2SimKey(c);const hit=ST2.sim.get(key);if(hit)return hit;const j=st2SimJob(c);while(!st2SimStep(j,500));return st2SimFinish(j)}
function st2SimPump(j){
  const el=document.getElementById('st2-sim');
  if(!el||el.dataset.key!==j.key){j.running=false;return}
  const t0=Date.now();let over=false;do{over=st2SimStep(j,100)}while(!over&&Date.now()-t0<24);
  if(over){const res=st2SimFinish(j);el.innerHTML=st2SimHtml(res);return}
  const bar=el.querySelector('.st2-progress i'),txt=el.querySelector('.st2-progress-t');
  if(bar)bar.style.width=(j.done/j.total*100).toFixed(0)+'%';if(txt)txt.textContent=j.done+' / '+j.total;
  setTimeout(()=>st2SimPump(j),0)}
function st2SimStart(){const el=document.getElementById('st2-sim');if(!el||!el.dataset.comp)return;const c=el.dataset.comp;
  if(el.dataset.key!==st2SimKey(c)||ST2.sim.has(el.dataset.key))return;
  let j=ST2.jobs.get(el.dataset.key);if(!j){j=st2SimJob(c);ST2.jobs.set(j.key,j)}
  if(j.running)return;j.running=true;setTimeout(()=>st2SimPump(j),30)}
function st2SimHtml(r){const z=st2SimZones(r.comp,r.teams),prob=(x,f,t)=>x.dist.slice(f-1,t).reduce((s,v)=>s+v,0);
  const pc=v=>v>=.9995?'100%':v===0?'–':v<.001?'<0.1%':(v*100).toFixed(v<.1?1:0)+'%';
  const leader=r.rows.slice().sort((a,b)=>b.dist[0]-a.dist[0])[0],last=z[z.length-1];
  const risk=r.rows.slice().sort((a,b)=>prob(b,last[2],last[3])-prob(a,last[2],last[3]))[0],euro=ST2_EURO.includes(r.comp);
  const kpis=`<div class="kpis">${jmKpi(euro?jt('Likeliest to finish 1st','Фаворит на 1-е место'):jt('Title favourite','Фаворит на титул'),leader.t,pc(leader.dist[0]))}
    ${jmKpi(euro?jt('Median points of 1st','Медиана очков 1-го'):jt('Median champion points','Медиана очков чемпиона'),st2Fx(r.cut.first,0),(euro?jt('8th place','8-е место'):jt('4th place','4-е место'))+': '+st2Fx(r.cut.fourth,0))}
    ${jmKpi(euro?jt('Median points of 24th','Медиана очков 24-го'):jt('Median safety points','Медиана очков для спасения'),st2Fx(r.cut.safe,0),euro?jt('last play-off place','последнее место в стыках'):jt('last safe place','последнее безопасное место'))}
    ${jmKpi(jt('Most at risk','Под наибольшей угрозой'),risk.t,pc(prob(risk,last[2],last[3])))}</div>`;
  const tbl=jmTable('st2-simt',[{k:'t',label:jt('Team','Команда'),get:x=>x.t,html:x=>st2Team(x.t)},{k:'now',label:jt('Now','Сейчас'),r:true,get:x=>x.now,html:x=>x.now+` <span class="faint">/${x.played}</span>`},
    {k:'xpts',label:jt('Exp. pts','Ож. очки'),r:true,get:x=>x.xpts,html:x=>x.xpts.toFixed(1)},{k:'xpos',label:jt('Exp. place','Ож. место'),r:true,hide:true,get:x=>-x.xpos,html:x=>x.xpos.toFixed(1)},
    ...z.map(([k,l,f,t])=>({k,label:l,r:true,get:x=>prob(x,f,t),html:x=>{const v=prob(x,f,t);return `<span class="st2-pill ${k==='out'?'bad':''}" style="--st2p:${Math.round(v*100)}%">${pc(v)}</span>`}}))],r.rows,{sort:'xpos',dir:-1,page:40,rank:true});
  const cols=Array.from({length:r.teams},(_,i)=>String(i+1));
  const heat=`<div class="st2-heat st2-dense">${jmHeat(r.rows.map(x=>x.t),cols,(i,k)=>r.rows[i].dist[k]*100,{corner:jt('Team \\ place','Команда \\ место'),fmt:v=>v>=.5?String(Math.round(v)):''})}</div>`;
  return kpis+jmCard(jt('Season outcome probabilities','Вероятности итогов сезона'),tbl,DERIVED)+jmCard(jt('Finishing position distribution, %','Распределение итоговых мест, %'),heat,DERIVED)+
    st2Note(`${jt('Simulations','Прогонов')}: <b>${r.n}</b> · ${jt('remaining fixtures','оставшихся матчей')}: <b>${r.fixtures}</b>${r.overdue?' ('+jt('already past kick-off but without a result here','уже должны были пройти, но без результата в базе')+': '+r.overdue+')':''} · ${jt('rating uncertainty','неопределённость рейтинга')}: ±${r.sigma} Elo. ${jt('Goals are Poisson draws from the fitted Elo model; ties are split by goal difference, goals scored, then chance. Knockout rounds, points deductions and head-to-head rules are not simulated.','Голы — случайные величины Пуассона из подобранной Elo-модели; равенство решается разницей мячей, забитыми, затем жребием. Плей-офф, штрафы и личные встречи не моделируются.')}`)}
function st2VSim(parts){
  const S=st2S(),comps=st2SimComps();if(!comps.length)return jmEmpty(jt('No remaining fixtures to simulate','Нет оставшихся матчей для симуляции'));
  const comp=st2PickComp(parts[0],comps);S.comp=comp;jmSave('st2');
  const bar=`<div class="jm-filters">${st2Sel(jt('Competition','Турнир'),comps.map(c=>[lk('stats','sim',c),compName(c),c===comp]))}
    ${st2Opt(jt('Simulations','Прогонов'),'simn',[[2000,'2 000'],[5000,'5 000'],[20000,'20 000']],S.simn)}
    ${st2Opt(jt('Strength uncertainty','Неопределённость силы'),'sigma',[[0,jt('none','нет')],[40,'±40 Elo'],[80,'±80 Elo']],S.sigma)}</div>
    <div class="muted st2-sm">${esc(compName(comp))} · ${esc(st2Season())} ${ST2_EURO.includes(comp)?'· '+jt('league phase','общий этап'):''} ${DERIVED}</div>`;
  const what=st2WhatFor(comp),open=st2Data().remaining.filter(m=>m.comp===comp),count=Object.keys(what).length;
  const wl=open.slice(0,+S.wn||10).map(m=>`<div class="st2-what"><span><span class="mono faint">${esc(st2Date(m.ko))}</span> ${esc(m.h)} — ${esc(m.a)}</span><span class="st2-what-b">${[['h','1'],['d','X'],['a','2']].map(([v,l])=>`<button type="button" class="btn sm${what[m.id]===v?' pri':''}" data-st2="what" data-id="${esc(m.id)}" data-v="${v}" aria-pressed="${what[m.id]===v}" aria-label="${esc(v==='h'?jt('Home win','Победа хозяев'):v==='d'?jt('Draw','Ничья'):jt('Away win','Победа гостей'))}">${l}</button>`).join('')}</span></div>`).join('');
  const whatH=`<details class="card pad jm-card st2-det"${count||S.wopen?' open':''}><summary data-st2="wopen">${jt('What if: fix results of upcoming matches','Что если: задать исходы ближайших матчей')}${count?` <b class="mono">(${count})</b>`:''}</summary>${wl}<div class="btns">${open.length>(+S.wn||10)?`<button type="button" class="btn sm" data-st2="wmore">${jt('Show more','Показать ещё')}</button>`:''}${count?`<button type="button" class="btn sm" data-st2="wclear">${jt('Reset','Сбросить')}</button>`:''}</div></details>`;
  const key=st2SimKey(comp),hit=ST2.sim.get(key);
  return bar+whatH+`<div id="st2-sim" data-comp="${esc(comp)}" data-key="${esc(key)}">${hit?st2SimHtml(hit):`<div class="card pad"><div class="muted">${jt('Simulating the rest of the season…','Симулируем остаток сезона…')} <span class="mono st2-progress-t"></span></div><div class="st2-progress"><i></i></div></div>`}</div>`;
}

/* ---------------- players ---------------- */
const ST2_METRICS=[['g',['Goals','Голы'],x=>x.g,0],['a',['Assists','Передачи'],x=>x.a,0],['ga',['Goals + assists','Гол + пас'],x=>x.g+x.a,0],['gap',['G+A per app','Г+П за матч'],x=>(x.g+x.a)/x.apps,2],['gp',['Goals per app','Голов за матч'],x=>x.g/x.apps,2],
  ['apps',['Appearances','Матчи'],x=>x.apps,0],['yc',['Yellow cards','Жёлтые'],x=>x.yc,0],['rc',['Red cards','Красные'],x=>x.rc,0],['cs',['Clean sheets (GK)','Сухие матчи (вр.)'],x=>x.cs,0],['csp',['Clean sheet % (GK)','Сухие, % (вр.)'],x=>x.cs/x.apps*100,1],['con',['Conceded per app (GK)','Пропущено за матч (вр.)'],x=>x.gc/x.apps,2]];
const st2GkMetric=m=>m==='cs'||m==='csp'||m==='con';
const st2Club2=s=>/^\d\d\/\d\d$/.test(s);
const st2PlSeasons=()=>{if(ST2.pls)return ST2.pls;const c={};RP.forEach(p=>pseasons(p).forEach(g=>c[g.s]=(c[g.s]||0)+1));return(ST2.pls=Object.keys(c).filter(s=>c[s]>=30).sort((a,b)=>skey(b)-skey(a)))};
function st2PlRows(season,comp){const k=season+'|'+comp;let v=ST2.pl.get(k);if(v)return v;v=[];
  RP.forEach(p=>{const x={p,apps:0,g:0,a:0,yc:0,rc:0,cs:0,gc:0,teams:[],n:0};pseasons(p).forEach(s=>{if(season!=='career'&&s.s!==season)return;let used=false;
    s.rows.forEach(r=>{if(comp!=='all'&&r.comp!==comp)return;used=true;x.apps+=r.apps;x.g+=r.g;x.a+=r.a;x.yc+=r.yc;x.rc+=r.rc;x.cs+=r.cs;x.gc+=r.ga;if(!x.teams.includes(r.team))x.teams.push(r.team)});if(used)x.n++});
    if(x.apps>0)v.push(x)});
  ST2.pl.set(k,v);return v}
function st2PlComps(season){const k='comps|'+season;let v=ST2.pl.get(k);if(v)return v;const c={};RP.forEach(p=>pseasons(p).forEach(s=>{if(season!=='career'&&s.s!==season)return;uniq(s.rows.map(r=>r.comp)).forEach(n=>c[n]=(c[n]||0)+1)}));
  v=Object.keys(c).filter(n=>c[n]>=5).sort((a,b)=>c[b]-c[a]).slice(0,60);ST2.pl.set(k,v);return v}
/* a season where the typical player has barely played is one the dataset caught only at its start */
const st2Partial=s=>s!=='career'&&st2Median(st2PlRows(s,'all').map(x=>x.apps))<15;
const st2FullSeason=()=>st2PlSeasons().find(s=>st2Club2(s)&&!st2Partial(s))||st2PlSeasons()[0];
const st2PlSeason=()=>{const v=st2S().plseason;return v==='career'||st2PlSeasons().includes(v)?v:st2FullSeason()};
const ST2_AGES={all:()=>true,u21:a=>a<=21,u23:a=>a<=23,mid:a=>a>=24&&a<=29,old:a=>a>=30};
const st2PosOk=(p,f)=>f==='all'||POSG[p.pos]===f||p.pos===f;
function st2PosOpts(){return[['all',jt('All positions','Все позиции')],['GK',jt('Goalkeepers','Вратари')],['DEF',jt('Defenders','Защитники')],['MID',jt('Midfielders','Полузащитники')],['FWD',jt('Forwards','Нападающие')]].concat(uniq(RP.map(p=>p.pos)).filter(x=>x!=='GK').sort().map(x=>[x,x]))}
const st2PlCell=x=>`<span class="st2-team">${playerAvatar(x.p,24)}${plLink(x.p)}</span>`;
function st2LeadersBody(){const S=st2S(),season=st2PlSeason();
  const comp=S.plcomp==='all'||st2PlComps(season).includes(S.plcomp)?S.plcomp:'all';
  const M=ST2_METRICS.find(m=>m[0]===S.plmetric)||ST2_METRICS[0],gk=st2GkMetric(M[0]),rate=['gap','gp','csp','con'].includes(M[0]),min=rate?Math.max(5,+S.plmin||0):+S.plmin||0,q=fold(S.plq||'').trim();
  const rows=st2PlRows(season,comp).filter(x=>x.apps>=min&&(gk?x.p.pos==='GK':st2PosOk(x.p,S.plpos))&&(ST2_AGES[S.plage]||ST2_AGES.all)(x.p.age)&&(!q||fold(x.p.n+' '+x.teams.join(' ')+' '+x.p.nat).includes(q)));
  const asc=M[0]==='con';const sorted=rows.slice().sort((a,b)=>(asc?M[2](a)-M[2](b):M[2](b)-M[2](a))||b.apps-a.apps||b.p.val-a.p.val);
  const bars=sorted.length?jmBars(sorted.slice(0,10).map(x=>({label:x.p.n,sub:x.teams[0]+' · '+x.apps+' '+jt('apps','м.'),value:+M[2](x).toFixed(M[3]),href:lk('player',x.p.id)})),{fmt:v=>v.toFixed(M[3])}):jmEmpty(jt('No players match these filters','Нет игроков под такие фильтры'));
  const num=(k,l,get,d,hide)=>({k,label:l,r:true,hide,get:x=>get(x),html:x=>get(x).toFixed(d)});
  const cols=[{k:'n',label:jt('Player','Игрок'),get:x=>x.p.n,html:st2PlCell},{k:'club',label:jt('Club','Клуб'),hide:true,get:x=>x.teams[0]||'',html:x=>`<span class="faint">${esc(x.teams.slice(0,2).join(', ')+(x.teams.length>2?' +'+(x.teams.length-2):''))}</span>`},
    {k:'pos',label:jt('Pos','Поз'),hide:true,get:x=>x.p.pos,html:x=>esc(x.p.pos)},{k:'age',label:jt('Age','Возр.'),r:true,hide:true,get:x=>x.p.age,html:x=>esc(x.p.age)},num('apps',jt('Apps','М'),x=>x.apps,0)];
  if(gk)cols.push(num('cs',jt('CS','Сух.'),x=>x.cs,0),num('csp',jt('CS %','Сух. %'),x=>x.cs/x.apps*100,0),num('gc',jt('Conceded','Проп.'),x=>x.gc,0,true),{k:'con',label:jt('Con./app','Проп./м'),r:true,get:x=>-x.gc/x.apps,html:x=>(x.gc/x.apps).toFixed(2)});
  else cols.push(num('g',jt('G','Г'),x=>x.g,0),num('a',jt('A','П'),x=>x.a,0),num('ga',jt('G+A','Г+П'),x=>x.g+x.a,0,true),num('gap',jt('G+A/app','Г+П/м'),x=>(x.g+x.a)/x.apps,2),num('yc',jt('YC','ЖК'),x=>x.yc,0,true),num('rc',jt('RC','КК'),x=>x.rc,0,true));
  const sortKey=M[0]==='gp'?'gp':M[0];if(sortKey==='gp')cols.push(num('gp',jt('G/app','Г/м'),x=>x.g/x.apps,2));
  cols.forEach(c=>{if(c.k===sortKey)c.hide=false});
  const tbl=jmTable('st2-pl-'+M[0]+(gk?'-gk':''),cols,sorted,{sort:sortKey,page:25,rank:true});
  const tot=sum(rows,x=>x.g),ta=sum(rows,x=>x.a);
  const partial=st2Partial(season)?st2Note(jt('The dataset caught only the start of this season, so these totals are far from final. Latest complete club season','В базе лишь начало этого сезона, поэтому итоги далеко не окончательные. Последний полный клубный сезон')+': <b>'+esc(fmtSeason(st2FullSeason()))+'</b>.'):'';
  return partial+`<div class="kpis">${jmKpi(jt('Players in selection','Игроков в выборке'),String(rows.length),jt('of 500 tracked','из 500 отслеживаемых'))}${jmKpi(jt('Goals','Голы'),String(tot),jt('assists','передачи')+': '+ta)}${jmKpi(jt('Average age','Средний возраст'),rows.length?st2Fx(avg(rows,x=>x.p.age),1):'–')}${jmKpi(jt('Leader','Лидер'),sorted.length?sorted[0].p.n:'–',sorted.length?M[2](sorted[0]).toFixed(M[3])+' · '+jt(M[1][0],M[1][1]):'')}</div>
    ${jmCard(jt('Top 10','Топ-10')+' · '+jt(M[1][0],M[1][1]),bars,REAL)}${jmCard(jt('Leaderboard','Таблица лидеров'),tbl,rate?jt('minimum appearances','минимум матчей')+': '+min:'')}`}
function st2PlNote(){return st2Note(jt('Source: season statistics of the 500 most valuable footballers embedded in this page (Transfermarkt-based dataset). Players outside that group are not counted, so these are not complete league charts. Age is the current age. Latest complete club season in the data','Источник: статистика сезонов 500 самых дорогих футболистов из базы страницы (на основе Transfermarkt). Остальные игроки не учтены, поэтому это не полные бомбардирские таблицы лиг. Возраст указан текущий. Последний полный клубный сезон в базе')+': '+esc(fmtSeason(st2FullSeason()))+'.')}
function st2Leaders(){const S=st2S(),seasons=st2PlSeasons(),season=st2PlSeason(),comps=st2PlComps(season);
  const bar=`<div class="jm-filters">${st2Opt(jt('Metric','Показатель'),'plmetric',ST2_METRICS.map(m=>[m[0],jt(m[1][0],m[1][1])]),S.plmetric)}
    ${st2Opt(jt('Season','Сезон'),'plseason',seasons.map(s=>[s,fmtSeason(s)+(st2Partial(s)?' · '+jt('partial','неполный'):'')]).concat([['career',jt('Career (all seasons)','Карьера (все сезоны)')]]),season)}
    ${st2Opt(jt('Competition','Турнир'),'plcomp',[['all',jt('All competitions','Все турниры')]].concat(comps.map(c=>[c,c])),comps.includes(S.plcomp)?S.plcomp:'all')}
    ${st2GkMetric(S.plmetric)?'':st2Opt(jt('Position','Позиция'),'plpos',st2PosOpts(),S.plpos)}
    ${st2Opt(jt('Age','Возраст'),'plage',[['all',jt('Any age','Любой')],['u21',jt('21 and under','до 21 вкл.')],['u23',jt('23 and under','до 23 вкл.')],['mid','24–29'],['old','30+']],S.plage)}
    ${st2Opt(jt('Min. apps','Мин. матчей'),'plmin',[0,5,10,20,30].map(v=>[v,String(v)]),S.plmin)}
    <label class="st2-sel st2-pick"><span>${jt('Search','Поиск')}</span><input type="search" data-st2="plq" value="${esc(S.plq||'')}" placeholder="${esc(jt('Player, club, nation','Игрок, клуб, страна'))}" autocomplete="off" maxlength="40"></label></div>`;
  return bar+`<div id="st2-pl">${st2LeadersBody()}</div>`}
/* age at a club season, approximated from the current age */
const st2AgeAt=(p,s)=>p.age-(+(st2Season().slice(0,4)||new Date().getFullYear())-(2000+ +s.slice(0,2)));
function st2AgeData(){if(ST2.ages)return ST2.ages;const g={FWD:{},MID:{},DEF:{},GK:{}};
  RP.forEach(p=>{const grp=POSG[p.pos];if(!g[grp])return;pseasons(p).forEach(s=>{if(!st2Club2(s.s)||!s.apps||st2Partial(s.s))return;const age=st2AgeAt(p,s.s);if(age<16||age>38)return;const x=g[grp][age]||(g[grp][age]={n:0,apps:0,g:0,a:0,cs:0,n10:0,apps10:0});x.n++;x.apps+=s.apps;if(s.apps>=10){x.n10++;x.apps10+=s.apps;x.g+=s.g;x.a+=s.a;x.cs+=s.cs}})});
  return(ST2.ages=g)}
function st2Ages(){const g=st2AgeData(),names={FWD:jt('Forwards','Нападающие'),MID:jt('Midfielders','Полузащитники'),DEF:jt('Defenders','Защитники'),GK:jt('Goalkeepers','Вратари')};
  const pts=(grp,f)=>Object.keys(g[grp]).map(Number).sort((a,b)=>a-b).filter(a=>g[grp][a].n10>=8).map(a=>[a,f(g[grp][a])]);
  const fx=v=>String(Math.round(v));
  const byAge={};RP.forEach(p=>(byAge[p.age]||(byAge[p.age]=[])).push(p.val));const ages=Object.keys(byAge).map(Number).sort((a,b)=>a-b);
  const val=jmLine([{name:jt('Average value, €m','Средняя стоимость, €m'),points:ages.filter(a=>byAge[a].length>=4).map(a=>[a,avg(byAge[a])])},{name:jt('Median, €m','Медиана, €m'),points:ages.filter(a=>byAge[a].length>=4).map(a=>[a,st2Median(byAge[a])])}],{yMin:0,fmtX:fx});
  const gaC=jmLine(['FWD','MID','DEF'].map(k=>({name:names[k],points:pts(k,x=>(x.g+x.a)/x.apps10)})),{yMin:0,fmtX:fx,fmtY:v=>v.toFixed(2)});
  const apC=jmLine(['FWD','MID','DEF','GK'].map(k=>({name:names[k],points:Object.keys(g[k]).map(Number).sort((a,b)=>a-b).filter(a=>g[k][a].n>=8).map(a=>[a,g[k][a].apps/g[k][a].n])})),{yMin:0,fmtX:fx});
  const gkC=jmLine([{name:jt('Clean sheet %','Сухие матчи, %'),points:pts('GK',x=>x.cs/x.apps10*100)}],{yMin:0,fmtX:fx,fmtY:v=>v.toFixed(0)});
  const dist=jmBars(ages.map(a=>({label:jt('Age','Возраст')+' '+a,value:byAge[a].length,sub:fm(sum(byAge[a]))})),{fmt:v=>String(v)});
  const peak=['FWD','MID','DEF'].map(k=>{const l=pts(k,x=>(x.g+x.a)/x.apps10).sort((a,b)=>b[1]-a[1])[0];return l?jmKpi(jt('Peak G+A per app','Пик Г+П за матч')+': '+names[k],String(l[0]),l[1].toFixed(2)):''}).join('');
  return `<div class="kpis">${peak}${jmKpi(jt('Tracked players','Отслеживаемых игроков'),String(RP.length),jt('median age','медианный возраст')+' '+st2Fx(st2Median(RP.map(p=>p.age)),0))}</div>
    <div class="jm-grid2">${jmCard(jt('Goals + assists per appearance by age','Голы + передачи за матч по возрасту'),gaC,DERIVED)}${jmCard(jt('Appearances per season by age','Матчей за сезон по возрасту'),apC,DERIVED)}</div>
    <div class="jm-grid2">${jmCard(jt('Market value by current age','Стоимость по текущему возрасту'),val,REAL)}${jmCard(jt('Goalkeepers: clean sheet share by age','Вратари: доля сухих матчей по возрасту'),gkC,DERIVED)}</div>
    ${jmCard(jt('How old the tracked players are','Возрастная структура'),dist,REAL)}
    ${st2Note(jt('Age at past seasons is estimated from the current age. Only club seasons with 10+ appearances count for rates, and a point needs 8+ player-seasons. The sample is today’s most valuable players, so young and old ages are skewed towards the exceptional (survivor bias).','Возраст в прошлых сезонах оценён по текущему. В показатели входят клубные сезоны с 10+ матчами, точка требует 8+ игроко-сезонов. Выборка — самые дорогие игроки сегодня, поэтому крайние возрасты смещены в сторону выдающихся (ошибка выжившего).'))}`}
function st2Careers(){const rows=st2PlRows('career','all');
  const cap=x=>(x.p.d.nat&&+x.p.d.nat[0])||0,ng=x=>(x.p.d.nat&&+x.p.d.nat[1])||0;
  const num=(k,l,get,d=0,hide)=>({k,label:l,r:true,hide,get,html:x=>get(x).toFixed(d)});
  const tbl=jmTable('st2-career',[{k:'n',label:jt('Player','Игрок'),get:x=>x.p.n,html:st2PlCell},{k:'age',label:jt('Age','Возр.'),r:true,hide:true,get:x=>x.p.age,html:x=>esc(x.p.age)},num('apps',jt('Apps','М'),x=>x.apps),num('g',jt('G','Г'),x=>x.g),num('a',jt('A','П'),x=>x.a),num('ga',jt('G+A','Г+П'),x=>x.g+x.a),num('gap',jt('G+A/app','Г+П/м'),x=>x.apps>=30?(x.g+x.a)/x.apps:0,2,true),num('yc',jt('YC','ЖК'),x=>x.yc,0,true),num('rc',jt('RC','КК'),x=>x.rc,0,true),num('cs',jt('CS','Сух.'),x=>x.p.pos==='GK'?x.cs:0,0,true),num('caps',jt('Caps','Сборная'),cap,0,true),num('ng',jt('Nat. goals','Голы за сб.'),ng,0,true)],rows,{sort:'ga',rank:true});
  const single=[];RP.forEach(p=>pseasons(p).forEach(s=>{if(st2Club2(s.s))single.push({p,s})}));
  const top=(f,sub)=>jmBars(single.slice().sort((a,b)=>f(b.s)-f(a.s)||a.s.apps-b.s.apps).slice(0,10).map(x=>({label:x.p.n,sub:fmtSeason(x.s.s)+' · '+x.s.teams[0]+(sub?' · '+sub(x.s):''),value:f(x.s),href:lk('player',x.p.id)})),{fmt:v=>String(v)});
  return `<div class="jm-grid2">${jmCard(jt('Most goals in a season','Больше всего голов за сезон'),top(s=>s.g,s=>s.apps+' '+jt('apps','м.')),REAL)}${jmCard(jt('Most assists in a season','Больше всего передач за сезон'),top(s=>s.a,s=>s.apps+' '+jt('apps','м.')),REAL)}</div>
    <div class="jm-grid2">${jmCard(jt('Most goals + assists in a season','Гол + пас за сезон'),top(s=>s.g+s.a,s=>s.g+' + '+s.a),REAL)}${jmCard(jt('Most capped','Больше всего матчей за сборную'),jmBars(rows.slice().sort((a,b)=>cap(b)-cap(a)).slice(0,10).map(x=>({label:x.p.n,sub:x.p.nat+' · '+ng(x)+' '+jt('goals','гол.'),value:cap(x),href:lk('player',x.p.id)})),{fmt:v=>String(v)}),REAL)}</div>
    ${jmCard(jt('Career totals','Итоги карьеры'),tbl,jt('all competitions on record','все турниры в базе'))}`}
function st2VPlayers(parts){if(!RP.length)return jmEmpty(jt('Player data is not available','Данные об игроках недоступны'));
  const views=[['leaders',jt('Leaderboards','Лидеры')],['ages',jt('Age curves','Возрастные кривые')],['careers',jt('Careers & records','Карьеры и рекорды')]];
  const v=views.some(x=>x[0]===parts[0])?parts[0]:'leaders';
  return st2Chips(views.map(([k,l])=>[lk('stats','players',k),l,k===v]))+(v==='ages'?st2Ages():v==='careers'?st2Careers():st2Leaders())+st2PlNote()}

/* ---------------- records and insights ---------------- */
function st2Records(comp){return st2Memo('rec|'+comp,()=>{const rows=st2CompRows(comp),by={};rows.forEach(r=>{(by[r.h]||(by[r.h]=[])).push(st2View(r.h,r));(by[r.a]||(by[r.a]=[])).push(st2View(r.a,r))});
  const streaks={};ST2_STREAKS.forEach(([k,,f])=>{const list=Object.keys(by).map(t=>Object.assign({t},st2Streak(by[t],f,true)));
    const newest=rows.length?rows[rows.length-1].t:0;
    streaks[k]={best:list.slice().sort((a,b)=>b.best.n-a.best.n||b.best.to-a.best.to).slice(0,5),live:list.filter(x=>x.cur&&by[x.t][by[x.t].length-1].t>newest-60*DAY).sort((a,b)=>b.cur-a.cur).slice(0,5)}});
  const seasons=[];if(comp!=='all'){const ids=comp==='top5'?ST2_LEAGUES:ST2_LEAGUES.includes(comp)?[comp]:[];ids.forEach(c=>st2Seasons(c).forEach(s=>st2Standing(c,s).forEach(x=>{if(x.p>=30)seasons.push(Object.assign({c,s},x))})))}
  return{by,streaks,seasons}})}
function st2Insights(comp){const out=[],all=st2CompRows(comp),seasons=st2Seasons(comp);if(!all.length)return out;
  /* "this season" = the club season in progress; competitions that are not running use their latest one */
  const cur=seasons.includes(st2Season())?st2Season():seasons[0],rows=st2Rows(comp,cur),o=st2Stats(comp,cur),older=all.filter(r=>r.season!==cur),oo=older.length?st2Memo('older|'+comp,()=>st2LeagueStats(older)):null,all2=st2Stats(comp,'all');
  const add=(h,tag)=>out.push({h,tag:tag||REAL}),b=v=>`<b>${esc(v)}</b>`;
  if(o.n&&oo&&oo.n){const x=o.h/o.n*100,y=oo.h/oo.n*100;add(`${jt('Home sides have won','Хозяева выиграли')} ${b(x.toFixed(1)+'%')} ${jt('of matches in','матчей сезона')} ${esc(cur)}, ${x>=y?jt('above','выше'):jt('below','ниже')} ${jt('the','показателя')} ${b(y.toFixed(1)+'%')} ${jt('of earlier seasons.','прошлых сезонов.')}`);
    const g=o.g/o.n,h=oo.g/oo.n;add(`${jt('Scoring in','Результативность сезона')} ${esc(cur)}: ${b(g.toFixed(2))} ${jt('goals per game against','гола за матч против')} ${b(h.toFixed(2))} ${jt('before','ранее')} (${esc(st2Sg((g/h-1)*100,1))}%).`)}
  const sc=Object.entries(all2.sc).sort((a,b)=>b[1]-a[1])[0];if(sc)add(`${jt('The most common scoreline is','Самый частый счёт —')} ${b(sc[0].replace('-',' : '))}: ${b(st2Pc(sc[1],all2.n,1))} ${jt('of all matches','всех матчей')} (${all2.n}).`);
  const rec=st2Records(comp);
  const run=(k,en,ru)=>{const x=rec.streaks[k].live[0];if(x&&x.cur>=3)add(`${st2TL(x.t)} ${jt(en,ru)}: ${b(x.cur)} ${jt('matches, since','матч(ей), с')} ${esc(st2Date(x.curFrom))}.`)};
  run('unbeaten','hold the longest active unbeaten run here','— самая длинная действующая серия без поражений');
  run('win','are on the longest active winning run','— самая длинная действующая победная серия');
  run('winless','have the longest active run without a win','— самая длинная действующая серия без побед');
  const days=all2.dow.map((w,i)=>({i,n:w.n,v:w.n?w.g/w.n:0})).filter(w=>w.n>=Math.max(20,all2.n*.03)).sort((a,b)=>b.v-a.v);
  if(days.length>1){const d=st2Dow();add(`${b(d[days[0].i])} ${jt('is the highest-scoring weekday','— самый результативный день недели')} (${b(days[0].v.toFixed(2))} ${jt('goals per game','гола за матч')}), ${b(d[days[days.length-1].i])} ${jt('the lowest','— самый скупой')} (${b(days[days.length-1].v.toFixed(2))}).`)}
  const up=st2Upsets(rows,1)[0];if(up){const r=up.r,w=r.hs>r.as?r.h:r.a,l=w===r.h?r.a:r.h;add(`${jt('Biggest shock of','Главная сенсация сезона')} ${esc(cur)}: ${st2TL(w)} ${jt('beat','обыграли')} ${st2TL(l)} ${b(r.hs+':'+r.as)} (${esc(st2Date(r.t))}) ${jt('with only a','при шансе всего')} ${b(st2Pp(up.p,1))} ${jt('chance before kick-off.','до матча.')}`,DERIVED)}
  const mp={};rows.forEach(r=>{const p=st2Hist(r);[[r.h,r.hs>r.as?3:r.hs===r.as?1:0,3*p.h+p.d],[r.a,r.as>r.hs?3:r.hs===r.as?1:0,3*p.a+p.d]].forEach(([t,a,e])=>{const x=mp[t]||(mp[t]={t,d:0,p:0});x.d+=a-e;x.p++})});
  const ml=Object.values(mp).filter(x=>x.p>=5).sort((a,b)=>b.d-a.d);
  if(ml.length>2){add(`${st2TL(ml[0].t)} ${jt('are beating their rating the most this season','— сильнее всех превосходят свой рейтинг в сезоне')}: ${b(st2Sg(ml[0].d,1))} ${jt('points above the model.','очка сверх модели.')}`,DERIVED);
    const l=ml[ml.length-1];add(`${st2TL(l.t)} ${jt('are falling furthest short of it','— сильнее всех не добирают')}: ${b(st2Sg(l.d,1))} ${jt('points against the model.','очка относительно модели.')}`,DERIVED)}
  const tl=Object.values(o.teams).filter(x=>x.p>=5);
  if(tl.length){const cs=tl.slice().sort((a,b)=>b.cs/b.p-a.cs/a.p||b.p-a.p)[0],gf=tl.slice().sort((a,b)=>b.gf/b.p-a.gf/a.p)[0];
    if(cs.cs)add(`${st2TL(cs.t)} ${jt('have kept a clean sheet in','сыграли «на ноль» в')} ${b(st2Pc(cs.cs,cs.p))} ${jt('of matches this season','матчей этого сезона')} (${cs.cs}/${cs.p}).`);
    add(`${st2TL(gf.t)} ${jt('score the most this season','— самая забивающая команда сезона')}: ${b((gf.gf/gf.p).toFixed(2))} ${jt('goals per game.','гола за матч.')}`)}
  const rated=all.filter(r=>r.nh>=10&&r.na>=10);if(rated.length>50){let fav=0,drw=0;rated.forEach(r=>{const home=r.eh-r.ea+(r.neutral?0:60)>=0;if(r.hs===r.as)drw++;else if((r.hs>r.as)===home)fav++});add(`${jt('The side favoured by Elo (home advantage included) wins','Фаворит по Elo (с учётом своего поля) выигрывает')} ${b(st2Pc(fav,rated.length,1))} ${jt('of the time; draws','матчей; ничьи —')} ${b(st2Pc(drw,rated.length,1))}${jt(', upsets the rest.',', остальное — сенсации.')}`,DERIVED)}
  const since=all[all.length-1].t-60*DAY,rise=Object.keys(rec.by).map(t=>{const g=rec.by[t].filter(v=>v.t>=since);return g.length>=3&&g[g.length-1].t>all[all.length-1].t-21*DAY?{t,d:st2Elo(t)-g[0].elo}:null}).filter(Boolean).sort((a,b)=>b.d-a.d);
  if(rise.length>2){add(`${st2TL(rise[0].t)} ${jt('are the fastest rising side of the last 60 days','— самый быстрый рост за 60 дней')}: ${b(st2Sg(rise[0].d))} Elo.`,DERIVED);const f=rise[rise.length-1];if(f.d<0)add(`${st2TL(f.t)} ${jt('have fallen the most','— самое сильное падение')}: ${b(st2Sg(f.d))} Elo.`,DERIVED)}
  if(comp==='top5'||comp==='all'){const l=ST2_LEAGUES.map(c=>({c,o:st2Stats(c,cur)})).filter(x=>x.o.n>=20).sort((a,b)=>b.o.g/b.o.n-a.o.g/a.o.n);if(l.length>1)add(`${b(compName(l[0].c))} ${jt('is the highest-scoring top league this season','— самая результативная топ-лига сезона')} (${b((l[0].o.g/l[0].o.n).toFixed(2))}), ${b(compName(l[l.length-1].c))} ${jt('the tightest','— самая скупая')} (${b((l[l.length-1].o.g/l[l.length-1].o.n).toFixed(2))}).`)}
  return out}
function st2VRecords(parts){
  const comps=['top5','all'].concat(st2CompIds()),comp=st2PickComp(parts[0],comps);st2S().comp=comp;jmSave('st2');
  const bar=st2CompBar('records',comps,comp,null,'');
  const rows=st2CompRows(comp);if(!rows.length)return bar+jmEmpty(jt('No results','Нет результатов'));
  const rec=st2Records(comp),ins=st2Memo('ins|'+comp+'|'+jmLang(),()=>st2Insights(comp));
  const insH=ins.length?`<div class="st2-insights">${ins.map(i=>`<div class="card pad st2-ins"><div class="st2-ins-h">${jt('Did you know','А вы знали')} ${i.tag}</div><p>${i.h}</p></div>`).join('')}</div>`:'';
  const slist=(list,live)=>list.length?jmBars(list.map(x=>({label:x.t,value:live?x.cur:x.best.n,sub:live?jt('since','с')+' '+st2Date(x.curFrom):st2Date(x.best.from)+' — '+st2Date(x.best.to),href:lk('stats','teams',x.t)})),{fmt:v=>String(v)}):jmEmpty(jt('None','Нет'));
  const streakH=['win','unbeaten','loss','winless','scored','cs'].map(k=>{const l=ST2_STREAKS.find(s=>s[0]===k)[1];return jmCard(jt('Record','Рекорд')+': '+jt(l[0],l[1]),slist(rec.streaks[k].best,false),REAL)}).join('');
  const liveH=['win','unbeaten','winless','cs'].map(k=>{const l=ST2_STREAKS.find(s=>s[0]===k)[1];return jmCard(jt('Active','Сейчас')+': '+jt(l[0],l[1]),slist(rec.streaks[k].live,true),REAL)}).join('');
  let seasonH='';
  if(rec.seasons.length){const pick=(f,sub,fmt)=>jmBars(rec.seasons.slice().sort((a,b)=>f(b)-f(a)).slice(0,8).map(x=>({label:x.t,value:+f(x).toFixed(2),sub:x.s+(comp==='top5'?' · '+compName(x.c):'')+' · '+sub(x),href:lk('stats','teams',x.t,x.s)})),{fmt});
    const f2=v=>v.toFixed(2);
    seasonH=`<h3 class="st2-h">${jt('Season records (30+ league matches)','Рекорды сезонов (30+ матчей лиги)')}</h3><div class="jm-grid2">${jmCard(jt('Most points per game','Очков за матч'),pick(x=>x.pts/x.p,x=>x.pts+' '+jt('pts','очк.'),f2),REAL)}${jmCard(jt('Most goals per game','Голов за матч'),pick(x=>x.gf/x.p,x=>x.gf+' '+jt('goals','гол.'),f2),REAL)}
      ${jmCard(jt('Fewest conceded per game','Меньше всего пропущено за матч'),jmBars(rec.seasons.slice().sort((a,b)=>a.ga/a.p-b.ga/b.p).slice(0,8).map(x=>({label:x.t,value:+(x.ga/x.p).toFixed(2),sub:x.s+(comp==='top5'?' · '+compName(x.c):'')+' · '+x.ga,href:lk('stats','teams',x.t,x.s)})),{fmt:f2}),REAL)}${jmCard(jt('Best goal difference','Лучшая разница мячей'),pick(x=>x.gd,x=>x.gf+':'+x.ga,v=>st2Sg(v)),REAL)}</div>`}
  return bar+insH+`<h3 class="st2-h">${jt('Match records','Рекорды матчей')}</h3><div class="jm-grid2">${jmCard(jt('Biggest wins','Самые крупные победы'),st2Results(st2Biggest(rows,10)),REAL)}${jmCard(jt('Most goals in a match','Самые результативные матчи'),st2Results(st2Goalfests(rows,10)),REAL)}</div>
    ${jmCard(jt('Biggest upsets by model probability','Главные сенсации по вероятности модели'),st2Results(st2Upsets(rows,10),{right:x=>st2Pp(x.p,1)}),DERIVED)}
    <h3 class="st2-h">${jt('Active runs','Действующие серии')}</h3><div class="jm-grid2">${liveH}</div>
    <h3 class="st2-h">${jt('Record runs since 2022','Рекордные серии с 2022 года')}</h3><div class="jm-grid2">${streakH}</div>${seasonH}
    ${st2Note(jt('Records cover only the matches in this page (from August 2022) within the chosen competition; domestic cups are not included. A pause of more than 200 days ends a run.','Рекорды охватывают только матчи из базы (с августа 2022) в выбранном турнире; национальные кубки не входят. Пауза дольше 200 дней прерывает серию.'))}`;
}

/* ---------------- other sports (live ESPN) ---------------- */
const ST2_PYTH={nba:13.91,wnba:13.91,'mens-college-basketball':11.5,'womens-college-basketball':11.5,nhl:2.05,'mens-college-hockey':2.05};
function st2LiveRows(sport,lg,d){const out=[],seen=new Set(),groups=dhStandGroups(d);
  /* some feeds leave the points column empty (NCAA hockey): then rank by win share instead */
  const usePts=(sport==='soccer'||sport==='hockey')&&groups.some(g=>g.entries.some(e=>(e.stats||[]).some(s=>s.name==='points'&&+s.value>0)));
  groups.forEach(g=>g.entries.forEach(e=>{const t=e.team||{};if(!t.id||seen.has(t.id))return;seen.add(t.id);
    const m={};(e.stats||[]).forEach(s=>{if(!m[s.name])m[s.name]=s});const v=k=>{const x=m[k]?+m[k].value:NaN;return isFinite(x)?x:0};
    const w=v('wins'),l=v('losses'),ties=v('ties'),otl=v('otLosses'),gp=v('gamesPlayed')||(w+l+ties+otl);
    let pf=v('pointsFor'),pa=v('pointsAgainst');if(!pf&&v('avgPointsFor')){pf=v('avgPointsFor')*gp;pa=v('avgPointsAgainst')*gp}
    const pts=v('points'),scoring=pf>0||pa>0;
    const rate=!gp?NaN:usePts?pts/(sport==='soccer'?gp:2*gp):(w+ties/2)/gp;
    const e2=ST2_PYTH[lg],pyth=scoring&&e2&&gp&&pf>0?1/(1+Math.pow(pa/pf,e2)):NaN;
    out.push({usePts,id:String(t.id),name:t.displayName||t.name||'',abbr:t.abbreviation||'',logo:t.logos&&t.logos[0]&&t.logos[0].href,group:g.name,gp,w,l,ties,otl,pts,pf,pa,scoring,rate,pyth,luck:rate-pyth,
      fpg:gp&&scoring?pf/gp:NaN,apg:gp&&scoring?pa/gp:NaN,dpg:gp&&scoring?(pf-pa)/gp:NaN,streak:m.streak?String(m.streak.displayValue||''):'',
      home:m.Home?String(m.Home.displayValue||''):'',road:m.Road?String(m.Road.displayValue||''):'',l10:m['Last Ten Games']?String(m['Last Ten Games'].displayValue||'').split(',')[0]:''})}));
  return out}
function st2Scatter(rows){const l=rows.filter(r=>isFinite(r.fpg)&&isFinite(r.apg)&&r.gp);if(l.length<4)return'';
  const W=640,H=360,L=46,R=14,T=14,B=34;const xs=l.map(r=>r.fpg),ys=l.map(r=>r.apg);let x0=Math.min(...xs),x1=Math.max(...xs),y0=Math.min(...ys),y1=Math.max(...ys);const px=(x1-x0)*.06||1,py=(y1-y0)*.06||1;x0-=px;x1+=px;y0-=py;y1+=py;
  const X=v=>L+(W-L-R)*(v-x0)/(x1-x0),Y=v=>T+(H-T-B)*(v-y0)/(y1-y0);const ax=avg(xs),ay=avg(ys);
  let g='';for(let k=0;k<=4;k++){const vx=x0+(x1-x0)*k/4,vy=y0+(y1-y0)*k/4;g+=`<line x1="${L}" x2="${W-R}" y1="${Y(vy).toFixed(1)}" y2="${Y(vy).toFixed(1)}" class="jm-grid"/><text x="${L-6}" y="${(Y(vy)+4).toFixed(1)}" text-anchor="end" class="jm-ax">${vy.toFixed(vy<20?1:0)}</text><text x="${X(vx).toFixed(1)}" y="${H-18}" text-anchor="middle" class="jm-ax">${vx.toFixed(vx<20?1:0)}</text>`}
  g+=`<line x1="${X(ax).toFixed(1)}" x2="${X(ax).toFixed(1)}" y1="${T}" y2="${H-B}" class="st2-avg"/><line x1="${L}" x2="${W-R}" y1="${Y(ay).toFixed(1)}" y2="${Y(ay).toFixed(1)}" class="st2-avg"/>`;
  g+=l.map(r=>`<circle cx="${X(r.fpg).toFixed(1)}" cy="${Y(r.apg).toFixed(1)}" r="4" style="fill:${r.dpg>0?'var(--pos)':r.dpg<0?'var(--neg)':'var(--ink-3)'}"><title>${esc(r.name+': '+r.fpg.toFixed(1)+' / '+r.apg.toFixed(1))}</title></circle>${l.length<=40?`<text x="${(X(r.fpg)+6).toFixed(1)}" y="${(Y(r.apg)+3).toFixed(1)}" class="st2-dot">${esc(r.abbr)}</text>`:''}`).join('');
  g+=`<text x="${W-R}" y="${H-4}" text-anchor="end" class="jm-ax">${esc(jt('scored per game →','забивают за матч →'))}</text>`;
  return `<div class="jm-chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(jt('Attack against defence','Атака и оборона'))}">${g}</svg></div><div class="faint st2-sm">${jt('Higher on the chart = concedes less. Dashed lines are league averages.','Чем выше точка, тем меньше пропускают. Пунктир — средние по лиге.')}</div>`}
function st2LiveStandings(sport,lg){
  return dhAsync([['standings',{sport,league:lg}]],d=>{if(dhBad(d))return dhErr(d);const rows=st2LiveRows(sport,lg,d).filter(r=>r.gp>0);
    if(!rows.length)return jmEmpty(jt('No games have been played yet, or standings are not published','Матчи ещё не сыграны или таблица не опубликована'));
    const scoring=rows.filter(r=>r.scoring),unit=sport==='soccer'||sport==='hockey'?jt('Goals','Голы'):jt('Points','Очки'),soc=sport==='soccer',hasP=scoring.some(r=>isFinite(r.pyth));
    const team=r=>DH_ID.test(r.id)?`<a class="tl st2-team" href="${lk('dteam',sport,lg,r.id)}">${dhLogo(r.logo,r.name,20)}<span>${esc(r.name)}</span></a>`:`<span class="st2-team">${dhLogo(r.logo,r.name,20)}<span>${esc(r.name)}</span></span>`;
    const best=scoring.slice().sort((a,b)=>b.dpg-a.dpg),pool=scoring.filter(r=>r.gp>=Math.min(5,Math.max(...scoring.map(x=>x.gp))));
    const off=pool.slice().sort((a,b)=>b.fpg-a.fpg)[0],def=pool.slice().sort((a,b)=>a.apg-b.apg)[0],lucky=pool.filter(r=>isFinite(r.luck)).sort((a,b)=>b.luck-a.luck)[0];
    const top=rows.slice().sort((a,b)=>b.rate-a.rate||b.gp-a.gp)[0];
    const usePts=rows[0].usePts,rateF=v=>!isFinite(v)?'–':soc&&usePts?v.toFixed(2):(v*100).toFixed(1)+'%';
    const rateL=!usePts?jt('Win %','% побед'):soc?jt('Points/game','Очков/матч'):jt('Points %','% очков');
    const kpis=`<div class="kpis">${jmKpi(jt('Best record','Лучший результат'),top.name,rateF(top.rate))}
      ${scoring.length?jmKpi(soc||sport==='hockey'?jt('Goals per team game','Голов за игру команды'):jt('Points per team game','Очков за игру команды'),st2Fx(sum(scoring,r=>r.pf)/sum(scoring,r=>r.gp)),String((d.season&&d.season.displayName)||'')):jmKpi(jt('Teams','Команды'),String(rows.length))}
      ${off?jmKpi(jt('Best attack','Лучшая атака'),off.name,st2Fx(off.fpg)):''}${def?jmKpi(jt('Best defence','Лучшая оборона'),def.name,st2Fx(def.apg)):''}</div>`;
    const num=(k,l,f,hide)=>({k,label:l,r:true,hide,get:r=>isFinite(r[k])?r[k]:-1e9,html:r=>f(r[k])});
    const int=v=>String(Math.round(v));
    const cols=[{k:'name',label:jt('Team','Команда'),get:r=>r.name,html:team},num('gp',jt('P','И'),int),num('w',jt('W','В'),int)];
    if(soc||rows.some(r=>r.ties))cols.push(num('ties',jt('D','Н'),int,true));cols.push(num('l',jt('L','П'),int,true));
    if(sport==='hockey'&&rows.some(r=>r.otl))cols.push(num('otl',jt('OTL','ПОТ'),int,true));
    if(usePts)cols.push(num('pts',jt('Pts','Очки'),int));
    cols.push(num('rate',rateL,rateF));
    if(scoring.length)cols.push(num('fpg',unit+' +',v=>st2Fx(v,1),true),num('apg',unit+' −',v=>st2Fx(v,1),true),num('dpg',jt('Net/game','Разн./игру'),v=>isFinite(v)?`<span class="${st2Cls(v)}">${st2Sg(v,2)}</span>`:'–'));
    if(hasP)cols.push(num('pyth',jt('Pythag.','Пифагор'),v=>st2Pp(v,1),true),num('luck',jt('Luck','Удача'),v=>isFinite(v)?`<span class="${st2Cls(v)}">${st2Sg(v*100,1)}</span>`:'–',true));
    if(rows.some(r=>r.home))cols.push({k:'home',label:jt('Home','Дома'),r:true,hide:true,html:r=>esc(r.home)},{k:'road',label:jt('Road','В гостях'),r:true,hide:true,html:r=>esc(r.road)});
    if(rows.some(r=>r.l10))cols.push({k:'l10',label:jt('Last 10','Посл. 10'),r:true,hide:true,html:r=>esc(r.l10)});
    if(rows.some(r=>r.streak))cols.push({k:'streak',label:jt('Streak','Серия'),r:true,hide:true,html:r=>esc(r.streak)});
    const tbl=jmTable('st2-live-'+sport+'-'+lg.replace(/[^a-z0-9]/g,''),cols,rows,{sort:'rate',page:32,rank:true});
    const bars=list=>jmBars(list.map(r=>({label:r.name,value:+r.dpg.toFixed(2),sub:r.gp+' '+jt('games','игр')})),{fmt:v=>st2Sg(v,2),max:Math.max(...best.map(r=>Math.abs(r.dpg)),.01)});
    const charts=scoring.length>=4?`<div class="jm-grid2">${jmCard(jt('Attack against defence','Атака и оборона'),st2Scatter(scoring.length>60?best.slice(0,60):scoring),REAL)}${jmCard(jt('Net per game: best and worst','Разница за игру: лучшие и худшие'),bars(best.slice(0,6).concat(best.slice(Math.max(6,best.length-6)))),REAL)}</div>`:'';
    return kpis+charts+jmCard(jt('Standings analysis','Анализ таблицы'),tbl,`${dhTag('espn')}${hasP?' '+DERIVED:''}`)+
      (hasP?st2Note(jt('Pythagorean = win share expected from scoring and conceding (exponent','Пифагорово ожидание — доля побед, ожидаемая по набранному и пропущенному (показатель степени')+' '+ST2_PYTH[lg]+'). '+jt('Luck = actual rate minus that expectation, in percentage points.','Удача — фактическая доля минус ожидание, в п.п.')+(lucky?' '+jt('Furthest above expectation','Сильнее всех выше ожидания')+': <b>'+esc(lucky.name)+'</b>.':'')):'');
  },dhSkel(8))}
/* athletestats categories: names are listed once at the top, values per athlete in the same order */
function st2Athletes(d){const defs={};(d.categories||[]).forEach(c=>defs[c.name]=c.names||[]);
  return(d.athletes||[]).map(x=>{const a=x.athlete||{},v={};(x.categories||[]).forEach(c=>(defs[c.name]||[]).forEach((n,i)=>{v[c.name+'.'+n]={s:(c.totals||[])[i],n:+((c.values||[])[i])}}));
    return{id:String(a.id||''),name:a.displayName||'',team:a.teamShortName||a.teamName||'',pos:(a.position&&a.position.abbreviation)||'',age:a.age,head:a.headshot&&a.headshot.href,v}})}
const ST2_LIVEM={basketball:[['offensive.avgPoints',['Points','Очки']],['general.avgRebounds',['Rebounds','Подборы']],['offensive.avgAssists',['Assists','Передачи']],['defensive.avgSteals',['Steals','Перехваты']],['defensive.avgBlocks',['Blocks','Блок-шоты']],['offensive.avgThreePointFieldGoalsMade',['Threes made','Трёхочковые']]],
  hockey:[['offensive.points',['Points','Очки']],['offensive.goals',['Goals','Голы']],['offensive.assists',['Assists','Передачи']],['general.plusMinus',['Plus/minus','Плюс/минус']],['offensive.shotsTotal',['Shots','Броски']],['defensive.saves',['Saves','Сэйвы']],['penalties.penaltyMinutes',['Penalty minutes','Штрафные минуты']]]};
function st2LiveAthletes(sport,lg){const S=st2S(),list=ST2_LIVEM[sport];const cur=(list.find(m=>m[0]===S.sm[sport])||list[0]);
  const chips=`<div class="chips st2-chips">${list.map(m=>`<button type="button" class="chip st2-chip${m[0]===cur[0]?' on':''}" data-st2="metric" data-sport="${sport}" data-v="${m[0]}">${esc(jt(m[1][0],m[1][1]))}</button>`).join('')}</div>`;
  return jmCard(jt('League leaders','Лидеры лиги'),chips+dhAsync([['athletestats',{sport,league:lg,limit:'25',sort:cur[0]+':desc'}]],d=>{if(dhBad(d))return dhErr(d);const rows=st2Athletes(d).filter(x=>x.v[cur[0]]);
    if(!rows.length)return jmEmpty(jt('The source publishes no player leaders for this competition','Источник не публикует лидеров для этого турнира'));
    const val=x=>x.v[cur[0]].n,txt=x=>String(x.v[cur[0]].s==null?'–':x.v[cur[0]].s);
    const gpKey=['general.gamesPlayed','general.games'].find(k=>rows[0].v[k]);
    const who=x=>DH_ID.test(x.id)?`<a class="tl st2-team" href="${lk('dplayer',sport,lg,x.id)}">${dhPic(x.head,x.name,28)}<span>${esc(x.name)}</span></a>`:`<span class="st2-team">${dhPic(x.head,x.name,28)}<span>${esc(x.name)}</span></span>`;
    const season=(d.requestedSeason||d.currentSeason||{}).displayName||'';
    return `<div class="faint st2-sm">${esc(season)} ${dhTag('espn')}</div><div class="tblw"><table class="ptbl st2-tbl"><thead><tr><th>#</th><th>${jt('Player','Игрок')}</th><th class="hide-s">${jt('Team','Команда')}</th><th class="hide-s">${jt('Pos','Поз')}</th><th class="r hide-s">${jt('Age','Возр.')}</th><th class="r">${jt('Games','Игры')}</th><th class="r">${esc(jt(cur[1][0],cur[1][1]))}</th><th class="st2-barcell"></th></tr></thead><tbody>
      ${(()=>{const max=Math.max(...rows.map(x=>Math.abs(val(x))||0),1e-9);return rows.map((x,i)=>`<tr><td class="mono faint">${i+1}</td><td>${who(x)}</td><td class="hide-s">${esc(x.team)}</td><td class="hide-s">${esc(x.pos)}</td><td class="r mono hide-s">${esc(x.age==null?'–':x.age)}</td><td class="r mono">${esc(gpKey&&x.v[gpKey]?x.v[gpKey].s:'–')}</td><td class="r mono"><b>${esc(txt(x))}</b></td><td class="st2-barcell"><span class="st2-split"><i style="width:${(Math.abs(val(x)||0)/max*100).toFixed(1)}%"></i></span></td></tr>`).join('')})()}</tbody></table></div>`;
  },dhSkel(8)))}
function st2LiveSoccer(lg){
  return dhAsync([['leaders',{sport:'soccer',league:lg}]],d=>{if(dhBad(d))return dhErr(d);const cats=Array.isArray(d.stats)?d.stats:[];
    if(!cats.length)return jmEmpty(jt('The source publishes no scoring leaders for this competition','Источник не публикует бомбардиров этого турнира'));
    return `<div class="jm-grid2">${cats.slice(0,4).map(c=>jmCard(/goal/i.test(c.name)?jt('Top scorers','Бомбардиры'):/assist/i.test(c.name)?jt('Top assisters','Ассистенты'):String(c.displayName||c.name||''),jmBars((c.leaders||[]).slice(0,12).map(L=>{const a=L.athlete||{};const m=/M:\s*(\d+)/.exec(String(L.shortDisplayValue||''));
      return{label:a.displayName||'',sub:[(a.team&&a.team.displayName)||'',m?m[1]+' '+jt('apps','м.'):''].filter(Boolean).join(' · '),value:+L.value||0,href:a.id&&DH_ID.test(String(a.id))?lk('dplayer','soccer',lg,a.id):''}}),{fmt:v=>String(v)}),dhTag('espn'))).join('')}</div>`;
  },dhSkel(6))}
function st2LiveTennis(lg){
  return dhAsync([['rankings',{sport:'tennis',league:lg}]],d=>{if(dhBad(d))return dhErr(d);const r=(d.rankings||[])[0];if(!r||!r.ranks||!r.ranks.length)return jmEmpty(jt('Rankings unavailable','Рейтинг недоступен'));
    const rows=r.ranks.slice(0,100).map(x=>{const a=x.athlete||{};return{cur:+x.current||0,prev:+x.previous||0,pts:+x.points||0,name:a.displayName||'',id:String(a.id||''),cty:(a.flag&&a.flag.alt)||a.flagAltText||'',age:+a.age||0}});
    const total=sum(rows,x=>x.pts)||1,t10=sum(rows.slice(0,10),x=>x.pts),moved=rows.filter(x=>x.prev).map(x=>Object.assign({d:x.prev-x.cur},x));
    const ctry={};rows.forEach(x=>{if(x.cty)ctry[x.cty]=(ctry[x.cty]||0)+1});const ages=rows.filter(x=>x.age).map(x=>x.age);
    const bar=(x,v,sub)=>({label:x.name,value:v,sub,href:DH_ID.test(x.id)?lk('dplayer','tennis',lg,x.id):''});
    const mv=(l,empty)=>l.length?jmBars(l.map(x=>bar(x,x.d,'#'+x.prev+' → #'+x.cur)),{fmt:v=>st2Sg(v)}):jmEmpty(empty);
    return `<div class="kpis">${jmKpi(jt('World No. 1','Первая ракетка'),rows[0].name,rows[0].pts.toLocaleString()+' '+jt('pts','очк.'))}${jmKpi(jt('Gap to No. 2','Отрыв от 2-го'),rows[1]?(rows[0].pts-rows[1].pts).toLocaleString():'–')}${jmKpi(jt('Top-10 share of top-100 points','Доля топ-10 в очках топ-100'),st2Pc(t10,total,1))}${jmKpi(jt('Average age, top 100','Средний возраст топ-100'),ages.length?st2Fx(avg(ages),1):'–')}</div>
      <div class="jm-grid2">${jmCard(jt('Ranking points, top 15','Рейтинговые очки, топ-15'),jmBars(rows.slice(0,15).map(x=>bar(x,x.pts,x.cty)),{fmt:v=>v.toLocaleString()}),dhTag('espn'))}${jmCard(jt('Countries in the top 100','Страны в топ-100'),jmBars(Object.entries(ctry).sort((a,b)=>b[1]-a[1]).slice(0,12).map(([c,v])=>({label:c,value:v})),{fmt:v=>String(v)}),DERIVED)}</div>
      <div class="jm-grid2">${jmCard(jt('Biggest climbers since the previous list','Взлёты с прошлого рейтинга'),mv(moved.filter(x=>x.d>0).sort((a,b)=>b.d-a.d).slice(0,8),jt('No upward moves in this update','В этом обновлении нет подъёмов')),dhTag('espn'))}${jmCard(jt('Biggest fallers','Падения'),mv(moved.filter(x=>x.d<0).sort((a,b)=>a.d-b.d).slice(0,8),jt('No downward moves in this update','В этом обновлении нет падений')),dhTag('espn'))}</div>`;
  },dhSkel(8))}
function st2VSports(parts){
  const S=st2S(),sports=DH_SPORT_ORDER.filter(s=>dhLeagues(s).some(l=>l.src==='espn'));
  const sport=sports.includes(parts[0])?parts[0]:sports.includes(S.sport)?S.sport:sports[0];
  const lgs=dhLeagues(sport).filter(l=>l.src==='espn');const want=parts[1]||S.league[sport];const lg=(lgs.find(l=>l.id===want)||lgs[0]).id;
  S.sport=sport;S.league[sport]=lg;jmSave('st2');
  const bar=st2Chips(sports.map(s=>[lk('stats','sports',s),dhSportName(s),s===sport]))+`<div class="jm-filters">${st2Sel(jt('Competition','Турнир'),lgs.map(l=>[lk('stats','sports',sport,l.id),l.name,l.id===lg]))}<a class="btn sm" href="${lk('data',sport,lg)}">${jt('Matches & teams','Матчи и команды')}</a></div>`;
  let body;
  if(sport==='tennis')body=st2LiveTennis(lg);
  else body=st2LiveStandings(sport,lg)+(sport==='soccer'?st2LiveSoccer(lg):ST2_LIVEM[sport]?st2LiveAthletes(sport,lg):st2Note(jt('The live source has no player leader lists for this sport.','Живой источник не даёт списков лидеров для этого вида спорта.')));
  return bar+body+(sport==='soccer'?st2Note(jt('For deep football analysis (tables by half, simulator, records) use the other tabs.','Для глубокой футбольной аналитики (таблицы по кругам, симулятор, рекорды) используйте другие вкладки.')):'');
}

/* ---------------- page ---------------- */
const ST2_VIEWS={league:st2VLeague,tables:st2VTables,teams:st2VTeams,compare:st2VCompare,players:st2VPlayers,sim:st2VSim,predict:st2VPredict,records:st2VRecords,sports:st2VSports};
const st2Tabs=()=>[['league',jt('League analytics','Аналитика лиг')],['tables',jt('Tables','Таблицы')],['teams',jt('Team profile','Профиль команды')],['compare',jt('Compare','Сравнение')],['players',jt('Players','Игроки')],['sim',jt('Season simulator','Симулятор сезона')],['predict',jt('Match predictor','Прогноз матча')],['records',jt('Records & facts','Рекорды и факты')],['sports',jt('Other sports','Другие виды спорта')]];
function st2Page(p){const parts=jmParts(p),tab=ST2_VIEWS[parts[0]]?parts[0]:'league';
  const sub=tab==='sports'?jt('Live standings and leaders from ESPN, with derived metrics','Живые таблицы и лидеры ESPN и производные показатели'):tab==='players'?jt('Season statistics of 500 tracked footballers','Статистика сезонов 500 отслеживаемых футболистов'):
    jt('Football results','Футбольные результаты')+': '+st2Data().res.length.toLocaleString(jmLang()==='en'?'en-GB':'ru-RU')+' · '+jt('since August 2022','с августа 2022');
  const body=st2Data().res.length||tab==='players'||tab==='sports'?ST2_VIEWS[tab](parts.slice(1)):jmEmpty(jt('Results data is not available','Данные о результатах недоступны'));
  return jmShell(jt('Statistics','Статистика'),sub,jmTabs('stats',st2Tabs(),tab)+`<div class="st2">${body}</div>`)}
jmPage('stats',{title:['Statistics','Статистика'],nav:'main',order:15,icon:ST2_ICON,view:st2Page,
  after(p){if(jmParts(p)[0]==='sim')st2SimStart();
    const on=document.querySelector('.st2')&&document.querySelector('.jm-tabs a.on');if(on&&on.parentNode&&on.offsetLeft!=null){const nav=on.parentNode;if(nav.scrollWidth>nav.clientWidth)nav.scrollLeft=Math.max(0,on.offsetLeft-nav.offsetLeft-24)}}});

/* ---------------- events ---------------- */
document.addEventListener('change',e=>{const el=e.target&&e.target.closest&&e.target.closest('[data-st2]');if(!el)return;const a=el.dataset.st2,S=st2S();
  if(a==='go'){location.hash=el.value}
  else if(a==='opt'){const k=el.dataset.k;S[k]=['formN','simn','sigma','plmin'].includes(k)?+el.value:el.value;jmSave('st2');render()}
  else if(a==='team'){const t=st2Resolve(el.value);if(!t){toast(jt('No such team in the data','Такой команды нет в базе'));return}
    const slot=el.dataset.slot,x=el.dataset.a,y=el.dataset.b;let h;
    if(slot==='team')h=lk('stats','teams',t,...(x&&x!=='all'?[x]:[]));
    else if(slot==='cmpa')h=lk('stats','compare',t,x,y||'all');
    else if(slot==='cmpb')h=lk('stats','compare',x,t,y||'all');
    else if(slot==='ph')h=lk('stats','predict',t,x,...(y==='n'?['n']:[]));
    else h=lk('stats','predict',x,t,...(y==='n'?['n']:[]));
    if((slot==='cmpa'||slot==='cmpb'||slot==='ph'||slot==='pa')&&t===x){toast(jt('Pick two different teams','Выберите две разные команды'));return}
    if(location.hash===h)render();else location.hash=h}});
document.addEventListener('input',e=>{const el=e.target;if(!el||!el.dataset||el.dataset.st2!=='plq')return;st2S().plq=el.value;
  clearTimeout(ST2.typing);ST2.typing=setTimeout(()=>{jmSave('st2');const box=document.getElementById('st2-pl');if(box)box.innerHTML=st2LeadersBody()},180)});
document.addEventListener('click',e=>{const b=e.target&&e.target.closest&&e.target.closest('[data-st2]');if(!b)return;const a=b.dataset.st2,S=st2S();
  if(a==='chip'){const k=b.dataset.key,v=b.dataset.v,[c,s]=k.split('|');const cur=(S.prog[k]||st2Standing(c,s).slice(0,4).map(x=>x.t)).slice();const i=cur.indexOf(v);if(i>=0)cur.splice(i,1);else{cur.push(v);if(cur.length>6)cur.shift()}S.prog[k]=cur;jmSave('st2');render()}
  else if(a==='metric'){S.sm[b.dataset.sport]=b.dataset.v;jmSave('st2');render()}
  else if(a==='what'){const id=b.dataset.id;S.what=Object.assign({},S.what);if(S.what[id]===b.dataset.v)delete S.what[id];else S.what[id]=b.dataset.v;S.wopen=true;jmSave('st2');render()}
  else if(a==='wmore'){S.wn=(+S.wn||10)+10;S.wopen=true;render()}
  else if(a==='wclear'){const open=st2WhatFor(S.comp);S.what=Object.assign({},S.what);Object.keys(open).forEach(id=>delete S.what[id]);jmSave('st2');render()}
  else if(a==='wopen'){S.wopen=!b.parentNode.open;jmSave('st2')}});
