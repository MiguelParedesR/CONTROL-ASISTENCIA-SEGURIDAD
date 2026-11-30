"use strict";
(function(g){
const E=g.CCTV,P=g.CCTVPlan,VERSION="20.0",sites=E.sites,physical=["A8","A12","B8","C8","C12"],night=c=>c==="C8"||c==="C12",work=c=>!!E.shifts[c],sum=a=>a.reduce((s,v)=>s+v,0),round=x=>Math.round(x*100)/100;
function solve(ctx,{budgetMs=650,seed=0,maxNodes=160000}={}){
 const baseResult={plannerVersion:VERSION,month:ctx.mes,revision:ctx.revision};
 if(ctx.status!=="SEARCH_REQUIRED")return {...baseResult,status:ctx.status,proof:ctx.proof||[],historyIncomplete:ctx.status==="HISTORY_INCOMPLETE"};
 const start=Date.now(),people=ctx.people,r=ctx.restricciones||{},reg=r.reglas||{},cal=ctx.calendar,dates=[...new Set(Object.keys(cal).map(k=>k.split("|")[1]))].sort(),params={...E.defaults,...ctx.rules?.[ctx.mes]},paramsAt=d=>({...E.defaults,...ctx.rules?.[d.slice(0,7)]}),cut=new Set(E.cutDates(ctx.mes));
 const isHoliday=d=>!!(ctx.holidays?.[d]||P.calendar(+d.slice(0,4))[d]),hours=(c,d)=>sum(E.rule(c,isHoliday(d),paramsAt(d)));
 const days=[],blocks=[],map=new Map(),links=[],changes={},late=[],historySite={},historyCode={};let nodes=0,limited=false,seedState=seed>>>0;
 const tick=()=>{nodes++;if(nodes>maxNodes||((nodes&63)===0&&Date.now()-start>=budgetMs)){limited=true;return false}return true};
 const rand=()=>{seedState=(Math.imul(seedState,1664525)+1013904223)>>>0;return seedState/4294967296};
 const allow=(p,d,s,c)=>!(r.localesProhibidos?.[p.id]||[]).includes(s)&&!(r.turnosProhibidos?.[p.id]||[]).includes(c)&&!(night(c)&&(r.sinNoche||[]).includes(p.id))&&(!r.diaFijo?.[p.id]?.dias.includes(P.day(d))||(r.diaFijo[p.id].codigo===c&&r.diaFijo[p.id].local===s));
 const actual=(id,d)=>changes[id+"|"+d]||ctx.roster?.[id+"|"+d];
 for(let pi=0;pi<people.length;pi++){
  const p=people[pi],h=ctx.history?.[p.id]||{},bs=[];
  for(let di=0;di<dates.length;di++){
   const d=dates[di],k=p.id+"|"+d,v=cal[k];if(!v)return {...baseResult,status:"MODEL_INVALID",reason:"Calendario incompleto"};
   if(v.code!=="WORK"){changes[k]={code:v.code,site:v.site};continue}
   const key=pi+"|"+v.cycle;let bi=map.get(key);
   if(bi===undefined){bi=blocks.length;map.set(key,bi);bs.push(bi);blocks.push({pi,ds:[],domain:3});late[bi]=0}
   const b=blocks[bi];b.ds.push(di);b.domain&=v.domain==="night"?2:v.domain==="day"?1:v.domain==="either"?3:0;
   if(!sites.some(s=>["A8","A12","B8"].some(c=>allow(p,d,s,c))))b.domain&=2;
   if(!sites.some(s=>["C8","C12"].some(c=>allow(p,d,s,c))))b.domain&=1;
  }
  for(let i=1;i<bs.length;i++){const a=blocks[bs[i-1]],b=blocks[bs[i]];if(!dates.slice(a.ds.at(-1)+1,b.ds[0]).some(d=>cal[p.id+"|"+d]?.code==="VAC"))links.push([bs[i-1],bs[i]])}
  if(bs.length&&blocks[bs[0]].ds[0]===0&&h.streak>0){for(let j=1;j<=62;j++){const v=ctx.roster?.[p.id+"|"+P.add(dates[0],-j)];if(!v||["D","VAC"].includes(v.code))break;if(v.code==="B8")late[bs[0]]++}}
 }
 const validPattern=(cs,gap=false)=>{
  const occupancy=new Uint8Array(1440);for(const c of cs){const sh=E.shiftFor(c,params),[h,m]=sh.start.split(":").map(Number);for(let i=0;i<Math.round(sh.hours*60);i++){const at=(h*60+m+i)%1440;if(++occupancy[at]>1)return false}}
  return gap?occupancy.some(x=>!x):occupancy.every(x=>x===1);
 };
 const complete=[["A12","C12"],["A8","B8","C8"]].filter(x=>validPattern(x)),incomplete=[["A12"],["A8","B8"]].filter(x=>validPattern(x,true));
 for(let di=0;di<dates.length;di++){
  const d=dates[di],bs=blocks.map((b,i)=>b.ds.includes(di)?i:-1).filter(x=>x>=0),row=ctx.daily.find(x=>x.fecha===d),gap=!!row&&(row.nocturnos_posibles<4||row.disponibles<8),need=gap?3:4,patterns=[];
  function enumerate(si,slots){
   if(si===4){if(slots.length===bs.length)patterns.push(slots);return}
   for(const pat of si===3&&gap?incomplete:complete)enumerate(si+1,slots.concat(pat.map(c=>({site:sites[si],code:c}))));
  }enumerate(0,[]);
  if(!patterns.length)return {...baseResult,status:"INFEASIBLE_PATTERN",proof:[{fecha:d,disponibles:bs.length,motivo:"NO_EXISTE_ESQUEMA_DE_PUESTOS"}]};
  days.push({d,bs,need,patterns,gap});
 }
 const initial=blocks.map(b=>b.domain);
 function propagate(dom){
  let changed=true;
  while(changed){if(!tick())return false;changed=false;
   if(dom.some(x=>!x))return false;
   for(const [a,b] of links){if(dom[a]===2){if(dom[b]===2)return false;if(dom[b]&2){dom[b]&=1;changed=true}}if(dom[b]===2){if(dom[a]===2)return false;if(dom[a]&2){dom[a]&=1;changed=true}}}
   for(const day of days){const min=day.bs.filter(i=>dom[i]===2).length,max=day.bs.filter(i=>dom[i]&2).length;if(min>day.need||max<day.need)return false;
    if(min===day.need)for(const i of day.bs)if(dom[i]===3){dom[i]=1;changed=true}
    if(max===day.need)for(const i of day.bs)if(dom[i]===3){dom[i]=2;changed=true}
   }
  }return true
 }
 const monthHE=people.map(()=>0),cutHE=people.map(p=>{let h=0;for(const d of cut)if(d<dates[0])h+=hours(ctx.roster?.[p.id+"|"+d]?.code,d);return h});
 const prefer=(bi,slot,d)=>{
  const p=people[blocks[bi].pi],prev=actual(p.id,P.add(d,-1)),h=hours(slot.code,d),role=r.cargos?.[p.id]||"operador",rank=role==="asistente"?3:role==="asistente_prioritario"?1:0;
  const stability=work(prev?.code)&&prev.code!=="REM"?(prev.site===slot.site?0:50):0;
  const shiftCost=prev?.code===slot.code?0:2;
  const economic=h*(rank===3?3:rank===1?-.2:-1)+(p.home==="TPP1"?-h:.1*h);
  return stability+shiftCost+economic+rand()*.1
 };
 let answer=null;
 function assignDays(di,dom){
  if(di===days.length){answer=Object.fromEntries(Object.entries(changes).map(([k,v])=>[k,{...v}]));return true}
  if(!tick())return false;const day=days[di],d=day.d,active=day.bs,poss=[];
  for(const slots of day.patterns){
   const options=slots.map(slot=>active.filter(bi=>{
    const b=blocks[bi],p=people[b.pi],prev=actual(p.id,P.add(d,-1)),prevCode=prev?.code||(di===0?ctx.history?.[p.id]?.previous:null);
    if((dom[bi]===2)!==night(slot.code)||!allow(p,d,slot.site,slot.code))return false;
    if(slot.code==="B8"&&late[bi]>=(reg.maxB8??3))return false;
    return P.transition(p.id,prevCode,slot.code,r,paramsAt(P.add(d,-1)),paramsAt(d)).ok;
   }).map(bi=>({bi,cost:prefer(bi,slot,d)})).sort((a,b)=>a.cost-b.cost));
   if(options.some(a=>!a.length))continue;
   poss.push({slots,options,cost:sum(options.map(x=>x[0].cost))});
  }
  poss.sort((a,b)=>a.cost-b.cost);
  for(const {slots,options} of poss){
   const selected=new Array(slots.length),used=new Set();
   function match(){
    if(!tick())return false;
    let i=-1,avail=null;for(let j=0;j<slots.length;j++)if(selected[j]===undefined){const a=options[j].filter(x=>!used.has(x.bi));if(!a.length)return false;if(avail===null||a.length<avail.length){i=j;avail=a}}
    if(i<0){
     for(let j=0;j<slots.length;j++){const bi=selected[j],p=people[blocks[bi].pi],s=slots[j];changes[p.id+"|"+d]={code:s.code,site:s.site};if(s.code==="B8")late[bi]++}
     const yes=assignDays(di+1,dom);
     for(let j=0;j<slots.length;j++){const bi=selected[j],p=people[blocks[bi].pi],s=slots[j];delete changes[p.id+"|"+d];if(s.code==="B8")late[bi]--}
     return yes
    }
    for(const x of avail){selected[i]=x.bi;used.add(x.bi);if(match())return true;used.delete(x.bi);selected[i]=undefined;if(limited)return false}return false
   }
   if(match())return true;if(limited)return false;
  }
  return false
 }
 function search(dom){
  if(!tick()||!propagate(dom))return false;
  let i=-1,best=-1;for(let j=0;j<dom.length;j++)if(dom[j]===3){const b=blocks[j],score=b.ds.length*10+links.filter(z=>z.includes(j)).length;if(score>best){i=j;best=score}}
  if(i<0)return assignDays(0,dom);
  const b=blocks[i],p=people[b.pi],h=ctx.history?.[p.id],preferNight=!h?.last||h.last==="B8",order=preferNight?[2,1]:[1,2];if(seed&&rand()<.25)order.reverse();
  for(const v of order){const next=dom.slice();next[i]=v;if(search(next))return true;if(limited)return false}return false
 }
 search(initial);
 if(!answer)return {...baseResult,status:limited?"SEARCH_LIMIT":"INFEASIBLE_SEARCH",proof:[],nodes,reason:limited?"Búsqueda acotada agotada sin una propuesta válida.":"No existe asignación para las familias, esquemas y restricciones evaluados."};
 const merged={...ctx.roster,...answer},he=Object.fromEntries(sites.map(s=>[s,0])),personal=Object.fromEntries(people.map(p=>[p.id,0])),period=Object.fromEntries(people.map((p,i)=>[p.id,cutHE[i]])),gaps=Object.fromEntries(sites.map(s=>[s,0])),issues=[],localExceptions=[],cycleSummary=[],forceChanges=[];
 for(const p of people)for(const d of dates){const v=answer[p.id+"|"+d];if(!work(v?.code))continue;const h=hours(v.code,d);personal[p.id]+=h;if(cut.has(d))period[p.id]+=h;if(physical.includes(v.code))he[v.site]+=h;const prev=merged[p.id+"|"+P.add(d,-1)];if(work(prev?.code)&&prev.code!=="REM"&&prev.site!==v.site){const t=d+" · "+p.name+": "+prev.site+" → "+v.site+" ("+v.code+").";localExceptions.push(t);forceChanges.push(t)}}
 for(const day of days)for(const s of sites){const codes=people.map(p=>answer[p.id+"|"+day.d]).filter(v=>v?.site===s&&physical.includes(v.code)).map(v=>v.code);const h=24-sum(codes.map(c=>E.shiftFor(c,params).hours));gaps[s]+=h;if(h>0)issues.push(day.d+" · "+s+": "+h+" h nocturnas sin cobertura por capacidad comprobada.")}
 for(const b of blocks){const p=people[b.pi],ds=b.ds.map(i=>dates[i]),vs=ds.map(d=>answer[p.id+"|"+d]);cycleSummary.push({id:p.id,name:p.name,from:ds[0],to:ds.at(-1),site:vs[0].site,phase:vs.some(v=>night(v.code))?"Noche":vs.some(v=>v.code==="B8")?"Mixto":"Día",pending:0})}
 const st={people,roster:ctx.roster,rules:ctx.rules,holidays:ctx.holidays,planificacion:{restricciones:r,vacaciones:ctx.vacaciones,onomasticos:ctx.onomasticos}},rot=P.transitionAudit(st,merged).filter(x=>x.date.startsWith(ctx.mes+"-")),em=P.economics(people,r,personal,he),ec=P.economics(people,r,period);
 if(em.cargo>0||ec.cargo>0)issues.push("Objetivos económicos por cargo aún no optimizados globalmente.");
 if(em.individual>0||ec.individual>0)issues.push("Objetivos económicos individuales aún no optimizados globalmente.");
 return {...baseResult,status:"FEASIBLE",solverStatus:"FEASIBLE",nodes,regenerate:true,strictCycles:true,changes:answer,he,gaps,issues,assumptions:[],support:[],forceChanges,localExceptions,cycleSummary,cycleObservations:[],boundaryObservations:[],cycleViolations:[],restViolations:[],assignmentViolations:[],invalid:rot.filter(x=>!x.ok),exceptions:rot.filter(x=>x.ok&&x.exception),unresolved:[],repairDates:[],quality:P.continuity(people,dates,(id,d)=>merged[id+"|"+d],r),economicMonth:em,economicCut:ec,rankings:people.map(p=>({id:p.id,name:p.name,home:p.home,cargo:r.cargos?.[p.id]||"operador",h:round(personal[p.id]),cut:round(period[p.id])})).sort((a,b)=>b.h-a.h),duplicates:0,overlapHours:0};
}
g.CCTVMotor20={solve};
})(globalThis);
