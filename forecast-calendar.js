"use strict";
(function(g){
const E=g.CCTV,P=g.CCTVPlan,physical=["A8","A12","B8","C8","C12"],other=["DM","PSG","FALTO","P"],sum=a=>a.reduce((s,x)=>s+x,0),mean=a=>a.length?sum(a)/a.length:0,code=v=>v?.code,known=c=>c&&c!=="OTRO"&&(E.shifts[c]||E.conditions[c]),role=(p,r)=>r.cargos?.[p.id]==="operador"?"operador":"asistente";
function peopleFor(state,ctx,x){
 const r=ctx.restricciones||state.planificacion?.restricciones||{},chosen=[];
 for(const [name,count] of [["operador",x.operators],["asistente",x.assistants]]){const known=state.people.filter(p=>role(p,r)===name&&!E.monthDates(ctx.mes).every(d=>["RENUNCIA","CESE","INHABILITADO"].includes(ctx.calendar?.[p.id+"|"+d]?.code)));for(let i=0;i<count;i++)chosen.push(i<known.length?{...known[i],role:name}:{id:"sim-"+name+"-"+i,role:name,home:name==="asistente"?"TPP4":E.sites[i%4],synthetic:true})}
 return chosen
}
function historical(state,ctx,history){
 const first=ctx.mes+"-01",months=[...new Set(Object.keys(history).map(k=>k.split("|")[1]).filter(d=>d&&d<first).map(d=>d.slice(0,7)))].sort(),complete=[],blocks=[];
 for(const m of months){const dates=E.monthDates(m);if(!dates.every(d=>state.people.every(p=>known(code(history[p.id+"|"+d])))))continue;
  const entries=state.people.flatMap(p=>dates.map(d=>code(history[p.id+"|"+d])));
  complete.push({month:m,rest:entries.filter(c=>c==="D").length,vac:entries.filter(c=>c==="VAC").length,peopleVac:state.people.filter(p=>dates.some(d=>code(history[p.id+"|"+d])==="VAC")).length,other:entries.filter(c=>other.includes(c)).length});
 }
 for(const p of state.people){const dates=Object.keys(history).filter(k=>k.startsWith(p.id+"|")).map(k=>k.split("|")[1]).filter(d=>d<first).sort();let start=null,end=null,len=0;
  const flush=()=>{if(len>=7&&len<=30&&known(code(history[p.id+"|"+P.add(start,-1)]))&&code(history[p.id+"|"+P.add(start,-1)])!=="VAC"&&P.add(end,1)<first&&known(code(history[p.id+"|"+P.add(end,1)]))&&code(history[p.id+"|"+P.add(end,1)])!=="VAC")blocks.push(len);start=end=null;len=0};
  for(const d of dates){if(code(history[p.id+"|"+d])!=="VAC"){if(len)flush();continue}if(len&&P.add(end,1)!==d)flush();if(!len)start=d;end=d;len++}if(len)flush();
 }
 const n=Math.max(1,state.people.length);
 return {months:complete.map(x=>x.month),restTeam:mean(complete.map(x=>x.rest)),restPerPerson:mean(complete.map(x=>x.rest))/n,vacTeam:mean(complete.map(x=>x.vac)),peopleVac:mean(complete.map(x=>x.peopleVac)),vacDuration:mean(blocks),blocks:blocks.length,otherTeam:mean(complete.map(x=>x.other)),population:n};
}
function defaults(state,ctx,history,x,stats=historical(state,ctx,history)){
 const chosen=peopleFor(state,ctx,x),ds=E.monthDates(ctx.mes),N=chosen.length;
 const booked=chosen.filter(p=>ds.some(d=>code(ctx.calendar?.[p.id+"|"+d])==="VAC")).length,bookedDays=sum(chosen.map(p=>ds.filter(d=>code(ctx.calendar?.[p.id+"|"+d])==="VAC").length)),fixedOther=sum(chosen.map(p=>ds.filter(d=>other.includes(code(ctx.calendar?.[p.id+"|"+d]))).length));
 const policy=ctx.descansoCorrelativo||state.planificacion?.descansoCorrelativo,strict=!!policy?.desde&&ds.at(-1)>=policy.desde;
 const nominalRest=strict?Math.round(mean(chosen.map((p,i)=>ds.filter((d,j)=>p.synthetic?(j+i)%8===0:ctx.calendar?.[p.id+"|"+d]?.descansoProgramado||ctx.calendar?.[p.id+"|"+d]?.code==="D").length))):null;
 const duration=stats.blocks?Math.max(7,Math.min(30,Math.round(stats.vacDuration))):7;
 return {rest:strict?nominalRest:stats.months.length?Math.round(stats.restPerPerson):0,strict,vacPeople:Math.min(N-booked,Math.max(0,Math.round((stats.vacTeam*N/stats.population-bookedDays)/duration))),vacDays:duration,other:Math.max(0,Math.round(stats.otherTeam*N/stats.population-fixedOther)),booked,bookedDays,fixedOther};
}
function prepare(state,ctx,history,x,stats=historical(state,ctx,history)){
 const ds=E.monthDates(ctx.mes),r=ctx.restricciones||{},people=peopleFor(state,ctx,x),n=people.length,def=defaults(state,ctx,history,x,stats),v={};
 for(const k of ["rest","vacPeople","vacDays","other"])v[k]=x[k]??def[k];if(def.strict)v.rest=def.rest;
 if(!Number.isInteger(v.rest)||v.rest<0||v.rest>ds.length||!Number.isInteger(v.vacPeople)||v.vacPeople<0||v.vacPeople>n-def.booked||!Number.isInteger(v.vacDays)||v.vacDays<7||v.vacDays>30||!Number.isInteger(v.other)||v.other<0||v.other>n*ds.length)throw Error("Revisa los días de descanso, los periodos de vacaciones (7 a 30 días) y las ausencias. Las vacaciones adicionales no pueden superar el personal sin vacaciones registradas.");
 const fixed=people.map(p=>ds.map(d=>{const c=code(ctx.calendar?.[p.id+"|"+d]);return c&&c!=="WORK"&&c!=="D"?c:null})),base=people.map((p,i)=>{
  let streak=0,last=code(history[p.id+"|"+P.add(ds[0],-1)]);if(p.synthetic)return {streak:i%((r.reglas?.jornadas??7)+1),last:null};
  for(let j=1;j<=62;j++){const c=code(history[p.id+"|"+P.add(ds[0],-j)]);if(!c||c==="D"||c==="VAC")break;if(E.shifts[c])streak++}return {streak,last}
 });
 const extra=people.map(()=>new Set()),limit=r.reglas?.jornadas??7,weekend=r.reglas?.finSemana!==false,policy=ctx.descansoCorrelativo||state.planificacion?.descansoCorrelativo,strict=!!policy?.desde&&ds.at(-1)>=policy.desde;
 function line(i){
  let {streak,last}=base[i];return ds.map((d,j)=>{
   let c=fixed[i][j];if(!c){if(strict&&d>=policy.desde){const p=people[i],due=p.synthetic?(j+i)%8===0:P.descansoCorrelativo({descansoCorrelativo:policy},p.id,d,ctx.roster||state.roster);if(due===null)throw Error("Falta ancla de descanso para "+(p.name||p.id));c=due?"D":"WORK"}else c=extra[i].has(j)||streak>=limit||weekend&&last==="D"&&P.day(d)===0?"D":"WORK"}
   if(c==="VAC"||c==="D")streak=0;else if(c==="WORK")streak++;
   last=c;return c
  })
 }
 let rows=people.map((p,i)=>line(i));
 const load=j=>rows.reduce((s,a)=>s+(a[j]!=="WORK"?1:0),0);
 const vacationBlocks=[];
 // Spread contiguous vacation periods by minimizing squared concurrent absences.
 const eligible=people.map((p,i)=>i).filter(i=>!fixed[i].includes("VAC"));
 for(let k=0;k<v.vacPeople;k++){
  let best=null;
  for(const i of eligible){if(vacationBlocks.some(b=>b.i===i))continue;
   for(let j=0;j<=Math.max(0,ds.length-v.vacDays);j++){
    const length=Math.min(v.vacDays,ds.length-j);
    if(fixed[i].slice(j,j+length).some(Boolean))continue;
    const cost=sum(Array.from({length},(_,t)=>rows[i][j+t]==="WORK"?2*load(j+t)+1:0))+(i+1)*.001+j*.00001;
    if(!best||cost<best.cost)best={i,j,length,cost};
   }
  }
  if(!best)throw Error("No es posible ubicar todos los periodos de vacaciones adicionales sin alterar otras condiciones registradas.");
  for(let j=best.j;j<best.j+best.length;j++)fixed[best.i][j]="VAC";
  rows[best.i]=line(best.i);vacationBlocks.push(best)
 }
 // Other absence input is an aggregate of additional unavailable person-days, not a fabricated medical record.
 for(let k=0;k<v.other;k++){let best=null;for(let i=0;i<n;i++)for(let j=0;j<ds.length;j++){if(fixed[i][j]||rows[i][j]!=="WORK")continue;const cost=load(j)*100+fixed[i].filter(c=>c==="SIM_AUSENCIA").length*10+i*.001+j*.00001;if(!best||cost<best.cost)best={i,j,cost}}if(!best)throw Error("No hay suficientes jornadas disponibles para las ausencias adicionales solicitadas.");fixed[best.i][best.j]="SIM_AUSENCIA";rows[best.i]=line(best.i)}
 // Rest target is a minimum desired per person. Mandatory cycle rest is never reduced.
 if(!strict)for(let i=0;i<n;i++){let count=rows[i].filter(c=>c==="D").length,attempt=0;
  while(count<v.rest&&attempt++<ds.length){let best=null;
   for(let j=0;j<ds.length;j++){if(rows[i][j]!=="WORK"||fixed[i][j]||extra[i].has(j))continue;extra[i].add(j);const next=line(i),nr=next.filter(c=>c==="D").length;extra[i].delete(j);if(nr<=count)continue;const cost=load(j)*100+j*.001;if(!best||cost<best.cost)best={j,next,nr,cost}}
   if(!best)break;extra[i].add(best.j);rows[i]=best.next;count=best.nr;
  }
 }
 const cal={...ctx.calendar},statsActual={rest:0,vac:0,other:0,protectedOther:0,work:0,bookedDays:def.bookedDays,vacPeople:0,additionalVac:vacationBlocks.length,additionalVacDays:sum(vacationBlocks.map(b=>b.length)),requested:v,restShort:0,restAbove:0,holidays:ds.filter(d=>ctx.holidays?.[d]||state.holidays?.[d]||P.calendar(+ctx.mes.slice(0,4))[d]).length};
 for(let i=0;i<n;i++){const p=people[i],row=rows[i],rest=row.filter(c=>c==="D").length;if(!strict&&rest<v.rest)statsActual.restShort++;if(!strict&&rest>v.rest)statsActual.restAbove++;statsActual.rest+=rest;statsActual.vac+=row.filter(c=>c==="VAC").length;if(row.includes("VAC"))statsActual.vacPeople++;statsActual.other+=row.filter(c=>c==="SIM_AUSENCIA"||other.includes(c)).length;statsActual.protectedOther+=row.filter(c=>!["WORK","D","VAC","SIM_AUSENCIA",...other].includes(c)).length;statsActual.work+=row.filter(c=>c==="WORK").length;
  for(let j=0;j<ds.length;j++)cal[p.id+"|"+ds[j]]={...ctx.calendar?.[p.id+"|"+ds[j]],code:row[j],site:ctx.calendar?.[p.id+"|"+ds[j]]?.site||p.home,descansoProgramado:strict?(p.synthetic?(j+i)%8===0:P.descansoCorrelativo({descansoCorrelativo:policy},p.id,ds[j],ctx.roster||state.roster)===true):row[j]==="D"};
 }
 return {ctx:{...ctx,calendar:cal},actual:statsActual,defaults:def}
}
g.CCTVForecastCalendar={historical,defaults,prepare};
})(globalThis);
