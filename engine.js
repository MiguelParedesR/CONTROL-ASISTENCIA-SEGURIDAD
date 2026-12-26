"use strict";
(function(g){
const shifts={A8:{start:"07:00",end:"15:00",hours:8,color:"#D6C400"},B8:{start:"15:00",end:"23:00",hours:8,color:"#FFC000"},C8:{start:"23:00",end:"07:00",hours:8,color:"#44546A"},A12:{start:"07:00",end:"19:00",hours:12,color:"#00B050"},C12:{start:"19:00",end:"07:00",hours:12,color:"#8EA9DB"},REM:{start:"07:00",end:"19:00",hours:12,color:"#FFFF00"}};
const conditions={D:["Descanso","#FFFF00"],VAC:["Vacaciones","#92D050"],PSG:["Permiso sin goce","#00B0F0"],FALTO:["Falta","#FF0000"],CUMP:["Onomástico","#70AD47"],"D-ELEC":["Descanso electoral","#FFC000"],"D-VOT":["Descanso por votación (validar)","#FFC000"],DM:["Descanso médico","#00B0F0"],F:["Feriado no trabajado","#E7E6E6"],RENUNCIA:["Renuncia","#F4B183"],CESE:["Cese","#F1CD60"],P:["P · significado pendiente de confirmar","#ED7D31"],INHABILITADO:["Deshabilitado","#9CA3AF"],OTRO:["Otra condición (validar)","#D9C2E9"]};
const sites=["TPP1","TPP2","TPP3","TPP4"], codes=["",...Object.keys(shifts),...Object.keys(conditions)];
const defaults={ordinary:8,dayBreak:0.75,nightBreak:0,first:2,f25:1.25,f35:1.35,f100:2,divisorDays:30,rmv:1230,familyPct:0.1,startA8:420,endA8:900,startB8:900,endB8:1380,startC8:1380,endC8:420,startA12:420,endA12:1140,startC12:1140,endC12:420};
const iso=d=>d.toISOString().slice(0,10), dt=(y,m,d)=>new Date(Date.UTC(y,m-1,d)), parts=s=>s.split("-").map(Number);
function monthDates(m){const [y,n]=parts(m), a=[];for(let d=1;dt(y,n,d).getUTCMonth()===n-1;d++)a.push(iso(dt(y,n,d)));return a}
function cutDates(m){const [y,n]=parts(m),a=[];for(let d=dt(y,n-1,19),end=dt(y,n,18);d<=end;d=new Date(+d+864e5))a.push(iso(d));return a}
function shiftFor(code,p=defaults){const s=shifts[code];if(!s)return null;const k=code==="REM"?"A12":code,from=p["start"+k]??defaults["start"+k],to=p["end"+k]??defaults["end"+k],time=m=>String(Math.floor(m/60)).padStart(2,"0")+":"+String(m%60).padStart(2,"0");return {...s,start:time(from),end:time(to),hours:((to-from+1440)%1440)/60}}
function rule(code,holiday,p=defaults){const s=shiftFor(code,p);if(!s)return [0,0,0];if(holiday)return [0,0,s.hours];const total=Math.max(0,s.hours-p.ordinary-(code==="C12"?p.nightBreak:p.dayBreak));return [Math.min(p.first,total),Math.max(0,total-p.first),0]}
function display(cell,home){if(!cell||!cell.code)return {text:"",color:"#fff",ink:"#111"};const c=cell.code,s=shifts[c];if(s){if(c==="REM")return {text:"A12",color:s.color,ink:"#111"};const away=cell.site&&cell.site!==home;return {text:away?cell.site:c,color:away?s.color:"#fff",ink:away&&c==="C8"?"#fff":"#111"}}return {text:c,color:conditions[c]?.[1]||"#eee",ink:"#111"}}
const round=n=>Math.round((n+Number.EPSILON)*100)/100;
function pay(h,base,p=defaults){return h.map((v,i)=>round(v*base/(p.divisorDays*p.ordinary)*[p.f25,p.f35,p.f100][i]))}
function ledger(state,person,period,mode="cut"){
 const dates=mode==="month"?monthDates(period):cutDates(period),p={...defaults,...state.rules?.[period]};
 return dates.map(date=>{
  const c=state.roster[person.id+"|"+date],code=c?.code||"",shift=shiftFor(code,p),holiday=state.holidays?.[date]||"",valid=!!code&&!["OTRO","P"].includes(code)&&!!(shift||conditions[code]);
  const label=shift&&holiday?"F-"+(code==="REM"?"A12":code):code==="D"&&holiday?"F":code;
  return {id:person.id,date,month:date.slice(0,7),cell:c,code,site:c?.site||"",shift,holiday,label,valid,he:valid?rule(code,!!holiday,p):null};
 });
}
function summarize(state,person,month){
 const rows=ledger(state,person,month),o={id:person.id,name:person.name,h:[0,0,0],counts:{},worked:0,registered:0,days:rows.length};
 for(const r of rows){if(!r.code)continue;o.registered++;o.counts[r.label]=(o.counts[r.label]||0)+1;if(r.shift)o.worked++;if(r.he)r.he.forEach((v,i)=>o.h[i]+=v)}
 o.total=o.h.reduce((a,b)=>a+b,0);return o;
}
function salaryDefault(state,id){
 const d=state.planificacion?.salariosPredeterminados,c=state.planificacion?.restricciones?.cargos?.[id],family=d?.familiarPorColaborador?.[id];
 const basic=c==="operador"?d?.basicoOperador:["asistente","asistente_prioritario"].includes(c)?d?.basicoAsistente:null;
 return {basic:Number.isFinite(basic)?basic:null,family:typeof family==="boolean"?family:null,other:0,status:Number.isFinite(basic)&&typeof family==="boolean"?"Inferido":"Pendiente"};
}
function seedSalaries(state,period){for(const p of state.people){const k=p.id+"|"+period;if(!Object.prototype.hasOwnProperty.call(state.salaries,k))state.salaries[k]=salaryDefault(state,p.id)}return state}

function removeRoleMonth(state,month){
 if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))throw Error("Mes inválido");
 const roster={},vac=state.planificacion?.vacaciones||{};
 for(const [k,v] of Object.entries(state.roster||{})){if(k.split("|")[1]?.slice(0,7)!==month)roster[k]=v;else if(v?.code==="VAC"&&!vac[k])throw Error("Hay vacaciones del mes sin respaldo en la configuración. Conserva esas fechas antes de eliminar la hoja.")}
 return {...state,roster,hojas:(state.hojas||[]).filter(m=>m!==month)}
}

g.CCTV={removeRoleMonth,salaryDefault,seedSalaries,shifts,conditions,sites,codes,defaults,monthDates,cutDates,shiftFor,rule,display,pay,ledger,summarize,round};
})(globalThis);
