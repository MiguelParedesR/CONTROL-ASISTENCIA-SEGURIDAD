"use strict";
(function(g){
const E=g.CCTV,P=g.CCTVPlan,VERSION="19.0",codes=["A8","A12","B8","C8","C12"],sites=E.sites,night=c=>c==="C8"||c==="C12",work=c=>!!E.shifts[c],sum=a=>a.reduce((s,v)=>s+v,0),round=x=>Math.round(x*100)/100;
const phase=c=>night(c)?2:c==="B8"?1:0;
function history(state,p,first){
 const ref=state.planificacion?.referencia||{},lookup=d=>state.roster[p.id+"|"+d]||ref[p.id+"|"+d],a=[],b=[];let after=false,reset=false;
 for(let i=1;i<=62;i++){const d=P.add(first,-i),v=lookup(d);if(!v)break;if(v.code==="VAC"){reset=true;break}if(v.code==="D"){if(after&&b.length)break;after=true;continue}if(work(v.code))(after?b:a).unshift({...v,date:d})}
 return {anchor:a,prior:b,reset,last:a.at(-1),lastPhase:a.length?phase(a.at(-1).code):b.length?phase(b.at(-1).code):null};
}
function build(state,month,strictDuplicates=true){
 state=P.chronologicalState(state,month);const cfg=state.planificacion||{},r=cfg.restricciones||{},reg=r.reglas||{},people=state.people,dates=E.monthDates(month),params={...E.defaults,...state.rules?.[month]},cut=new Set(E.cutDates(month)),priorParams=d=>({...E.defaults,...state.rules?.[d.slice(0,7)]}),ref=cfg.referencia||{};
 if(!people.length||people.length>12)throw Error("El planificador admite 1 a 12 colaboradores.");
 const stripped={...state.roster};for(const [k,v] of Object.entries(stripped))if(k.split("|")[1]?.startsWith(month+"-")&&(work(v.code)||v.code==="OTRO"||v.code==="D"))delete stripped[k];
 const rest=P.generate({...state,roster:stripped},month,{onlyRests:true}),base={...stripped,...rest.changes},columns=[],rows=[],obj=[],X=new Map(),blocks=[],heMonth=people.map(()=>[]),heCut=people.map(()=>[]),siteHE=sites.map(()=>[]),past=people.map(()=>0);
 const cal={...P.calendar(+month.slice(0,4)-1),...P.calendar(+month.slice(0,4)),...P.calendar(+month.slice(0,4)+1)},holiday=d=>!!(state.holidays?.[d]||cal[d]),hours=(c,d)=>sum(E.rule(c,holiday(d),params));
 const mk=(cost=0,binary=true,lo=0,hi=binary?1:10000)=>{const v="v"+columns.length;columns.push({v,binary,lo,hi});obj.push([v,cost]);return v};
 const con=(terms,sense,rhs)=>{const m=new Map();for(const [v,c] of terms)if(c)m.set(v,(m.get(v)||0)+c);const a=[...m].filter(x=>Math.abs(x[1])>1e-9);if(!a.length){if(sense==="="&&Math.abs(rhs)>1e-8||sense==="<="&&rhs< -1e-8||sense===">="&&rhs>1e-8)throw Error("Restricciones incompatibles en el calendario.");return}rows.push({a,sense,rhs})};
 const allowed=(p,d,c,s)=>!(r.localesProhibidos?.[p.id]||[]).includes(s)&&!(r.turnosProhibidos?.[p.id]||[]).includes(c)&&!(night(c)&&(r.sinNoche||[]).includes(p.id))&&(!r.diaFijo?.[p.id]?.dias.includes(P.day(d))||(r.diaFijo[p.id].codigo===c&&r.diaFijo[p.id].local===s));
 const validTransition=(p,from,to,d)=>P.transition(p.id,from,to,r,priorParams(P.add(d,-1)),priorParams(d));
 const by=(pi,di)=>X.get(pi+"|"+di)||[];
 const terms=(a,pred=()=>true,factor=1)=>a.filter(pred).map(x=>[x.v,factor]);
 for(let pi=0;pi<people.length;pi++){
  const p=people[pi],hist=history(state,p,dates[0]);let segments=[],active=[],reset=hist.reset&&!hist.anchor.length,first=true;
  for(const d of cut)if(!d.startsWith(month+"-")){const v=state.roster[p.id+"|"+d]||ref[p.id+"|"+d];if(v)past[pi]+=hours(v.code,d)}
  const flush=()=>{if(active.length){segments.push({ds:active,reset,first});active=[];first=false;reset=false}};
  for(let di=0;di<dates.length;di++){const v=base[p.id+"|"+dates[di]];if(v?.code==="D"||v?.code==="VAC"){flush();if(v.code==="VAC")reset=true;continue}if(v?.code&&!work(v.code))continue;active.push(di)}flush();
  let prevBlock=null;
  for(const b of segments){
   const starts=b.ds[0]===0,anchored=starts&&hist.anchor.length>0,oldPhase=hist.lastPhase;
   let forced=null;if(anchored)forced=night(hist.last.code)?1:0;else if(!prevBlock&&!b.reset&&oldPhase===2)forced=0;
   const n=mk(0,true,forced===null?0:forced,forced===null?1:forced),mix=mk(0),late=[];con([[n,1],[mix,1]],"<=",1);
   if(prevBlock&&!b.reset)con([[n,1],[prevBlock.n,1]],"<=",1);
   const anchoredLate=anchored?hist.anchor.filter(v=>v.code==="B8").length:0;
   // One family across each complete cycle, including the days already worked last month.
   for(const di of b.ds){
    const d=dates[di],xs=[],previous=di===0?hist.last:null,prevDay=by(pi,di-1),old=state.roster[p.id+"|"+d];
    for(const s of sites)for(const c of codes){
     if(!allowed(p,d,c,s))continue;
     if(previous&&previous.date===P.add(d,-1)&&!validTransition(p,previous.code,c,d).ok)continue;
     const priorMove=previous&&previous.site!==s?35:0,priorEx=previous&&validTransition(p,previous.code,c,d).exception?20:0;
     const v=mk(.015*E.shiftFor(c,params).hours+priorMove+priorEx+(old?.code===c&&old?.site===s?0:.01)),x={v,pi,di,s,c};
     xs.push(x);const h=hours(c,d);heMonth[pi].push([v,h]);if(cut.has(d))heCut[pi].push([v,h]);siteHE[sites.indexOf(s)].push([v,h]);if(c==="B8")late.push([v,1]);
    }
    if(!xs.length)throw Error("Sin turno permitido: "+p.name+" · "+d);
    X.set(pi+"|"+di,xs);con(terms(xs),"=",1);con([...terms(xs,x=>night(x.c)),[n,-1]],"=",0);con([...terms(xs,x=>x.c==="B8"),[mix,-1]],"<=",0);
    if(prevDay.length){
     const mv=mk(40);
     for(const s of sites)con([...terms(xs,x=>x.s===s),...terms(prevDay,x=>x.s===s,-1),[mv,-1]],"<=",0);
     // Transition inequalities grouped by shift; no per-site cross product.
     for(const a of codes)for(const c of codes){const t=validTransition(p,a,c,d);if(!t.ok)con([...terms(prevDay,x=>x.c===a),...terms(xs,x=>x.c===c)],"<=",1);else if(t.exception){const ex=mk(18);con([...terms(prevDay,x=>x.c===a),...terms(xs,x=>x.c===c),[ex,-1]],"<=",1)}}
    }
   }
   con(late,"<=",Math.max(0,(reg.maxB8??3)-anchoredLate));
   con([[mix,1],...late.map(([v,c])=>[v,-c])],"<=",anchoredLate?1:0);
   if(anchoredLate)con([[mix,1]],"=",1);
   // Rotation preference is secondary to physical coverage; individual prohibitions remain hard.
   if(reg.continuidadCiclo!==false&&!anchored&&!b.reset){
    const noNight=(r.sinNoche||[]).includes(p.id)||["C8","C12"].every(c=>(r.turnosProhibidos?.[p.id]||[]).includes(c)),noLate=(r.turnosProhibidos?.[p.id]||[]).includes("B8");
    if(prevBlock){const miss=mk(12);if(!noLate)con([[mix,1],[prevBlock.mix,1],[prevBlock.n,1],[miss,1]],">=",1);if(!noNight)con([[n,1],[prevBlock.mix,-1],[miss,1]],">=",0)}
    else if(oldPhase!==null){const miss=mk(12),want=oldPhase===2?0:oldPhase===1?(noNight?0:2):noLate?(noNight?0:2):1;if(want===1)con([[mix,1],[miss,1]],">=",1);else if(want===2)con([[n,1],[miss,1]],">=",1);else con([[n,1],[mix,1],[miss,-1]],"<=",0)}
   }
   prevBlock={n,mix};blocks.push({pi,ds:b.ds,n,mix});
  }
 }
 // Use the actual configured shift boundaries rather than assuming eight-hour slots.
 const shift=Object.fromEntries(codes.map(c=>{const z=E.shiftFor(c,params),[h,m]=z.start.split(":").map(Number);return [c,{start:h*60+m,len:Math.round(z.hours*60)}]}));
 const edges=[...new Set([0,1440,...Object.values(shift).flatMap(z=>[z.start,(z.start+z.len)%1440])])].sort((a,b)=>a-b),segments=edges.slice(0,-1).map((a,i)=>({a,b:edges[i+1],h:(edges[i+1]-a)/60}));
 const covers=(c,minute)=>((minute-shift[c].start+1440)%1440)<shift[c].len;
 const weight=[100000,99900,99800,8000];
 for(let di=0;di<dates.length;di++)for(let si=0;si<sites.length;si++){
  const xs=people.flatMap((_,pi)=>by(pi,di)).filter(x=>x.s===sites[si]);
  // Exact duplicates are forbidden in the primary model; if physically impossible,
  // the relaxed model counts them with an explicit cost and reports each one.
  for(const c of codes){const a=terms(xs,x=>x.c===c);if(a.length>1){if(strictDuplicates)con(a,"<=",1);else{const dup=mk(1400,false,0,people.length);con([...a,[dup,-1]],"<=",1)}}}
  for(const seg of segments){const g=mk(seg.h*weight[si]),o=mk(seg.h*130,false,0,people.length);con([...terms(xs,x=>covers(x.c,seg.a)),[g,1],[o,-1]],"=",1)}
 }
 const role=p=>r.cargos?.[p.id]||"operador",ops=people.map((p,i)=>i).filter(i=>role(people[i])==="operador"),assist=people.map((p,i)=>i).filter(i=>role(people[i])==="asistente"),special=people.findIndex(p=>role(p)==="asistente_prioritario");
 function rank(a,b,weight,delta=0){const z=mk(weight,false,0,10000);con([...a.map(([v,c])=>[v,c]),...b.map(([v,c])=>[v,-c]),[z,-1]],"<=",delta)}
 for(const [h,offset] of [[heMonth,people.map(()=>0)],[heCut,past]]){
  if(reg.prioridadCargo!==false){
   for(const i of assist)for(const j of ops)rank(h[i],h[j],5,offset[j]-offset[i]-.25);
   if(special>=0){for(const i of assist)rank(h[i],h[special],8,offset[special]-offset[i]-.25);for(const i of ops.filter(i=>people[i].home==="TPP2"))rank(h[special],h[i],8,offset[i]-offset[special])}
  }
  if(reg.prioridadPersonas!==false)for(const j of ops.filter(i=>people[i].home==="TPP1"))for(let i=0;i<people.length;i++)if(people[i].home!=="TPP1")rank(h[i],h[j],4,offset[j]-offset[i]-.25);
 }
 for(let i=0;i<sites.length-1;i++)rank(siteHE[i+1],siteHE[i],3,-.25);
 const expr=a=>a.filter(x=>Math.abs(x[1])>1e-10).map(([v,c],i)=>(c<0?" - ":i?" + ":"")+String(Math.abs(c))+" "+v).join("")||"0";
 const lp=["Minimize"," obj: "+expr(obj),"Subject To",...rows.map((r,i)=>" r"+i+": "+expr(r.a)+" "+r.sense+" "+r.rhs),"Bounds",...columns.map(c=>c.lo+" <= "+c.v+" <= "+c.hi),"Binary",...columns.filter(c=>c.binary).map(c=>" "+c.v),"End"].join("\n");
 return {lp,columns,rows,X,blocks,state,month,people,dates,base,rest,params,cut,past,hours,segments,covers,strictDuplicates};
}
function decode(m,result){
 const value=v=>result.Columns?.[v]?.Primal;
 if(!result?.Columns||!m.columns.every(c=>Number.isFinite(value(c.v))))return null;
 for(const c of m.columns){const v=value(c.v);if(v<c.lo-1e-5||v>c.hi+1e-5||c.binary&&Math.abs(v-Math.round(v))>1e-5)return null}
 for(const row of m.rows){const t=sum(row.a.map(([v,c])=>value(v)*c));if(row.sense==="="&&Math.abs(t-row.rhs)>1e-4||row.sense==="<="&&t>row.rhs+1e-4||row.sense===">="&&t<row.rhs-1e-4)return null}
 const changes={...m.rest.changes};
 for(const xs of m.X.values()){const chosen=xs.filter(x=>value(x.v)>.5);if(chosen.length!==1)return null;const x=chosen[0];changes[m.people[x.pi].id+"|"+m.dates[x.di]]={code:x.c,site:x.s}}
 return changes
}
function report(m,changes,solverStatus){
 const {state,month,people,dates,params,cut,past,hours,segments,covers}=m,r=state.planificacion?.restricciones||{},merged={...state.roster,...changes},ref=state.planificacion?.referencia||{},he=Object.fromEntries(sites.map(s=>[s,0])),personal=Object.fromEntries(people.map(p=>[p.id,0])),period=Object.fromEntries(people.map((p,i)=>[p.id,past[i]])),gaps=Object.fromEntries(sites.map(s=>[s,0])),support=[],issues=[],localExceptions=[],cycleSummary=[],cycleObservations=[],forceChanges=[],unresolved=[];
 let overlapHours=0,duplicates=0;
 for(const p of people)for(const d of dates){const v=merged[p.id+"|"+d];if(!work(v?.code))continue;const h=hours(v.code,d);personal[p.id]+=h;if(cut.has(d))period[p.id]+=h;if(codes.includes(v.code))he[v.site]+=h}
 for(const d of dates)for(const s of sites){
  const a=people.map(p=>({p,v:merged[p.id+"|"+d]})).filter(x=>x.v?.site===s&&codes.includes(x.v.code));let gap=0,over=0;
  for(const seg of segments){const n=a.filter(x=>covers(x.v.code,seg.a)).length;if(!n)gap+=seg.h;else if(n>1)over+=(n-1)*seg.h}
  gaps[s]+=gap;overlapHours+=over;if(gap>1e-7)issues.push(d+" · "+s+": "+round(gap)+" h nominales sin cobertura.");if(over>1e-7)support.push(d+" · "+s+": "+round(over)+" h de solapamiento residual ("+a.map(x=>x.v.code).join(", ")+").");
  duplicates+=a.length-new Set(a.map(x=>x.v.code)).size
 }
 for(const b of m.blocks){const p=people[b.pi],ds=b.ds.map(i=>dates[i]),vs=ds.map(d=>merged[p.id+"|"+d]),phaseName=vs.some(v=>night(v.code))?"Noche":vs.some(v=>v.code==="B8")?"Mixto":"Día";cycleSummary.push({id:p.id,name:p.name,from:ds[0],to:ds.at(-1),site:vs[0].site,phase:phaseName,pending:0})}
 for(const p of people){let prev=merged[p.id+"|"+P.add(dates[0],-1)]||ref[p.id+"|"+P.add(dates[0],-1)];for(const d of dates){const v=merged[p.id+"|"+d];if(work(prev?.code)&&work(v?.code)&&prev.site!==v.site&&prev.code!=="REM"){const s=d+" · "+p.name+": "+prev.site+" → "+v.site+" ("+v.code+").";localExceptions.push(s);forceChanges.push(s)}prev=v}}
 const em=P.economics(people,r,personal,he),ec=P.economics(people,r,period),rot=P.transitionAudit(state,merged).filter(x=>x.date.startsWith(month+"-")),exceptions=rot.filter(x=>x.ok&&x.exception),invalid=rot.filter(x=>!x.ok),restViolations=P.auditRestCalendar(state,month,merged),cycleViolations=[...new Set([...P.auditCycles(state,month,merged),...P.auditChronology(state,month,merged)])],assignmentViolations=P.auditAssignments(state,month,merged),localViolations=P.auditLocalStability(state,month,merged);
 const mandatory=[...restViolations,...cycleViolations,...assignmentViolations,...invalid.map(x=>x.message)];if(mandatory.length)throw Error("El resultado no superó la auditoría obligatoria: "+mandatory.slice(0,4).join(" · "));
 if(em.cargo>1e-7||ec.cargo>1e-7)issues.push("Objetivo económico por cargo pendiente.");if(em.individual>1e-7||ec.individual>1e-7)issues.push("Objetivo económico individual pendiente.");if(em.local>1e-7)issues.push("Objetivo económico por local pendiente.");
 if(duplicates)issues.push("Duplicidades exactas residuales: "+duplicates+".");
 const rankings=people.map(p=>({id:p.id,name:p.name,home:p.home,cargo:r.cargos?.[p.id]||"operador",h:round(personal[p.id]),cut:round(period[p.id])})).sort((a,b)=>b.h-a.h);
 return {plannerVersion:VERSION,month,solverStatus,strictDuplicates:m.strictDuplicates,overlapHours:round(overlapHours),duplicates,rankings,quality:P.continuity(people,dates,(id,d)=>merged[id+"|"+d]||ref[id+"|"+d],r),economicMonth:em,economicCut:ec,exceptions,invalid,regenerate:true,repairDates:[],support,unresolved,changes,issues,assumptions:m.rest.assumptions||[],he,gaps,cycleObservations,localExceptions,boundaryObservations:[],cycleViolations,restViolations,assignmentViolations,localViolations,blockers:[],forceChanges,cycleSummary,strictCycles:true};
}
function solve(state,month,highs){
 for(const strict of [true,false]){
  const m=build(state,month,strict),res=highs.solve(m.lp,{output_flag:false,time_limit:strict?75:55,mip_rel_gap:.001});
  const changes=decode(m,res);if(changes)return report(m,changes,res.Status)
 }
 throw Error("No se encontró una solución válida con las restricciones vigentes; no se alteró el rol.")
}
g.CCTVExact={build,decode,report,solve};
})(globalThis);
