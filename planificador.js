"use strict";
(function(g){
const E=g.CCTV;if(!E)return;
const add=(d,n)=>new Date(Date.parse(d+"T00:00:00Z")+n*864e5).toISOString().slice(0,10),day=d=>new Date(d+"T00:00:00Z").getUTCDay(),night=c=>c==="C8"||c==="C12",work=c=>!!E.shifts[c],group=c=>night(c)?2:c==="B8"?1:0;
const sum=a=>a.reduce((s,v)=>s+v,0),round=v=>Math.round(v*100)/100;
const patterns=[["A12","C12"],["A8","B8","C8"]];
const exceptionCodes=["B8>A8","B8>A12","C8>B8","C12>B8"];
function transition(id,from,to,restr={},prevParams=E.defaults,nextParams=prevParams){
 if(!work(from)||!work(to))return {ok:true,exception:false};
 const a=from==="REM"?"A12":from,b=to==="REM"?"A12":to,key=a+">"+b,prev=E.shiftFor(from,prevParams),next=E.shiftFor(to,nextParams),minutes=t=>{const [h,m]=t.split(":").map(Number);return h*60+m},rest=24+(minutes(next.start)-minutes(prev.start))/60-prev.hours;
 const exception=exceptionCodes.includes(key),prohibited=(night(a)&&!night(b))||(a==="B8"&&group(b)===0);
 if(rest<8-1e-8)return {ok:false,exception:false,key,rest,reason:"Menos de 8 h entre jornadas"};
 if(exception){const ok=(restr.transicionesPermitidas?.[id]||[]).includes(key);return {ok,exception:ok,key,rest,reason:ok?"Rotación excepcional autorizada":"Rotación no autorizada"}}
 if(prohibited||rest<12-1e-8)return {ok:false,exception:false,key,rest,reason:"Rotación sin descanso suficiente"};
 return {ok:true,exception:false,key,rest};
}
function transitionAudit(state,roster=state.roster){
 const r=state.planificacion?.restricciones||{},out=[],byId=new Map(state.people.map(p=>[p.id,p]));
 for(const [k,v] of Object.entries(roster||{})){
  if(!work(v?.code))continue;const [id,d]=k.split("|"),p=byId.get(id);if(!p)continue;
  const prevDate=add(d,-1),prev=roster[id+"|"+prevDate];if(!work(prev?.code))continue;
  const t=transition(id,prev.code,v.code,r,{...E.defaults,...state.rules?.[prevDate.slice(0,7)]},{...E.defaults,...state.rules?.[d.slice(0,7)]});
  if(!t.ok||t.exception)out.push({id,date:d,key:t.key,rest:t.rest,exception:t.exception,ok:t.ok,message:d+" · "+p.name+": "+t.key.replace(">"," → ")+" ("+round(t.rest)+" h entre jornadas). "+t.reason});
 }
 return out;
}
function newTransitionWarnings(state,next){const before=new Set(transitionAudit(state).map(x=>x.id+"|"+x.date+"|"+x.key+"|"+x.rest+"|"+x.ok));return transitionAudit(state,next).filter(x=>!before.has(x.id+"|"+x.date+"|"+x.key+"|"+x.rest+"|"+x.ok))}

function calendar(year){
 const a=year%19,b=Math.floor(year/100),c=year%100,d=Math.floor(b/4),e=b%4,f=Math.floor((b+8)/25),h=(19*a+b-d-Math.floor((b-f+1)/3)+15)%30,i=Math.floor(c/4),k=c%4,l=(32+2*e+2*i-h-k)%7,m=Math.floor((a+11*h+22*l)/451),n=h+l-7*m+114,easter=year+"-"+String(Math.floor(n/31)).padStart(2,"0")+"-"+String(n%31+1).padStart(2,"0");
 const fixed={"01-01":"Año Nuevo","05-01":"Día del Trabajo","06-07":"Batalla de Arica y Día de la Bandera","06-29":"San Pedro y San Pablo","07-23":"Día de la Fuerza Aérea del Perú","07-28":"Fiestas Patrias","07-29":"Fiestas Patrias","08-06":"Batalla de Junín","08-30":"Santa Rosa de Lima","10-08":"Combate de Angamos","11-01":"Todos los Santos","12-08":"Inmaculada Concepción","12-09":"Batalla de Ayacucho","12-25":"Navidad"};
 const out=Object.fromEntries(Object.entries(fixed).map(([d,n])=>[year+"-"+d,n]));out[add(easter,-3)]="Jueves Santo";out[add(easter,-2)]="Viernes Santo";return out
}
function initialCounter(p,first,lookup,index){
 let streak=0,previous="",phase=0,found=false,known=0,lastPhase=null,prevCycle=null,b8=0,lastWork="",lastSite="",cycleActual=null;
 for(let i=1;i<=62;i++){const d=add(first,-i),c=lookup(p.id,d)?.code;if(i===1)previous=c||"";if(!c)break;known++;if(["D","VAC","RENUNCIA","CESE","INHABILITADO"].includes(c)){found=true;break}if(work(c)){streak++;if(c==="B8")b8++;cycleActual=Math.max(cycleActual??0,group(c));if(lastPhase===null){lastPhase=group(c);lastWork=c;lastSite=lookup(p.id,d)?.site||p.home}}}
 if(!found){if(!known)streak=(index*3)%8;else streak=Math.min(streak,7)}
 if(lastPhase!==null)phase=cycleActual;else{for(let i=known+1;i<=62;i++){const c=lookup(p.id,add(first,-i))?.code;if(work(c)){prevCycle=group(c);break}}phase=prevCycle===null?index%3:(prevCycle+1)%3}
 return {streak:Math.min(streak,7),previous,phase,uncertain:!found,b8,lastWork,lastSite,cycleSite:lastSite,cycleActual}
}
function update(counter,code,site){
 const prev=counter.previous;
 if(["D","VAC","RENUNCIA","CESE","INHABILITADO"].includes(code)){
  if(prev!=="D"&&prev!=="VAC")counter.phase=((counter.cycleActual??counter.phase)+1)%3;
  counter.streak=0;counter.b8=0;counter.cycleSite="";counter.cycleActual=null;
 }else if(work(code)){counter.streak++;if(code==="B8")counter.b8++;counter.cycleActual=Math.max(counter.cycleActual??0,group(code));if(!counter.cycleSite)counter.cycleSite=site||""}
 if(work(code)){counter.lastWork=code;counter.lastSite=site||counter.lastSite||""}else if(code!=="OTRO"){counter.lastWork="";counter.lastSite=""}counter.previous=code
}
function roleOf(r,p){return r.cargos?.[p.id]||"operador"}
function economics(people,r,h,siteHE){
 const ops=people.filter(p=>roleOf(r,p)==="operador"),assist=people.filter(p=>roleOf(r,p)==="asistente"),special=people.find(p=>roleOf(r,p)==="asistente_prioritario"),tpp2=ops.filter(p=>p.home==="TPP2"),top=ops.filter(p=>p.home==="TPP1"),avg=a=>a.length?sum(a.map(p=>h[p.id]||0))/a.length:null;
 const a=avg(assist),b=avg(tpp2),m=special?h[special.id]||0:null;let cargo=0,individual=0,local=0;
 if(r.reglas?.prioridadCargo!==false){
  for(const p of assist)for(const q of ops)cargo+=Math.max(0,.25+(h[p.id]||0)-(h[q.id]||0));
  if(m!==null&&a!==null)cargo+=Math.max(0,.25+a-m)*3;
  if(m!==null&&b!==null)cargo+=Math.max(0,m-b)*4;
 }
 if(r.reglas?.prioridadPersonas!==false)for(const p of top)for(const q of people.filter(x=>x.home!=="TPP1"))individual+=Math.max(0,.25+(h[q.id]||0)-(h[p.id]||0));
 if(siteHE)for(let i=0;i<3;i++)local+=Math.max(0,.25+siteHE[E.sites[i+1]]-siteHE[E.sites[i]]);
 return {cargo,individual,local,asistentes:a,operadoresTPP2:b,prioritario:m,operadores:avg(ops)};
}
function continuity(people,dates,lookup,restr){
 let locales=0,familias=0,rupturas=0,b8Exceso=0,rotacion=0,fuera=0;
 for(const p of people){
  const noNight=(restr.sinNoche||[]).includes(p.id)||["C8","C12"].every(c=>(restr.turnosProhibidos?.[p.id]||[]).includes(c));
  let prev=lookup(p.id,add(dates[0],-1)),phase=null,counts=[0,0,0],seen=false;
  function finish(){if(!seen)return;const next=counts[2]>=Math.max(1,counts[0]+counts[1])?2:counts[1]?1:0;if(phase!==null&&next!==(phase+1)%(noNight?2:3))rotacion++;phase=next;b8Exceso+=Math.max(0,counts[1]-(restr.reglas?.maxB8??3));counts=[0,0,0];seen=false}
  for(const d of dates){const v=lookup(p.id,d);if(!v||!work(v.code)){if(v?.code==="D"||v?.code==="VAC")finish();prev=v;continue}
   counts[group(v.code)]++;seen=true;if(v.site!==p.home&&v.code!=="REM")fuera++;
   if(work(prev?.code)){if(prev.site!==v.site&&prev.code!=="REM"&&v.code!=="REM")locales++;if(group(prev.code)!==group(v.code)){familias++;if(!(group(prev.code)===0&&group(v.code)===1))rupturas++;}}
   prev=v;
  }
  finish();
 }
 return {locales,familias,rupturas,b8Exceso,rotacion,fuera};
}
// La última D registrada antes del mes es la referencia efectiva; una D del propio mes no cambia su secuencia.
function descansoReferencia(cfg,id,d,roster){
 const policy=cfg?.descansoCorrelativo;if(!policy?.desde)return null;let anchor=policy.anclas?.[id]||null;
 const month=d.slice(0,7)+"-01",prefix=id+"|";
 if(roster)for(const [k,v] of Object.entries(roster)){if(v?.code!=="D"||!k.startsWith(prefix))continue;const day=k.slice(prefix.length);if(day<month&&(!anchor||day>anchor))anchor=day}
 return anchor;
}
function descansoCorrelativo(cfg,id,d,roster){
 const policy=cfg?.descansoCorrelativo;if(!policy?.desde||d<policy.desde)return null;
 const manual=policy.manuales?.[id+"|"+d];if(typeof manual==="boolean")return manual;
 const anchor=descansoReferencia(cfg,id,d,roster);if(!anchor)return null;
 const diff=Math.round((Date.parse(d+"T00:00:00Z")-Date.parse(anchor+"T00:00:00Z"))/864e5);
 return Number.isFinite(diff)&&diff>=0?diff%8===0:null;
}
function descansoActivo(cfg,d){return !!cfg?.descansoCorrelativo?.desde&&d>=cfg.descansoCorrelativo.desde}
function proximosDescansos(cfg,id,from,count=4,roster){const out=[];if(!descansoReferencia(cfg,id,from,roster))return out;const start=from<cfg.descansoCorrelativo.desde?cfg.descansoCorrelativo.desde:from;for(let i=0;i<8*count+8&&out.length<count;i++){const d=add(start,i);if(descansoCorrelativo(cfg,id,d,roster))out.push(d)}return out}
// La fuente manual se conserva por fecha; las anclas de meses posteriores siguen siendo la última D real.
function aplicarDescansosManuales(state,flags={}){
 const cfg=state.planificacion,pol=cfg?.descansoCorrelativo;if(!pol?.desde)return state;
 const manuales={...pol.manuales},validMonth=k=>!Array.isArray(state.hojas)||state.hojas.includes(k.split("|")[1]?.slice(0,7));
 const manualCode=c=>c==="D"?true:!c||c==="OTRO"||!!E.shifts[c]?false:null;
 for(const k of Object.keys(manuales)){if(!validMonth(k)||manualCode(state.roster[k]?.code)!==manuales[k])delete manuales[k]}
 for(const [k,c] of Object.entries(flags)){const mark=manualCode(c);if(mark!==null&&validMonth(k))manuales[k]=mark;else delete manuales[k]}
 return {...state,planificacion:{...cfg,descansoCorrelativo:{...pol,manuales}}};
}
// Un pegado representa la programación ingresada por el usuario. Sólo se reajustan
// D provisionales de la hoja siguiente sin turnos físicos; una hoja ya trabajada requiere regeneración.
function recalcularDescansosSiguiente(before,after,month){
 const cfg=after.planificacion||{},changes={},pending=[],affected=[];
 if(!cfg.descansoCorrelativo?.desde)return {changes,pending,affected,month:null};
 const nextMonth=add(E.monthDates(month).at(-1),1).slice(0,7),dates=E.monthDates(nextMonth),hasNext=(after.hojas||[]).includes(nextMonth)||Object.keys(after.roster||{}).some(k=>k.split("|")[1]?.startsWith(nextMonth+"-"));
 for(const p of after.people){
  const oldDates=dates.filter(d=>descansoCorrelativo(cfg,p.id,d,before.roster)===true),newDates=dates.filter(d=>descansoCorrelativo(cfg,p.id,d,after.roster)===true);
  if(oldDates.join("|")===newDates.join("|")||!newDates.length)continue;
  affected.push(p.id);if(!hasNext)continue;
  const cells=dates.map(d=>({d,k:p.id+"|"+d,v:after.roster[p.id+"|"+d]}));
  const wouldChange=cells.some(({d,v})=>v?.code==="D"&&!newDates.includes(d)||(!v?.code&&!g.CCTVBajas?.code(after,p.id,d)&&newDates.includes(d))||E.shifts[v?.code]&&newDates.includes(d));
  if(!wouldChange)continue;
  if(cells.some(({k,v})=>!!E.shifts[v?.code]||typeof cfg.descansoCorrelativo.manuales?.[k]==="boolean")){pending.push(p.id);continue}
  for(const {d,k,v} of cells){
   if(g.CCTVBajas?.code(after,p.id,d))continue;
   if(v?.code==="D"&&!newDates.includes(d))changes[k]=null;
   else if(!v?.code&&newDates.includes(d))changes[k]={code:"D",site:p.home};
  }
 }
 return {changes,pending,affected,month:nextMonth};
}
function descansoLegado(cfg,reg){return cfg?.descansoCorrelativo?{...reg,...(cfg.descansoCorrelativo.legado||{})}:reg}
function validarCambioDescanso(state,k,next){
 const [id,d]=k.split("|"),cfg=state.planificacion;
 if(!descansoActivo(cfg,d)||state.roster?.[k]?.code===next?.code)return;
 const due=descansoCorrelativo(cfg,id,d,state.roster);
 if(due===null){if(next?.code==="D"||work(next?.code))throw Error("Falta el descanso de referencia para "+d+".");return}
 if(next?.code==="D"&&!due)throw Error("Descanso fuera de la secuencia correlativa: "+d+".");
 if(due&&(!next?.code||work(next.code)||next.code==="OTRO"))throw Error("El "+d+" corresponde al descanso correlativo. Conserva D o una condición registrada, no un turno.");
}
function restReason(c,d,reg={}){return reg.finSemana!==false&&c.previous==="D"&&day(add(d,-1))===6?"Fin de semana":c.streak>=(reg.jornadas??7)?"Jornadas consecutivas":null}
function run(state,month,{onlyRests=false,regenerate=false,weight=2,variant=0,allowExceptions=false,scaleOverride=null,roleWeight=1,targetDates=null,seed=0,forced={}}={}){
 const cfg=state.planificacion||{},people=state.people,dates=E.monthDates(month),first=dates[0],changes={},issues=[],assumptions=[],he=Object.fromEntries(E.sites.map(s=>[s,0])),gaps=Object.fromEntries(E.sites.map(s=>[s,0]));
 if(!people.length||people.length>12)throw Error("El generador admite de 1 a 12 operadores.");
 const original=state.roster||{},base={...original},repairDates=new Set(targetDates||[]);if(!targetDates&&!onlyRests&&!regenerate)for(const [k,v] of Object.entries(base))if(k.split("|")[1]?.startsWith(month+"-")&&v.code==="OTRO")repairDates.add(k.split("|")[1]);if(!onlyRests)for(const [k,v] of Object.entries(base))if(k.split("|")[1]?.startsWith(month+"-")&&(regenerate||repairDates.has(k.split("|")[1]))&&(work(v.code)||v.code==="OTRO"))delete base[k];const ref=cfg.referencia||{},vac=cfg.vacaciones||{},on=cfg.onomasticos||{},restr=cfg.restricciones||{},noNight=new Set(restr.sinNoche||[]),fixedDay=restr.diaFijo||{},reg=restr.reglas||{},banSites=restr.localesProhibidos||{},banCodes=restr.turnosProhibidos||{},personal=Object.fromEntries(people.map(p=>[p.id,0])),periodPersonal={...personal},cut=new Set(E.cutDates(month)),paramsCut={...E.defaults,...state.rules?.[month]};
 const lookup=(id,d)=>base[id+"|"+d]||changes[id+"|"+d]||ref[id+"|"+d]||vac[id+"|"+d],counters=people.map((p,i)=>initialCounter(p,first,lookup,i));
 counters.forEach((c,i)=>{if(c.uncertain)assumptions.push(people[i].name+": historial previo incompleto; revisar descanso inicial")});
 const params={...E.defaults,...state.rules?.[month]},paramsAt=d=>({...E.defaults,...state.rules?.[d.slice(0,7)]}),check=(p,from,to,d)=>transition(p.id,from,to,restr,paramsAt(add(d,-1)),paramsAt(d)),usable=t=>t.ok&&(!t.exception||allowExceptions),cal={...calendar(+month.slice(0,4)-1),...calendar(+month.slice(0,4)),...calendar(+month.slice(0,4)+1)},holiday=d=>!!(state.holidays?.[d]||cal[d]);
 const hourCache=new Map(),personalHours=(code,d)=>{const k=code+"|"+Number(holiday(d));if(!hourCache.has(k))hourCache.set(k,sum(E.rule(code,holiday(d),params)));return hourCache.get(k)};for(const p of people)for(const d of cut){if(d.startsWith(month+"-"))continue;const v=original[p.id+"|"+d]||ref[p.id+"|"+d];if(v)periodPersonal[p.id]+=personalHours(v.code,d)}
 const allowed=(p,code,site,d)=>!(banSites[p.id]||[]).includes(site)&&!(banCodes[p.id]||[]).includes(code)&&!(noNight.has(p.id)&&night(code))&&(!fixedDay[p.id]?.dias.includes(day(d))||(fixedDay[p.id].codigo===code&&fixedDay[p.id].local===site));
 const serviceCodes=["A8","B8","C8","A12","C12"],bit=Object.fromEntries(serviceCodes.map((c,i)=>[c,1<<i])),coverage=Array.from({length:32},(_,m)=>{const mins=new Uint8Array(1440);for(const code of serviceCodes)if(m&bit[code]){const s=E.shiftFor(code,params),t=s.start.split(":").map(Number),start=t[0]*60+t[1];for(let k=0;k<Math.round(s.hours*60);k++)mins[(start+k)%1440]=1}return sum(mins)/60});const maskOf=vs=>vs.reduce((m,v)=>m|(bit[v.code]||0),0);const gapCost=(si,h)=>h*(si===3?100000:1000000+(2-si)*1000);const support=[],unresolved=[];
 function validPattern(codes){return codes.every((c,i)=>E.shiftFor(c,params).end===E.shiftFor(codes[(i+1)%codes.length],params).start)}
 if(!patterns.every(validPattern))issues.push("Horarios parametrizados no encadenan 24 h; revisar Parámetros antes de aprobar.");
 for(const d of dates){
  const locked=[],available=[],record={};
  for(let i=0;i<people.length;i++){
   const p=people[i],k=p.id+"|"+d,c=counters[i],old=base[k],v=vac[k],strict=descansoActivo(cfg,d),due=descansoCorrelativo(cfg,p.id,d,state.roster),reason=strict?(due===true?"Descanso correlativo":null):restReason(c,d,descansoLegado(cfg,reg)),birthday=on[p.id]===d.slice(5),f=fixedDay[p.id];
   let value=old?.code?old:null;
   if(strict&&due===null&&!value&&!v){if(!assumptions.some(x=>x.includes(p.name+": falta ancla")))assumptions.push(p.name+": falta ancla de descanso correlativo");if(!onlyRests)throw Error(p.name+": falta ancla de descanso correlativo");continue}
   if(!value&&v)value={code:"VAC",site:p.home};
   if(!value&&reason)value={code:"D",site:p.home};
   if(!value&&birthday)value={code:"CUMP",site:p.home};
   if(value){record[i]=value;locked.push(i);if(!old)changes[k]=value;if(value.code==="OTRO")unresolved.push(d+" · "+p.name+": pendiente OTRO conservado fuera de la ventana de reparación.");
    if(value.code==="D"&&!reason&&(strict||c.streak<(reg.jornadas??7)&&c.previous!=="D"))issues.push(d+" · "+p.name+": descanso existente antes de siete jornadas.");
    if(reason&&work(value.code))issues.push(d+" · "+p.name+": turno existente cuando corresponde descanso.");
    if(work(value.code)&&((banSites[p.id]||[]).includes(value.site)||(banCodes[p.id]||[]).includes(value.code)))issues.push(d+" · "+p.name+": local o turno existente restringido.");
    if(noNight.has(p.id)&&night(value.code))issues.push(d+" · "+p.name+": turno nocturno existente prohibido.");
    if(work(value.code)&&work(c.lastWork)){const t=check(p,c.lastWork,value.code,d);if(!t.ok)issues.push(d+" · "+p.name+": "+t.key.replace(">"," → ")+" existente no autorizada ("+round(t.rest)+" h).")}
    if(reg.finCicloDiurno!==false&&night(value.code)&&work(c.lastWork)&&!night(c.lastWork)&&(c.streak>=(reg.jornadas??7)-1||["D","VAC"].includes((base[p.id+"|"+add(d,1)]||vac[p.id+"|"+add(d,1)])?.code)))issues.push(d+" · "+p.name+": ingreso nocturno existente al cierre de ciclo.");
    if(f?.dias.includes(day(d))&&work(value.code)&&(value.code!==f.codigo||value.site!==f.local))issues.push(d+" · "+p.name+": turno fijo existente incompatible.");
   }else available.push(i)
  }
  if(onlyRests){for(let i=0;i<people.length;i++)update(counters[i],descansoCorrelativo(cfg,people[i].id,d,state.roster)===true?"D":record[i]?.code||"A8");continue}
  const fullMask=available.reduce((m,i)=>m|(1<<i),0),siteOptions=[];
  function eligible(i,code,site){const p=people[i],c=counters[i],f=fixedDay[p.id],must=forced[p.id+"|"+d];if(must&&(must.code!==code||must.site!==site))return false;if(!allowed(p,code,site,d))return false;if(!usable(check(p,c.lastWork,code,d)))return false;const tomorrow=add(d,1),next=forced[p.id+"|"+tomorrow]||base[p.id+"|"+tomorrow]||vac[p.id+"|"+tomorrow];if(work(next?.code)&&!usable(check(p,code,next.code,tomorrow)))return false;if(!next&&f?.dias.includes(day(tomorrow))&&c.streak+1<(reg.jornadas??7)&&on[p.id]!==tomorrow.slice(5)&&!usable(check(p,code,f.codigo,tomorrow)))return false;if(reg.finCicloDiurno!==false&&night(code)&&work(c.lastWork)&&!night(c.lastWork)&&(c.streak>=(reg.jornadas??7)-1||["D","VAC"].includes(next?.code)))return false;if(f?.dias.includes(day(d))&&(code!==f.codigo||site!==f.local))return false;
   // Do not schedule night on the eve of a fixed day unless tomorrow is a known non-work day or due rest.
   if(night(code)&&f&&!night(f.codigo)){for(let delta=1;delta<=7;delta++){const nextDate=add(d,delta),next=base[p.id+"|"+nextDate]||vac[p.id+"|"+nextDate];if((next?.code&&!work(next.code))||c.streak+delta>=(reg.jornadas??7)||on[p.id]===nextDate.slice(5))break;if(f.dias.includes(day(nextDate))&&!usable(check(p,code,f.codigo,nextDate)))return false}}
   for(let delta=2;delta<=7;delta++){const nd=add(d,delta),future=forced[p.id+"|"+nd],known=base[p.id+"|"+nd]||vac[p.id+"|"+nd];if(known?.code&&!work(known.code)||c.streak+delta>=(reg.jornadas??7))break;if(future){if(night(code)&&!night(future.code)&&!usable(check(p,code,future.code,nd)))return false;break}}
   return true
  }
  function preference(i,code,site){const p=people[i],c=counters[i],cycle=reg.continuidadCiclo!==false,canNight=!noNight.has(p.id)&&!["C8","C12"].every(x=>(banCodes[p.id]||[]).includes(x));let phase=c.phase;if(!canNight&&phase===2)phase=0;const mixStart=Math.max(0,(reg.jornadas??7)-(reg.maxB8??3));let want=phase===2?2:phase===1&&c.streak>=mixStart?1:0;const scale=cycle?(scaleOverride??[1,0.65,1.5][variant]):0.12;let s=group(code)===want?0:55*scale;if(c.lastWork&&work(c.lastWork)&&group(c.lastWork)!==group(code))s+=(group(c.lastWork)===0&&group(code)===1&&phase===1&&c.streak>=mixStart?5:95)*scale;if(code==="B8"&&c.b8>=(reg.maxB8??3))s+=75*scale;if(site!==p.home)s+=25*scale;if(c.cycleSite&&site!==c.cycleSite)s+=85*scale;if(c.lastSite&&site!==c.lastSite)s+=100*scale;if(c.lastWork===code)s-=8*scale;if(seed){let h=seed*7919;for(const ch of p.id+d+code+site)h=(Math.imul(h,31)+ch.charCodeAt(0))>>>0;s+=(h%101)/10}const t=check(p,c.lastWork,code,d);if(t.exception)s+=1000;const next=base[p.id+"|"+add(d,1)]||vac[p.id+"|"+add(d,1)];if(work(next?.code)&&check(p,code,next.code,add(d,1)).exception)s+=1000;return s}
  const econ=economics(people,restr,personal),econCut=economics(people,restr,periodPersonal),targetEconomy=cut.has(d)?econCut:econ;
  const cache=new Map();for(const i of available)for(const site of E.sites)for(const code of serviceCodes){if(eligible(i,code,site))cache.set(i+"|"+site+"|"+code,preference(i,code,site))}
  for(let si=0;si<E.sites.length;si++){
   const site=E.sites[si],fixed=locked.filter(i=>record[i].site===site&&work(record[i].code)&&record[i].code!=="REM"),opts=new Map();
   for(const pat of patterns){
    const slots=[...pat],fixedMask=maskOf(fixed.map(i=>record[i]));
    for(const i of fixed){const at=slots.indexOf(record[i].code);if(at>=0)slots.splice(at,1)}
    function rec(j,mask,as,cost,coveredMask){
     if(j===slots.length){const missing=24-coverage[coveredMask],score=cost+gapCost(si,missing);const old=opts.get(mask);if(!old||score<old.score)opts.set(mask,{score,as:[...as],missing,pattern:pat});return}
     const code=slots[j];rec(j+1,mask,as,cost,coveredMask);
     for(const i of available){if(mask&(1<<i)||!cache.has(i+"|"+site+"|"+code))continue;
      const hrs=personalHours(code,d);const priority=si===0?1.8:si===1?1.2:si===2?.6:0;
      // HE weighted by service site, with accumulated feedback; gaps dominate any preference.
      const imbalance=si>0&&he[E.sites[si-1]]<he[site]?1:0;
      const p=people[i],cargo=roleOf(restr,p),rate=(reg.prioridadCargo===false?0:cargo==="asistente"?-4:cargo==="asistente_prioritario"?(targetEconomy.prioritario>=(targetEconomy.operadoresTPP2??Infinity)?-8:targetEconomy.prioritario<=(targetEconomy.asistentes??-1)?3:-1):p.home==="TPP2"?3:1.5)*roleWeight;
      as.push([i,{code,site}]);rec(j+1,mask|(1<<i),as,cost+cache.get(i+"|"+site+"|"+code)-hrs*(priority-imbalance+rate+(reg.prioridadPersonas!==false&&p.home==="TPP1"?weight:0)),coveredMask|bit[code]);as.pop()
     }
    }
    rec(0,0,[],0,fixedMask)
   }
   siteOptions.push(opts)
  }
  let dp=new Map([[0,{score:0,as:[],coverage:[]}]]);
  for(const opts of siteOptions){const next=new Map();for(const [used,v] of dp){let free=fullMask&~used;for(let sub=free;;sub=(sub-1)&free){const o=opts.get(sub);if(o){const mask=used|sub,score=v.score+o.score,old=next.get(mask);if(!old||score<old.score)next.set(mask,{score,as:v.as.concat(o.as),coverage:v.coverage.concat(o)})}if(sub===0)break}}dp=next}
  let best=null;for(const [mask,v] of dp){const leftover=available.filter(i=>!(mask&(1<<i))).length,score=v.score+leftover*10000;if(!best||score<best.score)best={...v,score,mask}}
  if(best)best.as.forEach(([i,v])=>record[i]=v);
  // A worker is never left unassigned merely because the canonical pattern is full.
  // First use legal alternative assignments to close real uncovered intervals; then allow explicit support.
  const masks=Object.fromEntries(E.sites.map(s=>[s,maskOf(Object.values(record).filter(v=>v.site===s))]));
  for(const i of available.filter(i=>!record[i])){
   const p=people[i];let choice=null;
   for(const [si,site] of E.sites.entries())for(const code of serviceCodes){
    if(!cache.has(i+"|"+site+"|"+code))continue;
    const gain=coverage[masks[site]|bit[code]]-coverage[masks[site]],cost=cache.get(i+"|"+site+"|"+code)+(E.shiftFor(code,params).hours>8?35:0)+(site!==p.home?20:0)-gapCost(si,gain);
    if(!choice||cost<choice.cost)choice={code,site,cost,gain};
   }
   if(choice){record[i]={code:choice.code,site:choice.site};masks[choice.site]|=bit[choice.code];if(choice.gain===0)support.push(d+" · "+p.name+": "+choice.code+" en "+choice.site+" (apoyo; no suma cobertura simultánea).")}
   else{record[i]={code:"OTRO",site:p.home};unresolved.push(d+" · "+p.name+": no existe turno/local compatible con las restricciones y la continuidad.");}
  }
  for(const i of available){const p=people[i];changes[p.id+"|"+d]=record[i]}
  for(const [si,site] of E.sites.entries()){const h=24-coverage[masks[site]];if(h>1e-6){gaps[site]+=h;issues.push(d+" · "+site+": "+round(h)+" h nominales sin cobertura.")}}
  for(let i=0;i<people.length;i++){const v=record[i];if(work(v.code)){const h=personalHours(v.code,d);personal[people[i].id]+=h;if(cut.has(d))periodPersonal[people[i].id]+=h;if(v.code!=="REM")he[v.site]+=h}update(counters[i],v.code,v.site)}
 }
 const get=(id,d)=>base[id+"|"+d]||changes[id+"|"+d]||ref[id+"|"+d]||vac[id+"|"+d];
 const actualGet=(id,d)=>base[id+"|"+d]||changes[id+"|"+d]||(!d.startsWith(month+"-")?ref[id+"|"+d]:null);
 // Improve economics using complete overlapping work blocks. Single days are allowed only
 // when the service location and shift family are unchanged for both workers.
 if(!onlyRests){
  const economicScore=(a,b,h)=>{const x=economics(people,restr,a,h),y=economics(people,restr,b);return 2*(x.cargo+y.cargo)+x.individual+y.individual+x.local};
  let q=continuity(people,dates,actualGet,restr);
  function validBlock(p,ds,over){
   const fetch=d=>over[p.id+"|"+d]||get(p.id,d);
   let streak=0,last="";
   for(let i=1;i<=62;i++){const c=fetch(add(ds[0],-i))?.code;if(!c||c==="D"||c==="VAC")break;if(work(c)){streak++;if(!last)last=c}}
   for(const d of ds){const v=fetch(d);if(!allowed(p,v.code,v.site,d)||forced[p.id+"|"+d]&&(forced[p.id+"|"+d].code!==v.code||forced[p.id+"|"+d].site!==v.site))return false;const t=check(p,last,v.code,d);if(!t.ok||t.exception&&!check(p,last,get(p.id,d)?.code,d).exception)return false;const next=fetch(add(d,1));if(reg.finCicloDiurno!==false&&night(v.code)&&work(last)&&!night(last)&&(streak>=(reg.jornadas??7)-1||["D","VAC"].includes(next?.code)))return false;last=v.code;streak++}
   const next=fetch(add(ds.at(-1),1)),t=check(p,last,next?.code,add(ds.at(-1),1));return t.ok&&(!t.exception||check(p,get(p.id,ds.at(-1))?.code,next?.code,add(ds.at(-1),1)).exception);
  }
  for(let pass=0;pass<18;pass++){
   let best=null,oldScore=economicScore(personal,periodPersonal,he);
   if(oldScore<1e-8)break;
   for(let ai=0;ai<people.length;ai++)for(let bi=ai+1;bi<people.length;bi++){
    const a=people[ai],b=people[bi],blocks=[];let block=[];
    for(const d of dates){const x=changes[a.id+"|"+d],y=changes[b.id+"|"+d];if(work(x?.code)&&work(y?.code)&&x.code!=="REM"&&y.code!=="REM"){block.push(d);if(x.site===y.site&&group(x.code)===group(y.code))blocks.push([d]);}else if(block.length){blocks.push(block);block=[]}}
    if(block.length)blocks.push(block);
    for(const ds of blocks){
     if(ds.length===1){const x=changes[a.id+"|"+ds[0]],y=changes[b.id+"|"+ds[0]];if(reg.continuidadCiclo!==false&&(x.site!==y.site||group(x.code)!==group(y.code)))continue}
     const over={},pp={...personal},cc={...periodPersonal};let gainHours=0;
     for(const d of ds){const ka=a.id+"|"+d,kb=b.id+"|"+d,x=changes[ka],y=changes[kb];over[ka]=y;over[kb]=x;const h=personalHours(y.code,d)-personalHours(x.code,d);gainHours+=h;if(cut.has(d)){cc[a.id]+=h;cc[b.id]-=h}}
     pp[a.id]+=gainHours;pp[b.id]-=gainHours;const gain=oldScore-economicScore(pp,cc,he);if(gain<=1e-8||best&&gain<=best.gain)continue;
     if(!validBlock(a,ds,over)||!validBlock(b,ds,over))continue;
     const qq=continuity(people,dates,(id,d)=>over[id+"|"+d]||actualGet(id,d),restr);
     if(reg.continuidadCiclo!==false&&["locales","familias","rupturas","b8Exceso","rotacion","fuera"].some(k=>qq[k]>q[k]))continue;
     best={over,pp,cc,qq,gain}
    }
   }
   if(!best)break;Object.assign(changes,best.over);Object.assign(personal,best.pp);Object.assign(periodPersonal,best.cc);q=best.qq;
  }
 }
 const quality=continuity(people,dates,actualGet,restr),economicMonth=economics(people,restr,personal,he),economicCut=economics(people,restr,periodPersonal);
 if(!onlyRests){
  if(economicMonth.cargo>0)issues.push("Distribución por cargo del mes no alcanzada íntegramente; revisar horas de asistentes y operador TPP2.");
  if(economicCut.cargo>0)issues.push("Distribución por cargo del corte 19–18 no alcanzada íntegramente.");
  if(economicMonth.individual>0||economicCut.individual>0)issues.push("Prioridad individual TPP1 no alcanzada en todo el mes/corte.");
  if(economicMonth.local>0)issues.push("Prioridad económica por local no alcanzada íntegramente.");
 }
 if(!onlyRests){support.length=0;for(const d of dates)for(const site of E.sites){const assigned=people.map(p=>({p,v:base[p.id+"|"+d]||changes[p.id+"|"+d]})).filter(x=>x.v?.site===site&&bit[x.v.code]);let coveredMask=0;assigned.sort((a,b)=>Number(!base[a.p.id+"|"+d]?.code)-Number(!base[b.p.id+"|"+d]?.code)||E.shiftFor(b.v.code,params).hours-E.shiftFor(a.v.code,params).hours);for(const x of assigned){const next=coveredMask|bit[x.v.code];if(coverage[next]===coverage[coveredMask])support.push(d+" · "+x.p.name+": "+x.v.code+" en "+site+" (solapamiento residual; revisar esquema de cobertura).");coveredMask=next}}}
 const rotations=onlyRests?[]:transitionAudit(state,{...original,...changes}).filter(x=>x.date.startsWith(month+"-")||x.date===add(dates.at(-1),1));const exceptions=rotations.filter(x=>x.ok&&x.exception),invalid=rotations.filter(x=>!x.ok);for(const x of invalid)if(!issues.some(y=>y.includes(x.date)&&y.includes(x.key.replace(">"," → "))))issues.push(x.message);const rankings=people.map(p=>({id:p.id,name:p.name,home:p.home,cargo:roleOf(restr,p),h:round(personal[p.id]),cut:round(periodPersonal[p.id])})).sort((a,b)=>b.h-a.h);
 return {rankings,quality,economicMonth,economicCut,exceptions,invalid,regenerate,repairDates:[...repairDates],support,unresolved,changes,issues:issues.concat(unresolved),assumptions,he:Object.fromEntries(Object.entries(he).map(([k,v])=>[k,round(v)])),gaps,onlyRests}
}
function generateLegacy(state,month,options={}){
 if(options.onlyRests)return run(state,month,options);
 const reg=state.planificacion?.restricciones?.reglas||{},dates=E.monthDates(month),enabled=Object.values(state.planificacion?.restricciones?.transicionesPermitidas||{}).some(a=>a.length);
 const score=r=>{const g=r.gaps,q=r.quality,x=r.economicMonth,y=r.economicCut,critical=g.TPP1+g.TPP2+g.TPP3;
  return [r.invalid.length,critical,g.TPP1,g.TPP2,g.TPP3,g.TPP4,r.unresolved.length,r.exceptions.length,r.support.length,...(reg.continuidadCiclo===false?[]:[q.rupturas*12+q.locales*5+q.rotacion*4+q.b8Exceso*4+(x.cargo+y.cargo)*.75,q.locales,q.familias]),x.cargo+y.cargo,x.individual+y.individual,x.local,q.fuera]};
 const better=(a,b)=>!b||a.some((v,i)=>v<b[i]-1e-8&&a.slice(0,i).every((x,j)=>Math.abs(x-b[j])<1e-8));
 let best=null,bs=null;
 const variants=[[1,1,0],[.65,1,1],[1.5,1,2],[.25,1,1],[.1,2,2],[.55,3,3],[.18,4,17],[.75,2,29],[.35,5,41]];
 for(const allowExceptions of (enabled?[false,true]:[false]))for(const [scaleOverride,roleWeight,seed] of variants){
  const r=run(state,month,{...options,variant:seed%3,allowExceptions,scaleOverride,roleWeight,seed,weight:3}),s=score(r);
  if(better(s,bs)){best=r;bs=s}
 }
 // Reopen a bounded work window around a residual coverage gap. Existing non-work
 // conditions and dates outside the requested generation scope remain immutable.
 const originalDates=best.repairDates,scope=new Set(options.regenerate?dates:dates.filter(d=>originalDates.includes(d)||state.people.every(p=>!work(state.roster?.[p.id+"|"+d]?.code))));
 for(let pass=0;pass<3;pass++){
  const bad=Array.from(new Set(best.issues.filter(x=>x.includes("h nominales sin cobertura")||x.includes("no existe turno/local compatible")||x.includes("pendiente OTRO conservado")).map(x=>x.slice(0,10)))).filter(d=>scope.has(d));
  if(!bad.length)break;let improved=false;
  for(const d of bad.slice(0,8)){
   const targetDates=dates.filter(x=>scope.has(x)&&x>=add(d,-4)&&x<=add(d,1));if(!targetDates.length)continue;
   const working={...state,roster:{...state.roster,...best.changes}};
   for(const [scaleOverride,roleWeight,seed] of [[.25,1,7+pass],[.7,2,13+pass],[1.2,1,23+pass]]){
    const r=run(working,month,{targetDates,allowExceptions:enabled,scaleOverride,roleWeight,seed,variant:1,weight:3});
    const v={...r,changes:{...best.changes,...r.changes},repairDates:originalDates,regenerate:!!options.regenerate};
    const ss=score(v);if(better(ss,bs)){best=v;bs=ss;improved=true}
   }
  }
  if(!improved)break
 }
 // Target remaining critical gaps: select a specific missing interval and test a
 // compatible employee over a multi-day window. Do not change any non-work condition.
 for(let pass=0;pass<2;pass++){
  const critical=best.issues.filter(x=>/TPP[123]: .*h nominales sin cobertura/.test(x));if(!critical.length)break;let improved=false;
  for(const issue of critical.slice(0,4)){
   const d=issue.slice(0,10),site=issue.match(/TPP[123]/)?.[0];if(!scope.has(d))continue;
   const working={...state,roster:{...state.roster,...best.changes}},params={...E.defaults,...state.rules?.[month]},covered=new Uint8Array(1440);
   const fill=(v,bits)=>{if(!v||!work(v.code)||v.code==="REM")return;const sh=E.shiftFor(v.code,params),[h,m]=sh.start.split(":").map(Number);for(let i=0;i<Math.round(sh.hours*60);i++)bits[(h*60+m+i)%1440]=1};
   for(const p of state.people){const v=working.roster[p.id+"|"+d];if(v?.site===site)fill(v,covered)}
   const r=state.planificacion?.restricciones||{},candidates=[];
   for(const p of state.people){const v=working.roster[p.id+"|"+d],f=r.diaFijo?.[p.id];if(!work(v?.code)&&v?.code!=="OTRO"||v?.site===site|| (r.localesProhibidos?.[p.id]||[]).includes(site))continue;
    for(const code of ["A8","B8","C8","A12","C12"]){if((r.turnosProhibidos?.[p.id]||[]).includes(code)||night(code)&&(r.sinNoche||[]).includes(p.id)||f?.dias.includes(day(d))&&(f.codigo!==code||f.local!==site))continue;
     const bits=new Uint8Array(covered);fill({code},bits);const gain=sum(bits)-sum(covered);if(gain<=0)continue;candidates.push({p,code,gain,score:gain+(p.home===site?120:0)+(v?.code===code?60:0)})}
   }
   candidates.sort((a,b)=>b.score-a.score);
   for(const c of candidates.slice(0,7)){
    const targetDates=dates.filter(x=>scope.has(x)&&x>=add(d,-6)&&x<=add(d,2));
    const forced={[c.p.id+"|"+d]:{code:c.code,site}},a=run(working,month,{targetDates,forced,allowExceptions:enabled,scaleOverride:.35,roleWeight:2,seed:71+pass,variant:1,weight:3});
    const v={...a,changes:{...best.changes,...a.changes},repairDates:originalDates,regenerate:!!options.regenerate},ss=score(v);
    if(better(ss,bs)){best=v;bs=ss;improved=true;break}
   }
  }
  if(!improved)break
 }
 return best
}

// V15: the decision unit is a complete work cycle, not a single daily slot.
// Each candidate has one physical site and one family: day, day+late, or night.
// Daily durations may vary, but the family cannot be cut into a night shift.
function auditCycles(state,month,roster){
 const out=[],dates=E.monthDates(month),r=state.planificacion?.restricciones||{},maxB=r.reglas?.maxB8??3;
 for(const p of state.people){let active=[],previousNight=false;
  function finish(){if(!active.length)return;const n=active.filter(v=>night(v.code)).length,b=active.filter(v=>v.code==="B8").length;
   if(n&&n!==active.length)out.push(active[0].date+" · "+p.name+": ciclo mezcla noche con día/tarde.");
   if(n&&previousNight)out.push(active[0].date+" · "+p.name+": ciclos nocturnos consecutivos.");
   if(b>maxB)out.push(active[0].date+" · "+p.name+": excede máximo B8 por ciclo.");
   previousNight=n>0;active=[];
  }
  for(const d of dates){const v=roster[p.id+"|"+d];if(v?.code==="D"||v?.code==="VAC"||descansoCorrelativo(state.planificacion,p.id,d,state.roster)===true){finish();if(v?.code==="VAC")previousNight=false;}else if(work(v?.code))active.push({...v,date:d})}finish();
 }return out;
}
function auditRestCalendar(state,month,roster){
 const cfg=state.planificacion||{},reg=cfg.restricciones?.reglas||{},limit=reg.jornadas??7,dates=E.monthDates(month),out=[],original=state.roster||{},ref=cfg.referencia||{},vac=cfg.vacaciones||{};
 for(const p of state.people){
  const key=d=>p.id+"|"+d,prior=d=>original[key(d)]||ref[key(d)]||(vac[key(d)]?{code:"VAC"}:null);
  let count=0,anchor=false,previous=prior(add(dates[0],-1))?.code;
  for(let n=1;n<=62;n++){
   const c=prior(add(dates[0],-n))?.code;if(!c||c==="OTRO")break;
   if(c==="D"||c==="VAC"){anchor=true;break}if(work(c))count++;
  }
  if(!anchor&&!cfg.descansoCorrelativo?.anclas?.[p.id])out.push(dates[0]+" · "+p.name+": no se puede verificar el contador inicial; falta un descanso/vacación previo documentado.");
  for(const d of dates){
   const k=key(d),c=roster[k]?.code,requiredVac=original[k]?.code==="VAC"||!!vac[k];
   const strict=descansoActivo(cfg,d),cadence=descansoCorrelativo(cfg,p.id,d,original),legacy=descansoLegado(cfg,reg),due=strict?cadence:count>=(legacy.jornadas??limit)||(legacy.finSemana!==false&&previous==="D"&&day(add(d,-1))===6);
   if(strict&&cadence===null&&(!c||work(c)||c==="D")){out.push(d+" · "+p.name+": falta ancla de descanso correlativo.");continue}
   if(requiredVac&&c!=="VAC")out.push(d+" · "+p.name+": vacaciones registradas no conservadas.");
   if(!requiredVac&&c==="VAC")out.push(d+" · "+p.name+": vacaciones nuevas sin respaldo.");
   if(c==="VAC"){count=0;previous=c;continue}
   if(c==="D"){if(!due)out.push(d+" · "+p.name+(strict?": descanso fuera de la secuencia correlativa.":": descanso anticipado ("+count+" de "+limit+" jornadas)."));count=0}
   else if(work(c)){if(due)out.push(d+" · "+p.name+": trabaja cuando corresponde descanso.");count++}
   else if(!c||c==="OTRO")out.push(d+" · "+p.name+": jornada sin resolver; contador no verificable.");
   previous=c;
  }
 }return out
}
function auditLocalStability(state,month,roster){
 const cfg=state.planificacion||{},original=state.roster||{},ref=cfg.referencia||{},dates=E.monthDates(month),out=[];
 for(const p of state.people){
  const key=d=>p.id+"|"+d;let site="";
  for(let n=1;n<=62;n++){const v=original[key(add(dates[0],-n))]||ref[key(add(dates[0],-n))];if(!v||v.code==="D"||v.code==="VAC")break;if(work(v.code)&&v.code!=="REM"){site=v.site;break}}
  for(const d of dates){const v=roster[key(d)];if(v?.code==="D"||v?.code==="VAC"){site="";continue}
   if(work(v?.code)&&v.code!=="REM"){if(site&&v.site!==site)out.push(d+" · "+p.name+": cambio de local dentro del ciclo ("+site+" → "+v.site+").");if(!site)site=v.site}
  }
 }return out
}

function chronologicalState(state,month){
 const filter=o=>Object.fromEntries(Object.entries(o||{}).filter(([k])=>(k.split("|")[1]||"").slice(0,7)<=month));
 return {...state,roster:filter(state.roster),planificacion:{...state.planificacion,referencia:filter(state.planificacion?.referencia),vacaciones:filter(state.planificacion?.vacaciones)}}
}
function auditChronology(state,month,roster){
 const dates=E.monthDates(month),cfg=state.planificacion||{},r=cfg.restricciones||{},out=[],max=r.reglas?.maxB8??3;
 for(const p of state.people){
  const k=d=>p.id+"|"+d,lookup=d=>roster[k(d)]||cfg.referencia?.[k(d)];
  let anchor=[],prior=[],afterRest=false,reset=false;
  for(let i=1;i<=62;i++){const d=add(dates[0],-i),v=lookup(d);if(!v)break;if(v.code==="VAC"){reset=true;break}if(v.code==="D"){if(afterRest&&prior.length)break;afterRest=true;continue}if(work(v.code))(afterRest?prior:anchor).unshift(v)}
  let last=anchor.at(-1)?.code??null,late=anchor.filter(v=>v.code==="B8").length,previousNight=!reset&&night(prior.at(-1)?.code),inCycle=anchor.length>0;
  for(const d of dates){const v=roster[k(d)];if(!v)continue;
   if(v.code==="D"||v.code==="VAC"){if(inCycle)previousNight=night(last);if(v.code==="VAC")previousNight=false;last=null;late=0;inCycle=false;continue}
   if(!work(v.code))continue;
   if(v.code==="REM")out.push(d+" · "+p.name+": REM no autorizado por regeneración.");
   if(inCycle&&last!==null&&night(last)!==night(v.code))out.push(d+" · "+p.name+": cambio día/noche dentro del ciclo.");
   if(!inCycle&&previousNight&&night(v.code))out.push(d+" · "+p.name+": noche consecutiva respecto al ciclo anterior.");
   if(v.code==="B8"&&++late>max)out.push(d+" · "+p.name+": supera "+max+" B8 contando el mes anterior.");
   last=v.code;inCycle=true;
  }
 }return out
}
function auditAssignments(state,month,roster){
 const r=state.planificacion?.restricciones||{},out=[];
 for(const p of state.people)for(const d of E.monthDates(month)){const k=p.id+"|"+d,v=roster[k],old=state.roster?.[k],fixed=r.diaFijo?.[p.id];
  if(old?.code==="VAC"||state.planificacion?.vacaciones?.[k]){if(v?.code!=="VAC")out.push(d+" · "+p.name+": vacaciones no conservadas.");continue}
  if(!v?.code||v.code==="OTRO"||v.code==="REM"){out.push(d+" · "+p.name+": no existe turno físico o condición válida.");continue}
  if(!work(v.code))continue;
  if((r.localesProhibidos?.[p.id]||[]).includes(v.site)||(r.turnosProhibidos?.[p.id]||[]).includes(v.code)||night(v.code)&&(r.sinNoche||[]).includes(p.id)||fixed?.dias.includes(day(d))&&(fixed.codigo!==v.code||fixed.local!==v.site))out.push(d+" · "+p.name+": incumple restricción individual.")
 }return out
}

function generateCycles(state,month,options={}){
 state=chronologicalState(state,month);const profile=options.profile||0;
 const people=state.people,dates=E.monthDates(month),r=state.planificacion?.restricciones||{},reg=r.reglas||{},cfg=state.planificacion||{},original=state.roster||{},ref=cfg.referencia||{},vac=cfg.vacaciones||{},params={...E.defaults,...state.rules?.[month]},cut=new Set(E.cutDates(month)),sites=E.sites,codes=["A8","B8","C8","A12","C12"],bit=Object.fromEntries(codes.map((c,i)=>[c,1<<i])),index=Object.fromEntries(dates.map((d,i)=>[d,i])),maxB=reg.maxB8??3,jornadas=reg.jornadas??7;
 if(!people.length||people.length>12)throw Error("El generador admite de 1 a 12 colaboradores.");
 const stripped={...original};for(const [k,v] of Object.entries(stripped))if(k.split("|")[1]?.startsWith(month+"-")&&(work(v.code)||v.code==="OTRO"||v.code==="D"))delete stripped[k];
 const rest=run({...state,roster:stripped},month,{onlyRests:true}),base={...stripped,...rest.changes},changes={...rest.changes},issues=[],assumptions=rest.assumptions.slice(),blocks=[],byPerson=[],paramsAt=d=>({...E.defaults,...state.rules?.[d.slice(0,7)]}),lookup=(id,d)=>base[id+"|"+d]||(!d.startsWith(month+"-")?ref[id+"|"+d]:null)||vac[id+"|"+d];
 const cal={...calendar(+month.slice(0,4)-1),...calendar(+month.slice(0,4)),...calendar(+month.slice(0,4)+1)},holiday=d=>!!(state.holidays?.[d]||cal[d]),hrs=(c,d)=>sum(E.rule(c,holiday(d),params)),hourTable=dates.map(d=>Object.fromEntries(codes.map(c=>[c,hrs(c,d)])));
 const cov=Array.from({length:32},(_,m)=>{const a=new Uint8Array(1440);for(const c of codes)if(m&bit[c]){const sh=E.shiftFor(c,params),[h,n]=sh.start.split(":").map(Number);for(let j=0;j<Math.round(sh.hours*60);j++)a[(h*60+n+j)%1440]=1}return sum(a)/60});
 const noNight=p=>(r.sinNoche||[]).includes(p.id)||["C8","C12"].every(c=>(r.turnosProhibidos?.[p.id]||[]).includes(c));
 const fixed=(p,d)=>r.diaFijo?.[p.id]?.dias.includes(day(d))?r.diaFijo[p.id]:null;
 const allowed=(p,d,c,s)=>!(r.localesProhibidos?.[p.id]||[]).includes(s)&&!(r.turnosProhibidos?.[p.id]||[]).includes(c)&&!(night(c)&&noNight(p))&&(!fixed(p,d)||(fixed(p,d).codigo===c&&fixed(p,d).local===s));
 const prevLookup=(p,d)=>lookup(p.id,d),phaseOf=cs=>cs.length?group(cs.at(-1).code):null;
 function history(p){
  let current=[],prior=[],inPrior=false;
  for(let i=1;i<=62;i++){const d=add(dates[0],-i),v=prevLookup(p,d);if(!v)break;if(v.code==="VAC"){break}if(v.code==="D"||descansoCorrelativo(cfg,p.id,d,state.roster)===true){if(inPrior&&prior.length)break;inPrior=true;continue}if(work(v.code))(inPrior?prior:current).unshift({...v,date:d});}
  return {current,prior,phase:phaseOf(prior)};
 }
 for(let pi=0;pi<people.length;pi++){
  const p=people[pi],hist=history(p),list=[],cur=[];let first=true,reset=lookup(p.id,add(dates[0],-1))?.code==="VAC";
  function flush(){
   if(!cur.length)return;
   const anchor=first?hist.current:[],previous=first&&!reset?hist.phase:null;
   const b={pi,p,ds:cur.splice(0),anchor,previous,options:[],prev:list.length?list.at(-1):null,next:null,reset};
   if(b.prev!==null)blocks[b.prev].next=blocks.length;
   list.push(blocks.length);blocks.push(b);first=false;reset=false;
  }
  for(const d of dates){const v=base[p.id+"|"+d];if(v?.code==="D"||v?.code==="VAC"||["RENUNCIA","CESE","INHABILITADO"].includes(v?.code)||descansoCorrelativo(cfg,p.id,d,state.roster)===true){flush();first=false;if(["VAC","RENUNCIA","CESE","INHABILITADO"].includes(v?.code))reset=true;continue}if(v?.code&&!work(v.code))continue;cur.push(d)}flush();
  // If the month begins with a rest, the first new work cycle follows the last known cycle.
  if(list.length&&!blocks[list[0]].anchor.length&&!blocks[list[0]].reset){blocks[list[0]].previous=phaseOf(hist.current)??hist.phase}
  byPerson.push(list);
 }
 const past=people.map(p=>{let h=0;for(const d of cut)if(!d.startsWith(month+"-")){const v=original[p.id+"|"+d]||ref[p.id+"|"+d];if(v)h+=hrs(v.code,d)}return h});
 function candidate(b,phase,site,tail,style){
  const {p,ds,anchor}=b,ac=phaseOf(anchor),aB=anchor.filter(x=>x.code==="B8").length;
  if(anchor.length&&phase!==ac&&!(ac===0&&phase===1))return;
  if(phase===2&&noNight(p))return;
  if(phase===1&&(r.turnosProhibidos?.[p.id]||[]).includes("B8"))return;
  if(profile===0&&anchor.length&&site!==anchor.at(-1).site&&anchor.at(-1).code!=="REM")return;
  if(anchor.length&&night(anchor.at(-1).code)&&phase!==2)return;
  if(anchor.at(-1)?.code==="B8"&&phase!==1)return;
  // A mixed cycle has a day segment followed by at most maxB late shifts.
  if(phase===1&&(tail<1||tail>maxB||tail<aB))return;
  const remainingLate=phase===1?Math.max(0,tail-aB):0;
  // Do not treat the end of the visible sheet as the end of the work cycle.
  let continuation=ds.at(-1)===dates.at(-1)?Math.max(0,jornadas-anchor.length-ds.length):0,futureFirst=null;
  const beginLate=anchor.length&&aB>0?0:Math.max(0,ds.length+continuation-remainingLate);
  const lateException=phase===1&&anchor.length&&aB>0&&ds.length>remainingLate&&(r.transicionesPermitidas?.[p.id]||[]).includes("B8>A8");
  if(phase===1&&anchor.length&&aB>0&&ds.length>remainingLate&&!lateException)return;
  if(phase===1&&!anchor.length&&beginLate===0&&ds.length>(profile===0?1:maxB))return;if(phase===1&&futureFirst?.code==="B8"&&remainingLate===0)return;
  let last=anchor.at(-1),pending=0,ex=0,he=0,cutHE=0,arr=[],localCost=anchor.length&&anchor.at(-1).site!==site?ds.length:0;
  for(let j=0;j<ds.length;j++){
   const d=ds[j],di=index[d],fam=phase===2?2:phase===1&&j>=beginLate&&!(lateException&&j>=remainingLate)?1:0;
   const f=fixed(p,d),long=style===1||style===2&&j%2===0||style===3&&j%2===1||style>=4&&j===style-4;
   let choices=fam===2?(long?["C12","C8"]:["C8","C12"]):fam===1?["B8"]:(long?["A12","A8"]:["A8","A12"]);
   if(f){choices=choices.filter(c=>c===f.codigo);if(!choices.length&&!anchor.length)return; if(f.local!==site&&!anchor.length)return;}
   const nextDate=add(d,1),future=null;
   let found=null;
   for(const c of choices){
    if(!allowed(p,d,c,site))continue;
    const t=last&&last.date===add(d,-1)?transition(p.id,last.code,c,r,paramsAt(last.date),paramsAt(d)):{ok:true,exception:false};
    if(!t.ok)continue;
    if(work(future?.code)&&!transition(p.id,c,future.code,r,paramsAt(d),paramsAt(nextDate)).ok)continue;
    found={code:c,site,date:d,exception:t.exception};break
   }
   if(!found){if(!anchor.length)return;pending++;arr.push({di,fam,code:"OTRO",site:p.home,mask:0,h:0});continue}
   last=found;if(found.exception)ex++;
   const h=hourTable[di][found.code];he+=h;if(cut.has(d))cutHE+=h;
   arr.push({di,fam,code:found.code,site,mask:bit[found.code],h});
   // El local habitual no es una preferencia de asignación.
  }
  return {phase,site,arr,pending,ex,he,cutHE,localCost,tail}
 }
 for(const b of blocks){
  const uniq=new Set();
  for(const phase of [0,1,2])for(const site of sites)for(const tail of (phase===1?Array.from({length:maxB},(_,i)=>i+1):[0]))for(let style=0;style<4+b.ds.length;style++){
   const o=candidate(b,phase,site,tail,style);if(!o)continue;const k=phase+"|"+site+"|"+o.arr.map(x=>x.code).join(",");if(!uniq.has(k)){uniq.add(k);b.options.push(o)}
  }
  if(!b.options.length){b.options.push({phase:phaseOf(b.anchor)??0,site:b.p.home,arr:b.ds.map(d=>({di:index[d],code:"OTRO",site:b.p.home,mask:0,h:0})),pending:b.ds.length,ex:0,he:0,cutHE:0,localCost:0,tail:0});}
 }
 // Consecutive night cycles are never generated. Historical locked nights may
 // conflict with the continuation; in that case leave the conflicting cycle pending.
 const fallback=b=>({phase:0,site:b.p.home,arr:b.ds.map(d=>({di:index[d],code:"OTRO",site:b.p.home,mask:0,h:0})),pending:b.ds.length,ex:0,he:0,cutHE:0,localCost:0,tail:0});
 for(const b of blocks){b.requiredNight=b.options.every(o=>o.phase===2&&o.pending===0);if(b.options.some(o=>o.pending===0))b.options=b.options.filter(o=>o.pending===0)}
 let rng=184873+profile*81239;const rand=()=>{rng=(Math.imul(rng,1664525)+1013904223)>>>0;return rng/4294967296};
 const expected=(p,prev)=>prev===null?null:(r.turnosProhibidos?.[p.id]||[]).includes("B8")&&noNight(p)?0:prev===0?1:prev===1?(noNight(p)?0:2):0;
 const compatible=(sel,i,o)=>{
  const b=blocks[i],prev=b.prev!==null?sel[b.prev]:null,next=b.next!==null?sel[b.next]:null,prior=b.reset?null:(prev?.phase??b.previous);
  if(!b.anchor.length&&prior===2&&o.phase===2)return false;
  if(b.next!==null&&!blocks[b.next].reset&&(next?.phase===2||blocks[b.next].requiredNight)&&o.phase===2)return false;
  return true
 };
 // Optimización conjunta de ciclos completos por cobertura efectiva.
 const count=blocks.length,duration=codes.map(c=>E.shiftFor(c,params).hours),codeIx=Object.fromEntries(codes.map((c,i)=>[c,i]));
 const gapWeight=profile===2?[11000,10500,10000,300]:profile===3?[10100,10050,10000,100]:[10040,10020,10000,600];
 const pools=blocks.map(b=>{const groups=new Map();for(const o of b.options){const key=o.site+"|"+o.phase+"|"+o.pending;const a=groups.get(key)||[];const covers=(x,y)=>x.arr.every((v,j)=>cov[v.mask|y.arr[j].mask]===cov[v.mask]);if(a.some(x=>covers(x,o)))continue;groups.set(key,a.filter(x=>!covers(o,x)).concat(o))}return [...groups.values()].flat()});
 const neighbours=blocks.map((b,i)=>blocks.map((a,j)=>j!==i&&a.p.id!==b.p.id&&a.ds.some(d=>b.ds.includes(d))?j:-1).filter(j=>j>=0));
 let best=null,bestScore=Infinity;
 for(let restart=0;restart<(profile===0?16:8);restart++){
  const sel=[],cnt=new Int16Array(dates.length*4*5);let cost=0;
  function bucket(k){let m=0,h=0;for(let z=0;z<5;z++){const n=cnt[k*5+z];if(n){m|=1<<z;h+=n*duration[z]}}return (24-cov[m])*gapWeight[k%4]+(h-cov[m])*25;}
  function edge(i){const b=blocks[i],o=sel[i];if(!o)return 0;const prev=b.prev===null?null:sel[b.prev],prior=b.reset?null:(prev?.phase??b.previous);return (!b.anchor.length&&prior!==null&&o.phase!==expected(b.p,prior)?(profile===0?35:100):0)+(prev&&prev.site!==o.site?4:0)+o.localCost*(profile===0?0:45);}
  function stat(o){return o?o.pending*1e8+o.ex*15+(o.phase===1?Math.max(0,3-o.tail)*2:0):0}
  function touch(o,sign){if(!o)return;for(const v of o.arr){if(!v.mask)continue;const k=v.di*4+sites.indexOf(v.site),z=codeIx[v.code],old=bucket(k);cnt[k*5+z]+=sign;cost+=bucket(k)-old}}
  function set(i,o){const old=sel[i];cost-=edge(i);if(blocks[i].next!==null)cost-=edge(blocks[i].next);cost+=stat(o)-stat(old);touch(old,-1);sel[i]=o;touch(o,1);cost+=edge(i);if(blocks[i].next!==null)cost+=edge(blocks[i].next)}
  function legal(i){return compatible(sel,i,sel[i])&&(blocks[i].prev===null||!sel[blocks[i].prev]||compatible(sel,blocks[i].prev,sel[blocks[i].prev]))&&(blocks[i].next===null||!sel[blocks[i].next]||compatible(sel,blocks[i].next,sel[blocks[i].next]))}
  cost=dates.length*24*gapWeight.reduce((s,w)=>s+w,0);
  for(let i=0;i<count;i++){
   const pool=pools[i].filter(o=>compatible(sel,i,o));const use=pool.length?pool:[fallback(blocks[i])];
   let win=null,w=Infinity;for(const o of use){set(i,o);const value=cost+rand()*(restart?120000:1000);if(value<w){w=value;win=o}}set(i,win);
  }
  function keep(){if(cost<bestScore){bestScore=cost;best=sel.slice()}}
  keep();
  const iter=profile===0?40000:24000;
  for(let k=0;k<iter;k++){
   if(!count)break;
   const i=Math.floor(rand()*count),old=sel[i];let o=pools[i][Math.floor(rand()*pools[i].length)],j=null,prev=null,next=null;
   if(rand()<0.45&&neighbours[i].length){j=neighbours[i][Math.floor(rand()*neighbours[i].length)];prev=sel[j];const a=pools[i].filter(x=>x.site===prev.site&&x.phase===prev.phase),c=pools[j].filter(x=>x.site===old.site&&x.phase===old.phase);if(a.length&&c.length&&rand()<0.8){o=a[Math.floor(rand()*a.length)];next=c[Math.floor(rand()*c.length)]}else next=pools[j][Math.floor(rand()*pools[j].length)]}
   if(o===old&&(j===null||prev===next))continue;
   const before=cost;set(i,o);if(j!==null)set(j,next);
   if(!legal(i)||(j!==null&&!legal(j))||cost>before&&rand()>=Math.exp((before-cost)/(170000*Math.pow(0.00005,k/iter)))){if(j!==null)set(j,prev);set(i,old)}else keep()
  }
  for(let pass=0;pass<4;pass++){let changed=false;for(let i=0;i<count;i++){let old=sel[i],win=old,w=cost;for(const o of pools[i]){if(o===old||!compatible(sel,i,o))continue;set(i,o);if(legal(i)&&cost<w-0.0001){w=cost;win=o}set(i,old)}if(win!==old){set(i,win);changed=true}}keep();if(!changed)break}
 }
 if(!best)best=[];
 const unresolved=[],cycleObservations=[],boundaryObservations=[],support=[],cycleSummary=[],familyByDate={},preferred={};
 for(let i=0;i<count;i++){
  const b=blocks[i],o=best[i],prior=b.reset?null:(b.prev!==null?best[b.prev].phase:b.previous),exp=expected(b.p,prior);
  for(const v of o.arr){const d=dates[v.di],k=b.p.id+"|"+d;changes[k]={code:v.code,site:v.site};if(v.fam!==undefined)familyByDate[k]=v.fam;preferred[k]=o.site}
  if(!b.anchor.length&&exp!==null&&o.phase!==exp)cycleObservations.push(b.ds[0]+" · "+b.p.name+": ciclo "+["día","mixto","noche"][o.phase]+" en vez de "+["día","mixto","noche"][exp]+"; revisar cobertura/restricciones.");
  cycleSummary.push({id:b.p.id,name:b.p.name,from:b.ds[0],to:b.ds.at(-1),site:o.site,phase:["Día","Mixto","Noche"][o.phase],pending:o.pending});
 }
 // Repair only the local and nominal duration, never the chosen family.
 // The exact daily set-packing solver checks the two legal coverage patterns.
 const localExceptions=[];

 // Fuerza mayor: resolver cobertura y utilización del personal antes de fijar
 // la continuidad preferente. Las vacaciones, descansos y prohibiciones no se mueven.
 const forceChanges=[];
 const effective=(p,d)=>changes[p.id+"|"+d]||base[p.id+"|"+d]||(!d.startsWith(month+"-")?original[p.id+"|"+d]||ref[p.id+"|"+d]:null);
 const stdPatterns=[["A12","C12"],["A8","B8","C8"]];
 const coverageWeight=[1000400,1000200,1000000,10000];
 function repairDay(d,allowLate=false){
  const available=people.map((p,i)=>({p,i,k:p.id+"|"+d})).filter(x=>Object.prototype.hasOwnProperty.call(familyByDate,x.k));
  if(!available.length)return;
  const elig=new Map(),pd=add(d,-1),nd=add(d,1);
  for(const {p,i,k} of available)for(const site of sites)for(const code of codes){
   const old=changes[k],fam=familyByDate[k],prev=effective(p,pd),next=nd.startsWith(month+"-")?effective(p,nd):null;
   const lateMove=allowLate&&fam===0&&code==="B8";
   if(group(code)!==fam&&!lateMove||!allowed(p,d,code,site))continue;
   if(code==="B8"){let late=1;for(let step=1;step<=jornadas+1;step++){const v=effective(p,add(d,-step));if(!v||["D","VAC"].includes(v.code))break;if(v.code==="B8")late++}for(let step=1;step<=jornadas+1;step++){const fd=add(d,step);if(!fd.startsWith(month+"-"))break;const v=effective(p,fd);if(!v||["D","VAC"].includes(v.code))break;if(v.code==="B8")late++}if(late>maxB)continue}
   if(!transition(p.id,prev?.code,code,r,paramsAt(pd),paramsAt(d)).ok||!transition(p.id,code,next?.code,r,paramsAt(d),paramsAt(nd)).ok)continue;
   const cost=Number(work(prev?.code)&&prev.site!==site&&prev.code!=="REM")*(profile===0?180:350)+Number(site!==old?.site)*65+Number(site!==preferred[k])*30+Number(work(next?.code)&&next.site!==site)*(profile===0?15:350)+Number(code!==old?.code)*4+Number(lateMove)*300;
   elig.set(i+"|"+site+"|"+code,cost);
  }
  // Enumerar solo puestos reales de los dos esquemas operativos, incluso cuando
  // faltan personas. Un tercer trabajador convierte el esquema 12 h en 8 h.
  const optsBySite=[];
  for(let si=0;si<4;si++){
   const site=sites[si],opt=new Map();
   for(const pat of stdPatterns){
    function rec(j,mask,a,cost,cm){
     if(j===pat.length){const v=cost+(24-cov[cm])*coverageWeight[si],old=opt.get(mask);if(!old||v<old.v)opt.set(mask,{v,a:a.slice()});return}
     rec(j+1,mask,a,cost,cm);
     const code=pat[j];for(const x of available){const c=elig.get(x.i+"|"+site+"|"+code);if(mask&(1<<x.i)||c===undefined)continue;a.push([x.i,{code,site}]);rec(j+1,mask|1<<x.i,a,cost+c,cm|bit[code]);a.pop()}
    }rec(0,0,[],0,0);
   }optsBySite.push(opt)
  }
  const full=available.reduce((m,x)=>m|1<<x.i,0);let dp=new Map([[0,{v:0,a:[]}]]);
  for(const opt of optsBySite){const next=new Map();for(const [used,o] of dp){const free=full&~used;for(let sub=free;;sub=(sub-1)&free){const p=opt.get(sub);if(p){const mask=used|sub,v=o.v+p.v,old=next.get(mask);if(!old||v<old.v)next.set(mask,{v,a:o.a.concat(p.a)})}if(!sub)break}}dp=next}
  let winner=null;for(const [mask,o] of dp){const unused=available.filter(x=>!(mask&(1<<x.i))).length,score=o.v+unused*3000;if(!winner||score<winner.score)winner={...o,score}}
  if(!winner)return;
  const assignment=Object.fromEntries(winner.a),masks=Object.fromEntries(sites.map(s=>[s,0])),count=Object.fromEntries(sites.map(s=>[s,0]));
  for(const v of Object.values(assignment)){masks[v.site]|=bit[v.code];count[v.site]++}
  // Si un esquema exacto no admite a todos por restricciones, aún se asigna
  // un turno físico compatible; preferir ocho horas y evitar duplicar códigos.
  for(const x of available.filter(x=>!assignment[x.i])){
   let best=null;
   for(const site of sites)for(const code of codes){const cost=elig.get(x.i+"|"+site+"|"+code);if(cost===undefined)continue;const gain=cov[masks[site]|bit[code]]-cov[masks[site]],over=E.shiftFor(code,params).hours-gain,dup=Number(Boolean(masks[site]&bit[code]));const score=-gain*coverageWeight[sites.indexOf(site)]+over*500+dup*2000+count[site]*30+cost;
    if(!best||score<best.score)best={code,site,score}}
   if(best){assignment[x.i]={code:best.code,site:best.site};masks[best.site]|=bit[best.code];count[best.site]++}
   else assignment[x.i]=changes[x.k]||{code:"OTRO",site:x.p.home};
  }
  function metric(get){const m=Object.fromEntries(sites.map(s=>[s,0]));let total=0,missing=0,changesLocal=0;for(const x of available){const v=get(x);if(!bit[v?.code]||!sites.includes(v.site)){missing++;continue}m[v.site]|=bit[v.code];total+=E.shiftFor(v.code,params).hours;const prev=effective(x.p,pd);if(work(prev?.code)&&prev.site!==v.site&&prev.code!=="REM")changesLocal++;const next=nd.startsWith(month+"-")?effective(x.p,nd):null;if(profile!==0&&work(next?.code)&&next.site!==v.site&&next.code!=="REM")changesLocal++}return missing*1e10+sites.reduce((s,site,i)=>s+(24-cov[m[site]])*coverageWeight[i],0)+(total-sites.reduce((s,site)=>s+cov[m[site]],0))*1000+changesLocal*180}
  const before=metric(x=>changes[x.k]),after=metric(x=>assignment[x.i]);
  if(after<before-1e-7){for(const x of available){const v=assignment[x.i],old=changes[x.k];if(v?.code!==old?.code||v?.site!==old?.site){if(v.site!==old?.site||group(v.code)!==group(old?.code))forceChanges.push(d+" · "+x.p.name+": "+(old?.site||"—")+"/"+(old?.code||"—")+" → "+v.site+"/"+v.code+" por cobertura o redistribución.");changes[x.k]=v}}}
 }
 for(const d of dates){repairDay(d,false);repairDay(d,true)}
 if(profile!==0)for(const d of dates.slice().reverse()){repairDay(d,false);repairDay(d,true)}

 // Los intercambios equivalentes solo se aceptan cuando evitan traslados.
 function adjacentCost(p,d,site){let n=0;for(const delta of [-1,1]){const nd=add(d,delta);if(delta===1&&!nd.startsWith(month+"-"))continue;const v=effective(p,nd);if(work(v?.code)&&v.code!=="REM"&&v.site!==site)n++}return n}
 for(let pass=0;pass<4;pass++){let improved=false;
  for(const d of dates)for(let i=0;i<people.length;i++)for(let j=i+1;j<people.length;j++){const p=people[i],q=people[j],a=p.id+"|"+d,b=q.id+"|"+d,x=changes[a],y=changes[b];
   if(!x||!y||!bit[x.code]||x.code!==y.code||x.site===y.site||!allowed(p,d,x.code,y.site)||!allowed(q,d,y.code,x.site))continue;
   if(adjacentCost(p,d,y.site)+adjacentCost(q,d,x.site)<adjacentCost(p,d,x.site)+adjacentCost(q,d,y.site)){changes[a]={...x,site:y.site};changes[b]={...y,site:x.site};improved=true}
  }if(!improved)break
 }
 // Ajuste económico posterior: no modifica fechas, local, familia ni cobertura.
 const eePersonal=Object.fromEntries(people.map(p=>[p.id,0])),eePeriod=Object.fromEntries(people.map((p,i)=>[p.id,past[i]])),eeSite=Object.fromEntries(sites.map(s=>[s,0]));
 const eeGet=(p,d)=>changes[p.id+"|"+d]||base[p.id+"|"+d]||(!d.startsWith(month+"-")?ref[p.id+"|"+d]:null);
 for(const p of people)for(const d of dates){const v=eeGet(p,d);if(!work(v?.code))continue;const h=hrs(v.code,d);eePersonal[p.id]+=h;if(cut.has(d))eePeriod[p.id]+=h;if(v.site in eeSite)eeSite[v.site]+=h}
 const eeCost=()=>{const x=economics(people,r,eePersonal,eeSite),y=economics(people,r,eePeriod);return (x.cargo+y.cargo)*8+(x.individual+y.individual)*3+x.local*3};
 for(let pass=0;pass<6;pass++){let improved=false;
  for(const d of dates)for(const p of people){const k=p.id+"|"+d,v=changes[k];if(!v||!bit[v.code])continue;const alt={A8:"A12",A12:"A8",C8:"C12",C12:"C8"}[v.code];if(!alt||!allowed(p,d,alt,v.site))continue;
   const pd=add(d,-1),nd=add(d,1),prev=eeGet(p,pd),next=nd.startsWith(month+"-")?eeGet(p,nd):null;
   if(!transition(p.id,prev?.code,alt,r,paramsAt(pd),paramsAt(d)).ok||!transition(p.id,alt,next?.code,r,paramsAt(d),paramsAt(nd)).ok)continue;
   const others=people.filter(x=>x.id!==p.id).map(x=>eeGet(x,d)).filter(x=>x?.site===v.site),mask=others.reduce((m,x)=>m|(bit[x.code]||0),0);
   if(cov[mask|bit[alt]]!==cov[mask|bit[v.code]])continue;
   const overlap=E.shiftFor(alt,params).hours-E.shiftFor(v.code,params).hours;
   const delta=hrs(alt,d)-hrs(v.code,d),before=eeCost();
   eePersonal[p.id]+=delta;eeSite[v.site]+=delta;if(cut.has(d))eePeriod[p.id]+=delta;
   const after=eeCost();
   // Do not buy an economic improvement by creating extra overlapping hours.
   if(overlap<=0&&(after<before-1e-7||overlap<0&&after<=before+1e-7)){changes[k]={...v,code:alt};improved=true}
   else{eePersonal[p.id]-=delta;eeSite[v.site]-=delta;if(cut.has(d))eePeriod[p.id]-=delta}
  }if(!improved)break
 }
 const merged={...original,...changes};
 // La hoja futura no participa ni en el cálculo ni en esta auditoría.
 // Recompute all measurements after the last assignment, never retain stale optimizer totals.
 const masks=new Uint8Array(dates.length*4),personal=Object.fromEntries(people.map(p=>[p.id,0])),period=Object.fromEntries(people.map((p,i)=>[p.id,past[i]])),he=Object.fromEntries(sites.map(s=>[s,0])),gaps=[0,0,0,0];
 for(const p of people)for(const d of dates){const k=p.id+"|"+d,v=merged[k];if(v?.code==="OTRO")unresolved.push(d+" · "+p.name+": pendiente; no se rompe el ciclo ni la restricción para forzar cobertura.");if(!work(v?.code))continue;const h=hrs(v.code,d);personal[p.id]+=h;if(cut.has(d))period[p.id]+=h;if(bit[v.code]){masks[index[d]*4+sites.indexOf(v.site)]|=bit[v.code];he[v.site]+=h}if(preferred[k]&&v.site!==preferred[k])localExceptions.push(d+" · "+p.name+": cobertura excepcional en "+v.site+" (ciclo en "+preferred[k]+"), conserva familia de turno.")}
 for(let i=0;i<masks.length;i++)gaps[i%4]+=24-cov[masks[i]];
 const result={masks,gaps,personal,period,he,em:economics(people,r,personal,he),ec:economics(people,r,period)};
 for(const c of cycleSummary)c.pending=dates.filter(d=>d>=c.from&&d<=c.to&&merged[c.id+"|"+d]?.code==="OTRO").length;
 for(let di=0;di<dates.length;di++)for(let si=0;si<4;si++){const h=24-cov[result.masks[di*4+si]];if(h>1e-6)issues.push(dates[di]+" · "+sites[si]+": "+round(h)+" h nominales sin cobertura.")}
 for(const d of dates)for(const site of sites){let mask=0;const vs=people.map(p=>({p,v:merged[p.id+"|"+d]})).filter(x=>x.v?.site===site&&bit[x.v.code]).sort((a,b)=>E.shiftFor(b.v.code,params).hours-E.shiftFor(a.v.code,params).hours);for(const x of vs){const next=mask|bit[x.v.code];if(cov[next]===cov[mask])support.push(d+" · "+x.p.name+": "+x.v.code+" en "+site+" (apoyo; no suma cobertura simultánea).");mask=next}}
 const rotations=transitionAudit(state,merged).filter(x=>x.date.startsWith(month+"-")),exceptions=rotations.filter(x=>x.ok&&x.exception),invalid=rotations.filter(x=>!x.ok);
 for(const x of invalid)issues.push(x.message);
 if(result.em.cargo>0||result.ec.cargo>0)issues.push("Prioridad económica por cargo no alcanzada íntegramente.");
 if(result.em.individual>0||result.ec.individual>0)issues.push("Prioridad individual TPP1 no alcanzada íntegramente.");
 if(result.em.local>0)issues.push("Prioridad económica por local no alcanzada íntegramente.");
 const rankings=people.map(p=>({id:p.id,name:p.name,home:p.home,cargo:roleOf(r,p),h:round(result.personal[p.id]),cut:round(result.period[p.id])})).sort((a,b)=>b.h-a.h);const cycleViolations=[...new Set([...auditCycles(state,month,merged),...auditChronology(state,month,merged)])],restViolations=auditRestCalendar(state,month,merged),localViolations=auditLocalStability(state,month,merged);const assignmentViolations=auditAssignments(state,month,merged);const blockers=[...restViolations,...cycleViolations,...assignmentViolations,...invalid.map(x=>x.message),...unresolved];if(result.gaps.slice(0,3).some(x=>x>0))blockers.push("Cobertura prioritaria incompleta TPP1–TPP3.");const gapDays=new Set(issues.filter(x=>x.includes("h nominales sin cobertura")).map(x=>x.slice(0,10)));if(support.some(x=>gapDays.has(x.slice(0,10))))blockers.push("Persisten solapamientos en días con cobertura incompleta; revisar distribución.");
 return {plannerVersion:"18.0",month,profile,assignmentViolations,rankings,quality:continuity(people,dates,(id,d)=>merged[id+"|"+d]||ref[id+"|"+d],r),economicMonth:result.em,economicCut:result.ec,exceptions,invalid,regenerate:true,repairDates:[],support,unresolved,changes,issues:issues.concat(unresolved,cycleObservations,boundaryObservations,cycleViolations,restViolations,blockers),assumptions,he:Object.fromEntries(sites.map(s=>[s,round(result.he[s])])),gaps:Object.fromEntries(sites.map((s,i)=>[s,result.gaps[i]])),cycleObservations,localExceptions,boundaryObservations,cycleViolations,restViolations,localViolations,blockers,forceChanges,cycleSummary,strictCycles:true};
}
function generate(state,month,options={}){
 if(options.onlyRests||state.planificacion?.restricciones?.reglas?.continuidadCiclo===false)return generateLegacy(state,month,options);
 const snapshot=chronologicalState(state,month),candidates=[];for(const profile of [0,1,2,3]){const p=generateCycles(snapshot,month,{...options,profile});candidates.push(p)}
 const key=p=>[(p.assignmentViolations?.length||0)+p.restViolations.length+p.cycleViolations.length+p.invalid.length+p.unresolved.length,p.gaps.TPP1+p.gaps.TPP2+p.gaps.TPP3,p.gaps.TPP1,p.gaps.TPP2,p.gaps.TPP3,p.gaps.TPP4,p.quality.locales,p.support.length,p.economicMonth.cargo+p.economicCut.cargo,p.economicMonth.individual+p.economicCut.individual];
 const cmp=(a,b)=>{const x=key(a),y=key(b);for(let i=0;i<x.length;i++)if(x[i]!==y[i])return x[i]-y[i];return 0};candidates.sort(cmp);return {...candidates[0],evaluatedProfiles:candidates.map(p=>({profile:p.profile,gaps:p.gaps,overlap:p.support.length,localChanges:p.quality.locales,violations:key(p)[0]}))}
}

g.CCTVPlan={aplicarDescansosManuales,recalcularDescansosSiguiente,descansoReferencia,descansoCorrelativo,descansoActivo,proximosDescansos,validarCambioDescanso,generate,generateCycles,chronologicalState,auditChronology,auditAssignments,auditCycles,auditRestCalendar,auditLocalStability,calendar,add,day,initialCounter,restReason,update,transition,transitionAudit,newTransitionWarnings,exceptionCodes,continuity,economics};
})(globalThis);
