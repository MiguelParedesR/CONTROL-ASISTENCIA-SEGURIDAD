"use strict";
(function(g){
const E=g.CCTV,P=g.CCTVPlan,sites=E.sites,codes=["A8","A12","B8","C8","C12"],night=c=>c==="C8"||c==="C12",work=c=>!!E.shifts[c],sum=a=>a.reduce((s,v)=>s+v,0),round=x=>Math.round(x*100)/100;
function solve(ctx,{budgetMs=850,seed=0,maxNodes=100000}={}){
 const base={plannerVersion:"22.0",month:ctx.mes,revision:ctx.revision};
 if(ctx.status!=="SEARCH_REQUIRED")return {...base,status:ctx.status,proof:ctx.proof||[]};
 const started=Date.now(),people=ctx.people,r=ctx.restricciones||{},reg=r.reglas||{},cal=ctx.calendar,dates=E.monthDates(ctx.mes),n=people.length,params={...E.defaults,...ctx.rules?.[ctx.mes]},paramsAt=d=>({...E.defaults,...ctx.rules?.[d.slice(0,7)]}),cut=new Set(E.cutDates(ctx.mes)),sample=ctx.ejemplo||{},fixed=ctx.aprendizaje?.preferenciasFijas||{},cix=Object.fromEntries(codes.map((c,i)=>[c,i]));
 const key=(i,d)=>people[i].id+"|"+d,holiday=d=>!!(ctx.holidays?.[d]||P.calendar(+d.slice(0,4))[d]),hours=(c,d)=>sum(E.rule(c,holiday(d),paramsAt(d)));
 const prevDate=P.add(dates[0],-1),initial=people.map((p,i)=>{let b8=0;for(let j=1;j<=62;j++){let v=ctx.roster?.[key(i,P.add(dates[0],-j))];if(!v||["D","VAC","RENUNCIA","CESE","INHABILITADO"].includes(v.code)||P.descansoCorrelativo({descansoCorrelativo:ctx.descansoCorrelativo},p.id,P.add(dates[0],-j),ctx.roster))break;if(v.code==="B8")b8++}return {code:ctx.roster?.[key(i,prevDate)]?.code||ctx.history?.[p.id]?.previous,site:ctx.roster?.[key(i,prevDate)]?.site||p.home,b8,lastNight:night(ctx.history?.[p.id]?.last||ctx.history?.[p.id]?.prior)}});
 const allowed=(i,d,c,s)=>{const p=people[i],f=r.diaFijo?.[p.id],q=cal[key(i,d)];return q?.domain!=="none"&&!(q?.domain==="day"&&night(c)||q?.domain==="night"&&!night(c))&&!(r.turnosProhibidos?.[p.id]||[]).includes(c)&&!(r.localesProhibidos?.[p.id]||[]).includes(s)&&!(night(c)&&(r.sinNoche||[]).includes(p.id))&&(!f?.dias.includes(P.day(d))||(f.codigo===c&&f.local===s))};
 const slots=sites.flatMap((s,si)=>codes.map((c,ci)=>({site:s,code:c,si,ci})));
 const validPattern=cs=>{const a=new Uint8Array(1440);for(const c of cs){let sh=E.shiftFor(c,params),[h,m]=sh.start.split(":").map(Number);for(let j=0;j<Math.round(sh.hours*60);j++)if(++a[(h*60+m+j)%1440]>1)return false}return a.every(x=>x===1)};
 const schemes=[["A12","C12"],["A8","B8","C8"]].filter(validPattern);
 const daily=dates.map(d=>{
  const available=people.map((p,i)=>i).filter(i=>cal[key(i,d)]?.code==="WORK"),patterns=[];
  const cap=ctx.daily.find(x=>x.fecha===d);
  function rec(si,a,gap){if(si===4){if(a.length===available.length)patterns.push({slots:a,gap});return}for(const cs of schemes)rec(si+1,a.concat(cs.map(c=>slots[si*5+cix[c]])),gap);if(si===3)for(const cs of [["A12"],["A8","B8"]])rec(si+1,a.concat(cs.map(c=>slots[si*5+cix[c]])),true)}
  rec(0,[],false);return {d,available,patterns,static:available.map(i=>slots.map(s=>allowed(i,d,s.code,s.site)))}
 });
 const assignment={},past=people.map((p,i)=>{let h=0;for(const d of cut)if(d<dates[0])h+=hours(ctx.roster?.[key(i,d)]?.code,d);return h}),monthHE=Array(n).fill(0),totalHE=past.slice();
 let nodes=0,limited=false,answer=null,bestCost=Infinity;
 const tick=()=>{nodes++;if(nodes>maxNodes||Date.now()-started>budgetMs){limited=true;return false}return true};
 let rng=seed>>>0;const rand=()=>{rng=(Math.imul(rng,1664525)+1013904223)>>>0;return rng/4294967296};
 function transition(i,prev,c,d){return P.transition(people[i].id,prev,c,r,paramsAt(P.add(d,-1)),paramsAt(d))}
 // A night worker cannot switch back to a daytime position without a rest or an authorized transition.
 // Limit forced night chains in advance rather than generating an impossible next day.
 function futurePenalty(di,i,slot){
  if(!night(slot.code))return 0;
  const p=people[i];if((r.transicionesPermitidas?.[p.id]||[]).includes(slot.code+">B8"))return 0;
  let count=0;for(let j=di+1;j<Math.min(dates.length,di+7);j++){if(cal[key(i,dates[j])]?.code!=="WORK")break;count++}return count*.5;
 }
 function options(di,prev,variant){
  const day=daily[di],d=day.d,available=day.available,m=available.length,full=(1<<m)-1;
  if(!day.patterns.length)return [];
  const matrix=available.map((i,ii)=>slots.map((s,si)=>{
   const lock=ctx.locks?.[key(i,d)];if(lock&&(lock.code!==s.code||lock.site!==s.site))return Infinity;
   if(!day.static[ii][si]||s.code==="B8"&&prev[i].b8>=(reg.maxB8??3))return Infinity;
   const t=transition(i,prev[i].code,s.code,d);if(!t.ok)return Infinity;
   const p=people[i],example=sample[key(i,d)],pref=fixed[p.id],wasWork=work(prev[i].code),h=hours(s.code,d);
   let cost=0;
   if(example&&work(example.code)){if(example.site!==s.site)cost+=12;if(example.code!==s.code)cost+=12;if(night(example.code)!==night(s.code))cost+=12}
   if(wasWork){if(prev[i].site!==s.site)cost+=15;if(night(prev[i].code)!==night(s.code))cost+=20;if(prev[i].code!==s.code)cost+=2}
   else if(prev[i].lastNight&&night(s.code))cost+=15;
   if(pref?.dias?.includes(P.day(d))&&(pref.codigo!==s.code||pref.local!==s.site))cost+=7;
   if(p.home!==s.site)cost+=2;
   if(t.exception)cost+=20;
   const role=r.cargos?.[p.id]||"operador";
   cost+=h*(role==="asistente"?1.7:role==="asistente_prioritario"?.2:-.7);
   cost+=h*(totalHE[i]/Math.max(1,di+10))*.06;
   cost+=futurePenalty(di,i,s);
   if(variant)cost+=rand()*variant;
   return cost;
  }));
  const out=[];let fullFeasible=false;
  for(const pat of day.patterns){
   const ss=pat.slots.map(s=>({s,si:s.si*5+s.ci,eligible:available.map((i,ii)=>ii).filter(ii=>Number.isFinite(matrix[ii][s.si*5+s.ci]))})).sort((a,b)=>a.eligible.length-b.eligible.length);
   if(ss.some(x=>!x.eligible.length))continue;
   const dp=new Float64Array(full+1);dp.fill(Infinity);dp[0]=0;const parent=new Int16Array(full+1),step=new Uint8Array(full+1);
   for(let mask=0;mask<full;mask++){if(!Number.isFinite(dp[mask]))continue;const j=step[mask],s=ss[j];if(!s)continue;for(const ii of s.eligible){if(mask&(1<<ii))continue;const nm=mask|(1<<ii),v=dp[mask]+matrix[ii][s.si];if(v<dp[nm]){dp[nm]=v;parent[nm]=ii;step[nm]=j+1}}}
   if(!Number.isFinite(dp[full]))continue;if(!pat.gap)fullFeasible=true;
   let mask=full;const a=[];for(let j=m-1;j>=0;j--){const ii=parent[mask];a.push({i:available[ii],code:ss[j].s.code,site:ss[j].s.site});mask^=1<<ii}
   // Prevent selecting an assignment that would force more than four simultaneous nights
   // before the next rest. Authorized C-to-B transitions can release those workers.
   let impossible=false;
   for(let j=di+1;j<Math.min(dates.length,di+7);j++){
    let force=0;for(const v of a){if(!night(v.code))continue;const p=people[v.i];if((r.transicionesPermitidas?.[p.id]||[]).includes(v.code+">B8"))continue;let chain=true;for(let k=di+1;k<=j;k++)if(cal[key(v.i,dates[k])]?.code!=="WORK"){chain=false;break}if(chain)force++}if(force>4){impossible=true;break}
   }
   if(!impossible)out.push({a,gap:pat.gap,cost:dp[full]+(pat.gap?100000:0)});
  }
  return out.filter(x=>!x.gap||!fullFeasible).sort((a,b)=>a.cost-b.cost);
 }
 function dfs(di,prev,cost){
  if(di===dates.length){answer=Object.fromEntries(Object.entries(assignment).map(([k,v])=>[k,{...v}]));bestCost=cost;return true}
  if(!tick())return false;
  const d=dates[di],seen=new Set();
  for(const variant of [0,20,60,150,300]){
   for(const choice of options(di,prev,variant)){
    if(!tick())return false;
    const sig=choice.a.slice().sort((a,b)=>a.i-b.i).map(v=>v.i+v.code+v.site).join("|");if(seen.has(sig))continue;seen.add(sig);
    const next=prev.map(x=>({...x})),added=[];
    for(let i=0;i<n;i++){const v=cal[key(i,d)];if(v.code==="WORK")continue;assignment[key(i,d)]={code:v.code,site:v.site};next[i]={...prev[i],code:v.code,site:v.site,b8:["D","VAC","RENUNCIA","CESE","INHABILITADO"].includes(v.code)||v.descansoProgramado?0:prev[i].b8,lastNight:["VAC","RENUNCIA","CESE","INHABILITADO"].includes(v.code)?false:work(prev[i].code)?night(prev[i].code):prev[i].lastNight}}
    for(const v of choice.a){const i=v.i,h=hours(v.code,d);assignment[key(i,d)]={code:v.code,site:v.site};next[i]={code:v.code,site:v.site,b8:prev[i].b8+(v.code==="B8"?1:0),lastNight:night(v.code)};monthHE[i]+=h;if(cut.has(d))totalHE[i]+=h;added.push([i,h])}
    if(dfs(di+1,next,cost+choice.cost))return true;
    for(const [i,h] of added){monthHE[i]-=h;if(cut.has(d))totalHE[i]-=h}
    for(let i=0;i<n;i++)delete assignment[key(i,d)];
    if(limited)return false;
   }
  }
  return false
 }
 dfs(0,initial,0);
 if(!answer)return {...base,status:limited?"SEARCH_LIMIT":"INFEASIBLE_SEARCH",nodes,reason:limited?"Búsqueda acotada sin propuesta válida.":"No se encontró una distribución exclusiva con las restricciones vigentes."};
 const merged={...ctx.roster,...answer},he=Object.fromEntries(sites.map(s=>[s,0])),personal=Object.fromEntries(people.map((p,i)=>[p.id,monthHE[i]])),period=Object.fromEntries(people.map((p,i)=>[p.id,totalHE[i]])),gaps=Object.fromEntries(sites.map(s=>[s,0])),issues=[],forceChanges=[],localExceptions=[],cycleObservations=[],cycleSummary=[];
 for(let i=0;i<n;i++){const p=people[i];let previous=ctx.roster?.[key(i,prevDate)],lastCycleNight=night(ctx.history?.[p.id]?.prior),cycle=[];
  const flush=()=>{if(!cycle.length)return;const vs=cycle.map(d=>answer[key(i,d)]),hasN=vs.some(v=>night(v.code)),hasD=vs.some(v=>!night(v.code));cycleSummary.push({id:p.id,name:p.name,from:cycle[0],to:cycle.at(-1),site:vs[0].site,phase:hasN&&hasD?"Fuerza mayor":hasN?"Noche":vs.some(v=>v.code==="B8")?"Mixto":"Día",pending:0});if(lastCycleNight&&hasN&&!hasD)cycleObservations.push(cycle[0]+" · "+p.name+": ciclo nocturno consecutivo por necesidad del servicio.");lastCycleNight=night(vs.at(-1).code);cycle=[]};
  for(const d of dates){const v=answer[key(i,d)];if(work(v.code)){he[v.site]+=hours(v.code,d);cycle.push(d);if(work(previous?.code)&&previous.site!==v.site){const m=d+" · "+p.name+": "+previous.site+" → "+v.site;localExceptions.push(m);forceChanges.push(m)}if(work(previous?.code)&&night(previous.code)!==night(v.code))forceChanges.push(d+" · "+p.name+": "+previous.code+" → "+v.code+" por cobertura.");}else if(["D","VAC","RENUNCIA","CESE","INHABILITADO"].includes(v.code)){flush();if(["VAC","RENUNCIA","CESE","INHABILITADO"].includes(v.code))lastCycleNight=false}previous=v}flush()
 }
 for(const d of dates)for(const s of sites){const h=24-sum(people.map((p,i)=>answer[key(i,d)]).filter(v=>v.site===s&&codes.includes(v.code)).map(v=>E.shiftFor(v.code,params).hours));gaps[s]+=h;if(h)issues.push(d+" · "+s+": "+h+" h sin cobertura.")}
 const st={people,roster:ctx.roster,rules:ctx.rules,holidays:ctx.holidays,planificacion:{restricciones:r,vacaciones:ctx.vacaciones,onomasticos:ctx.onomasticos}},rot=P.transitionAudit(st,merged).filter(x=>x.date.startsWith(ctx.mes+"-")),em=P.economics(people,r,personal,he),ec=P.economics(people,r,period);
 if(em.cargo>0||ec.cargo>0)issues.push("Objetivos económicos por cargo pendientes de optimización global.");
 if(em.individual>0||ec.individual>0)issues.push("Objetivos económicos individuales pendientes de optimización global.");
 return {...base,status:"FEASIBLE",solverStatus:"FEASIBLE",nodes,score:bestCost,regenerate:true,strictCycles:true,changes:answer,he,gaps,issues,assumptions:[],support:[],forceChanges,localExceptions,cycleSummary,cycleObservations,boundaryObservations:[],cycleViolations:[],restViolations:[],assignmentViolations:[],invalid:rot.filter(x=>!x.ok),exceptions:rot.filter(x=>x.ok&&x.exception),unresolved:[],repairDates:[],quality:P.continuity(people,dates,(id,d)=>merged[id+"|"+d],r),economicMonth:em,economicCut:ec,rankings:people.map((p,i)=>({id:p.id,name:p.name,home:p.home,cargo:r.cargos?.[p.id]||"operador",h:round(monthHE[i]),cut:round(totalHE[i])})).sort((a,b)=>b.h-a.h),duplicates:0,overlapHours:0};
}
g.CCTVMotor21={solve};
})(globalThis);

(function(g){
 const E=g.CCTV,P=g.CCTVPlan,work=c=>["A8","A12","B8","C8","C12"].includes(c),night=c=>c==="C8"||c==="C12",sum=a=>a.reduce((x,y)=>x+y,0),round=x=>Math.round(x*100)/100;
 function fromSeed(ctx,{regenerar=false,budgetMs=850,seed=0}={}){
  const base={plannerVersion:"22.0",month:ctx.mes,revision:ctx.revision},people=ctx.people,r=ctx.restricciones||{},reg=r.reglas||{},ds=E.monthDates(ctx.mes),n=people.length,sites=E.sites,ref=ctx.ejemplo||{},pref=ctx.aprendizaje?.preferenciasFijas||{},profile=ctx.perfil||{},paramsAt=d=>({...E.defaults,...ctx.rules?.[d.slice(0,7)]}),cut=new Set(E.cutDates(ctx.mes)),key=(i,d)=>people[i].id+"|"+d;
  const original=ctx.semilla;if(!original||!ds.every(d=>people.every((_,i)=>original[key(i,d)])))return null;
  const answer=Object.fromEntries(Object.entries(original).map(([k,v])=>[k,{...v}])),first=ds[0],previous=P.add(first,-1),start=Date.now(),hol={...P.calendar(+first.slice(0,4)-1),...P.calendar(+first.slice(0,4)),...ctx.holidays};
  const hp=Object.fromEntries(ds.map(d=>[d,Object.fromEntries(["A8","A12","B8","C8","C12"].map(c=>[c,sum(E.rule(c,!!hol[d],paramsAt(d)))]))]));
  const past=people.map((p,i)=>{let h=0;for(const d of cut)if(d<first)h+=sum(E.rule(ctx.roster?.[key(i,d)]?.code,!!hol[d],paramsAt(d)));return h});
  const at=(i,d)=>answer[key(i,d)]||ctx.roster?.[key(i,d)];
  function validPerson(i){
   const p=people[i],f=r.diaFijo?.[p.id];let b8=0;
   for(let j=1;j<=62;j++){const v=at(i,P.add(first,-j));if(!v||["D","VAC","RENUNCIA","CESE","INHABILITADO"].includes(v.code)||P.descansoCorrelativo({descansoCorrelativo:ctx.descansoCorrelativo},p.id,P.add(first,-j),ctx.roster))break;if(v.code==="B8")b8++}
   let prev=at(i,previous);
   for(const d of ds){const v=at(i,d),cal=ctx.calendar[key(i,d)];if(!v||!cal)return false;
    if(cal.code!=="WORK"){if(v.code!==cal.code||v.site!==cal.site)return false;if(["D","VAC","RENUNCIA","CESE","INHABILITADO"].includes(v.code)||cal.descansoProgramado)b8=0;prev=v;continue}
    if(!work(v.code)||cal.domain==="none"||cal.domain==="day"&&night(v.code)||cal.domain==="night"&&!night(v.code)||!sites.includes(v.site)||(r.turnosProhibidos?.[p.id]||[]).includes(v.code)||(r.localesProhibidos?.[p.id]||[]).includes(v.site)||night(v.code)&&(r.sinNoche||[]).includes(p.id)||f?.dias.includes(P.day(d))&&(f.codigo!==v.code||f.local!==v.site))return false;
    if(v.code==="B8"&&++b8>(reg.maxB8??3))return false;
    if(!P.transition(p.id,prev?.code,v.code,r,paramsAt(P.add(d,-1)),paramsAt(d)).ok)return false;
    prev=v;
   }return true;
  }
  if(!people.every((_,i)=>validPerson(i)))return null;
  for(const [k,v] of Object.entries(ctx.locks||{}))if(answer[k]?.code!==v.code||answer[k]?.site!==v.site)return null;
  // Every move exchanges existing complete physical posts. It cannot create or
  // eliminate a slot, change a rest, add a gap, or introduce overlapping hours.
  function measures(){
   let cost=0,localChanges=0,familyChanges=0,exceptions=0,sampleDifferences=0;
   const personal={},period={},he=Object.fromEntries(sites.map(s=>[s,0]));
   for(let i=0;i<n;i++){
    const p=people[i],f=pref[p.id],history=profile[p.id]?.puestos||{},hmax=Math.max(1,...Object.values(history));let prev=at(i,previous),priorNight=night(ctx.history?.[p.id]?.prior),cycleNight=night(ctx.history?.[p.id]?.last),inCycle=ctx.history?.[p.id]?.streak>0;
    personal[p.id]=0;period[p.id]=past[i];
    for(const d of ds){const v=at(i,d);if(!work(v?.code)){if(["D","VAC","RENUNCIA","CESE","INHABILITADO"].includes(v?.code)){if(inCycle)priorNight=cycleNight;if(["VAC","RENUNCIA","CESE","INHABILITADO"].includes(v.code))priorNight=false;inCycle=false}prev=v;continue}
     const h=hp[d][v.code];personal[p.id]+=h;if(cut.has(d))period[p.id]+=h;he[v.site]+=h;
     const ex=ref[key(i,d)];if(ex&&work(ex.code)){if(ex.code!==v.code){cost+=14;sampleDifferences++}if(ex.site!==v.site){cost+=12;sampleDifferences++}}
     if(work(prev?.code)){if(prev.site!==v.site){cost+=20;localChanges++}if(night(prev.code)!==night(v.code)){cost+=28;familyChanges++}if(prev.code!==v.code)cost+=2}
     if(!inCycle&&priorNight&&night(v.code))cost+=24;
     const t=P.transition(p.id,prev?.code,v.code,r,paramsAt(P.add(d,-1)),paramsAt(d));if(t.exception){cost+=25;exceptions++}
     if(f?.dias?.includes(P.day(d))&&(f.codigo!==v.code||f.local!==v.site))cost+=10;
     cost+=3*(1-(history[v.site+"|"+v.code]||0)/hmax);
     if(!inCycle){inCycle=true;cycleNight=night(v.code)}else cycleNight=night(v.code);
     prev=v;
    }
   }
   const em=P.economics(people,r,personal,he),ec=P.economics(people,r,period);
   cost+=(em.cargo+ec.cargo)*1.2+(em.individual+ec.individual)*.65+em.local*.25;
   return {cost,personal,period,he,em,ec,localChanges,familyChanges,exceptions,sampleDifferences};
  }
  let score=measures(),initialScore=score.cost,accepted=0,attempts=0,rng=seed>>>0;
  const rand=()=>{rng=(Math.imul(rng,1664525)+1013904223)>>>0;return rng/4294967296};
  const choices=ds.flatMap(d=>{const a=people.map((_,i)=>i).filter(i=>work(at(i,d)?.code));return a.flatMap((i,x)=>a.slice(x+1).map(j=>({d,i,j})))});
  for(let k=choices.length-1;k>0;k--){let j=Math.floor(rand()*(k+1));[choices[j],choices[k]]=[choices[k],choices[j]]}
  const max=regenerar?800:450;
  for(const {d,i,j} of choices){if(++attempts>max||Date.now()-start>budgetMs)break;const a=key(i,d),b=key(j,d),x=answer[a],y=answer[b];if(ctx.locks?.[a]||ctx.locks?.[b]||x.code===y.code&&x.site===y.site)continue;
   answer[a]=y;answer[b]=x;
   if(validPerson(i)&&validPerson(j)){const next=measures();if(next.cost<score.cost-1e-7){score=next;accepted++;continue}}
   answer[a]=x;answer[b]=y;
  }
  const merged={...ctx.roster,...answer},gaps=Object.fromEntries(sites.map(s=>[s,0])),issues=[],forceChanges=[],localExceptions=[],cycleObservations=[],cycleSummary=[];
  for(let i=0;i<n;i++){const p=people[i];let prev=at(i,previous),cycle=[],priorNight=night(ctx.history?.[p.id]?.prior);
   function flush(){if(!cycle.length)return;const a=cycle.map(d=>at(i,d)),hasN=a.some(v=>night(v.code)),hasD=a.some(v=>!night(v.code));cycleSummary.push({id:p.id,name:p.name,from:cycle[0],to:cycle.at(-1),site:a[0].site,phase:hasN&&hasD?"Fuerza mayor":hasN?"Noche":a.some(v=>v.code==="B8")?"Mixto":"Día",pending:0});if(priorNight&&hasN&&!hasD)cycleObservations.push(cycle[0]+" · "+p.name+": ciclo nocturno consecutivo; excepción operativa.");priorNight=night(a.at(-1).code);cycle=[]}
   for(const d of ds){const v=at(i,d);if(work(v.code)){cycle.push(d);if(work(prev?.code)&&prev.site!==v.site){const m=d+" · "+p.name+": "+prev.site+" → "+v.site;localExceptions.push(m);forceChanges.push(m)}if(work(prev?.code)&&night(prev.code)!==night(v.code))forceChanges.push(d+" · "+p.name+": "+prev.code+" → "+v.code+" · excepción de continuidad.");}else if(["D","VAC","RENUNCIA","CESE","INHABILITADO"].includes(v.code)){flush();if(["VAC","RENUNCIA","CESE","INHABILITADO"].includes(v.code))priorNight=false}prev=v}flush()
  }
  for(const d of ds)for(const s of sites){const h=24-sum(people.map((_,i)=>at(i,d)).filter(v=>v.site===s&&work(v.code)).map(v=>E.shiftFor(v.code,paramsAt(d)).hours));gaps[s]+=h;if(h>0)issues.push(d+" · "+s+": "+h+" h sin cobertura.")}
  const st={people,roster:ctx.roster,rules:ctx.rules,holidays:ctx.holidays,planificacion:{restricciones:r,vacaciones:ctx.vacaciones,onomasticos:ctx.onomasticos}},rot=P.transitionAudit(st,merged).filter(x=>x.date.startsWith(ctx.mes+"-"));
  if(score.em.cargo>0||score.ec.cargo>0)issues.push("Objetivos económicos por cargo pendientes de optimización global.");
  if(score.em.individual>0||score.ec.individual>0)issues.push("Objetivos económicos individuales pendientes de optimización global.");
  return {...base,status:"FEASIBLE",solverStatus:"FEASIBLE · semilla MILP + mejora de servidor",regenerate:true,strictCycles:true,changes:answer,he:score.he,gaps,issues,assumptions:[],support:[],forceChanges,localExceptions,cycleSummary,cycleObservations,boundaryObservations:[],cycleViolations:[],restViolations:[],assignmentViolations:[],invalid:rot.filter(x=>!x.ok),exceptions:rot.filter(x=>x.ok&&x.exception),unresolved:[],repairDates:[],quality:P.continuity(people,ds,(id,d)=>merged[id+"|"+d],r),economicMonth:score.em,economicCut:score.ec,rankings:people.map(p=>({id:p.id,name:p.name,home:p.home,cargo:r.cargos?.[p.id]||"operador",h:round(score.personal[p.id]),cut:round(score.period[p.id])})).sort((a,b)=>b.h-a.h),duplicates:0,overlapHours:0,learning:{profiles:Object.keys(profile).length,accepted,attempts,initialScore,score:score.cost,sampleDifferences:score.sampleDifferences}};
 }
 g.CCTVMotor21.fromSeed=fromSeed;
})(globalThis);
(function(g){
const E=g.CCTV,P=g.CCTVPlan,M=g.CCTVMotor21;
const eq=(a,b)=>a?.code===b?.code&&a?.site===b?.site;
function prepare(ctx,mode,desde=null){
 const dates=E.monthDates(ctx.mes),keys=dates.flatMap(d=>ctx.people.map(p=>p.id+"|"+d)),locks={},cessationCorrections=[],restCorrections=[];
 if(mode==="complete"||mode==="restructure")for(const k of keys){if(mode==="restructure"&&k.split("|")[1]>=desde)continue;const v=ctx.roster[k],c=ctx.calendar[k];if(mode==="complete"&&v?.code==="D"&&["RENUNCIA","CESE","INHABILITADO"].includes(c?.code)){cessationCorrections.push(k);continue}if(mode==="complete"&&(v?.code==="D"&&c?.code==="WORK"&&c.descansoProgramado===false||["A8","B8","C8","A12","C12","REM"].includes(v?.code)&&c?.code==="D"&&c.descansoProgramado)){restCorrections.push(k);continue}if(v?.code&&v.code!=="OTRO")locks[k]={code:v.code,site:v.site};else if(mode==="restructure")return {error:"Hay celdas sin programación anteriores a la fecha efectiva. No se modificará ese histórico."}}
 for(const [k,v] of Object.entries(locks)){const c=ctx.calendar[k];if(!c||c.code!=="WORK"&&!eq(c,v)||c.code==="WORK"&&!["A8","A12","B8","C8","C12"].includes(v.code))return {error:"La celda de "+(ctx.people.find(p=>p.id===k.split("|")[0])?.name||k.split("|")[0])+" · "+k.split("|")[1]+" tiene "+v.code+" y el calendario exige "+(c?.code||"una condición válida")+". Completar no puede cambiar una jornada ya guardada. Revisa esa fecha o regenera desde cero."}}
 return {...ctx,locks,cessationCorrections,restCorrections};
}
function candidates(ctx){
 const keys=E.monthDates(ctx.mes).flatMap(d=>ctx.people.map(p=>p.id+"|"+d)),roster=Object.fromEntries(keys.filter(k=>ctx.roster[k]?.code&&ctx.roster[k].code!=="OTRO").map(k=>[k,ctx.roster[k]]));
 const all=[roster,ctx.semilla,...(ctx.candidatos||[])].filter(Boolean);
 // Merge only with fully populated candidates; never overwrite locked input.
 return all.flatMap(a=>{const b={...a,...ctx.locks};return keys.every(k=>b[k])?[Object.fromEntries(keys.map(k=>[k,b[k]]))]:[]});
}
function solve22(ctx,mode,regenerar,seed=0,desde=null){
 const b=prepare(ctx,mode,desde);if(b.error)return {plannerVersion:"22.0",month:ctx.mes,revision:ctx.revision,status:"LOCK_CONFLICT",reason:b.error};
 if(!["SEARCH_REQUIRED","INFEASIBLE_CAPACITY"].includes(ctx.status))return {plannerVersion:"22.0",month:ctx.mes,revision:ctx.revision,status:ctx.status,proof:ctx.proof};
 const started=Date.now(),out=[];
 for(const candidate of candidates(b)){
  if(Date.now()-started>500)break;
  const p=M.fromSeed({...b,semilla:candidate},{regenerar,budgetMs:Math.max(30,Math.min(150,500-(Date.now()-started))),seed});
  if(p&&["TPP1","TPP2","TPP3"].every(k=>p.gaps[k]===0)){
   // Verify actual exclusive scheme, since a merged prefix could contain an overlap.
   const ok=E.monthDates(ctx.mes).every(d=>E.sites.every(site=>{const arr=ctx.people.map(p=>p.id+"|"+d).map(k=>p.changes[k]).filter(v=>v?.site===site&&["A8","A12","B8","C8","C12"].includes(v.code)).map(v=>v.code).sort().join(",");return arr==="A12,C12"||arr==="A8,B8,C8"||site==="TPP4"&&(arr==="A12"||arr==="A8,B8")}));
   if(ok)out.push(p);
  }
 }
 let p=out.sort((a,b)=>a.gaps.TPP4-b.gaps.TPP4||a.learning.score-b.learning.score)[0];
 if(!p&&ctx.status==="SEARCH_REQUIRED")p=M.solve(b,{budgetMs:Math.max(80,800-(Date.now()-started)),seed});
 if(!p||p.status!=="FEASIBLE")p=M.partial(b,{seed,budgetMs:5000});
 if(p.status==="FEASIBLE"&&!Object.entries(b.locks).every(([k,v])=>eq(v,p.changes[k])))return {...p,status:"LOCK_CONFLICT",reason:"La propuesta no conserva todas las celdas existentes."};
 return {...p,mode,locked:Object.keys(b.locks).length,cessationCorrections:b.cessationCorrections,restCorrections:b.restCorrections};
}
g.CCTVMotor22={prepare,solve:solve22};
})(globalThis);
// V24.8: exact daily matching by person bitmask and non-overlapping shifts.
// Coverage is lexicographic (TPP1 > TPP2 > TPP3 > TPP4). Never invent a rest,
// assignment, or person; every available worker must occupy a permitted physical slot.
(function(g){
 const E=g.CCTV,P=g.CCTVPlan,M=g.CCTVMotor21,sites=E.sites,codes=["A8","A12","B8","C8","C12"],night=c=>c==="C8"||c==="C12",work=c=>codes.includes(c);
 const weights=[1e9,1e6,1e3,1];
 function partial(ctx,{seed=0,budgetMs=5000}={}){
  const base={plannerVersion:"22.0",month:ctx.mes,revision:ctx.revision},people=ctx.people,dates=E.monthDates(ctx.mes),r=ctx.restricciones||{},reg=r.reglas||{},cal=ctx.calendar,n=people.length,paramsAt=d=>({...E.defaults,...ctx.rules?.[d.slice(0,7)]}),key=(i,d)=>people[i].id+"|"+d,started=Date.now();
  if(n>12)return {...base,status:"SEARCH_LIMIT",reason:"La búsqueda priorizada admite hasta 12 registros de personal."};
  let rng=seed>>>0,nodes=0;const rand=()=>{rng=(Math.imul(rng,1664525)+1013904223)>>>0;return rng/4294967296};
  const initial=people.map((p,i)=>{let b8=0;for(let j=1;j<=62;j++){const d=P.add(dates[0],-j),v=ctx.roster?.[key(i,d)];if(!v||["D","VAC","RENUNCIA","CESE","INHABILITADO"].includes(v.code)||P.descansoCorrelativo({descansoCorrelativo:ctx.descansoCorrelativo},p.id,d,ctx.roster))break;if(v.code==="B8")b8++}const v=ctx.roster?.[key(i,P.add(dates[0],-1))];return {code:v?.code||ctx.history?.[p.id]?.previous,site:v?.site||p.home,b8}});
  const staticOK=(i,d,ci,si)=>{const p=people[i],c=codes[ci],site=sites[si],q=cal[key(i,d)],f=r.diaFijo?.[p.id],lock=ctx.locks?.[key(i,d)];return q?.code==="WORK"&&(!lock||(lock.code===c&&lock.site===site))&&q.domain!=="none"&&!(q.domain==="day"&&night(c)||q.domain==="night"&&!night(c))&&!(r.turnosProhibidos?.[p.id]||[]).includes(c)&&!(r.localesProhibidos?.[p.id]||[]).includes(site)&&!(night(c)&&(r.sinNoche||[]).includes(p.id))&&(!f?.dias?.includes(P.day(d))||f.codigo===c&&f.local===site)};
  const patterns=dates.map(d=>{const par=paramsAt(d),bits=codes.map(c=>{const a=new Uint8Array(1440),s=E.shiftFor(c,par),[h,m]=s.start.split(":").map(Number);for(let i=0;i<Math.round(s.hours*60);i++)a[(h*60+m+i)%1440]=1;return a});const out=[];for(let mask=0;mask<32;mask++){const a=new Uint8Array(1440),cs=[];let overlap=false,min=0;for(let ci=0;ci<5;ci++)if(mask&(1<<ci)){cs.push(ci);for(let i=0;i<1440;i++)if(bits[ci][i]){if(a[i]++)overlap=true;else min++}}if(!overlap)out.push({cs,min})}return out});
  const st=dates.map(d=>people.map((_,i)=>sites.map((_,si)=>codes.map((_,ci)=>staticOK(i,d,ci,si)))));
  function viableNext(i,di,c,b8){if(di+1>=dates.length||cal[key(i,dates[di+1])]?.code!=="WORK")return true;const d=dates[di+1];return sites.some((_,si)=>codes.some((nc,ci)=>st[di+1][i][si][ci]&&!(nc==="B8"&&b8>=(reg.maxB8??3))&&P.transition(people[i].id,c,nc,r,paramsAt(dates[di]),paramsAt(d)).ok))}
  function daily(di,prev,variant){
   const d=dates[di],available=people.map((_,i)=>i).filter(i=>cal[key(i,d)]?.code==="WORK"),m=available.length,full=(1<<m)-1,par=paramsAt(d),previousPar=paramsAt(P.add(d,-1));
   const matrix=sites.map((site,si)=>codes.map((c,ci)=>available.map((i,ii)=>{if(!st[di][i][si][ci]||c==="B8"&&prev[i].b8>=(reg.maxB8??3))return Infinity;const t=P.transition(people[i].id,prev[i].code,c,r,previousPar,par);if(!t.ok||!viableNext(i,di,c,prev[i].b8+(c==="B8"?1:0)))return Infinity;const p=people[i],h=E.shiftFor(c,par).hours;let cost=(p.home!==site?2:0)+(work(prev[i].code)?(prev[i].site!==site?13:0)+(prev[i].code!==c?2:0)+(night(prev[i].code)!==night(c)?16:0):0)+(t.exception?16:0);if(night(c)&&!night(prev[i].code)){let chain=0;for(let j=di+1;j<Math.min(di+8,dates.length)&&cal[key(i,dates[j])]?.code==="WORK";j++)chain++;cost+=chain*2}const ex=ctx.ejemplo?.[key(i,d)];if(ex&&work(ex.code))cost+=(ex.site!==site?6:0)+(ex.code!==c?6:0);const role=r.cargos?.[p.id];cost+=h*(role==="asistente"?0.6:role==="asistente_prioritario"?0.1:-0.2);return cost+(variant?rand()*variant:0)})));
   if(available.some((i,ii)=>!matrix.some(row=>row.some(cs=>Number.isFinite(cs[ii])))))return null;
   const local=sites.map((site,si)=>{const best=new Array(full+1);for(const pat of patterns[di]){if(pat.cs.length>m)continue;const cs=pat.cs.slice().sort((a,b)=>matrix[si][a].filter(Number.isFinite).length-matrix[si][b].filter(Number.isFinite).length),assigned=[];
    function rec(j,mask,cost){if(j===cs.length){const old=best[mask];if(!old||pat.min>old.min||pat.min===old.min&&cost<old.cost)best[mask]={min:pat.min,cost,a:assigned.slice()};return}
     const ci=cs[j];for(let ii=0;ii<m;ii++){const v=matrix[si][ci][ii];if(mask&(1<<ii)||!Number.isFinite(v))continue;assigned.push({i:available[ii],code:codes[ci],site});rec(j+1,mask|(1<<ii),cost+v);assigned.pop()}
    }rec(0,0,0)
   }return best});
   let dp=new Array(full+1);dp[0]={score:0,cost:0,a:[]};
   for(let si=0;si<4;si++){const next=new Array(full+1),opts=local[si];for(let used=0;used<=full;used++){const old=dp[used];if(!old)continue;const rem=full^used;for(let sub=rem;;sub=(sub-1)&rem){const x=opts[sub];if(x){const idx=used|sub,score=old.score+x.min*weights[si],cost=old.cost+x.cost,prior=next[idx];if(!prior||score>prior.score||score===prior.score&&cost<prior.cost)next[idx]={score,cost,a:old.a.concat(x.a)}}if(!sub)break}}dp=next}
   return dp[full]||null;
  }
  let best=null,furthest=0;
  for(const variant of [0,4,12,30,60,120,240,480,900,1500]){
   if(Date.now()-started>budgetMs)break;
   const prev=initial.map(x=>({...x})),answer={};let valid=true,score=0;
   for(let di=0;di<dates.length;di++){if(Date.now()-started>budgetMs){valid=false;break}const d=dates[di],choice=daily(di,prev,variant);nodes++;if(!choice){valid=false;furthest=Math.max(furthest,di);break}score+=choice.score;for(let i=0;i<n;i++){const v=cal[key(i,d)];if(v.code==="WORK")continue;answer[key(i,d)]={code:v.code,site:v.site};prev[i]={...prev[i],code:v.code,site:v.site,b8:["D","VAC","RENUNCIA","CESE","INHABILITADO"].includes(v.code)||v.descansoProgramado?0:prev[i].b8}}for(const v of choice.a){answer[key(v.i,d)]={code:v.code,site:v.site};prev[v.i]={code:v.code,site:v.site,b8:prev[v.i].b8+(v.code==="B8"?1:0)}}}
   if(valid&&(!best||score>best.score)){best={answer,score};if(variant===0)break}
  }
  if(!best)return {...base,status:"SEARCH_LIMIT",nodes,reason:"No se logró asignar a todo el personal respetando los descansos, turnos y locales permitidos. Revisa las restricciones de "+dates[furthest]+". No se modificó el rol."};
  const out=M.fromSeed({...ctx,semilla:best.answer},{budgetMs:-1,seed});
  if(!out)return {...base,status:"INFEASIBLE_SEARCH",nodes,reason:"La propuesta parcial no superó la validación de restricciones."};
  return {...out,nodes,solverStatus:"FEASIBLE · cobertura priorizada",partialCoverage:Object.values(out.gaps).some(x=>x>0),coveragePriority:"TPP1 > TPP2 > TPP3 > TPP4",optimizationScope:"Máximo diario por prioridad dadas las asignaciones previas; no prueba de óptimo global mensual."};
 }
 g.CCTVMotor21.partial=partial;
})(globalThis);

