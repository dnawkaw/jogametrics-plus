/* =====================================================================
   Transfer market (#market): values, transfers, clubs, breakdowns,
   injuries, contracts, compare, watchlist, best XI, guessing game and
   the live ESPN transaction wire for North American leagues.
   #market[/overview]                 #market/players
   #market/transfers[/records|top|clubs|flows]
   #market/clubs     #market/club/:name
   #market/breakdown[/league|nation|position|age]
   #market/injuries[/now|open|days|types]
   #market/contracts #market/compare/:id,id  #market/watch  #market/xi
   #market/game      #market/wire[/nba|wnba|nhl]
   Football numbers are the embedded Transfermarkt snapshot. Anything
   computed here is tagged Derived. No rumours are produced.
   ===================================================================== */

/* ---------- constants (labels are [en, ru], resolved at render time) ---------- */
const MK_POSN={GK:['Goalkeeper','Вратарь'],CB:['Centre-back','Центральный защитник'],RB:['Right-back','Правый защитник'],LB:['Left-back','Левый защитник'],DM:['Defensive mid','Опорный полузащитник'],CM:['Central mid','Центральный полузащитник'],AM:['Attacking mid','Атакующий полузащитник'],RM:['Right mid','Правый полузащитник'],LM:['Left mid','Левый полузащитник'],RW:['Right winger','Правый вингер'],LW:['Left winger','Левый вингер'],SS:['Second striker','Оттянутый форвард'],ST:['Centre-forward','Центрфорвард']};
const MK_GRP={GK:['Goalkeepers','Вратари'],DEF:['Defenders','Защитники'],MID:['Midfielders','Полузащитники'],FWD:['Forwards','Нападающие']};
const MK_FOOT={right:['Right','Правая'],left:['Left','Левая'],both:['Both','Обе']};
const MK_KIND={fee:['Transfer with fee','Трансфер с суммой'],loan:['Loan','Аренда'],free:['Free / undisclosed','Бесплатно / сумма не раскрыта'],ret:['Return from loan','Возврат из аренды']};
const MK_LG={epl:{n:['Premier League'],c:'England'},'la-liga':{n:['LaLiga'],c:'Spain'},'serie-a':{n:['Serie A'],c:'Italy'},bundesliga:{n:['Bundesliga'],c:'Germany'},'ligue-1':{n:['Ligue 1'],c:'France'},
  por:{n:['Liga Portugal'],c:'Portugal'},ned:{n:['Eredivisie'],c:'Netherlands'},tur:{n:['Süper Lig'],c:'Türkiye'},ksa:{n:['Saudi Pro League','Лига Саудовской Аравии'],c:'Saudi Arabia'},rus:{n:['Russian Premier Liga','РПЛ'],c:'Russia'},bra:{n:['Brazil Série A','Серия А Бразилии'],c:'Brazil'},bel:{n:['Belgian Pro League','Лига Бельгии'],c:'Belgium'},usa:{n:['MLS'],c:'United States'},
  out:{n:['Outside 2026–27 top flights','Вне высших лиг 2026–27'],c:''},other:{n:['Other / unknown','Другие / неизвестно'],c:''}};
const MK_TOP=['epl','la-liga','serie-a','bundesliga','ligue-1'];
const MK_SHORT={PL:'epl',LL:'la-liga',SA:'serie-a',BL:'bundesliga',L1:'ligue-1'};
const MK_DOM={'Premier League':'epl',LaLiga:'la-liga','Serie A':'serie-a',Bundesliga:'bundesliga','Ligue 1':'ligue-1','Liga Portugal':'por','Liga NOS':'por',Eredivisie:'ned','Süper Lig':'tur','Saudi Pro League':'ksa','Premier Liga':'rus','Série A':'bra','Jupiler Pro League':'bel',MLS:'usa',Championship:'eng2'};
/* short club spellings used in transfer records -> the name used for the same club elsewhere */
const MK_ALIAS={'Paris SG':'Paris Saint-Germain',Tottenham:'Spurs',Forest:"Nott'm Forest",'Bor. Dortmund':'Borussia Dortmund','B. Leverkusen':'Bayer 04 Leverkusen',Monaco:'AS Monaco','West Ham':'West Ham United',Wolves:'Wolverhampton Wanderers','E. Frankfurt':'Eintracht Frankfurt','Al-Hilal':'Al-Hilal SFC','Al-Qadsiah':'Al-Qadsiah FC','Al-Ahli':'Al-Ahli SFC','Al-Nassr':'Al-Nassr FC','Al-Ittihad':'Al-Ittihad Club','R. Strasbourg':'RC Strasbourg Alsace',Corinthians:'Sport Club Corinthians Paulista',Flamengo:'CR Flamengo',Botafogo:'Botafogo de Futebol e Regatas','Zenit S-Pb':'Zenit St. Petersburg',Girona:'Girona FC',Feyenoord:'Feyenoord Rotterdam',Krasnodar:'FC Krasnodar',LAFC:'Los Angeles FC'};
const MK_YOUTH=/\bU ?\d\d\b|Yth\b|Youth|Sub-?\d\d|\bII$|\sB$|Primavera|Next Gen|Jugend|Juvenil|Academy|\bU\d\d$/i;
const MK_BANDS=[['u20',0,20,'≤20'],['b21',21,23,'21–23'],['b24',24,26,'24–26'],['b27',27,29,'27–29'],['b30',30,32,'30–32'],['b33',33,99,'33+']];
const MK_STRICT={GK:['GK'],RB:['RB'],LB:['LB'],CB:['CB'],DM:['DM'],CM:['CM','DM','AM'],AM:['AM','SS'],RM:['RM','RW'],LM:['LM','LW'],RW:['RW','RM'],LW:['LW','LM'],ST:['ST','SS']};
const MK_WIRE=[['nba','basketball','NBA'],['wnba','basketball','WNBA'],['nhl','hockey','NHL']];

/* ---------- view state (in memory); watchlist itself is the shared SD.watch ---------- */
const MK_PF0=()=>({q:'',pos:'all',lg:'all',nat:'all',foot:'all',ct:'all',amin:'',amax:'',vmin:'',vmax:'',st:'all'});
const MK_UI={pf:MK_PF0(),sel:[],
  tf:{season:'all',win:'all',kind:'all',club:'',q:'',minfee:'',youth:'hide'},
  tt:{season:'all'},tc:{season:'2025',q:''},tw:{season:'all',metric:'fee'},
  cl:{lg:'all',q:''},inj:{season:'all'},ct:{year:'2027',lg:'all'},
  cmp:{q:'',season:''},wl:{q:''},xi:{lg:'all',nat:'all',club:'all',amax:'',vmax:'',form:'4-3-3',fit:'strict'},
  game:{pool:'all',id:0,guess:'',res:null},wire:{kind:'all'}};

/* ---------- formatting ---------- */
const mkL=a=>jt(a[0],a[1]);
const mkLgName=k=>mkL((MK_LG[k]||MK_LG.other).n);
const mkPos=c=>MK_POSN[c]?mkL(MK_POSN[c]):c;
const mkFoot=f=>MK_FOOT[f]?mkL(MK_FOOT[f]):(f||'–');
const mkM=v=>{if(v==null||!isFinite(v))return'–';const a=Math.abs(v);return a>=1000?'€'+(a/1000).toFixed(2)+jt('bn',' млрд'):a>=1?fm(a):a>0?fmtEur(Math.round(a*1e6)):'€0'};
const mkS=v=>v==null||!isFinite(v)?'–':(v>0?'+':v<0?'−':'')+mkM(Math.abs(v));
const mkE=v=>v?fmtEur(v):'–';
const mkPct=v=>v==null||!isFinite(v)?'–':sgn(v*100,0)+'%';
const mkCls=v=>v==null||!v?'faint':v>0?'pos':'neg';
const mkMonth=s=>{if(!s)return'–';const d=new Date(String(s).slice(0,7)+'-15T00:00:00');return isNaN(d)?String(s):d.toLocaleDateString(jmLang()==='en'?'en':'ru',{month:'short',year:'numeric'})};
const mkDate=s=>{if(!s)return'–';const d=new Date(s+'T12:00:00');return isNaN(d)?String(s):d.toLocaleDateString(jmLang()==='en'?'en-GB':'ru-RU',{day:'numeric',month:'short',year:'numeric'})};
const mkX=s=>+s.slice(0,4)+(+s.slice(5,7)-1)/12;
const mkXf=v=>{const y=Math.floor(v+1e-6),m=Math.min(12,Math.round((v-y)*12)+1);return mkMonth(y+'-'+String(m).padStart(2,'0'))};
const mkSeasonLabel=y=>y+'/'+String((y+1)%100).padStart(2,'0');
const mkMedian=a=>{if(!a.length)return 0;const s=a.slice().sort((x,y)=>x-y),m=s.length>>1;return s.length%2?s[m]:(s[m-1]+s[m])/2};
const mkNum=v=>{const n=parseFloat(String(v).replace(',','.'));return isFinite(n)?n:null};
const mkGroupBy=(list,key)=>{const m=new Map();list.forEach(x=>{const k=key(x);if(!m.has(k))m.set(k,[]);m.get(k).push(x)});return m};

/* ---------- data layer (built lazily, once) ---------- */
const mkClub=raw=>{const c=cn(raw);return MK_ALIAS[c]||c};
let _mkTop=null;
/* club -> latest top-five league it appears in, from the results and fixtures embedded in the page */
function mkTopMap(){if(_mkTop)return _mkTop;const m=new Map();let cur='';
  RES.forEach(r=>{const lg=MK_SHORT[r.short];if(!lg)return;if(r.season>cur)cur=r.season;[r.h,r.a].forEach(t=>{const c=mkClub(t),o=m.get(c);if(!o||r.season>o.season)m.set(c,{lg,season:r.season})})});
  fxMatches().forEach(x=>{if(!MK_TOP.includes(x.comp)||!cur)return;[x.h,x.a].forEach(t=>m.set(mkClub(t),{lg:x.comp,season:cur}))});
  return(_mkTop={m,cur})}
let _mkDomRows=null;
/* club -> domestic league it played most in during its latest recorded season (player stat rows) */
function mkDomMap(){if(_mkDomRows)return _mkDomRows;const acc=new Map();
  RP.forEach(p=>(p.d.st||[]).forEach(r=>{const lg=MK_DOM[PS.comps[r[1]]];if(!lg||!r[3])return;const c=mkClub(PS.teams[r[2]]);const sk=skey(PS.seasons[r[0]]);
    let o=acc.get(c);if(!o||sk>o.sk)acc.set(c,o={sk,n:{}});if(sk===o.sk)o.n[lg]=(o.n[lg]||0)+r[3]}));
  _mkDomRows=new Map();acc.forEach((o,c)=>_mkDomRows.set(c,Object.keys(o.n).sort((a,b)=>o.n[b]-o.n[a])[0]));return _mkDomRows}
function mkClubLeague(c){const{m,cur}=mkTopMap(),t=m.get(c);if(t&&t.season===cur)return{lg:t.lg,country:MK_LG[t.lg].c};
  const d=mkDomMap().get(c);const base=t?t.lg:d;const country=base==='eng2'?'England':(MK_LG[base]||{}).c||'';
  const lg=t||d==='eng2'||MK_TOP.includes(d)?'out':d||'other';return{lg,country}}
let _mkPl=null,_mkById=null;
function mkPlayers(){if(_mkPl)return _mkPl;
  _mkPl=RP.map(p=>{const cl=mkClubLeague(p.tk);const hist=p.hist||[],hd=p.hd||[];let pk=p.val,pkd=p.asOf;hist.forEach((v,i)=>{if(v>pk){pk=v;pkd=hd[i]}});
    const prev=p.ch!=null&&p.ch>-1?p.val/(1+p.ch):null;const ct=/^\d{4}$/.test(p.contract)?+p.contract:null;
    return{p,id:p.id,n:p.n,club:p.tk,lg:cl.lg,country:cl.country,grp:POSG[p.pos]||'MID',val:p.val,ch:p.ch,delta:prev==null?null:p.val-prev,peak:pk,peakAt:String(pkd||'').slice(0,7),ct,
      foreign:cl.country?p.nat!==cl.country:null,s:fold(p.n+' '+p.team+' '+p.tk)}});
  _mkById=new Map(_mkPl.map(x=>[x.id,x]));return _mkPl}
const mkP=id=>{mkPlayers();return _mkById.get(+id)||null};
let _mkTr=null;
function mkTransfers(){if(_mkTr)return _mkTr;const out=[];
  RP.forEach(p=>(p.d.tr||[]).forEach(r=>{if(!r[0])return;const rf=String(PS.teams[r[1]]||''),rt=String(PS.teams[r[2]]||''),ty=String(r[3]||'Transfer'),fee=+r[4]||0,y=+r[0].slice(0,4),m=+r[0].slice(5,7);
    const kind=/return|end of loan/i.test(ty)?'ret':/loan/i.test(ty)?'loan':fee>0?'fee':'free';
    out.push({p,d:r[0],from:mkClub(rf),to:mkClub(rt),kind,fee,mv:+r[5]||0,season:m>=6?y:y-1,win:m>=6&&m<=9?'summer':m<=2?'winter':'other',youth:MK_YOUTH.test(rt)||(MK_YOUTH.test(rf)&&!fee),s:fold(p.n+' '+rf+' '+rt+' '+mkClub(rf)+' '+mkClub(rt))})}));
  out.sort((a,b)=>b.d.localeCompare(a.d)||b.fee-a.fee);return(_mkTr=out)}
const mkSeasons=()=>uniq(mkTransfers().map(t=>t.season)).sort((a,b)=>b-a);
/* injuries: "now" = the record carries a return date that is still ahead; "open" = no return date when the data was cut */
let _mkInj=null;
function mkInjuries(){const today=iso(Date.now());if(_mkInj&&_mkInj.today===today)return _mkInj;const all=[];let cut='',lastFrom='';
  mkPlayers().forEach(x=>(x.p.d.inj||[]).forEach(r=>{const o={x,season:r[0],name:r[1],from:r[2]||'',to:r[3]||'',days:+r[4]||0,games:+r[5]||0};all.push(o);if(o.from>lastFrom)lastFrom=o.from;
    if(!o.to&&o.from){const e=iso(Date.parse(o.from+'T12:00:00Z')+Math.max(0,o.days-1)*DAY);if(e>cut)cut=e}}));
  const now=all.filter(o=>o.to&&o.to>=today&&o.from<=today).sort((a,b)=>a.to.localeCompare(b.to));
  const open=all.filter(o=>!o.to&&o.from).sort((a,b)=>b.x.val-a.x.val);
  return(_mkInj={today,all,now,open,cut:cut||lastFrom})}
function mkSnapInfo(){const as=RP.map(p=>p.asOf).filter(Boolean).sort();const t=mkTransfers();return{a:as[0],b:as[as.length-1],tr:t.length?t[0].d:'',inj:mkInjuries().cut}}

/* ---------- shared markup ---------- */
const mkWatched=id=>SD.watch.includes(+id);
const mkCmpState=()=>{const s=jmState('mkcmp',{ids:[]});if(!Array.isArray(s.ids))s.ids=[];return s};
const mkClubHref=c=>lk('market','club',c);
const mkClubCell=c=>mkIsTracked(c)?`<a class="tl" href="${mkClubHref(c)}">${esc(c)}</a>`:TI[c]?`<a class="tl" href="${lk('team',c)}">${esc(c)}</a>`:esc(c);
let _mkTracked=null;
const mkIsTracked=c=>(_mkTracked||(_mkTracked=new Set(RP.map(p=>p.tk)))).has(c);
const mkTeamPageName=c=>TI[c]?c:Object.keys(MK_ALIAS).find(k=>MK_ALIAS[k]===c&&TI[k])||'';
const mkPCell=(x,sub)=>`<span class="mk-pc">${playerAvatar(x.p,28)}<span><a class="tl" href="${lk('player',x.id)}">${esc(x.n)}</a><em>${esc(sub==null?x.club:sub)}</em></span></span>`;
const mkNat=n=>`<span class="mk-nat">${crest(n,14)} ${esc(n)}</span>`;
const mkBtns=x=>{const w=mkWatched(x.id),c=mkCmpState().ids.includes(x.id);return `<span class="mk-acts"><button class="btn sm${w?' pri':''}" data-mk="watch" data-id="${x.id}" aria-pressed="${w}" title="${esc(jt('Watchlist','Список наблюдения'))}">${w?'★':'☆'}</button><button class="btn sm${c?' pri':''}" data-mk="cmpadd" data-id="${x.id}" aria-pressed="${c}" title="${esc(jt('Add to compare','В сравнение'))}">⇄</button></span>`};
const mkSel=(name,val,opts,label)=>`<label class="mk-f"><span>${esc(label)}</span><select data-mkf="${name}">${opts.map(([v,l])=>`<option value="${esc(v)}"${String(v)===String(val)?' selected':''}>${esc(l)}</option>`).join('')}</select></label>`;
const mkInp=(name,val,label,ph='',o={})=>`<label class="mk-f${o.wide?' wide':''}"><span>${esc(label)}</span><input data-mkf="${name}" value="${esc(val)}" placeholder="${esc(ph)}" autocomplete="off"${o.num?' type="number" inputmode="decimal" min="0"':' type="search"'}${o.list?` list="${o.list}"`:''}></label>`;
const mkSub=(base,list,cur)=>`<nav class="chips mk-sub">${list.map(([v,l])=>`<a class="chip${v===cur?' on':''}" href="${lk('market',base,v)}">${esc(l)}</a>`).join('')}</nav>`;
const mkCsvBtn=k=>`<button class="btn sm" data-mk="csv" data-k="${k}">⬇ ${jt('Export CSV','Экспорт CSV')}</button>`;
const mkKpis=a=>`<div class="kpis mk-kpis">${a.map(k=>jmKpi(k[0],k[1],k[2])).join('')}</div>`;
const mkLgOpts=()=>[['all',jt('All leagues','Все лиги')],...Object.keys(MK_LG).filter(k=>mkPlayers().some(x=>x.lg===k)).map(k=>[k,mkLgName(k)])];
const mkNatOpts=()=>[['all',jt('All nations','Все страны')],...uniq(RP.map(p=>p.nat)).sort().map(n=>[n,n])];
const mkSeasonOpts=()=>[['all',jt('All seasons','Все сезоны')],...mkSeasons().map(y=>[y,mkSeasonLabel(y)])];
function mkRow(x,right,sub){return `<div class="mk-row">${mkPCell(x,sub)}<span class="mk-row-r">${right}</span></div>`}
const mkRowList=(rows,empty)=>rows.length?`<div class="mk-list">${rows.join('')}</div>`:`<div class="faint">${esc(empty||jt('Nothing found','Ничего не найдено'))}</div>`;
function mkTrRow(t){const x=mkP(t.p.id);return mkRow(x,`<b class="mono">${t.fee?mkE(t.fee):esc(mkL(MK_KIND[t.kind]))}</b><em>${esc(mkDate(t.d))}</em>`,t.from+' → '+t.to)}
/* value history of one or several players as chart series */
const mkSeries=(x,i)=>({name:x.n,color:JM_COLORS[i%JM_COLORS.length],points:(x.p.hist||[]).map((v,k)=>[mkX(x.p.hd[k]),v])});
function mkValueLines(list,height){return jmLine(list.map(mkSeries),{height:height||240,yMin:0,fmtX:mkXf,fmtY:v=>'€'+(v>=10?Math.round(v):Math.round(v*10)/10)+'m',label:jt('Market value history','История стоимости')})}
/* total value of a fixed set of players over time; a player counts from his first valuation */
function mkSumSeries(list){const months=uniq(list.flatMap(x=>(x.p.hd||[]).map(s=>s.slice(0,7)))).sort();
  return months.map(m=>[mkX(m),Math.round(sum(list,x=>{let v=0;const hd=x.p.hd||[];for(let i=0;i<hd.length;i++){if(hd[i].slice(0,7)<=m)v=x.p.hist[i];else break}return v})*10)/10])}

/* ---------- shell ---------- */
function mkShell(cur,body,actions){const s=mkSnapInfo();
  const tabs=[['overview',jt('Overview','Обзор')],['players',jt('Player values','Стоимость игроков')],['transfers',jt('Transfers','Трансферы')],['clubs',jt('Clubs','Клубы')],['breakdown',jt('Breakdowns','Разрезы')],['injuries',jt('Injuries','Травмы')],['contracts',jt('Contracts','Контракты')],['compare',jt('Compare','Сравнение')],['watch',jt('Watchlist','Наблюдение')],['xi',jt('Best XI','Лучший состав')],['game',jt('Guess the value','Угадай цену')],['wire',jt('US moves','Переходы в США')]];
  const note=cur==='wire'?'':`<div class="note mk-snap">${REAL} ${esc(jt(`Snapshot, not a live feed: the ${RP.length} most valuable footballers in the open Transfermarkt dataset. Values dated ${mkMonth(s.a)} – ${mkMonth(s.b)}, transfers up to ${mkDate(s.tr)}, injuries up to about ${mkDate(s.inj)}. No rumours are shown.`,`Это срез данных, а не живая лента: ${RP.length} самых дорогих футболистов из открытого набора Transfermarkt. Оценки датированы ${mkMonth(s.a)} – ${mkMonth(s.b)}, трансферы — по ${mkDate(s.tr)}, травмы — примерно по ${mkDate(s.inj)}; слухов здесь нет.`))}</div>`;
  return jmShell(jt('Transfer market','Трансферный рынок'),jt('Values, transfers, squads, injuries and contracts','Стоимость, трансферы, составы, травмы и контракты'),jmTabs('market',tabs,cur)+note+`<div class="mk">${body}</div>`,actions||'')}

/* =================== overview =================== */
function mkOverview(){const all=mkPlayers(),tr=mkTransfers(),inj=mkInjuries();const total=sum(all,x=>x.val);
  const top=all.slice().sort((a,b)=>b.val-a.val).slice(0,10);
  const moved=all.filter(x=>x.delta!=null);const up=moved.slice().sort((a,b)=>b.delta-a.delta).slice(0,8),down=moved.slice().sort((a,b)=>a.delta-b.delta).filter(x=>x.delta<0).slice(0,8);
  const fees=tr.filter(t=>t.kind==='fee').sort((a,b)=>b.fee-a.fee).slice(0,10);
  const recent=tr.filter(t=>!t.youth&&t.kind!=='ret').slice(0,10);
  const clubs=mkClubStats().slice().sort((a,b)=>b.val-a.val).slice(0,10);
  const lgs=[...mkGroupBy(all,x=>MK_TOP.includes(x.lg)?x.lg:'rest')].map(([k,l])=>({label:k==='rest'?jt('All other','Все остальные'):mkLgName(k),value:Math.round(sum(l,x=>x.val))})).sort((a,b)=>b.value-a.value);
  const grps=Object.keys(MK_GRP).map(g=>({label:mkL(MK_GRP[g]),value:Math.round(sum(all.filter(x=>x.grp===g),x=>x.val))}));
  const chg=r=>`<b class="mono ${mkCls(r.delta)}">${mkS(r.delta)}</b><em>${mkM(r.val)} · ${mkPct(r.ch)}</em>`;
  return mkKpis([[jt('Tracked value','Суммарная стоимость'),mkM(total),jt(`${all.length} players, ${uniq(all.map(x=>x.club)).length} clubs`,`игроков: ${all.length}, клубов: ${uniq(all.map(x=>x.club)).length}`)],
      [jt('Median value','Медианная стоимость'),mkM(mkMedian(all.map(x=>x.val))),jt(`${all.filter(x=>x.val>=50).length} players worth €50m+`,`игроков от €50m: ${all.filter(x=>x.val>=50).length}`)],
      [jt('Record fee on file','Рекордная сумма'),fees[0]?mkE(fees[0].fee):'–',fees[0]?fees[0].p.n+' · '+fees[0].to:''],
      [jt('Out injured today','Травмированы сегодня'),String(inj.now.length),jt(`with a return date · ${mkM(sum(inj.now,o=>o.x.val))} of value`,`с датой возвращения · стоимость ${mkM(sum(inj.now,o=>o.x.val))}`)]])
  +`<div class="jm-grid2">${jmCard(jt('Most valuable players','Самые дорогие игроки'),mkRowList(top.map((x,i)=>mkRow(x,`<b class="mono">${mkM(x.val)}</b><em class="${mkCls(x.delta)}">${mkS(x.delta)}</em>`,(i+1)+'. '+x.club+' · '+x.p.pos+' · '+x.p.age))),`<a href="${lk('market','players')}">${jt('All players','Все игроки')} →</a>`)}
    ${jmCard(jt('Most valuable tracked squads','Самые дорогие составы'),jmBars(clubs.map(c=>({label:c.c,value:c.val,sub:jt(`${c.n} pl.`,`игр.: ${c.n}`),href:mkClubHref(c.c)})),{fmt:mkM}),`<a href="${lk('market','clubs')}">${jt('All clubs','Все клубы')} →</a>`)}
    ${jmCard(jt('Biggest risers, 12 months','Лидеры роста за 12 месяцев'),mkRowList(up.map(x=>mkRow(x,chg(x)))),REAL)}
    ${jmCard(jt('Biggest fallers, 12 months','Лидеры падения за 12 месяцев'),mkRowList(down.map(x=>mkRow(x,chg(x)))),REAL)}
    ${jmCard(jt('Record fees','Рекордные трансферы'),mkRowList(fees.map(mkTrRow)),`<a href="${lk('market','transfers','top')}">${jt('More','Подробнее')} →</a>`)}
    ${jmCard(jt('Latest transfers on record','Последние трансферы в данных'),mkRowList(recent.map(mkTrRow)),`<a href="${lk('market','transfers','records')}">${jt('All records','Все записи')} →</a>`)}
    ${jmCard(jt('Value by league, €m','Стоимость по лигам, €m'),jmDonut(lgs,{fmt:v=>String(v),center:mkM(total)}),DERIVED)}
    ${jmCard(jt('Value by position group, €m','Стоимость по амплуа, €m'),jmDonut(grps,{center:mkM(total)}),DERIVED)}</div>`}

/* =================== player values =================== */
function mkFiltered(){const f=MK_UI.pf,q=fold(f.q.trim()),amin=mkNum(f.amin),amax=mkNum(f.amax),vmin=mkNum(f.vmin),vmax=mkNum(f.vmax);
  const inj=f.st==='injured'?new Set(mkInjuries().now.map(o=>o.x.id)):null;
  return mkPlayers().filter(x=>(!q||x.s.includes(q))&&(f.pos==='all'||x.p.pos===f.pos||x.grp===f.pos)&&(f.lg==='all'||x.lg===f.lg)&&(f.nat==='all'||x.p.nat===f.nat)&&(f.foot==='all'||x.p.foot===f.foot)
    &&(f.ct==='all'||(f.ct==='none'?x.ct==null:x.ct===+f.ct))&&(amin==null||x.p.age>=amin)&&(amax==null||x.p.age<=amax)&&(vmin==null||x.val>=vmin)&&(vmax==null||x.val<=vmax)
    &&(f.st!=='watched'||mkWatched(x.id))&&(!inj||inj.has(x.id))&&(f.st!=='risers'||x.delta>0)&&(f.st!=='fallers'||x.delta<0))}
function mkPlayersBody(){const rs=mkFiltered();const sel=MK_UI.sel.map(mkP).filter(Boolean);
  const chart=sel.length?jmCard(jt('Market value history','История рыночной стоимости'),mkValueLines(sel)
      +`<div class="mk-chips">${sel.map(x=>`<button class="chip on" data-mk="sel" data-id="${x.id}">${esc(x.n)} · ${mkM(x.val)} · ${jt('peak','пик')} ${mkM(x.peak)} (${esc(mkMonth(x.peakAt))}) ✕</button>`).join('')}</div>`
      +(sel.length>1?`<div class="btns mk-gap"><button class="btn sm pri" data-mk="cmpsel">${jt('Open full comparison','Открыть полное сравнение')}</button></div>`:''),REAL)
    :`<div class="faint mk-hint">${jt('Press “Chart” on up to five players to plot their value history.','Нажмите «График» у игроков (до пяти), чтобы увидеть историю стоимости.')}</div>`;
  const cols=[{k:'n',label:jt('Player','Игрок'),get:x=>x.n,html:x=>mkPCell(x)},
    {k:'pos',label:jt('Pos','Поз.'),get:x=>x.p.pos,html:x=>`<span title="${esc(mkPos(x.p.pos))}">${esc(x.p.pos)}</span>`},
    {k:'age',label:jt('Age','Возраст'),r:true,get:x=>x.p.age,html:x=>esc(x.p.age)},
    {k:'val',label:jt('Value','Стоимость'),r:true,get:x=>x.val,html:x=>`<b>${mkM(x.val)}</b>`},
    {k:'d',label:jt('12m','12 мес.'),r:true,get:x=>x.delta==null?-1e9:x.delta,html:x=>`<span class="${mkCls(x.delta)}" title="${esc(mkPct(x.ch))}">${mkS(x.delta)}</span>`},
    {k:'chart',label:jt('Chart','График'),html:x=>`<button class="btn sm${MK_UI.sel.includes(x.id)?' pri':''}" data-mk="sel" data-id="${x.id}" aria-pressed="${MK_UI.sel.includes(x.id)}">${jt('Chart','График')}</button>`},
    {k:'a',label:'★ ⇄',html:mkBtns},
    {k:'trend',label:jt('Trend','Тренд'),hide:true,html:x=>x.p.hist.length>1?spark(x.p.hist,70,22,x.delta<0?'var(--neg)':'var(--pos)'):'–'},
    {k:'peak',label:jt('Peak','Пик'),r:true,hide:true,get:x=>x.peak,html:x=>mkM(x.peak)},
    {k:'lg',label:jt('League','Лига'),hide:true,get:x=>mkLgName(x.lg),html:x=>esc(mkLgName(x.lg))},
    {k:'nat',label:jt('Nation','Страна'),hide:true,get:x=>x.p.nat,html:x=>mkNat(x.p.nat)},
    {k:'foot',label:jt('Foot','Нога'),hide:true,get:x=>x.p.foot||'',html:x=>esc(mkFoot(x.p.foot))},
    {k:'ct',label:jt('Contract','Контракт'),r:true,hide:true,get:x=>x.ct||9999,html:x=>esc(x.ct||'–')}];
  return chart+`<div class="mk-sum"><span>${jt('Found','Найдено')}: <b class="mono">${rs.length}</b></span><span>${jt('Total','Всего')}: <b class="mono">${mkM(sum(rs,x=>x.val))}</b></span><span>${jt('Average','Среднее')}: <b class="mono">${mkM(avg(rs,x=>x.val))}</b></span><span>${jt('Avg age','Ср. возраст')}: <b class="mono">${avg(rs,x=>x.p.age).toFixed(1)}</b></span>${mkCsvBtn('players')}</div>
    <div class="card mk-tcard">${jmTable('mk-players',cols,rs,{sort:'val',rank:true,page:25,rowClass:x=>MK_UI.sel.includes(x.id)?'sel':''})}</div>`}
function mkPlayersView(){const f=MK_UI.pf,all=jt('All','Все');
  const cts=uniq(mkPlayers().map(x=>x.ct).filter(Boolean)).sort();
  return `<div class="card pad mk-filters">${mkInp('pf.q',f.q,jt('Search','Поиск'),jt('Player or club','Игрок или клуб'),{wide:true})}
    ${mkSel('pf.pos',f.pos,[['all',all],...Object.keys(MK_GRP).filter(g=>g!=='GK').map(g=>[g,mkL(MK_GRP[g])]),...Object.keys(MK_POSN).map(c=>[c,c+' · '+mkPos(c)])],jt('Position','Позиция'))}
    ${mkSel('pf.lg',f.lg,mkLgOpts(),jt('League','Лига'))}${mkSel('pf.nat',f.nat,mkNatOpts(),jt('Nationality','Гражданство'))}
    ${mkSel('pf.foot',f.foot,[['all',all],...Object.keys(MK_FOOT).map(k=>[k,mkFoot(k)])],jt('Foot','Нога'))}
    ${mkSel('pf.ct',f.ct,[['all',all],...cts.map(y=>[y,y]),['none',jt('Not recorded','Не указан')]],jt('Contract to','Контракт до'))}
    ${mkSel('pf.st',f.st,[['all',all],['watched',jt('My watchlist','Мой список')],['injured',jt('Injured today','Травмированы сегодня')],['risers',jt('Value rising','Растут в цене')],['fallers',jt('Value falling','Дешевеют')]],jt('Show','Показать'))}
    ${mkInp('pf.amin',f.amin,jt('Age from','Возраст от'),'',{num:true})}${mkInp('pf.amax',f.amax,jt('Age to','Возраст до'),'',{num:true})}
    ${mkInp('pf.vmin',f.vmin,jt('Value from, €m','Цена от, €m'),'',{num:true})}${mkInp('pf.vmax',f.vmax,jt('Value to, €m','Цена до, €m'),'',{num:true})}
    <button class="btn sm" data-mk="reset">${jt('Reset','Сбросить')}</button></div><div id="mk-pf">${mkPlayersBody()}</div>`}

/* =================== transfers =================== */
function mkTrFiltered(){const f=MK_UI.tf,q=fold(f.q.trim()),c=fold(f.club.trim()),min=mkNum(f.minfee);
  const exact=c&&mkTransfers().some(t=>fold(t.from)===c||fold(t.to)===c);
  return mkTransfers().filter(t=>(f.season==='all'||t.season===+f.season)&&(f.win==='all'||t.win===f.win)&&(f.kind==='all'||(f.kind==='paid'?t.fee>0:t.kind===f.kind))&&(f.youth!=='hide'||!t.youth)
    &&(!q||t.s.includes(q))&&(!c||(exact?fold(t.from)===c||fold(t.to)===c:fold(t.from).includes(c)||fold(t.to).includes(c)))&&(min==null||t.fee>=min*1e6))}
function mkRecordsBody(){const rs=mkTrFiltered();const f=MK_UI.tf;const c=fold(f.club.trim());
  const inn=c?rs.filter(t=>fold(t.to)===c):[],outt=c?rs.filter(t=>fold(t.from)===c):[];
  const bal=inn.length||outt.length?mkKpis([[jt('Arrivals','Пришли'),String(inn.length),jt('fees ','на сумму ')+mkE(sum(inn,t=>t.fee))],[jt('Departures','Ушли'),String(outt.length),jt('fees ','на сумму ')+mkE(sum(outt,t=>t.fee))],[jt('Net balance','Сальдо'),mkS((sum(outt,t=>t.fee)-sum(inn,t=>t.fee))/1e6),jt('tracked players only','только отслеживаемые игроки')],[jt('Value brought in','Пришло по оценке'),mkM(sum(inn,t=>t.mv)/1e6),jt('market value at the time','стоимость на тот момент')]]):'';
  const cols=[{k:'d',label:jt('Date','Дата'),get:t=>t.d,html:t=>`<span class="mono">${esc(mkDate(t.d))}</span>`},
    {k:'p',label:jt('Player','Игрок'),get:t=>t.p.n,html:t=>mkPCell(mkP(t.p.id),t.p.pos)},
    {k:'path',label:jt('From → to','Откуда → куда'),html:t=>`<span class="mk-path">${mkClubCell(t.from)} <span class="faint">→</span> ${mkClubCell(t.to)}</span>`},
    {k:'fee',label:jt('Fee','Сумма'),r:true,get:t=>t.fee,html:t=>`<b>${mkE(t.fee)}</b>`},
    {k:'mv',label:jt('Value then','Оценка тогда'),r:true,get:t=>t.mv,html:t=>mkE(t.mv)},
    {k:'r',label:jt('Fee vs value','Сумма к оценке'),r:true,hide:true,get:t=>t.fee&&t.mv?t.fee/t.mv:-1,html:t=>t.fee&&t.mv?`<span class="${t.fee>t.mv?'neg':'pos'}">${mkPct(t.fee/t.mv-1)}</span>`:'–'},
    {k:'k',label:jt('Type','Тип'),hide:true,get:t=>mkL(MK_KIND[t.kind]),html:t=>`<span class="bdg">${esc(mkL(MK_KIND[t.kind]))}</span>`}];
  return bal+`<div class="mk-sum"><span>${jt('Records','Записей')}: <b class="mono">${rs.length}</b></span><span>${jt('Fees total','Сумма сделок')}: <b class="mono">${mkM(sum(rs,t=>t.fee)/1e6)}</b></span><span>${jt('With a fee','С суммой')}: <b class="mono">${rs.filter(t=>t.fee).length}</b></span>${mkCsvBtn('transfers')}</div>
    <div class="card mk-tcard">${jmTable('mk-tr',cols,rs,{sort:'d',page:30})}</div>`}
function mkRecordsView(){const f=MK_UI.tf;const clubs=uniq(RP.map(p=>p.tk)).sort((a,b)=>a.localeCompare(b));
  return `<div class="card pad mk-filters">${mkInp('tf.q',f.q,jt('Search','Поиск'),jt('Player or club','Игрок или клуб'),{wide:true})}${mkInp('tf.club',f.club,jt('Club balance','Клуб (баланс)'),jt('Exact club name','Название клуба'),{wide:true,list:'mk-clublist'})}<datalist id="mk-clublist">${clubs.map(c=>`<option value="${esc(c)}"></option>`).join('')}</datalist>
    ${mkSel('tf.season',f.season,mkSeasonOpts(),jt('Season','Сезон'))}
    ${mkSel('tf.win',f.win,[['all',jt('Any date','Любая дата')],['summer',jt('Summer (Jun–Sep)','Лето (июнь–сент.)')],['winter',jt('Winter (Jan–Feb)','Зима (янв.–февр.)')],['other',jt('Outside windows','Вне окон')]],jt('Window','Окно'))}
    ${mkSel('tf.kind',f.kind,[['all',jt('All types','Все типы')],['paid',jt('Any fee paid','Любая сумма (вкл. аренду)')],...Object.keys(MK_KIND).map(k=>[k,mkL(MK_KIND[k])])],jt('Type','Тип'))}
    ${mkSel('tf.youth',f.youth,[['hide',jt('Hidden','Скрыты')],['show',jt('Shown','Показаны')]],jt('Youth moves','Юношеские переходы'))}
    ${mkInp('tf.minfee',f.minfee,jt('Fee from, €m','Сумма от, €m'),'',{num:true})}</div>
    <div class="faint mk-hint">${jt('A zero fee in the source means either a free transfer or an undisclosed fee; the two cannot be told apart.','Нулевая сумма в источнике означает либо бесплатный переход, либо нераскрытую сумму — различить их нельзя.')}</div><div id="mk-tf">${mkRecordsBody()}</div>`}
function mkScatter(list){if(list.length<3)return jmEmpty(jt('Not enough deals with both a fee and a value','Мало сделок с суммой и оценкой'));
  const W=640,H=300,L=52,R=12,T=10,B=30;const max=Math.max(...list.map(t=>Math.max(t.fee,t.mv)))/1e6;const lim=Math.sqrt(max);
  const X=v=>L+(W-L-R)*Math.sqrt(v)/lim,Y=v=>H-B-(H-T-B)*Math.sqrt(v)/lim;let g='';
  [0,.0625,.25,.5625,1].forEach(k=>{const v=max*k;g+=`<line class="jm-grid" x1="${L}" x2="${W-R}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}"/><text class="jm-ax" x="${L-6}" y="${(Y(v)+4).toFixed(1)}" text-anchor="end">€${Math.round(v)}m</text><text class="jm-ax" x="${X(v).toFixed(1)}" y="${H-12}" text-anchor="middle">${Math.round(v)}</text>`});
  g+=`<line x1="${X(0)}" y1="${Y(0)}" x2="${X(max).toFixed(1)}" y2="${Y(max).toFixed(1)}" class="mk-diag"/>`;
  g+=list.map(t=>`<a href="${lk('player',t.p.id)}"><circle class="${t.fee>t.mv?'mk-dot-o':'mk-dot-u'}" cx="${X(t.mv/1e6).toFixed(1)}" cy="${Y(t.fee/1e6).toFixed(1)}" r="3.4"><title>${esc(`${t.p.n}: ${t.from} → ${t.to}, ${mkSeasonLabel(t.season)}. ${jt('Fee','Сумма')} ${mkE(t.fee)}, ${jt('value','оценка')} ${mkE(t.mv)}`)}</title></circle></a>`).join('');
  return `<div class="jm-chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(jt('Fee against market value','Сумма против оценки'))}">${g}</svg><div class="jm-legend"><span><i style="background:var(--neg)"></i>${esc(jt('Fee above value','Дороже оценки'))}</span><span><i style="background:var(--pos)"></i>${esc(jt('Fee at or below value','Не дороже оценки'))}</span><span class="faint">${esc(jt('Horizontal: value at the time, €m; vertical: fee. Square-root scale.','По горизонтали: оценка на тот момент, €m; по вертикали: сумма. Шкала — квадратный корень.'))}</span></div></div>`}
function mkTopBody(){const f=MK_UI.tt;const base=mkTransfers().filter(t=>f.season==='all'||t.season===+f.season);
  const deals=base.filter(t=>t.kind==='fee');const both=deals.filter(t=>t.mv>0);const big=both.filter(t=>t.mv>=10e6);
  const diffRow=t=>mkRow(mkP(t.p.id),`<b class="mono ${t.fee>t.mv?'neg':'pos'}">${mkPct(t.fee/t.mv-1)}</b><em>${mkE(t.fee)} / ${mkE(t.mv)}</em>`,`${t.from} → ${t.to} · ${mkSeasonLabel(t.season)}`);
  const over=big.filter(t=>t.fee>t.mv).sort((a,b)=>(b.fee-b.mv)-(a.fee-a.mv)).slice(0,10);
  const bargain=big.filter(t=>t.fee<t.mv).sort((a,b)=>(a.fee-a.mv)-(b.fee-b.mv)).slice(0,10);
  const years=[...mkGroupBy(mkTransfers().filter(t=>t.fee&&t.season>=2012),t=>t.season)].sort((a,b)=>a[0]-b[0]);
  return mkKpis([[jt('Deals with a fee','Сделок с суммой'),String(deals.length),''],[jt('Total fees','Общая сумма'),mkM(sum(deals,t=>t.fee)/1e6),''],[jt('Median fee','Медианная сумма'),mkM(mkMedian(deals.map(t=>t.fee/1e6))),''],[jt('Paid above value','Дороже оценки'),both.length?Math.round(both.filter(t=>t.fee>t.mv).length/both.length*100)+'%':'–',jt('share of deals with a value','доля сделок с оценкой')]])
  +`<div class="jm-grid2">${jmCard(jt('Top fees','Крупнейшие суммы'),mkRowList(deals.slice().sort((a,b)=>b.fee-a.fee).slice(0,20).map(mkTrRow)),REAL)}
    ${jmCard(jt('Fee against market value','Сумма против рыночной оценки'),mkScatter(both),REAL)}
    ${jmCard(jt('Biggest premiums over value','Самые большие переплаты'),mkRowList(over.map(diffRow)),jt('by euros, value €10m+','в евро, оценка от €10m'))}
    ${jmCard(jt('Biggest discounts to value','Самые выгодные покупки'),mkRowList(bargain.map(diffRow)),jt('by euros, value €10m+','в евро, оценка от €10m'))}
    ${jmCard(jt('Fees by season, €m','Суммы по сезонам, €m'),jmBars(years.map(([y,l])=>({label:mkSeasonLabel(y),value:Math.round(sum(l,t=>t.fee)/1e6),sub:jt(`${l.length} deals`,`сделок: ${l.length}`)})),{fmt:mkM}),jt('current top-500 players only','только нынешние топ-500'))}</div>`}
function mkClubFlow(season){const m=new Map();const g=c=>{let o=m.get(c);if(!o)m.set(c,o={c,in:0,spent:0,out:0,earned:0});return o};
  mkTransfers().forEach(t=>{if(t.youth||t.kind==='ret'||(season!=='all'&&t.season!==+season))return;const a=g(t.to),b=g(t.from);a.in++;a.spent+=t.fee;b.out++;b.earned+=t.fee});
  return[...m.values()].map(o=>(o.net=o.earned-o.spent,o))}
function mkBalanceBody(){const f=MK_UI.tc,q=fold(f.q.trim());const rs=mkClubFlow(f.season).filter(o=>(o.spent||o.earned)&&(!q||fold(o.c).includes(q)));
  const cols=[{k:'c',label:jt('Club','Клуб'),get:o=>o.c,html:o=>`<span class="mk-nat">${crest(o.c,16)} ${mkClubCell(o.c)}</span>`},
    {k:'sp',label:jt('Spent','Потрачено'),r:true,get:o=>o.spent,html:o=>mkE(o.spent)},{k:'er',label:jt('Received','Получено'),r:true,get:o=>o.earned,html:o=>mkE(o.earned)},
    {k:'net',label:jt('Net','Сальдо'),r:true,get:o=>o.net,html:o=>`<b class="${mkCls(o.net)}">${mkS(o.net/1e6)}</b>`},
    {k:'in',label:jt('In','Пришли'),r:true,hide:true,get:o=>o.in,html:o=>o.in},{k:'out',label:jt('Out','Ушли'),r:true,hide:true,get:o=>o.out,html:o=>o.out}];
  const bars=(l,v)=>jmBars(l.map(o=>({label:o.c,value:v(o)/1e6,href:mkIsTracked(o.c)?mkClubHref(o.c):'',color:v(o)===o.spent?'var(--neg)':'var(--pos)'})),{fmt:mkM});
  return `<div class="jm-grid2">${jmCard(jt('Top spenders','Больше всех потратили'),bars(rs.filter(o=>o.spent).sort((a,b)=>b.spent-a.spent).slice(0,10),o=>o.spent),REAL)}${jmCard(jt('Top sellers','Больше всех заработали'),bars(rs.filter(o=>o.earned).sort((a,b)=>b.earned-a.earned).slice(0,10),o=>o.earned),REAL)}</div>
    <div class="mk-sum"><span>${jt('Clubs','Клубов')}: <b class="mono">${rs.length}</b></span>${mkCsvBtn('balance')}</div><div class="card mk-tcard">${jmTable('mk-bal',cols,rs,{sort:'sp',rank:true,page:25})}</div>`}
const MK_FLOWS=['epl','la-liga','serie-a','bundesliga','ligue-1','por','ned','rest'];
function mkFlowKey(c){const{m,cur}=mkTopMap(),t=m.get(c);if(t&&t.season===cur)return t.lg;const d=mkDomMap().get(c);return!t&&(d==='por'||d==='ned')?d:'rest'}
function mkFlowBody(){const f=MK_UI.tw,fee=f.metric==='fee';const M=MK_FLOWS.map(()=>MK_FLOWS.map(()=>0)),bal=MK_FLOWS.map(()=>({sp:0,er:0}));
  mkTransfers().forEach(t=>{if(t.youth||t.kind==='ret'||(f.season!=='all'&&t.season!==+f.season))return;const a=MK_FLOWS.indexOf(mkFlowKey(t.from)),b=MK_FLOWS.indexOf(mkFlowKey(t.to));
    M[a][b]+=fee?t.fee/1e6:1;if(a!==b){bal[a].er+=t.fee/1e6;bal[b].sp+=t.fee/1e6}});
  const names=MK_FLOWS.map(k=>k==='rest'?jt('Other','Другие'):mkLgName(k));
  return jmCard(fee?jt('Fees from league (row) to league (column), €m','Суммы из лиги (строка) в лигу (столбец), €m'):jt('Moves from league (row) to league (column)','Переходы из лиги (строка) в лигу (столбец)'),jmHeat(names,names,(r,c)=>Math.round(M[r][c]),{corner:jt('from ↓ / to →','из ↓ / в →')}),DERIVED)
    +jmCard(jt('Net balance with other leagues, €m','Сальдо с другими лигами, €m'),jmBars(MK_FLOWS.map((k,i)=>({label:names[i],value:Math.round(bal[i].er-bal[i].sp),sub:jt(`received ${Math.round(bal[i].er)} · spent ${Math.round(bal[i].sp)}`,`получено ${Math.round(bal[i].er)} · потрачено ${Math.round(bal[i].sp)}`),color:bal[i].er>=bal[i].sp?'var(--pos)':'var(--neg)'})),{fmt:mkS}),DERIVED)
    +`<div class="note">${jt('Clubs are assigned to the league they play in now (2026–27 schedule), not the one they were in at the time of the deal. Only moves of the tracked players are counted.','Клуб отнесён к лиге, где он играет сейчас (расписание 2026–27), а не к той, где играл в момент сделки. Учитываются только переходы отслеживаемых игроков.')}</div>`}
function mkTransfersView(sub){const s=['records','top','clubs','flows'].includes(sub)?sub:'records';
  const nav=mkSub('transfers',[['records',jt('All records','Все записи')],['top',jt('Fees & value','Суммы и оценки')],['clubs',jt('Club balance','Баланс клубов')],['flows',jt('League flows','Потоки между лигами')]],s);
  let body='';
  if(s==='records')body=mkRecordsView();
  else if(s==='top')body=`<div class="card pad mk-filters">${mkSel('tt.season',MK_UI.tt.season,mkSeasonOpts(),jt('Season','Сезон'))}</div><div id="mk-tt">${mkTopBody()}</div>`;
  else if(s==='clubs')body=`<div class="card pad mk-filters">${mkSel('tc.season',MK_UI.tc.season,mkSeasonOpts(),jt('Season','Сезон'))}${mkInp('tc.q',MK_UI.tc.q,jt('Club','Клуб'),jt('Search','Поиск'),{wide:true})}</div><div class="faint mk-hint">${jt('Counts only the tracked players, so these are not full club accounts. Youth moves and loan returns are excluded.','Считаются только отслеживаемые игроки, это не полная бухгалтерия клуба. Юношеские переходы и возвраты из аренды исключены.')}</div><div id="mk-tc">${mkBalanceBody()}</div>`;
  else body=`<div class="card pad mk-filters">${mkSel('tw.season',MK_UI.tw.season,mkSeasonOpts(),jt('Season','Сезон'))}${mkSel('tw.metric',MK_UI.tw.metric,[['fee',jt('Fees, €m','Суммы, €m')],['n',jt('Number of moves','Число переходов')]],jt('Measure','Показатель'))}</div><div id="mk-tw">${mkFlowBody()}</div>`;
  return nav+body}

/* =================== clubs =================== */
let _mkCS=null;
function mkClubStats(){const today=iso(Date.now());if(_mkCS&&_mkCS.today===today)return _mkCS.list;
  const flow=new Map(mkClubFlow('2025').map(o=>[o.c,o]));const out=new Set(mkInjuries().now.map(o=>o.x.id));
  const list=[...mkGroupBy(mkPlayers(),x=>x.club)].map(([c,l])=>{const known=l.filter(x=>x.foreign!=null);const f=flow.get(c);
    return{c,l:l.slice().sort((a,b)=>b.val-a.val),lg:l[0].lg,country:l[0].country,n:l.length,val:sum(l,x=>x.val),avg:avg(l,x=>x.val),age:avg(l,x=>x.p.age),
      foreign:known.length?known.filter(x=>x.foreign).length/known.length:null,exp:l.filter(x=>x.ct===2027).length,inj:l.filter(x=>out.has(x.id)).length,delta:sum(l,x=>x.delta||0),net:f?f.net:0}});
  _mkCS={today,list};return list}
function mkClubsBody(){const f=MK_UI.cl,q=fold(f.q.trim());const rs=mkClubStats().filter(c=>(f.lg==='all'||c.lg===f.lg)&&(!q||fold(c.c).includes(q)));
  const cols=[{k:'c',label:jt('Club','Клуб'),get:c=>c.c,html:c=>`<span class="mk-pc">${crest(c.c,22)}<span><a class="tl" href="${mkClubHref(c.c)}">${esc(c.c)}</a><em>${esc(mkLgName(c.lg))}</em></span></span>`},
    {k:'val',label:jt('Squad value','Стоимость'),r:true,get:c=>c.val,html:c=>`<b>${mkM(c.val)}</b>`},{k:'n',label:jt('Players','Игроки'),r:true,get:c=>c.n,html:c=>c.n},
    {k:'avg',label:jt('Average','Средняя'),r:true,get:c=>c.avg,html:c=>mkM(c.avg)},{k:'age',label:jt('Avg age','Ср. возраст'),r:true,get:c=>c.age,html:c=>c.age.toFixed(1)},
    {k:'d',label:jt('12m','12 мес.'),r:true,get:c=>c.delta,html:c=>`<span class="${mkCls(c.delta)}">${mkS(c.delta)}</span>`},
    {k:'f',label:jt('Foreigners','Легионеры'),r:true,hide:true,get:c=>c.foreign==null?-1:c.foreign,html:c=>c.foreign==null?'–':Math.round(c.foreign*100)+'%'},
    {k:'exp',label:jt('Expiring 2027','Истекают в 2027'),r:true,hide:true,get:c=>c.exp,html:c=>c.exp},{k:'inj',label:jt('Injured','Травмы'),r:true,hide:true,get:c=>c.inj,html:c=>c.inj},
    {k:'net',label:jt('Net 2025/26','Сальдо 2025/26'),r:true,hide:true,get:c=>c.net,html:c=>`<span class="${mkCls(c.net)}">${mkS(c.net/1e6)}</span>`}];
  return `<div class="mk-sum"><span>${jt('Clubs','Клубов')}: <b class="mono">${rs.length}</b></span><span>${jt('Total','Всего')}: <b class="mono">${mkM(sum(rs,c=>c.val))}</b></span>${mkCsvBtn('clubs')}</div><div class="card mk-tcard">${jmTable('mk-clubs',cols,rs,{sort:'val',rank:true,page:25})}</div>`}
function mkClubsView(){const f=MK_UI.cl;
  return `<div class="card pad mk-filters">${mkInp('cl.q',f.q,jt('Club','Клуб'),jt('Search','Поиск'),{wide:true})}${mkSel('cl.lg',f.lg,mkLgOpts(),jt('League','Лига'))}</div>
    <div class="faint mk-hint">${jt('“Squad” here means the club’s players inside the tracked top 500, not the full roster. Foreigners: nationality differs from the club’s country.','«Состав» здесь — игроки клуба из отслеживаемых топ-500, а не вся заявка. Легионер: гражданство не совпадает со страной клуба.')}</div><div id="mk-cl">${mkClubsBody()}</div>`}
function mkClubView(name){const c=mkClubStats().find(o=>o.c===name);if(!c)return jmEmpty(jt('This club has no player in the tracked dataset.','У этого клуба нет игроков в отслеживаемом наборе.'));
  const l=c.l,page=mkTeamPageName(c.c),rank=mkClubStats().slice().sort((a,b)=>b.val-a.val).findIndex(o=>o.c===c.c)+1;
  const tr=mkTransfers().filter(t=>!t.youth&&(t.to===c.c||t.from===c.c));const recent=tr.filter(t=>t.season>=2025);
  const spent=sum(recent.filter(t=>t.to===c.c&&t.kind!=='ret'),t=>t.fee),earned=sum(recent.filter(t=>t.from===c.c&&t.kind!=='ret'),t=>t.fee);
  const inj=mkInjuries();const outNow=inj.now.filter(o=>o.x.club===c.c),openS=inj.open.filter(o=>o.x.club===c.c);
  const grp=Object.keys(MK_GRP).map(g=>{const gl=l.filter(x=>x.grp===g);return{label:mkL(MK_GRP[g]),value:Math.round(sum(gl,x=>x.val)*10)/10,sub:String(gl.length)}});
  const nats=[...mkGroupBy(l,x=>x.p.nat)].map(([k,v])=>({label:k,value:v.length})).sort((a,b)=>b.value-a.value);
  if(nats.length>6){const rest=sum(nats.slice(5),n=>n.value);nats.splice(5,nats.length,{label:jt('Other','Другие'),value:rest,color:'var(--ink-3)'})}
  const cts=[...mkGroupBy(l,x=>x.ct||'–')].sort((a,b)=>String(a[0]).localeCompare(String(b[0])));
  const bands=MK_BANDS.map(([,a,b,lab])=>{const bl=l.filter(x=>x.p.age>=a&&x.p.age<=b);return{label:lab,value:bl.length,sub:mkM(sum(bl,x=>x.val))}});
  const cols=[{k:'n',label:jt('Player','Игрок'),get:x=>x.n,html:x=>mkPCell(x,mkPos(x.p.pos))},{k:'age',label:jt('Age','Возраст'),r:true,get:x=>x.p.age,html:x=>x.p.age},{k:'val',label:jt('Value','Стоимость'),r:true,get:x=>x.val,html:x=>`<b>${mkM(x.val)}</b>`},
    {k:'d',label:jt('12m','12 мес.'),r:true,get:x=>x.delta==null?-1e9:x.delta,html:x=>`<span class="${mkCls(x.delta)}">${mkS(x.delta)}</span>`},{k:'a',label:'★ ⇄',html:mkBtns},
    {k:'nat',label:jt('Nation','Страна'),hide:true,get:x=>x.p.nat,html:x=>mkNat(x.p.nat)},{k:'ct',label:jt('Contract','Контракт'),r:true,hide:true,get:x=>x.ct||9999,html:x=>x.ct||'–'}];
  const injRow=(o,r)=>mkRow(o.x,r,o.name);
  return `<div class="faint mk-hint">${jt('Club as listed in the player snapshot. Later moves, such as loan returns on 30 June 2026, appear under arrivals and departures.','Клуб — как указано в срезе по игроку. Более поздние переходы, например возвращения из аренды 30 июня 2026, видны в приходах и уходах.')}</div><div class="card pad mk-hero">${crest(c.c,54)}<div><h2>${esc(c.c)}</h2><div class="faint">${esc(mkLgName(c.lg))}${c.country?' · '+esc(c.country):''} · ${jt(`#${rank} by tracked value`,`№${rank} по стоимости`)}</div></div>
      <div class="btns">${page?`<a class="btn sm pri" href="${lk('team',page)}">${jt('Team page','Страница команды')} →</a>${jmFollowBtn('team',page)}`:''}<button class="btn sm" data-mk="clubxi" data-v="${esc(c.c)}">${jt('Best XI','Лучший состав')}</button></div></div>
    ${mkKpis([[jt('Tracked value','Стоимость'),mkM(c.val),jt(`12 months ${mkS(c.delta)}`,`за 12 мес. ${mkS(c.delta)}`)],[jt('Players tracked','Игроков в наборе'),String(c.n),jt(`average ${mkM(c.avg)}`,`в среднем ${mkM(c.avg)}`)],[jt('Average age','Средний возраст'),c.age.toFixed(1),c.foreign==null?'':jt(`foreigners ${Math.round(c.foreign*100)}%`,`легионеры ${Math.round(c.foreign*100)}%`)],[jt('Net since 2025/26','Сальдо с 2025/26'),mkS((earned-spent)/1e6),jt(`spent ${mkE(spent)} · received ${mkE(earned)}`,`расход ${mkE(spent)} · доход ${mkE(earned)}`)]])}
    <div class="card mk-tcard">${jmTable('mk-club',cols,l,{sort:'val',page:30})}</div>
    <div class="jm-grid2">${jmCard(jt('Value by position, €m','Стоимость по амплуа, €m'),jmBars(grp,{fmt:mkM}),DERIVED)}
      ${jmCard(jt('Nationalities','Гражданство'),jmDonut(nats,{center:String(c.n)}),DERIVED)}
      ${jmCard(jt('Age profile','Возрастной профиль'),jmBars(bands),DERIVED)}
      ${jmCard(jt('Contract expiry','Окончание контрактов'),jmBars(cts.map(([y,v])=>({label:String(y),value:v.length,sub:mkM(sum(v,x=>x.val)),color:+y<=2027?'var(--neg)':''}))),REAL)}
      ${jmCard(jt('Value of the current group over time','Стоимость нынешней группы во времени'),jmLine([{name:c.c,points:mkSumSeries(l)}],{yMin:0,fmtX:mkXf,fmtY:v=>'€'+Math.round(v)+'m'})+`<div class="faint mk-hint">${jt('Sum of today’s tracked players, not the historical squad; a player counts from his first valuation.','Сумма по нынешним игрокам, а не по историческому составу; игрок учитывается с первой своей оценки.')}</div>`,DERIVED)}
      ${jmCard(jt('Absences','Отсутствующие'),`${outNow.length?`<div class="mk-lbl">${jt('Out today (return date on record)','Вне игры сегодня (есть дата возвращения)')}</div>${mkRowList(outNow.map(o=>injRow(o,`<b class="mono">${esc(mkDate(o.to))}</b><em>${jt('expected back','ожидается')}</em>`)))}`:''}${openS.length?`<div class="mk-lbl">${jt('Injury open when the data was cut','Травма не закрыта на момент среза')}</div>${mkRowList(openS.map(o=>injRow(o,`<b class="mono">${esc(mkDate(o.from))}</b><em>${jt('since','с')}</em>`)))}`:''}${!outNow.length&&!openS.length?`<div class="faint">${jt('Nobody on record.','По данным никого.')}</div>`:''}`,REAL)}
      ${jmCard(jt('Arrivals','Приходы'),mkRowList(tr.filter(t=>t.to===c.c).slice(0,10).map(mkTrRow)),REAL)}
      ${jmCard(jt('Departures of tracked players','Уходы отслеживаемых игроков'),mkRowList(tr.filter(t=>t.from===c.c).slice(0,10).map(mkTrRow)),REAL)}</div>`}

/* =================== breakdowns =================== */
function mkAggTable(id,groups,label,goKey){const rows=groups.filter(g=>g.l.length).map(g=>({k:g.k,name:g.name,n:g.l.length,val:sum(g.l,x=>x.val),avg:avg(g.l,x=>x.val),med:mkMedian(g.l.map(x=>x.val)),age:avg(g.l,x=>x.p.age),delta:sum(g.l,x=>x.delta||0),top:g.l.slice().sort((a,b)=>b.val-a.val)[0]}));
  const cols=[{k:'name',label,get:r=>r.name,html:r=>goKey?`<button class="mk-link" data-mk="goto" data-f="${goKey}" data-v="${esc(r.k)}">${esc(r.name)}</button>`:esc(r.name)},
    {k:'n',label:jt('Players','Игроки'),r:true,get:r=>r.n,html:r=>r.n},{k:'val',label:jt('Total value','Сумма'),r:true,get:r=>r.val,html:r=>`<b>${mkM(r.val)}</b>`},
    {k:'avg',label:jt('Average','Средняя'),r:true,get:r=>r.avg,html:r=>mkM(r.avg)},{k:'med',label:jt('Median','Медиана'),r:true,hide:true,get:r=>r.med,html:r=>mkM(r.med)},
    {k:'age',label:jt('Avg age','Ср. возраст'),r:true,get:r=>r.age,html:r=>r.age.toFixed(1)},{k:'d',label:jt('12m','12 мес.'),r:true,get:r=>r.delta,html:r=>`<span class="${mkCls(r.delta)}">${mkS(r.delta)}</span>`},
    {k:'top',label:jt('Most valuable','Самый дорогой'),hide:true,html:r=>`${plLink(r.top.p)} <span class="faint mono">${mkM(r.top.val)}</span>`}];
  return{rows,html:`<div class="card mk-tcard">${jmTable(id,cols,rows,{sort:'val',page:25})}</div>`}}
function mkBreakdownView(sub){const s=['league','nation','position','age'].includes(sub)?sub:'league';const all=mkPlayers();
  const nav=mkSub('breakdown',[['league',jt('Leagues','Лиги')],['nation',jt('Nations','Страны')],['position',jt('Positions','Позиции')],['age',jt('Age groups','Возраст')]],s)+`<div class="mk-sum">${DERIVED}<span class="faint">${jt('Sums over the tracked players only.','Суммы только по отслеживаемым игрокам.')}</span>${mkCsvBtn('breakdown-'+s)}</div>`;
  const G=mkBreakGroups(s);const grpKeys=Object.keys(MK_GRP),grpNames=grpKeys.map(g=>mkL(MK_GRP[g]));
  const heat=(title,rowsG,cols,colNames,test)=>jmCard(title,jmHeat(rowsG.map(g=>g.name),colNames,(r,c)=>Math.round(sum(rowsG[r].l.filter(x=>test(x,cols[c])),x=>x.val))),'€m');
  if(s==='league'){const t=mkAggTable('mk-bl',G,jt('League','Лига'),'lg');const big=G.slice().sort((a,b)=>sum(b.l,x=>x.val)-sum(a.l,x=>x.val)).slice(0,9);
    return nav+t.html+`<div class="jm-grid2">${jmCard(jt('Total value, €m','Суммарная стоимость, €m'),jmBars(t.rows.slice().sort((a,b)=>b.val-a.val).map(r=>({label:r.name,value:Math.round(r.val)})),{fmt:mkM}))}${jmCard(jt('Average player value, €m','Средняя стоимость игрока, €m'),jmBars(t.rows.slice().sort((a,b)=>b.avg-a.avg).map(r=>({label:r.name,value:Math.round(r.avg*10)/10,sub:String(r.n)})),{fmt:mkM}))}</div>
      ${heat(jt('Where each league’s value sits','Где сосредоточена стоимость лиг'),big,grpKeys,grpNames,(x,g)=>x.grp===g)}`}
  if(s==='nation'){const t=mkAggTable('mk-bn',G,jt('Nation','Страна'),'nat');const top=G.slice().sort((a,b)=>sum(b.l,x=>x.val)-sum(a.l,x=>x.val)).slice(0,12);
    return nav+t.html+`<div class="jm-grid2">${jmCard(jt('Top nations by value, €m','Страны по стоимости, €m'),jmBars(top.map(g=>({label:g.name,value:Math.round(sum(g.l,x=>x.val)),sub:String(g.l.length)})),{fmt:mkM}))}${jmCard(jt('Share of players abroad','Доля играющих за рубежом'),jmBars(top.map(g=>{const k=g.l.filter(x=>x.foreign!=null);return{label:g.name,value:k.length?Math.round(k.filter(x=>x.foreign).length/k.length*100):0}}),{max:100,fmt:v=>v+'%'}))}</div>
      ${heat(jt('Top nations by position group','Страны по амплуа'),top,grpKeys,grpNames,(x,g)=>x.grp===g)}`}
  if(s==='position'){const t=mkAggTable('mk-bp',G,jt('Position','Позиция'),'pos');const gg=grpKeys.map(g=>({name:mkL(MK_GRP[g]),l:all.filter(x=>x.grp===g)}));
    return nav+t.html+`<div class="jm-grid2">${jmCard(jt('Average value by position, €m','Средняя стоимость по позициям, €m'),jmBars(t.rows.slice().sort((a,b)=>b.avg-a.avg).map(r=>({label:r.name,value:Math.round(r.avg*10)/10,sub:String(r.n)})),{fmt:mkM}))}${jmCard(jt('Players by foot','Игроки по рабочей ноге'),jmDonut(Object.keys(MK_FOOT).map(k=>({label:mkFoot(k),value:all.filter(x=>x.p.foot===k).length}))))}</div>
      ${heat(jt('Position group × age','Амплуа × возраст'),gg,MK_BANDS,MK_BANDS.map(b=>b[3]),(x,b)=>x.p.age>=b[1]&&x.p.age<=b[2])}`}
  const t=mkAggTable('mk-ba',G,jt('Age group','Возрастная группа'),'');const ages=uniq(all.map(x=>x.p.age)).sort((a,b)=>a-b);
  return nav+t.html+`<div class="jm-grid2">${jmCard(jt('Average value by age, €m','Средняя стоимость по возрасту, €m'),jmLine([{name:jt('Average','Средняя'),points:ages.map(a=>[a,Math.round(avg(all.filter(x=>x.p.age===a),x=>x.val)*10)/10])}],{yMin:0}))}${jmCard(jt('Players by age','Игроки по возрасту'),jmBars(ages.map(a=>({label:String(a),value:all.filter(x=>x.p.age===a).length}))))}
    ${jmCard(jt('12-month change by age group, €m','Изменение за 12 мес. по возрасту, €m'),jmBars(t.rows.slice().sort((a,b)=>a.k.localeCompare(b.k)).map(r=>({label:r.name,value:Math.round(r.delta),color:r.delta<0?'var(--neg)':'var(--pos)'})),{fmt:mkS}))}</div>`}
function mkBreakGroups(s){const all=mkPlayers();
  if(s==='league')return[...mkGroupBy(all,x=>x.lg)].map(([k,l])=>({k,name:mkLgName(k),l}));
  if(s==='nation')return[...mkGroupBy(all,x=>x.p.nat)].map(([k,l])=>({k,name:k,l}));
  if(s==='position')return[...mkGroupBy(all,x=>x.p.pos)].map(([k,l])=>({k,name:mkPos(k),l}));
  return MK_BANDS.map(([k,a,b,lab])=>({k,name:lab,l:all.filter(x=>x.p.age>=a&&x.p.age<=b)}))}

/* =================== injuries =================== */
const mkInjSeasons=()=>uniq(mkInjuries().all.map(o=>o.season)).filter(s=>/^\d\d\/\d\d$/.test(s)&&+s.slice(0,2)<90).sort().reverse();
function mkDaysRows(){const s=MK_UI.inj.season;const base=mkInjuries().all.filter(o=>s==='all'||o.season===s);
  return[...mkGroupBy(base,o=>o.x.id)].map(([,l])=>({x:l[0].x,n:l.length,days:sum(l,o=>o.days),games:sum(l,o=>o.games),worst:l.slice().sort((a,b)=>b.days-a.days)[0]}))}
function mkTypeRows(){const s=MK_UI.inj.season;const base=mkInjuries().all.filter(o=>s==='all'||o.season===s);
  return[...mkGroupBy(base,o=>fold(o.name))].map(([,l])=>({name:l[0].name.charAt(0).toUpperCase()+l[0].name.slice(1),n:l.length,days:sum(l,o=>o.days),avg:avg(l,o=>o.days),games:sum(l,o=>o.games),players:uniq(l.map(o=>o.x.id)).length}))}
function mkInjBody(sub){
  if(sub==='days'){const rs=mkDaysRows();const cols=[{k:'p',label:jt('Player','Игрок'),get:r=>r.x.n,html:r=>mkPCell(r.x)},{k:'days',label:jt('Days out','Дней'),r:true,get:r=>r.days,html:r=>`<b>${r.days}</b>`},{k:'games',label:jt('Games missed','Пропущено матчей'),r:true,get:r=>r.games,html:r=>r.games},{k:'n',label:jt('Injuries','Травм'),r:true,get:r=>r.n,html:r=>r.n},{k:'w',label:jt('Longest','Самая долгая'),hide:true,html:r=>`${esc(r.worst.name)} <span class="faint mono">${r.worst.days}</span>`},{k:'val',label:jt('Value','Стоимость'),r:true,hide:true,get:r=>r.x.val,html:r=>mkM(r.x.val)}];
    return `<div class="jm-grid2">${jmCard(jt('Most days missed','Больше всего пропущенных дней'),jmBars(rs.slice().sort((a,b)=>b.days-a.days).slice(0,10).map(r=>({label:r.x.n,value:r.days,sub:r.x.club,href:lk('player',r.x.id),color:'var(--neg)'}))),REAL)}${jmCard(jt('Most games missed','Больше всего пропущенных матчей'),jmBars(rs.slice().sort((a,b)=>b.games-a.games).slice(0,10).map(r=>({label:r.x.n,value:r.games,sub:r.x.club,href:lk('player',r.x.id),color:'var(--neg)'}))),REAL)}</div><div class="card mk-tcard">${jmTable('mk-days',cols,rs,{sort:'days',rank:true,page:25})}</div>`}
  if(sub==='types'){const rs=mkTypeRows();const cols=[{k:'name',label:jt('Injury (as in source)','Травма (как в источнике)'),get:r=>r.name,html:r=>esc(r.name)},{k:'n',label:jt('Cases','Случаев'),r:true,get:r=>r.n,html:r=>`<b>${r.n}</b>`},{k:'days',label:jt('Total days','Всего дней'),r:true,get:r=>r.days,html:r=>r.days},{k:'avg',label:jt('Avg days','Ср. дней'),r:true,get:r=>r.avg,html:r=>r.avg.toFixed(0)},{k:'games',label:jt('Games','Матчей'),r:true,hide:true,get:r=>r.games,html:r=>r.games},{k:'pl',label:jt('Players','Игроков'),r:true,hide:true,get:r=>r.players,html:r=>r.players}];
    const bySeason=mkInjSeasons().slice(0,10).reverse().map(s=>{const l=mkInjuries().all.filter(o=>o.season===s);return{label:s,value:sum(l,o=>o.days),sub:jt(`${l.length} cases`,`случаев: ${l.length}`)}});
    return `<div class="jm-grid2">${jmCard(jt('Most frequent','Самые частые'),jmBars(rs.slice().sort((a,b)=>b.n-a.n).slice(0,10).map(r=>({label:r.name,value:r.n}))),REAL)}${jmCard(jt('Most days lost','Больше всего потерянных дней'),jmBars(rs.slice().sort((a,b)=>b.days-a.days).slice(0,10).map(r=>({label:r.name,value:r.days,color:'var(--neg)'}))),REAL)}${jmCard(jt('Days lost by season','Потерянные дни по сезонам'),jmBars(bySeason)+`<div class="faint mk-hint">${jt('The latest season is incomplete; older seasons cover fewer of today’s players.','Последний сезон неполный; в старых сезонах меньше нынешних игроков.')}</div>`,DERIVED)}</div><div class="card mk-tcard">${jmTable('mk-types',cols,rs,{sort:'n',page:20})}</div>`}
  return''}
function mkInjuriesView(sub){const s=['now','open','days','types'].includes(sub)?sub:'now';const I=mkInjuries();
  const kp=mkKpis([[jt('Out today','Вне игры сегодня'),String(I.now.length),jt(`return date ahead · ${mkM(sum(I.now,o=>o.x.val))}`,`дата возвращения впереди · ${mkM(sum(I.now,o=>o.x.val))}`)],[jt('Open at the data cut','Не закрыты на момент среза'),String(I.open.length),jt(`no return date · ${mkM(sum(I.open,o=>o.x.val))}`,`без даты возвращения · ${mkM(sum(I.open,o=>o.x.val))}`)],[jt('Injury records','Записей о травмах'),String(I.all.length),''],[jt('Days lost on record','Всего потеряно дней'),sum(I.all,o=>o.days).toLocaleString(),'']]);
  const nav=mkSub('injuries',[['now',jt('Out today','Вне игры сегодня')],['open',jt('Open at data cut','Открытые на срезе')],['days',jt('Most days missed','Больше всего пропущено')],['types',jt('Injury types','Типы травм')]],s);
  let body='';
  const base=[{k:'p',label:jt('Player','Игрок'),get:o=>o.x.n,html:o=>mkPCell(o.x)},{k:'name',label:jt('Injury','Травма'),get:o=>o.name,html:o=>esc(o.name)}];
  const val={k:'val',label:jt('Value','Стоимость'),r:true,get:o=>o.x.val,html:o=>`<b>${mkM(o.x.val)}</b>`};
  if(s==='now'){const left=o=>Math.max(0,Math.round((Date.parse(o.to+'T12:00:00Z')-Date.parse(I.today+'T12:00:00Z'))/DAY));
    body=`<div class="mk-sum">${REAL}<span class="faint">${jt('Return dates as recorded in the snapshot; they may have changed since.','Даты возвращения — как в срезе; с тех пор они могли измениться.')}</span>${mkCsvBtn('injuries')}</div><div class="card mk-tcard">${jmTable('mk-now',[...base,{k:'to',label:jt('Expected back','Вернётся'),r:true,get:o=>o.to,html:o=>esc(mkDate(o.to))},{k:'left',label:jt('Days left','Осталось дней'),r:true,get:left,html:left},val,{k:'from',label:jt('Since','С'),r:true,hide:true,get:o=>o.from,html:o=>esc(mkDate(o.from))},{k:'g',label:jt('Games missed','Пропущено'),r:true,hide:true,get:o=>o.games,html:o=>o.games}],I.now,{sort:'val',page:30,empty:jt('No tracked player has a return date later than today.','Ни у кого из игроков нет даты возвращения позже сегодняшней.')})}</div>`}
  else if(s==='open')body=`<div class="note">${jt(`These injuries had no return date when the data was cut (about ${mkDate(I.cut)}). Whether the player is still out today is unknown.`,`У этих травм не было даты возвращения на момент среза (около ${mkDate(I.cut)}). Выбыл ли игрок сейчас — неизвестно.`)}</div><div class="card mk-tcard">${jmTable('mk-open',[...base,val,{k:'from',label:jt('Since','С'),r:true,get:o=>o.from,html:o=>esc(mkDate(o.from))},{k:'days',label:jt('Days at cut','Дней на срезе'),r:true,get:o=>o.days,html:o=>o.days},{k:'g',label:jt('Games missed','Пропущено'),r:true,hide:true,get:o=>o.games,html:o=>o.games}],I.open,{sort:'val',page:30})}</div>`;
  else body=`<div class="card pad mk-filters">${mkSel('inj.season',MK_UI.inj.season,[['all',jt('All seasons','Все сезоны')],...mkInjSeasons().map(x=>[x,x])],jt('Season','Сезон'))}${mkCsvBtn(s)}</div><div id="mk-inj" data-sub="${s}">${mkInjBody(s)}</div>`;
  return kp+nav+body}

/* =================== contracts =================== */
function mkContractRows(){const f=MK_UI.ct;return mkPlayers().filter(x=>(f.year==='none'?x.ct==null:x.ct===+f.year)&&(f.lg==='all'||x.lg===f.lg))}
function mkContractsBody(){const f=MK_UI.ct,rs=mkContractRows(),y=+f.year;const now=new Date().getFullYear();
  const info=f.year==='none'?jt('No contract year recorded.','Год окончания контракта не указан.'):y<=now?jt(`A ${f.year} expiry date has already passed. The snapshot predates it, so whether the player renewed or moved is unknown here.`,`Дата окончания в ${f.year} уже прошла. Срез сделан раньше, поэтому здесь неизвестно, продлил игрок контракт или ушёл.`):y===now+1?jt(`Contracts ending in ${f.year}, usually on 30 June. Under FIFA rules a player may normally sign with another club during the last six months; national rules can differ.`,`Контракты до ${f.year} года, обычно до 30 июня. По правилам ФИФА за последние шесть месяцев игрок, как правило, может подписать контракт с другим клубом; национальные правила могут отличаться.`):jt('Only the expiry year is recorded; extensions after the snapshot are not reflected.','Известен только год окончания; продления после среза не отражены.');
  const cols=[{k:'p',label:jt('Player','Игрок'),get:x=>x.n,html:x=>mkPCell(x)},{k:'val',label:jt('Value','Стоимость'),r:true,get:x=>x.val,html:x=>`<b>${mkM(x.val)}</b>`},{k:'age',label:jt('Age','Возраст'),r:true,get:x=>x.p.age,html:x=>x.p.age},{k:'pos',label:jt('Pos','Поз.'),get:x=>x.p.pos,html:x=>esc(x.p.pos)},{k:'d',label:jt('12m','12 мес.'),r:true,get:x=>x.delta==null?-1e9:x.delta,html:x=>`<span class="${mkCls(x.delta)}">${mkS(x.delta)}</span>`},{k:'a',label:'★ ⇄',html:mkBtns},{k:'lg',label:jt('League','Лига'),hide:true,get:x=>mkLgName(x.lg),html:x=>esc(mkLgName(x.lg))},{k:'nat',label:jt('Nation','Страна'),hide:true,get:x=>x.p.nat,html:x=>mkNat(x.p.nat)}];
  const clubs=[...mkGroupBy(rs,x=>x.club)].map(([c,l])=>({label:c,value:Math.round(sum(l,x=>x.val)),sub:String(l.length),href:mkClubHref(c)})).sort((a,b)=>b.value-a.value).slice(0,10);
  const years=[...mkGroupBy(mkPlayers().filter(x=>x.ct&&(f.lg==='all'||x.lg===f.lg)),x=>x.ct)].sort((a,b)=>a[0]-b[0]);
  return `<div class="note">${esc(info)}</div>${mkKpis([[jt('Players','Игроков'),String(rs.length),''],[jt('Value at stake','Стоимость под риском'),mkM(sum(rs,x=>x.val)),''],[jt('Average age','Средний возраст'),rs.length?avg(rs,x=>x.p.age).toFixed(1):'–',''],[jt('Aged 23 or under','Не старше 23'),String(rs.filter(x=>x.p.age<=23).length),'']])}
    <div class="mk-sum">${REAL}${mkCsvBtn('contracts')}</div><div class="card mk-tcard">${jmTable('mk-ct',cols,rs,{sort:'val',rank:true,page:25})}</div>
    <div class="jm-grid2">${jmCard(jt('Clubs with most value expiring, €m','Клубы с наибольшей истекающей стоимостью, €m'),jmBars(clubs,{fmt:mkM}),DERIVED)}${jmCard(jt('Value by expiry year, €m','Стоимость по году окончания, €m'),jmBars(years.map(([yy,l])=>({label:String(yy),value:Math.round(sum(l,x=>x.val)),sub:String(l.length),color:yy===y?'var(--neg)':''})),{fmt:mkM}),DERIVED)}</div>`}
function mkContractsView(){const f=MK_UI.ct;const cts=uniq(mkPlayers().map(x=>x.ct).filter(Boolean)).sort();
  return `<div class="card pad mk-filters">${mkSel('ct.year',f.year,[...cts.map(y=>[y,y]),['none',jt('Not recorded','Не указан')]],jt('Expiry year','Год окончания'))}${mkSel('ct.lg',f.lg,mkLgOpts(),jt('League','Лига'))}</div><div id="mk-ct">${mkContractsBody()}</div>`}

/* =================== player picker (compare, watchlist) =================== */
function mkPickResults(kind){const q=fold(MK_UI[kind].q.trim());if(q.length<2)return'';const l=mkPlayers().filter(x=>x.s.includes(q)).slice(0,8);
  return l.length?`<div class="mk-pick">${l.map(x=>`<button data-mk="pick" data-kind="${kind}" data-id="${x.id}">${playerAvatar(x.p,24)}<span><b>${esc(x.n)}</b><em>${esc(x.club)} · ${esc(x.p.pos)} · ${mkM(x.val)}</em></span><i>+</i></button>`).join('')}</div>`:`<div class="faint mk-hint">${jt('No player found in the tracked dataset.','Игрок не найден в отслеживаемом наборе.')}</div>`}
const mkPicker=(kind,label)=>`<div class="card pad mk-filters mk-picker">${mkInp(kind+'.q',MK_UI[kind].q,label,jt('Type a name (2+ letters)','Введите имя (от 2 букв)'),{wide:true})}<div id="mk-pick-${kind}" class="mk-pickbox">${mkPickResults(kind)}</div></div>`;

/* =================== compare =================== */
/* the newest season with a reasonable sample (the latest one in the data may be only a few games old) */
const mkMainSeason=p=>pseasons(p).find(g=>/^\d\d\/\d\d$/.test(g.s)&&g.apps>=10)||plLatest(p);
function mkCmpSeason(list){const seasons=uniq(list.flatMap(x=>pseasons(x.p).map(s=>s.s))).sort((a,b)=>skey(b)-skey(a));const yy=seasons.filter(s=>/^\d\d\/\d\d$/.test(s));
  const apps=s=>sum(list,x=>(pseasons(x.p).find(g=>g.s===s)||{apps:0}).apps);const def=yy.find(s=>apps(s)>=10*list.length)||yy[0]||seasons[0]||'';
  return{seasons,season:seasons.includes(MK_UI.cmp.season)?MK_UI.cmp.season:def}}
function mkRadar(list){const size=300,cx=150,cy=152,R=100,codes=['ATT','CRE','DEF','TAC','TEC'];const data=list.map(x=>playerAttrs(x.p));
  const pt=(i,v)=>{const a=-Math.PI/2+i*2*Math.PI/5;return[(cx+Math.cos(a)*R*v).toFixed(1),(cy+Math.sin(a)*R*v).toFixed(1)]};
  const grid=[.25,.5,.75,1].map(k=>`<polygon points="${codes.map((_,i)=>pt(i,k).join(',')).join(' ')}" fill="none" style="stroke:var(--line);stroke-width:1"/>`).join('');
  const labs=codes.map((c,i)=>{const p=pt(i,1.2);return`<text x="${p[0]}" y="${+p[1]+4}" text-anchor="middle" class="jm-ax">${c}</text>`}).join('');
  const polys=data.map((ax,n)=>`<polygon points="${ax.map((a,i)=>pt(i,a[2]/100).join(',')).join(' ')}" style="fill:${JM_COLORS[n]};fill-opacity:.1;stroke:${JM_COLORS[n]};stroke-width:2"><title>${esc(list[n].n+': '+ax.map(a=>a[0]+' '+a[2]).join(', '))}</title></polygon>`).join('');
  return `<div class="jm-chart mk-radar"><svg viewBox="0 0 ${size} ${size}" role="img" aria-label="${esc(jt('Skill radar','Радар навыков'))}">${grid}${polys}${labs}</svg></div>`}
function mkCmpMetrics(list,season){const g=x=>pseasons(x.p).find(s=>s.s===season)||null;const st=(x,k)=>{const s=g(x);return s?s[k]:null};
  const career=(x,k)=>sum(pseasons(x.p),s=>s[k]);const injS=x=>(x.p.d.inj||[]);const lastFee=x=>(x.p.d.tr||[]).find(r=>r[4]>0);
  const R=(label,get,fmt,best)=>({label,get,fmt:fmt||(v=>v==null?'–':String(v)),best});
  return[[jt('Profile','Профиль'),[R(jt('Club','Клуб'),x=>x.club),R(jt('League','Лига'),x=>mkLgName(x.lg)),R(jt('Position','Позиция'),x=>mkPos(x.p.pos)),R(jt('Age','Возраст'),x=>x.p.age,null,-1),R(jt('Height, cm','Рост, см'),x=>x.p.h||null),R(jt('Foot','Нога'),x=>mkFoot(x.p.foot)),R(jt('Nationality','Гражданство'),x=>x.p.nat),R(jt('Contract to','Контракт до'),x=>x.ct)]],
    [jt('Market value','Стоимость'),[R(jt('Current (snapshot)','Текущая (срез)'),x=>x.val,mkM,1),R(jt('12-month change','Изменение за 12 мес.'),x=>x.delta,mkS,1),R(jt('Career peak','Пик карьеры'),x=>x.peak,mkM,1),R(jt('Last paid fee','Последняя сумма перехода'),x=>{const r=lastFee(x);return r?r[4]:null},v=>v==null?'–':mkE(v))]],
    [jt('Season','Сезон')+' '+(season?fmtSeason(season):''),[R(jt('Appearances','Матчи'),x=>st(x,'apps'),null,1),R(jt('Goals','Голы'),x=>st(x,'g'),null,1),R(jt('Assists','Передачи'),x=>st(x,'a'),null,1),R(jt('Goals + assists per game','Гол+пас за матч'),x=>{const s=g(x);return s&&s.apps?Math.round((s.g+s.a)/s.apps*100)/100:null},null,1),R(jt('Clean sheets (keepers)','Сухие матчи (вратари)'),x=>isGK(x.p)?st(x,'cs'):null,null,1),R(jt('Yellow cards','Жёлтые'),x=>st(x,'yc'),null,-1),R(jt('Red cards','Красные'),x=>st(x,'rc'),null,-1)]],
    [jt('Career totals in the data','Итого за карьеру в данных'),[R(jt('Appearances','Матчи'),x=>career(x,'apps'),null,1),R(jt('Goals','Голы'),x=>career(x,'g'),null,1),R(jt('Assists','Передачи'),x=>career(x,'a'),null,1),R(jt('International caps','Матчи за сборную'),x=>x.p.d.nat?x.p.d.nat[0]:null,null,1),R(jt('International goals','Голы за сборную'),x=>x.p.d.nat?x.p.d.nat[1]:null,null,1)]],
    [jt('Availability','Доступность'),[R(jt('Injuries on record','Травм в данных'),x=>injS(x).length,null,-1),R(jt('Days missed','Пропущено дней'),x=>sum(injS(x),r=>r[4]||0),null,-1),R(jt('Games missed','Пропущено матчей'),x=>sum(injS(x),r=>r[5]||0),null,-1)]]]}
function mkCmpTable(list,season){return `<div class="tblw"><table class="ptbl mk-cmp"><thead><tr><th></th>${list.map((x,i)=>`<th><i class="mk-key" style="background:${JM_COLORS[i]}"></i>${esc(x.n)}</th>`).join('')}</tr></thead><tbody>${mkCmpMetrics(list,season).map(([head,rows])=>`<tr class="mk-cmp-h"><th colspan="${list.length+1}">${esc(head)}</th></tr>${rows.map(r=>{const vs=list.map(r.get);const nums=vs.filter(v=>typeof v==='number');const top=r.best&&nums.length>1?(r.best>0?Math.max(...nums):Math.min(...nums)):null;const mixed=nums.some(v=>v!==nums[0]);return `<tr><td class="faint">${esc(r.label)}</td>${vs.map(v=>`<td class="${top!=null&&mixed&&v===top?'pos mk-best':''}">${esc(r.fmt(v==null?null:v)||'–')}</td>`).join('')}</tr>`}).join('')}`).join('')}</tbody></table></div>`}
function mkCompareView(idsStr){const st=mkCmpState();
  if(idsStr){const ids=uniq(idsStr.split(',').map(Number)).filter(id=>mkP(id)).slice(0,4);if(ids.length&&ids.join()!==st.ids.join()){st.ids=ids;jmSave('mkcmp')}}
  const list=st.ids.map(mkP).filter(Boolean).slice(0,4);
  const heads=list.length?`<div class="mk-cmp-heads">${list.map((x,i)=>`<div class="card pad" style="border-top:3px solid ${JM_COLORS[i]}">${playerAvatar(x.p,52)}<a class="tl" href="${lk('player',x.id)}"><b>${esc(x.n)}</b></a><span class="faint">${esc(x.club)} · ${esc(x.p.pos)}</span><span class="mono mk-big">${mkM(x.val)}</span><button class="btn sm" data-mk="cmprm" data-id="${x.id}">${jt('Remove','Убрать')}</button></div>`).join('')}</div>`:'';
  const pick=list.length<4?mkPicker('cmp',jt('Add a player (up to 4)','Добавить игрока (до 4)')):'';
  if(list.length<2){const sugg=mkPlayers().filter(x=>!st.ids.includes(x.id)&&(!list.length||x.grp===list[0].grp)).slice().sort((a,b)=>b.val-a.val).slice(0,6);
    return heads+pick+jmEmpty(jt('Choose at least two players to compare.','Выберите хотя бы двух игроков.'))+jmCard(list.length?jt('Suggestions in the same role','Похожее амплуа'):jt('Popular picks','Частый выбор'),`<div class="chips">${sugg.map(x=>`<button class="chip" data-mk="pick" data-kind="cmp" data-id="${x.id}">+ ${esc(x.n)} · ${mkM(x.val)}</button>`).join('')}</div>`)}
  const{seasons,season}=mkCmpSeason(list);
  return heads+pick+`<div class="jm-grid2">${jmCard(jt('Market value history','История стоимости'),mkValueLines(list),REAL)}${jmCard(jt('Skill radar','Радар навыков'),mkRadar(list)+`<div class="jm-legend">${list.map((x,i)=>`<span><i style="background:${JM_COLORS[i]}"></i>${esc(x.n)}</span>`).join('')}</div><div class="faint mk-hint">${jt('Heuristic scores from season stats and value, with a small fixed jitter. Not measured attributes.','Эвристика по статистике сезона и стоимости с небольшим фиксированным разбросом. Это не измеренные характеристики.')}</div>`,DERIVED)}</div>
    <div class="card pad mk-filters">${mkSel('cmp.season',season,seasons.map(s=>[s,fmtSeason(s)]),jt('Season for stats','Сезон для статистики'))}${mkCsvBtn('compare')}</div>
    <div class="card mk-tcard">${mkCmpTable(list,season)}</div><div class="faint mk-hint">${jt('Minutes, xG, shots and passes are not in the dataset.','Минуты, xG, удары и передачи в наборе отсутствуют.')}</div>`}
function mkCmpGo(){const st=mkCmpState();jmSave('mkcmp');const h=lk('market','compare',st.ids.join(','));if(!st.ids.length){location.hash=lk('market','compare');render();return}if(location.hash===h)render();else location.hash=h}

/* =================== watchlist / portfolio =================== */
const mkWatchList=()=>SD.watch.map(mkP).filter(Boolean);
function mkToggleWatch(id){id=+id;const i=SD.watch.indexOf(id);if(i>=0)SD.watch.splice(i,1);else SD.watch.push(id);persist();toast(i>=0?jt('Removed from watchlist','Удалено из списка наблюдения'):jt('Added to watchlist','Добавлено в список наблюдения'));if(i<0)mkNotifyWatched();return i<0}
function mkWatchView(){const l=mkWatchList();const pick=mkPicker('wl',jt('Add a player','Добавить игрока'));
  if(!l.length)return pick+jmEmpty(jt('Your watchlist is empty. Search above or press ☆ in any market table.','Список пуст. Найдите игрока выше или нажмите ☆ в любой таблице.'))+jmCard(jt('Start with the biggest risers','Начните с лидеров роста'),`<div class="chips">${mkPlayers().filter(x=>x.delta>0).slice().sort((a,b)=>b.delta-a.delta).slice(0,6).map(x=>`<button class="chip" data-mk="watch" data-id="${x.id}">+ ${esc(x.n)} · ${mkS(x.delta)}</button>`).join('')}</div>`);
  const total=sum(l,x=>x.val),known=l.filter(x=>x.delta!=null),d=sum(known,x=>x.delta),prev=sum(known,x=>x.val-x.delta),peak=sum(l,x=>x.peak);
  const I=mkInjuries();const out=new Map(I.now.map(o=>[o.x.id,o])),open=new Map(I.open.map(o=>[o.x.id,o]));
  const status=x=>{const a=out.get(x.id),b=open.get(x.id);return a?`<span class="bdg bad">${jt('Out until','Вне игры до')} ${esc(mkDate(a.to))}</span>`:b?`<span class="bdg mid" title="${esc(b.name)}">${jt('Open injury at data cut','Травма на момент среза')}</span>`:'<span class="faint">–</span>'};
  const cols=[{k:'p',label:jt('Player','Игрок'),get:x=>x.n,html:x=>mkPCell(x)},{k:'val',label:jt('Value','Стоимость'),r:true,get:x=>x.val,html:x=>`<b>${mkM(x.val)}</b>`},{k:'d',label:jt('12m change','За 12 мес.'),r:true,get:x=>x.delta==null?-1e9:x.delta,html:x=>`<span class="${mkCls(x.delta)}">${mkS(x.delta)} · ${mkPct(x.ch)}</span>`},
    {k:'pk',label:jt('From peak','От пика'),r:true,get:x=>x.peak?x.val/x.peak-1:0,html:x=>x.val<x.peak?`<span class="neg">${mkPct(x.val/x.peak-1)}</span>`:`<span class="pos">${jt('at peak','на пике')}</span>`},
    {k:'st',label:jt('Status','Статус'),html:status},{k:'ct',label:jt('Contract','Контракт'),r:true,hide:true,get:x=>x.ct||9999,html:x=>x.ct||'–'},{k:'a',label:'★ ⇄',html:mkBtns}];
  const share=key=>[...mkGroupBy(l,key)].map(([k,v])=>({label:k,value:Math.round(sum(v,x=>x.val)*10)/10})).sort((a,b)=>b.value-a.value);
  return mkKpis([[jt('Portfolio value','Стоимость портфеля'),mkM(total),jt(`${l.length} players`,`игроков: ${l.length}`)],[jt('12-month change','Изменение за 12 мес.'),mkS(d),prev>0?mkPct(d/prev):''],[jt('Sum of peaks','Сумма пиков'),mkM(peak),peak?jt(`now ${Math.round(total/peak*100)}% of it`,`сейчас ${Math.round(total/peak*100)}% от неё`):''],[jt('Out today','Вне игры сегодня'),String(l.filter(x=>out.has(x.id)).length),jt(`open at data cut: ${l.filter(x=>open.has(x.id)).length}`,`открытых на срезе: ${l.filter(x=>open.has(x.id)).length}`)]])
    +pick+`<div class="mk-sum">${REAL}${mkCsvBtn('watch')}${l.length>1?`<button class="btn sm" data-mk="cmpwatch">⇄ ${jt('Compare top 4','Сравнить топ-4')}</button>`:''}</div><div class="card mk-tcard">${jmTable('mk-watch',cols,l,{sort:'val',page:30})}</div>
    <div class="jm-grid2">${jmCard(jt('Portfolio value over time','Стоимость портфеля во времени'),jmLine([{name:jt('Portfolio','Портфель'),points:mkSumSeries(l)}],{yMin:0,fmtX:mkXf,fmtY:v=>'€'+Math.round(v)+'m'})+`<div class="faint mk-hint">${jt('A player counts from his first valuation, so early points include fewer players.','Игрок учитывается с первой оценки, поэтому в начале графика игроков меньше.')}</div>`,DERIVED)}
      ${jmCard(jt('Value histories','Истории стоимости'),mkValueLines(l.slice().sort((a,b)=>b.val-a.val).slice(0,6)),jt('top 6','топ-6'))}
      ${jmCard(jt('By league, €m','По лигам, €m'),jmDonut(share(x=>mkLgName(x.lg)),{center:mkM(total)}),DERIVED)}${jmCard(jt('By position group, €m','По амплуа, €m'),jmDonut(share(x=>mkL(MK_GRP[x.grp])),{center:mkM(total)}),DERIVED)}</div>
    <div class="faint mk-hint">${jt('The watchlist is shared with the rest of the site and stored in this browser. Values are a snapshot, so they do not move day to day.','Список общий для всего сайта и хранится в этом браузере. Оценки — срез, ежедневно они не меняются.')}</div>`}

/* =================== best XI =================== */
/* maximum total value: players in descending value, each placed by an augmenting path (players already chosen may change slot) */
function mkBestXI(pool,formation,fit){const slots=FORM[formation]||FORM['4-3-3'];const table=fit==='versatile'?PREF:MK_STRICT;const owner=slots.map(()=>null);
  const place=(x,seen)=>{const open=slots.map((s,i)=>i).filter(i=>!seen.has(i)&&(table[slots[i][0]]||[slots[i][0]]).includes(x.p.pos));
    open.sort((a,b)=>(slots[a][0]===x.p.pos?0:1)-(slots[b][0]===x.p.pos?0:1));
    for(const i of open)if(!owner[i]){owner[i]=x;return true}
    for(const i of open){if(seen.has(i))continue;seen.add(i);if(place(owner[i],seen)){owner[i]=x;return true}}return false};
  let n=0;for(const x of pool.slice().sort((a,b)=>b.val-a.val)){if(n===slots.length)break;if(place(x,new Set()))n++}
  return slots.map(([role,px,py],i)=>({role,x:px,y:py,pl:owner[i]}))}
function mkXiPool(){const f=MK_UI.xi,am=mkNum(f.amax),vm=mkNum(f.vmax);return mkPlayers().filter(x=>(f.lg==='all'||x.lg===f.lg)&&(f.nat==='all'||x.p.nat===f.nat)&&(f.club==='all'||x.club===f.club)&&(am==null||x.p.age<=am)&&(vm==null||x.val<=vm))}
function mkPitch(xi){const stripes=Array.from({length:8},(_,i)=>`<rect x="0" y="${i*55}" width="340" height="55" class="mk-grass${i%2?' alt':''}"/>`).join('');
  const dots=xi.map(s=>{const x=20+s.x*3,y=12+s.y*4.1;if(!s.pl)return`<g><circle cx="${x}" cy="${y}" r="16" class="mk-slot"/><text x="${x}" y="${y+4}" class="mk-pt">${s.role}</text></g>`;
    const[c1,c2]=tcol(s.pl.club),tx=lum(c1)>.62?'#111':'#fff';
    return`<a href="${lk('player',s.pl.id)}"><g><title>${esc(`${s.pl.n}, ${s.pl.club}, ${mkM(s.pl.val)}`)}</title><circle cx="${x}" cy="${y}" r="16" fill="${c1}" stroke="${lum(c1)>.85?'#999':c2}" stroke-width="2.4"/><text x="${x}" y="${y+4}" text-anchor="middle" font-size="10" font-weight="700" fill="${tx}">${s.role}</text><text x="${x}" y="${y+29}" class="mk-pn">${esc(cut(lastNames(s.pl.n),13))}</text><text x="${x}" y="${y+40}" class="mk-pv">${esc(mkM(s.pl.val))}</text></g></a>`}).join('');
  return `<svg class="mk-pitch" viewBox="0 0 340 440" role="img" aria-label="${esc(jt('Best XI on a pitch','Лучший состав на поле'))}">${stripes}<g class="mk-lines"><rect x="8" y="8" width="324" height="424"/><line x1="8" y1="220" x2="332" y2="220"/><circle cx="170" cy="220" r="38"/><rect x="90" y="8" width="160" height="62"/><rect x="90" y="370" width="160" height="62"/></g>${dots}</svg>`}
function mkXiBody(){const f=MK_UI.xi,pool=mkXiPool(),xi=mkBestXI(pool,f.form,f.fit);const chosen=xi.filter(s=>s.pl).map(s=>s.pl);
  const used=new Set(chosen.map(x=>x.id));const bench=pool.filter(x=>!used.has(x.id)).sort((a,b)=>b.val-a.val).slice(0,7);
  return mkKpis([[jt('XI value','Стоимость состава'),mkM(sum(chosen,x=>x.val)),jt(`${chosen.length} of 11 slots filled`,`заполнено ${chosen.length} из 11`)],[jt('Average age','Средний возраст'),chosen.length?avg(chosen,x=>x.p.age).toFixed(1):'–',''],[jt('Pool','Кандидатов'),String(pool.length),''],[jt('Clubs involved','Клубов'),String(uniq(chosen.map(x=>x.club)).length),'']])
    +(chosen.length<11?`<div class="note">${jt('Not enough tracked players for every position with these filters. Try “versatile” fitting or widen the filters.','С такими фильтрами не хватает игроков на все позиции. Включите «универсалов» или расширьте фильтры.')}</div>`:'')
    +`<div class="mk-xi"><div class="card pad">${mkPitch(xi)}</div><div>${jmCard(jt('Line-up','Состав'),mkRowList(xi.map(s=>s.pl?mkRow(s.pl,`<b class="mono">${mkM(s.pl.val)}</b><em>${s.role}</em>`):`<div class="mk-row"><span class="faint">${s.role}</span><span class="faint">${jt('empty','пусто')}</span></div>`)),DERIVED)}${jmCard(jt('Next in line','Следующие по стоимости'),mkRowList(bench.map(x=>mkRow(x,`<b class="mono">${mkM(x.val)}</b><em>${esc(x.p.pos)}</em>`))))}</div></div>`}
function mkXiView(){const f=MK_UI.xi;const clubs=uniq(RP.map(p=>p.tk)).sort((a,b)=>a.localeCompare(b));
  return `<div class="card pad mk-filters">${mkSel('xi.lg',f.lg,mkLgOpts(),jt('League','Лига'))}${mkSel('xi.nat',f.nat,mkNatOpts(),jt('Nationality','Гражданство'))}${mkSel('xi.club',f.club,[['all',jt('All clubs','Все клубы')],...clubs.map(c=>[c,c])],jt('Club','Клуб'))}
    ${mkSel('xi.form',f.form,Object.keys(FORM).map(k=>[k,k]),jt('Formation','Схема'))}${mkSel('xi.fit',f.fit,[['strict',jt('Natural positions','Только свои позиции')],['versatile',jt('Allow versatile','Разрешить универсалов')]],jt('Fitting','Расстановка'))}
    ${mkInp('xi.amax',f.amax,jt('Max age','Возраст до'),'',{num:true})}${mkInp('xi.vmax',f.vmax,jt('Max value, €m','Цена до, €m'),'',{num:true})}</div><div id="mk-xi">${mkXiBody()}</div>`}

/* =================== guess the value =================== */
const mkGameState=()=>jmState('mkgame',{played:0,pts:0,streak:0,best:0});
function mkGamePool(){const g=MK_UI.game.pool,all=mkPlayers();return g==='top'?all.slice().sort((a,b)=>b.val-a.val).slice(0,100):g==='all'?all:all.filter(x=>x.lg===g)}
function mkGameNext(){const p=mkGamePool();const prev=MK_UI.game.id;let x=p[Math.floor(Math.random()*p.length)];if(p.length>1)while(x.id===prev)x=p[Math.floor(Math.random()*p.length)];Object.assign(MK_UI.game,{id:x?x.id:0,guess:'',res:null})}
/* 100 points for an exact guess, falling to 0 when off by a factor of 2.5 either way */
const mkScore=(guess,real)=>Math.max(0,Math.round(100*(1-Math.abs(Math.log(guess/real))/Math.log(2.5))));
function mkGameSubmit(){const g=MK_UI.game,x=mkP(g.id),v=mkNum(g.guess);if(!x||g.res)return;if(v==null||v<=0){toast(jt('Enter a value in € millions','Введите сумму в миллионах евро'));return}
  const pts=mkScore(v,x.val),s=mkGameState();s.played++;s.pts+=pts;s.streak=Math.abs(v/x.val-1)<=.2?s.streak+1:0;s.best=Math.max(s.best,s.streak);jmSave('mkgame');g.res={v,pts};render()}
function mkGameView(){const g=MK_UI.game,s=mkGameState();if(!g.id||!mkP(g.id))mkGameNext();const x=mkP(g.id);if(!x)return jmEmpty(jt('No players in this pool.','В этом наборе нет игроков.'));
  const L=mkMainSeason(x.p),gk=isGK(x.p);const fact=(l,v)=>`<div><dt>${esc(l)}</dt><dd>${esc(v)}</dd></div>`;
  const res=g.res?`<div class="mk-result"><div class="mk-big mono">${g.res.pts} ${jt('points','очков')}</div><p>${jt('Your guess','Ваш ответ')}: <b class="mono">${mkM(g.res.v)}</b> · ${jt('snapshot value','оценка в срезе')} (${esc(mkMonth(x.p.asOf))}): <b class="mono">${mkM(x.val)}</b> · <span class="${Math.abs(g.res.v/x.val-1)<=.2?'pos':'neg'}">${mkPct(g.res.v/x.val-1)}</span></p>${mkValueLines([x],200)}<div class="btns"><button class="btn pri" data-mk="gnext">${jt('Next player','Следующий игрок')}</button><a class="btn" href="${lk('player',x.id)}">${jt('Player profile','Профиль игрока')}</a></div></div>`
    :`<div class="mk-guess"><label class="mk-f"><span>${jt('Your estimate, € million','Ваша оценка, млн €')}</span><input type="number" inputmode="decimal" min="0.1" step="any" data-mkf="game.guess" value="${esc(g.guess)}"></label><button class="btn pri" data-mk="gsend">${jt('Check','Проверить')}</button><button class="btn" data-mk="gnext">${jt('Skip','Пропустить')}</button></div>`;
  return mkKpis([[jt('Rounds','Раундов'),String(s.played),''],[jt('Average score','Средний балл'),s.played?String(Math.round(s.pts/s.played)):'–',jt('out of 100','из 100')],[jt('Streak','Серия'),String(s.streak),jt('within 20%','с точностью до 20%')],[jt('Best streak','Лучшая серия'),String(s.best),'']])
    +`<div class="card pad mk-filters">${mkSel('game.pool',g.pool,[['all',jt('All tracked players','Все игроки набора')],['top',jt('Top 100 only','Только топ-100')],...MK_TOP.map(k=>[k,mkLgName(k)])],jt('Player pool','Набор игроков'))}<button class="btn sm" data-mk="gzero">${jt('Reset score','Сбросить счёт')}</button></div>
    <div class="card pad mk-game"><div class="mk-hero">${playerAvatar(x.p,72)}<div><h2>${esc(x.n)}</h2><div class="faint">${crest(x.club,16)} ${esc(x.club)} · ${esc(mkLgName(x.lg))}</div></div></div>
      <dl class="mk-facts">${fact(jt('Position','Позиция'),mkPos(x.p.pos))}${fact(jt('Age','Возраст'),x.p.age)}${fact(jt('Nationality','Гражданство'),x.p.nat)}${fact(jt('Contract to','Контракт до'),x.ct||'–')}${L?fact(jt('Season','Сезон')+' '+fmtSeason(L.s),gk?jt(`${L.apps} apps · ${L.cs} clean sheets`,`матчи ${L.apps} · сухие ${L.cs}`):jt(`${L.apps} apps · ${L.g} G · ${L.a} A`,`матчи ${L.apps} · голы ${L.g} · пасы ${L.a}`)):''}${x.p.d.nat?fact(jt('Caps','За сборную'),x.p.d.nat[0]):''}</dl>${res}</div>`}

/* =================== live ESPN transaction wire =================== */
function mkWireBody(d,sport,lg){if(dhBad(d))return dhErr(d);const list=(d.transactions||[]).map(t=>({t,k:txKind(t.description)[0]}));
  const KN={Trade:jt('Trade','Обмен'),Signing:jt('Signing','Подписание'),Staff:jt('Staff','Штаб'),Release:jt('Release','Отчисление'),'Injury list':jt('Injury list','Список травм'),'Roster move':jt('Roster move','Изменение состава'),Move:jt('Other move','Прочее')};
  const kinds=uniq(list.map(r=>r.k));const cur=kinds.includes(MK_UI.wire.kind)?MK_UI.wire.kind:'all';const rs=list.filter(r=>cur==='all'||r.k===cur);
  if(!list.length)return jmEmpty(jt('ESPN returned no recent transactions for this league.','ESPN не вернул свежих транзакций по этой лиге.'));
  return `<div class="chips mk-sub"><button class="chip${cur==='all'?' on':''}" data-mk="wkind" data-v="all">${jt('All','Все')} · ${list.length}</button>${kinds.map(k=>`<button class="chip${cur===k?' on':''}" data-mk="wkind" data-v="${esc(k)}">${esc(KN[k]||k)} · ${list.filter(r=>r.k===k).length}</button>`).join('')}</div>
    <div class="card mk-wire">${rs.map(({t,k})=>{const tm=t.team||{};const name=tm.displayName||'';const logo=tm.logos&&tm.logos[0]&&tm.logos[0].href;const date=Date.parse(t.date);
      return`<div class="mk-wrow">${dhLogo(logo,name,28)}<div><div class="mk-wh">${tm.id&&DH_ID.test(tm.id)?`<a class="tl" href="${lk('dteam',sport,lg,tm.id)}">${esc(name)}</a>`:esc(name)}<span class="bdg">${esc(KN[k]||k)}</span><span class="faint mono">${esc(isNaN(date)?'':mkDate(iso(date)))}</span></div><div class="mk-wt">${esc(t.description||'')}</div></div></div>`}).join('')}</div>
    <div class="faint mk-hint">${jt('Latest page of the feed. Descriptions are in English as published; the move type is guessed from the wording.','Последняя страница ленты. Описания — на английском, как опубликованы; тип перехода определён по тексту.')}</div>`}
function mkWireView(sub){const cur=MK_WIRE.find(w=>w[0]===sub)||MK_WIRE[0];const[lg,sport]=cur;
  return mkSub('wire',MK_WIRE.map(w=>[w[0],w[2]]),lg)+`<div class="mk-sum">${dhTag('espn')}<span class="faint">${jt('Signings, trades and roster moves. ESPN publishes no such feed for football, tennis or volleyball here.','Подписания, обмены и изменения составов. Для футбола, тенниса и волейбола ESPN такой ленты не даёт.')}</span></div>`
    +dhAsync([['transactions',{sport,league:lg}]],d=>mkWireBody(d,sport,lg))}

/* =================== CSV export (only on an explicit click) =================== */
function mkCsvData(k){
  const P=['id','player','club','league','position','age','nationality','foot','value_eur_m','change_12m_eur_m','peak_eur_m','contract_year','valued_on'];
  const pr=x=>[x.id,x.n,x.club,mkLgName(x.lg),x.p.pos,x.p.age,x.p.nat,x.p.foot,x.val,x.delta==null?'':Math.round(x.delta*100)/100,x.peak,x.ct||'',x.p.asOf];
  if(k==='players')return[P,mkFiltered().sort((a,b)=>b.val-a.val).map(pr)];
  if(k==='contracts')return[P,mkContractRows().sort((a,b)=>b.val-a.val).map(pr)];
  if(k==='watch')return[P,mkWatchList().map(pr)];
  if(k==='transfers')return[['date','season','player','from','to','type','fee_eur','market_value_eur'],mkTrFiltered().map(t=>[t.d,mkSeasonLabel(t.season),t.p.n,t.from,t.to,t.kind,t.fee,t.mv])];
  if(k==='balance')return[['club','arrivals','spent_eur','departures','received_eur','net_eur'],mkClubFlow(MK_UI.tc.season).filter(o=>o.spent||o.earned).filter(o=>!MK_UI.tc.q.trim()||fold(o.c).includes(fold(MK_UI.tc.q.trim()))).sort((a,b)=>b.spent-a.spent).map(o=>[o.c,o.in,o.spent,o.out,o.earned,o.net])];
  if(k==='clubs')return[['club','league','players','value_eur_m','average_eur_m','average_age','foreign_share','expiring_2027','injured_today','net_2025_26_eur'],mkClubStats().filter(c=>(MK_UI.cl.lg==='all'||c.lg===MK_UI.cl.lg)&&(!MK_UI.cl.q.trim()||fold(c.c).includes(fold(MK_UI.cl.q.trim())))).sort((a,b)=>b.val-a.val).map(c=>[c.c,mkLgName(c.lg),c.n,Math.round(c.val*10)/10,Math.round(c.avg*10)/10,Math.round(c.age*10)/10,c.foreign==null?'':Math.round(c.foreign*100)/100,c.exp,c.inj,c.net])];
  if(k==='injuries')return[['player','club','injury','since','expected_back','days','games_missed','value_eur_m'],mkInjuries().now.map(o=>[o.x.n,o.x.club,o.name,o.from,o.to,o.days,o.games,o.x.val])];
  if(k==='days')return[['player','club','season_filter','days_out','games_missed','injuries'],mkDaysRows().sort((a,b)=>b.days-a.days).map(r=>[r.x.n,r.x.club,MK_UI.inj.season,r.days,r.games,r.n])];
  if(k==='types')return[['injury','season_filter','cases','total_days','average_days','games_missed','players'],mkTypeRows().sort((a,b)=>b.n-a.n).map(r=>[r.name,MK_UI.inj.season,r.n,r.days,Math.round(r.avg),r.games,r.players])];
  if(k.startsWith('breakdown-'))return[['group','players','total_eur_m','average_eur_m','median_eur_m','average_age'],mkBreakGroups(k.slice(10)).filter(g=>g.l.length).map(g=>[g.name,g.l.length,Math.round(sum(g.l,x=>x.val)*10)/10,Math.round(avg(g.l,x=>x.val)*10)/10,mkMedian(g.l.map(x=>x.val)),Math.round(avg(g.l,x=>x.p.age)*10)/10])];
  if(k==='compare'){const list=mkCmpState().ids.map(mkP).filter(Boolean);const{season}=mkCmpSeason(list);
    return[['metric',...list.map(x=>x.n)],mkCmpMetrics(list,season).flatMap(([h,rows])=>rows.map(r=>[h+': '+r.label,...list.map(x=>{const v=r.get(x);return v==null?'':v})]))]}
  return null}
/* text cells that a spreadsheet would read as a formula are prefixed with a quote */
const mkCsvCell=v=>{let s=v==null?'':String(v);if(typeof v==='string'&&/^[=+\-@\t\r]/.test(s))s="'"+s;return/[",;\n\r]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s};
const mkCsvText=d=>[d[0],...d[1]].map(r=>r.map(mkCsvCell).join(',')).join('\r\n');
function mkDownload(k){const d=mkCsvData(k);if(!d||!d[1].length){toast(jt('Nothing to export','Нечего экспортировать'));return}
  const url=URL.createObjectURL(new Blob(['﻿'+mkCsvText(d)],{type:'text/csv;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download='jogametrics-'+k+'.csv';document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),4000);
  toast(jt(`Exported ${d[1].length} rows`,`Экспортировано строк: ${d[1].length}`))}

/* =================== notifications for the watchlist =================== */
const _mkSent=new Set();
function mkNotifyWatched(){try{const l=mkWatchList();if(!l.length)return 0;const I=mkInjuries();let n=0;
  const send=o=>{if(_mkSent.has(o.key))return;_mkSent.add(o.key);n++;jmNotify(Object.assign({sport:'soccer'},o))};
  l.forEach(x=>{
    I.now.filter(o=>o.x.id===x.id).forEach(o=>send({key:'mk-inj-'+x.id+'-'+o.from,type:'injury',title:jt(`${x.n} is out injured`,`${x.n}: травма`),body:jt(`${o.name}. Expected back ${mkDate(o.to)} (Transfermarkt record, snapshot).`,`${o.name}. Ожидается возвращение ${mkDate(o.to)} (запись Transfermarkt, срез данных).`),href:lk('player',x.id),ts:Date.parse(o.from+'T12:00:00')}));
    if(x.delta!=null&&Math.abs(x.ch)>=.15&&Math.abs(x.delta)>=5)send({key:'mk-val-'+x.id+'-'+x.p.asOf,type:'value',title:jt(`${x.n}: value ${x.delta>0?'up':'down'} ${mkS(x.delta)}`,`${x.n}: стоимость ${mkS(x.delta)}`),body:jt(`Now ${mkM(x.val)}, ${mkPct(x.ch)} over the 12 months to ${mkMonth(x.p.asOf)} (snapshot).`,`Сейчас ${mkM(x.val)}, ${mkPct(x.ch)} за 12 месяцев до ${mkMonth(x.p.asOf)} (срез данных).`),href:lk('market','watch'),ts:Date.parse(x.p.asOf+'T08:00:00')});
  });return n}catch(e){console.error('[market]',e);return 0}}
/* run once the whole bundle (language, notification centre) is in place */
setTimeout(mkNotifyWatched,2500);

/* =================== router =================== */
function mkView(p){const[sec,sub]=jmParts(p);
  switch(sec){
    case'players':return mkShell('players',mkPlayersView());
    case'transfers':return mkShell('transfers',mkTransfersView(sub));
    case'clubs':return mkShell('clubs',mkClubsView());
    case'club':return mkShell('clubs',`<div class="crumb"><a href="${lk('market','clubs')}">${jt('Clubs','Клубы')}</a> / ${esc(sub||'')}</div>`+mkClubView(sub));
    case'breakdown':return mkShell('breakdown',mkBreakdownView(sub));
    case'injuries':return mkShell('injuries',mkInjuriesView(sub));
    case'contracts':return mkShell('contracts',mkContractsView());
    case'compare':return mkShell('compare',mkCompareView(sub));
    case'watch':return mkShell('watch',mkWatchView());
    case'xi':return mkShell('xi',mkXiView());
    case'game':return mkShell('game',mkGameView());
    case'wire':return mkShell('wire',mkWireView(sub));
    default:return mkShell('overview',mkOverview())}}
jmPage('market',{title:['Market','Рынок'],nav:'main',order:10,icon:'M3 17l6-6 4 4 8-8M15 7h6v6M3 21h18',view:mkView,after:p=>{if(jmParts(p)[0]==='watch')mkNotifyWatched()}});

/* =================== events (delegated, own data-mk / data-mkf attributes) =================== */
const MK_BODY={pf:()=>mkPlayersBody(),tf:()=>mkRecordsBody(),tt:()=>mkTopBody(),tc:()=>mkBalanceBody(),tw:()=>mkFlowBody(),cl:()=>mkClubsBody(),ct:()=>mkContractsBody(),xi:()=>mkXiBody()};
/* refresh only the results area, so the field being typed in keeps its focus */
function mkRefresh(ns){if(ns==='inj'){const el=document.getElementById('mk-inj');if(el)el.innerHTML=mkInjBody(el.dataset.sub);return}
  const el=document.getElementById('mk-'+ns);if(el&&MK_BODY[ns])el.innerHTML=dhSafe(MK_BODY[ns])}
function mkField(el){const[ns,k]=el.dataset.mkf.split('.');if(!MK_UI[ns])return;MK_UI[ns][k]=el.value;
  if(ns==='game'){if(k==='pool'){mkGameNext();render()}return}
  if(ns==='cmp'&&k==='season'){render();return}
  if(ns==='cmp'||ns==='wl'){const box=document.getElementById('mk-pick-'+ns);if(box)box.innerHTML=mkPickResults(ns);return}
  mkRefresh(ns)}
document.addEventListener('input',e=>{const t=e.target;if(t&&t.dataset&&t.dataset.mkf&&t.tagName==='INPUT')mkField(t)});
document.addEventListener('change',e=>{const t=e.target;if(t&&t.dataset&&t.dataset.mkf&&t.tagName==='SELECT')mkField(t)});
document.addEventListener('keydown',e=>{const t=e.target;if(e.key!=='Enter'||!t||!t.dataset||!t.dataset.mkf)return;e.preventDefault();
  if(t.dataset.mkf==='game.guess')mkGameSubmit();else if(t.dataset.mkf==='cmp.q'||t.dataset.mkf==='wl.q'){const b=document.querySelector('#mk-pick-'+t.dataset.mkf.split('.')[0]+' [data-mk="pick"]');if(b)b.click()}});
function mkRedrawTables(){const first=document.querySelector('.mk [id^="jmt-mk-"]');if(!first)return;document.querySelectorAll('.mk [id^="jmt-mk-"]').forEach(el=>jmTableRedraw(el.id.slice(4)))}
document.addEventListener('click',e=>{const b=e.target.closest&&e.target.closest('[data-mk]');if(!b)return;const a=b.dataset.mk,id=+b.dataset.id;e.preventDefault();
  if(a==='watch'){mkToggleWatch(id);const sec=jmParts(parseRoute().p)[0];if(sec==='watch')render();else if(sec==='players'&&MK_UI.pf.st==='watched')mkRefresh('pf');else mkRedrawTables()}
  else if(a==='sel'){const i=MK_UI.sel.indexOf(id);if(i>=0)MK_UI.sel.splice(i,1);else{if(MK_UI.sel.length>=5)MK_UI.sel.shift();MK_UI.sel.push(id)}mkRefresh('pf');if(i<0){const c=document.querySelector('#mk-pf .jm-chart');if(c&&c.scrollIntoView)c.scrollIntoView({block:'nearest'})}}
  else if(a==='cmpsel'){mkCmpState().ids=MK_UI.sel.slice(0,4);mkCmpGo()}
  else if(a==='cmpwatch'){mkCmpState().ids=mkWatchList().sort((x,y)=>y.val-x.val).slice(0,4).map(x=>x.id);mkCmpGo()}
  else if(a==='cmpadd'){const s=mkCmpState(),i=s.ids.indexOf(id);if(i>=0)s.ids.splice(i,1);else{if(s.ids.length>=4){toast(jt('Compare holds up to 4 players','В сравнении не больше 4 игроков'));return}s.ids.push(id)}jmSave('mkcmp');toast(i>=0?jt('Removed from compare','Убран из сравнения'):jt(`In compare: ${s.ids.length}. Open the Compare tab.`,`В сравнении: ${s.ids.length}. Откройте вкладку «Сравнение».`));mkRedrawTables()}
  else if(a==='cmprm'){const s=mkCmpState();s.ids=s.ids.filter(x=>x!==id);mkCmpGo()}
  else if(a==='pick'){const kind=b.dataset.kind;MK_UI[kind].q='';if(kind==='cmp'){const s=mkCmpState();if(!s.ids.includes(id)&&s.ids.length<4)s.ids.push(id);mkCmpGo()}else{if(!mkWatched(id))mkToggleWatch(id);render()}}
  else if(a==='reset'){MK_UI.pf=MK_PF0();MK_UI.sel=[];render()}
  else if(a==='goto'){MK_UI.pf=MK_PF0();MK_UI.pf[b.dataset.f]=b.dataset.v;location.hash=lk('market','players')}
  else if(a==='clubxi'){Object.assign(MK_UI.xi,{lg:'all',nat:'all',club:b.dataset.v,amax:'',vmax:'',fit:'versatile'});location.hash=lk('market','xi')}
  else if(a==='csv')mkDownload(b.dataset.k);
  else if(a==='gsend')mkGameSubmit();
  else if(a==='gnext'){mkGameNext();render()}
  else if(a==='gzero'){Object.assign(mkGameState(),{played:0,pts:0,streak:0,best:0});jmSave('mkgame');render()}
  else if(a==='wkind'){MK_UI.wire.kind=b.dataset.v;render()}});
