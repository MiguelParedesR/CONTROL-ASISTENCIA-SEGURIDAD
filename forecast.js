"use strict";
(function(g){
 const E=g.CCTV,P=g.CCTVPlan,physical=["A8","A12","B8","C8","C12"],sum=x=>x.reduce((a,b)=>a+b,0),night=c=>c==="C8"||c==="C12",role=(p,r)=>r.cargos?.[p.id]==="operador"?"operador":"asistente",round=x=>Math.round(x*100)/100;
 // Maximum-weight rectangular matching (Hungarian). Dummy columns represent empty posts.
 function assign(cost){
  const n=cost.length,m=cost[0].length,u=new Float64Array(n+1),v=new Float64Array(m+1),p=new Int32Array(m+1),way=new Int32Array(m+1);
  for(let i=1;i<=n;i++){p[0]=i;let j0=0;const min=new Float64Array(m+1).fill(Infinity),used=new Uint8Array(m+1);
   do{used[j0]=1;const i0=p[j0];let delta=Infinity,j1=0;for(let j=1;j<=m;j++)if(!used[j]){const cur=cost[i0-1][j-1]-u[i0]-v[j];if(cur<min[j]){min[j]=cur;way[j]=j0}if(min[j]<delta){delta=min[j];j1=j}}for(let j=0;j<=m;j++)if(used[j]){u[p[j]]+=delta;v[j]-=delta}else min[j]-=delta;j0=j1}while(p[j0]);
   do{const j1=way[j0];p[j0]=p[j1];j0=j1}while(j0);
  }const a=new Int32Array(n).fill(-1);for(let j=1;j<=m;j++)if(p[j])a[p[j]-1]=j-1;return a
 }
 function learn(history,people,r,before){
  const dates=[...new Set(Object.keys(history).map(k=>k.split("|")[1]))].filter(d=>d<before).sort(),profiles={},groups={operador:{},asistente:{}},complete=dates.filter(d=>people.every(p=>{const c=history[p.id+"|"+d]?.code;return c&&c!=="OTRO"&&(E.shifts[c]||E.conditions[c])})),months=new Set();
  for(const d of complete){months.add(d.slice(0,7));for(const p of people){const x=history[p.id+"|"+d];if(!physical.includes(x.code))continue;const k=x.site+"|"+x.code,q=profiles[p.id]??(profiles[p.id]={}),z=groups[role(p,r)];q[k]=(q[k]||0)+1;z[k]=(z[k]||0)+1}}
  return {profiles,groups,days:complete.length,months:[...months],first:complete[0],last:complete.at(-1)}
 }
 function simulate(state,ctx,history,{operators,assistants,variant=0}){
  const target=ctx.mes,dates=E.monthDates(target),r=ctx.restricciones||state.planificacion?.restricciones||{},params={...E.defaults,...ctx.rules?.[target]},maxB=r.reglas?.maxB8??3,jornadas=r.reglas?.jornadas??7,training=learn(history,state.people,r,dates[0]);
  if(!training.days)throw Error("No hay días históricos completos para ajustar el modelo.");
  if(!Number.isInteger(operators)||!Number.isInteger(assistants)||operators<0||operators>16||assistants<0||assistants>12||operators+assistants<1)throw Error("Dotación fuera de rango.");
  const chosen=[];for(const [name,count] of [["operador",operators],["asistente",assistants]]){const known=state.people.filter(p=>role(p,r)===name);for(let i=0;i<count;i++){if(i<known.length)chosen.push({...known[i],role:name});else chosen.push({id:"sim-"+name+"-"+i,role:name,name:"Ingreso simulado "+name+" "+(i-known.length+1),home:name==="asistente"?"TPP4":E.sites[i%4],synthetic:true})}}
  const shifts=Object.fromEntries(physical.map(c=>[c,E.shiftFor(c,params)])),occupancy=cs=>{const a=new Uint8Array(1440);for(const c of cs){const s=shifts[c],[h,m]=s.start.split(":").map(Number);for(let k=0;k<Math.round(s.hours*60);k++)a[(h*60+m+k)%1440]++}return a.every(n=>n===1)};
  const schemes=[["A12","C12"],["A8","B8","C8"]].filter(occupancy);if(!schemes.length)throw Error("Los horarios parametrizados no permiten ningún esquema completo sin superposición.");
  const patterns=[];function build(si,slots){if(si===4){patterns.push(slots);return}for(const pattern of schemes)build(si+1,slots.concat(pattern.map(code=>({site:E.sites[si],si,code,h:shifts[code].hours}))))}build(0,[]);
  const last=P.add(dates[0],-1),prev=chosen.map(p=>{let b8=0;for(let j=1;j<=62;j++){const x=history[p.id+"|"+P.add(dates[0],-j)];if(!x||["D","VAC"].includes(x.code))break;if(x.code==="B8")b8++}const x=history[p.id+"|"+last];return {code:x?.code,site:x?.site,b8,streak:p.synthetic?(chosen.indexOf(p)+variant*3)% (jornadas+1):0}});
  const bySite=Object.fromEntries(E.sites.map(s=>[s,{site:s,hours:0,he:[0,0,0],gap:0,operators:0,assistants:0,turns:Object.fromEntries(physical.map(c=>[c,0]))}])),people=chosen.map(p=>({...p,hours:0,he:[0,0,0],days:0,unassigned:0})),dayRows=[];
  const hol={...P.calendar(+target.slice(0,4)),...state.holidays,...ctx.holidays};
  for(const d of dates){
   const available=[],conditions={};for(let i=0;i<chosen.length;i++){const p=chosen[i],x=prev[i],c=ctx.calendar?.[p.id+"|"+d];let code=c?.code;
    if(p.synthetic){code=x.streak>=jornadas||(r.reglas?.finSemana!==false&&x.code==="D"&&P.day(d)===0)?"D":"WORK";x.streak=code==="D"?0:x.streak+1}
    if(!code)throw Error("Calendario incompleto para "+p.name+" · "+d);
    if(code==="WORK")available.push(i);else conditions[i]=code;
   }
   const allowed=(i,s)=>{const p=chosen[i],x=prev[i],f=r.diaFijo?.[p.id];if(p.synthetic&&p.role==="asistente"&&s.site!=="TPP4")return false;if((r.localesProhibidos?.[p.id]||[]).includes(s.site)||(r.turnosProhibidos?.[p.id]||[]).includes(s.code)||night(s.code)&&(r.sinNoche||[]).includes(p.id)||f?.dias.includes(P.day(d))&&(f.codigo!==s.code||f.local!==s.site)||s.code==="B8"&&x.b8>=maxB)return false;return P.transition(p.id,x.code,s.code,r,{...E.defaults,...ctx.rules?.[P.add(d,-1).slice(0,7)]},params).ok};
   let best=null;for(const pat of patterns){
    const matrix=pat.map(s=>available.map(i=>{
     if(!allowed(i,s))return 1e9;const p=chosen[i],x=prev[i],profile=training.profiles[p.id]||training.groups[p.role],max=Math.max(1,...Object.values(profile)),hist=4*(1-(profile[s.site+"|"+s.code]||0)/max),continuity=physical.includes(x.code)?(x.site!==s.site?8:0)+(night(x.code)!==night(s.code)?10:0)+(x.code!==s.code?1:0):0,he=sum(E.rule(s.code,!!hol[d],params)),economic=he*(p.role==="asistente"&&r.cargos?.[p.id]!=="asistente_prioritario"?1:-.35),tie=((i*19+s.si*7+variant*13)%17)*.007;
     return -150+hist+continuity+economic+tie
    }).concat(pat.map(()=>s.h*(s.si<3?100000:10000))));
    const pairs=assign(matrix),cost=sum(Array.from(pairs,(col,j)=>matrix[j][col]));
    if(!best||cost<best.cost)best={pat,pairs,cost};
   }
   const used=new Set(),actual={};let hours=0;
   best.pat.forEach((s,j)=>{const col=best.pairs[j];if(col>=available.length||best.cost===Infinity)return;const i=available[col],p=people[i],t=bySite[s.site],he=E.rule(s.code,!!hol[d],params);used.add(i);actual[i]=s;hours+=s.h;p.hours+=s.h;p.days++;t.hours+=s.h;t.turns[s.code]++;t[p.role==="operador"?"operators":"assistants"]+=s.h;he.forEach((h,k)=>{p.he[k]+=h;t.he[k]+=h})});
   for(let i=0;i<chosen.length;i++){const x=prev[i],s=actual[i];if(s){x.code=s.code;x.site=s.site;if(s.code==="B8")x.b8++}else{if(available.includes(i)){people[i].unassigned++;x.code="SIN_ASIGNAR"}else{x.code=conditions[i];if(["D","VAC"].includes(x.code))x.b8=0}}}
   dayRows.push({date:d,available:available.length,assigned:used.size,hours,gap:96-hours,unassigned:available.length-used.size});
  }
  for(const t of Object.values(bySite))t.gap=dates.length*24-t.hours;
  const totals=Object.values(bySite),hours=sum(totals.map(t=>t.hours)),he=[0,1,2].map(i=>sum(totals.map(t=>t.he[i])));return {target,training:{days:training.days,months:training.months,first:training.first,last:training.last},staff:people,bySite:totals,days:dayRows,hours,he,gap:dates.length*96-hours,unassigned:sum(people.map(p=>p.unassigned)),nominal:dates.length*96,synthetic:people.filter(p=>p.synthetic).length,historyIncomplete:ctx.status==="HISTORY_INCOMPLETE"};
 }
 function mount(el,{state,defaultMonth}){
  const r=state.planificacion?.restricciones||{},ops=state.people.filter(p=>role(p,r)==="operador").length,assist=state.people.length-ops;
  el.innerHTML='<section class="projection"><div class="section-head"><div><h2>Proyección de dotación y horas</h2><p>Escenario mensual · basado en roles históricos y calendario de planificación · solo lectura</p></div></div><form id="projection-form" class="projection-form"><label>Mes a proyectar<input name="mes" type="month" required value="'+defaultMonth+'"></label><label>Operadores<input name="ops" type="number" min="0" max="16" required value="'+ops+'"></label><label>Asistentes<input name="assist" type="number" min="0" max="12" required value="'+assist+'"></label><button class="primary" type="submit">Calcular escenario</button></form><p class="muted">La dotación actual se toma en el orden del libro; las altas hipotéticas son operadores con cobertura general y asistentes TPP4, sin vacaciones futuras conocidas. No se cambia el rol ni el salario.</p><p class="projection-status" role="status"></p><div class="projection-result"></div></section>';
  const form=el.querySelector("form"),status=el.querySelector(".projection-status"),out=el.querySelector(".projection-result"),button=form.querySelector("button"),fmt=x=>Number(x).toLocaleString("es-PE",{maximumFractionDigits:2}),esc=s=>String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const table=(headers,rows)=>'<div class="scroll"><table><thead><tr>'+headers.map(x=>"<th>"+esc(x)+"</th>").join("")+'</tr></thead><tbody>'+rows.map(r=>"<tr>"+r.map(x=>"<td>"+esc(x)+"</td>").join("")+"</tr>").join("")+"</tbody></table></div>";
  form.onsubmit=async ev=>{ev.preventDefault();if(!form.reportValidity())return;button.disabled=true;status.textContent="Calculando con el historial de Supabase…";out.replaceChildren();try{
    const mes=form.elements.mes.value,operators=Number(form.elements.ops.value),assistants=Number(form.elements.assist.value),first=mes+"-01",last=P.add(first,-1),[year,month]=mes.split("-").map(Number),start=new Date(Date.UTC(year-1,month-1,1)).toISOString().slice(0,10);
    const [history,ctx]=await Promise.all([g.CCTVNube.historial(start,last),g.CCTVNube.contexto(mes)]);if(!el.isConnected)return;
    const result=simulate(state,ctx,history,{operators,assistants,variant:0}),alts=result.synthetic?[1,2].map(variant=>simulate(state,ctx,history,{operators,assistants,variant})):[],range=[result,...alts].map(x=>x.hours);
    status.textContent="Escenario calculado · "+result.training.days+" días históricos completos ("+result.training.first+" — "+result.training.last+").";
    out.innerHTML='<div class="projection-metrics">'+[["Horas nominales asignadas",fmt(result.hours)+" h"],["Horas extras estimadas",fmt(sum(result.he))+" h"],["Horas sin cobertura",fmt(result.gap)+" h"],["Jornadas disponibles sin puesto",fmt(result.unassigned)]].map(([k,v])=>'<div><small>'+esc(k)+'</small><strong>'+esc(v)+'</strong></div>').join("")+'</div><p class="muted">Demanda nominal: '+fmt(result.nominal)+' h · superposiciones dentro del día operativo: 0 h por construcción. '+(alts.length?'Sensibilidad por descansos de ingresos hipotéticos: '+fmt(Math.min(...range))+'–'+fmt(Math.max(...range))+' h. ':'')+(result.historyIncomplete?'Advertencia: antecedente de continuidad incompleto; la estimación es condicional. ':'')+'Estimación de asignación, no marcaciones ni certificación de un rol completo. Feriados y horas extras calculados con los parámetros del periodo proyectado.</p><h3>Distribución por local de servicio</h3>'+table(["Local","Horas operador","Horas asistente","Horas totales","HE 25%","HE 35%","HE 100%","Sin cobertura"],result.bySite.map(t=>[t.site,fmt(t.operators),fmt(t.assistants),fmt(t.hours),...t.he.map(fmt),fmt(t.gap)]))+'<h3>Jornadas por turno y local</h3>'+table(["Local",...physical],result.bySite.map(t=>[t.site,...physical.map(c=>t.turns[c])]))+'<h3>Dotación utilizada en el escenario</h3>'+table(["Colaborador / hipótesis","Cargo","Jornadas","Horas","HE 25%","HE 35%","HE 100%","Sin puesto"],result.staff.map(p=>[p.name,p.role,p.days,fmt(p.hours),...p.he.map(fmt),p.unassigned]))+'<details><summary>Detalle diario</summary>'+table(["Fecha","Disponibles","Asignados","Horas","Brecha","Sin puesto"],result.days.map(d=>[d.date,d.available,d.assigned,fmt(d.hours),fmt(d.gap),d.unassigned]))+'</details><p class="muted">El modelo aprende frecuencias de turnos y locales de días históricos completos y evalúa esquemas exclusivos de 8/12 h con restricciones y continuidad de jornada. Los resultados son escenarios, no un óptimo mensual certificado ni una predicción de asistencia efectiva.</p>';
   }catch(err){if(el.isConnected)status.textContent="No se pudo calcular: "+err.message}finally{button.disabled=false}};
 }
 g.CCTVForecast={simulate,learn,assign,mount};
})(globalThis);