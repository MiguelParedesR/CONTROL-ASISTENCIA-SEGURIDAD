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
  const chosen=[];for(const [name,count] of [["operador",operators],["asistente",assistants]]){const known=state.people.filter(p=>role(p,r)===name&&!E.monthDates(ctx.mes).every(d=>["RENUNCIA","CESE","INHABILITADO"].includes(ctx.calendar?.[p.id+"|"+d]?.code)));for(let i=0;i<count;i++){if(i<known.length)chosen.push({...known[i],role:name});else chosen.push({id:"sim-"+name+"-"+i,role:name,name:"Ingreso simulado "+name+" "+(i-known.length+1),home:name==="asistente"?"TPP4":E.sites[i%4],synthetic:true})}}
  const shifts=Object.fromEntries(physical.map(c=>[c,E.shiftFor(c,params)])),occupancy=cs=>{const a=new Uint8Array(1440);for(const c of cs){const s=shifts[c],[h,m]=s.start.split(":").map(Number);for(let k=0;k<Math.round(s.hours*60);k++)a[(h*60+m+k)%1440]++}return a.every(n=>n===1)};
  const schemes=[["A12","C12"],["A8","B8","C8"]].filter(occupancy);if(!schemes.length)throw Error("Los horarios parametrizados no permiten ningún esquema completo sin superposición.");
  const patterns=[];function build(si,slots){if(si===4){patterns.push(slots);return}for(const pattern of schemes)build(si+1,slots.concat(pattern.map(code=>({site:E.sites[si],si,code,h:shifts[code].hours}))))}build(0,[]);
  const last=P.add(dates[0],-1),prev=chosen.map(p=>{let b8=0;for(let j=1;j<=62;j++){const x=history[p.id+"|"+P.add(dates[0],-j)];if(!x||["D","VAC"].includes(x.code))break;if(x.code==="B8")b8++}const x=history[p.id+"|"+last];return {code:x?.code,site:x?.site,b8,streak:p.synthetic?(chosen.indexOf(p)+variant*3)% (jornadas+1):0}});
  const bySite=Object.fromEntries(E.sites.map(s=>[s,{site:s,hours:0,he:[0,0,0],gap:0,operators:0,assistants:0,turns:Object.fromEntries(physical.map(c=>[c,0]))}])),people=chosen.map(p=>({...p,hours:0,he:[0,0,0],days:0,unassigned:0})),dayRows=[];
  const hol={...P.calendar(+target.slice(0,4)),...state.holidays,...ctx.holidays};
  for(const d of dates){
   const available=[],conditions={};for(let i=0;i<chosen.length;i++){const p=chosen[i],x=prev[i],c=ctx.calendar?.[p.id+"|"+d];let code=c?.code;
    if(p.synthetic&&!c){code=x.streak>=jornadas||(r.reglas?.finSemana!==false&&x.code==="D"&&P.day(d)===0)?"D":"WORK";x.streak=code==="D"?0:x.streak+1}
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

 // Presentation only: never mutates the scenario, staff, or the workbook.
 function renderDashboard(out,result,fmt,esc){
  const palette=["#087e8b","#607e9e","#b7791f"],siteColors=["#087e8b","#607e9e","#b7791f"],shiftColors=["#25858c","#496c9b","#9a7429","#6265a1","#364e75"];
  const n=v=>Number(v)||0, f=v=>fmt(n(v)), h=v=>f(v)+" h", totalHE=p=>sum(p.he), el=id=>out.querySelector("#"+id);
  const options=(values)=>values.map(([v,label])=>'<option value="'+esc(v)+'">'+esc(label)+'</option>').join("");
  const select=(id,label,values)=>'<label class="pr-control" for="'+id+'">'+esc(label)+'<select id="'+id+'">'+options(values)+'</select></label>';
  const legend=items=>'<div class="pr-legend">'+items.map(([c,t])=>'<span><i style="background:'+c+'"></i>'+esc(t)+'</span>').join("")+'</div>';
  const metricOpts=[["hours","Horas totales"],["he","Horas extras"],["gap","Horas sin cobertura"]];
  const staffOpts=[["he","Horas extras"],["hours","Horas totales"],["days","Jornadas"],["unassigned","Jornadas sin puesto"]];
  const dailyOpts=[["hours","Cobertura (h)"],["people","Personal disponible y asignado"],["gap","Horas sin cubrir"],["unassigned","Sin puesto (personas)"]];
  const css='<style>.projection .pr-grid{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:0 28px;margin-top:8px}.projection .pr-section{min-width:0;padding:18px 0 20px;border-bottom:1px solid #d5dfe4}.projection .pr-section h3{margin:0;color:#193442;font-size:15px}.projection .pr-head{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap}.projection .pr-desc{font-size:12px;color:#526878;margin:5px 0 12px}.projection .pr-control{display:inline-flex;flex-direction:column;gap:4px;font-size:11px;color:#526878}.projection .pr-control select{min-width:125px;max-width:100%;font:inherit;color:#193442;padding:6px;border:1px solid #b8cbd4;border-radius:3px;background:#fff}.projection .pr-controls{display:flex;gap:8px;flex-wrap:wrap}.projection .pr-legend{display:flex;flex-wrap:wrap;gap:7px 14px;min-height:20px;align-items:center;font-size:11px;color:#435b69}.projection .pr-legend span{display:inline-flex;gap:5px;align-items:center}.projection .pr-legend i{width:10px;height:10px;border-radius:2px;display:inline-block}.projection .pr-axis{display:flex;justify-content:space-between;color:#617785;font-size:10px;margin:4px 72px 3px 58px}.projection .pr-staff-axis{margin-left:155px}.projection .pr-bar{width:100%;display:grid;grid-template-columns:52px minmax(0,1fr) 65px;gap:7px;align-items:center;border:0;border-radius:2px;background:transparent;color:#193442;text-align:left;padding:5px 2px;min-height:28px;font:inherit;font-size:12px;cursor:pointer}.projection .pr-bar.pr-person{grid-template-columns:148px minmax(0,1fr) 65px;min-height:25px;padding:3px 2px}.projection .pr-bar:hover,.projection .pr-bar[aria-pressed=true]{background:#e5eef1}.projection .pr-bar:focus-visible,.projection .pr-heat:focus-visible,.projection .pr-point:focus-visible{outline:2px solid #087e8b;outline-offset:2px}.projection .pr-track{height:13px;display:flex;background:#e3e9ed;border-radius:2px;overflow:hidden}.projection .pr-person .pr-track{height:10px}.projection .pr-track i{height:100%;display:block;flex-shrink:0}.projection .pr-value{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums;font-weight:600}.projection .pr-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.projection .pr-detail{min-height:43px;margin:10px 0 0;padding:8px 0 0;border-top:1px solid #dce4e8;color:#354e5b;font-size:12px;line-height:1.6;overflow-wrap:anywhere}.projection .pr-heatmap{display:grid;grid-template-columns:42px repeat(5,minmax(0,1fr));gap:4px;align-items:center;margin-top:7px}.projection .pr-heatmap .pr-label{font-size:11px;color:#435b69;text-align:center}.projection .pr-heatmap .pr-local{text-align:left;font-weight:600}.projection .pr-heat{border:1px solid transparent;border-radius:3px;min-height:30px;min-width:0;padding:2px;cursor:pointer;font-size:12px;font-weight:600;color:#163340;font-variant-numeric:tabular-nums}.projection .pr-heat[aria-pressed=true]{border-color:#193442;box-shadow:inset 0 0 0 1px #193442}.projection .pr-scale{margin:7px 0 0;color:#617785;font-size:10px}.projection .pr-gradient{display:inline-block;width:70px;height:7px;background:linear-gradient(90deg,#e8eff1,#087e8b);margin:0 5px}.projection .pr-daily-svg{display:block;width:100%;height:auto;overflow:visible;max-height:250px}.projection .pr-daily-svg text{fill:#526878;font-size:10px}.projection .pr-point{cursor:pointer}.projection .pr-empty{font-size:12px;color:#526878;padding:12px 0}.projection .pr-note{font-size:11px;color:#526878;line-height:1.5;margin-top:14px}@media(max-width:940px){.projection .pr-grid{grid-template-columns:minmax(0,1fr)}}@media(max-width:520px){.projection .pr-bar.pr-person{grid-template-columns:110px minmax(0,1fr) 52px}.projection .pr-staff-axis{margin-left:117px}.projection .pr-axis{margin-right:58px}.projection .pr-head{gap:8px}.projection .pr-controls{width:100%}}</style>';
  out.insertAdjacentHTML("beforeend",css+'<div class="pr-grid">'+
    '<section class="pr-section"><div class="pr-head"><div><h3>Distribución por local</h3><p class="pr-desc">Composición de horas y cobertura pendiente.</p></div>'+select("pr-site-mode","Indicador",metricOpts)+'</div><div id="pr-site-legend"></div><div id="pr-site-plot"></div><div id="pr-site-detail" class="pr-detail" aria-live="polite"></div></section>'+
    '<section class="pr-section"><div class="pr-head"><div><h3>Distribución de turnos</h3><p class="pr-desc">Jornadas por local y tipo de turno.</p></div></div><div id="pr-shift-plot"></div><div id="pr-shift-detail" class="pr-detail" aria-live="polite"></div></section>'+
    '<section class="pr-section"><div class="pr-head"><div><h3>Carga por colaborador</h3><p class="pr-desc">Ordenada de mayor a menor según la medida.</p></div><div class="pr-controls">'+select("pr-staff-mode","Medida",staffOpts)+select("pr-staff-role","Cargo",[["all","Todos"],["operador","Operadores"],["asistente","Asistentes"]])+'</div></div><div id="pr-staff-legend"></div><div id="pr-staff-plot"></div><div id="pr-staff-detail" class="pr-detail" aria-live="polite"></div></section>'+
    '<section class="pr-section"><div class="pr-head"><div><h3>Comportamiento diario</h3><p class="pr-desc">Identifica días con déficit o dotación sin puesto.</p></div>'+select("pr-day-mode","Ver",dailyOpts)+'</div><div id="pr-day-legend"></div><div id="pr-day-plot"></div>'+select("pr-day-select","Consultar fecha",result.days.map((d,i)=>[String(i),d.date]))+'<div id="pr-day-detail" class="pr-detail" aria-live="polite"></div></section></div>');
  let siteIndex=0, shiftSite=0,shiftIndex=0, staffIndex=-1, dayIndex=Math.max(0,result.days.findIndex(d=>d.gap>0||d.unassigned>0));
  const bars=(rows,max,staff=false,unit=" h")=>'<div class="pr-axis '+(staff?"pr-staff-axis":"")+'"><span>0</span><span>'+esc(f(max)+unit)+'</span></div>'+rows.map(row=>'<button type="button" class="pr-bar '+(staff?"pr-person":"")+'" data-index="'+row.index+'" aria-pressed="'+row.selected+'" aria-label="'+esc(row.label+", "+f(row.total)+unit)+'"><span class="pr-name" title="'+esc(row.label)+'">'+esc(row.label)+'</span><span class="pr-track" aria-hidden="true">'+row.parts.map(([value,color])=>'<i style="width:'+Math.max(0,Math.min(100,n(value)/max*100))+'%;background:'+color+'"></i>').join("")+'</span><span class="pr-value">'+esc(f(row.total)+unit)+(row.share!=null?' <small class="pr-pct" title="Porcentaje del total de horas extras del escenario">'+esc(f(row.share)) +' %</small>':"")+'</span></button>').join("");
  const detail=(id,head,body)=>{el(id).innerHTML="<strong>"+esc(head)+"</strong><br>"+esc(body)};
  function paintSites(){
   const mode=el("pr-site-mode").value||"hours",rows=result.bySite.map((t,index)=>{const parts=mode==="hours"?[[t.operators,siteColors[0]],[t.assistants,siteColors[1]]]:mode==="he"?t.he.map((v,i)=>[v,palette[i]]):[[t.gap,"#b45332"]];return{index,label:t.site,parts,total:sum(parts.map(p=>n(p[0]))),share:mode==="he"?(sum(result.he)>0?sum(t.he)/sum(result.he)*100:null):null,selected:index===siteIndex}});
   const max=Math.max(1,...rows.map(r=>r.total),...(mode==="hours"?result.bySite.map(t=>n(t.hours)+n(t.gap)):[]));
   el("pr-site-legend").innerHTML=(mode==="he"?'<small class="pr-share-label">% del total de horas extras</small>':"")+legend(mode==="hours"?[[siteColors[0],"Operador"],[siteColors[1],"Asistente"]]:mode==="he"?palette.map((c,i)=>[c,["Recargo 25%","Recargo 35%","Recargo 100%"][i]]):[["#b45332","Sin cobertura"]]);
   el("pr-site-plot").innerHTML=bars(rows,max);
   const t=result.bySite[siteIndex];if(t)detail("pr-site-detail",t.site,"Horas totales "+h(t.hours)+" · Operadores "+h(t.operators)+" · Asistentes "+h(t.assistants)+" · HE 25% "+h(t.he[0])+" · HE 35% "+h(t.he[1])+" · HE 100% "+h(t.he[2])+" · Sin cubrir "+h(t.gap));
  }
  function paintShifts(){
   const max=Math.max(1,...result.bySite.flatMap(t=>physical.map(c=>n(t.turns[c]))));
   const heat=(v)=>{const a=n(v)/max;return a===0?"#e8eff1":"rgba(8,126,139,"+(0.14+0.86*a)+")"};
   el("pr-shift-plot").innerHTML='<div class="pr-heatmap"><span></span>'+physical.map(c=>'<span class="pr-label">'+c+'</span>').join("")+result.bySite.map((t,i)=>'<span class="pr-label pr-local">'+esc(t.site)+'</span>'+physical.map((c,j)=>{const v=n(t.turns[c]);return '<button type="button" class="pr-heat" style="background:'+heat(v)+';color:'+(v/max>.62?"#fff":"#163340")+'" data-site="'+i+'" data-shift="'+j+'" aria-pressed="'+(i===shiftSite&&j===shiftIndex)+'" aria-label="'+esc(t.site+", "+c+", "+f(v)+" jornadas")+'">'+esc(f(v))+'</button>'}).join("")).join("")+'</div><div class="pr-scale">0 <span class="pr-gradient"></span> '+esc(f(max))+' jornadas</div>';
   const t=result.bySite[shiftSite];if(t)detail("pr-shift-detail",t.site+" · "+physical[shiftIndex],f(t.turns[physical[shiftIndex]])+" jornadas seleccionadas · "+f(sum(physical.map(c=>n(t.turns[c]))))+" jornadas totales del local. "+physical.map(c=>c+": "+f(t.turns[c])).join(" · "));
  }
  function paintStaff(){
   const mode=el("pr-staff-mode").value||"he",roleFilter=el("pr-staff-role").value||"all",unit=mode==="he"||mode==="hours"?" h":"";
   const rows=result.staff.map((p,index)=>{const value=mode==="he"?totalHE(p):n(p[mode]),parts=mode==="he"?p.he.map((v,i)=>[v,palette[i]]):[[value,p.role==="operador"?siteColors[0]:siteColors[1]]];return{index,label:p.name,total:value,parts,role:p.role}}).filter(r=>roleFilter==="all"||r.role===roleFilter).sort((a,b)=>b.total-a.total||a.index-b.index);
   if(!rows.some(r=>r.index===staffIndex))staffIndex=rows[0]?.index??-1;rows.forEach(r=>r.selected=r.index===staffIndex);
   el("pr-staff-legend").innerHTML=legend(mode==="he"?palette.map((c,i)=>[c,["Recargo 25%","Recargo 35%","Recargo 100%"][i]]):[[siteColors[0],"Operador"],[siteColors[1],"Asistente"]]);
   el("pr-staff-plot").innerHTML=rows.length?bars(rows,Math.max(1,...rows.map(r=>r.total)),true,unit):'<p class="pr-empty">No hay colaboradores para este filtro.</p>';
   const p=result.staff[staffIndex];if(p)detail("pr-staff-detail",p.name+" · "+p.role,f(p.days)+" jornadas · "+h(p.hours)+" totales · "+h(totalHE(p))+" HE (25%: "+h(p.he[0])+", 35%: "+h(p.he[1])+", 100%: "+h(p.he[2])+") · "+f(p.unassigned)+" jornadas sin puesto");else el("pr-staff-detail").textContent="";
  }
  function paintDaily(){
   const mode=el("pr-day-mode").value||"hours",ds=result.days;
   const series=mode==="hours"?[{name:"Horas asignadas",color:"#087e8b",key:"hours"},{name:"Demanda diaria",color:"#788b98",constant:96}]:mode==="people"?[{name:"Disponibles",color:"#607e9e",key:"available"},{name:"Asignados",color:"#087e8b",key:"assigned"}]:mode==="gap"?[{name:"Horas sin cobertura",color:"#b45332",key:"gap"}]:[{name:"Personas sin puesto",color:"#b7791f",key:"unassigned"}];
   el("pr-day-legend").innerHTML=legend(series.map(s=>[s.color,s.name]));
   if(!ds.length){el("pr-day-plot").textContent="No hay fechas.";return}
   const val=(s,d)=>s.constant??n(d[s.key]),raw=Math.max(1,...series.flatMap(s=>ds.map(d=>val(s,d)))),max=Math.ceil(raw/(raw>20?24:raw>4?4:1))*(raw>20?24:raw>4?4:1),W=480,H=186,left=37,right=12,top=12,bottom=28,xx=i=>left+(W-left-right)*i/Math.max(1,ds.length-1),yy=v=>H-bottom-(H-bottom-top)*v/max;
   let svg='<svg class="pr-daily-svg" viewBox="0 0 '+W+' '+H+'" role="group" aria-label="Gráfico diario interactivo">';
   for(let j=0;j<=4;j++){const v=max*j/4,y=yy(v);svg+='<line x1="'+left+'" y1="'+y+'" x2="'+(W-right)+'" y2="'+y+'" stroke="#dce4e8"/><text x="'+(left-5)+'" y="'+(y+3)+'" text-anchor="end">'+esc(f(v))+'</text>'}
   const ticks=[...new Set([0,Math.floor((ds.length-1)/4),Math.floor((ds.length-1)/2),Math.floor((ds.length-1)*3/4),ds.length-1])];for(const i of ticks)svg+='<text x="'+xx(i)+'" y="'+(H-8)+'" text-anchor="middle">'+esc(ds[i].date.slice(8))+'</text>';
   for(const s of [...series].reverse()){const points=ds.map((d,i)=>xx(i)+","+yy(val(s,d))).join(" ");svg+='<polyline points="'+points+'" fill="none" stroke="'+s.color+'" stroke-width="2" '+(s.constant!==undefined?'stroke-dasharray="5 4"':'')+'/>'}
   const x=xx(dayIndex);svg+='<line x1="'+x+'" y1="'+top+'" x2="'+x+'" y2="'+(H-bottom)+'" stroke="#193442" stroke-dasharray="2 3" opacity=".55"/>';
   ds.forEach((d,i)=>{for(const s of series)if(s.constant===undefined)svg+='<circle cx="'+xx(i)+'" cy="'+yy(val(s,d))+'" r="'+(i===dayIndex?4:2)+'" fill="'+s.color+'"/>';svg+='<rect class="pr-point" data-day="'+i+'" x="'+(xx(i)-Math.min(9,(W-left-right)/Math.max(1,ds.length-1)/2))+'" y="'+top+'" width="'+Math.min(18,(W-left-right)/Math.max(1,ds.length-1))+'" height="'+(H-bottom-top)+'" fill="transparent"><title>'+esc(d.date+" · "+series.map(s=>s.name+": "+f(val(s,d))).join(" · "))+'</title></rect>'});
   el("pr-day-plot").innerHTML=svg+"</svg>";el("pr-day-select").value=String(dayIndex);
   const d=ds[dayIndex];if(d)detail("pr-day-detail",d.date,"Disponibles "+f(d.available)+" · Asignados "+f(d.assigned)+" · Cobertura "+h(d.hours)+" / 96 h · Brecha "+h(d.gap)+" · Sin puesto "+f(d.unassigned));
  }
  const onPlot=(id,selector,fn)=>{el(id).addEventListener("click",ev=>{const target=ev.target.closest(selector);if(target&&el(id).contains(target)){const attrs={...target.dataset};fn(attrs);const replacement=[...el(id).querySelectorAll(selector)].find(x=>Object.keys(attrs).every(k=>x.dataset[k]===attrs[k]));if(replacement&&target.tagName==="BUTTON")replacement.focus({preventScroll:true})}})};
  el("pr-site-mode").onchange=paintSites;el("pr-staff-mode").onchange=paintStaff;el("pr-staff-role").onchange=paintStaff;el("pr-day-mode").onchange=paintDaily;el("pr-day-select").onchange=()=>{dayIndex=Number(el("pr-day-select").value);paintDaily()};
  onPlot("pr-site-plot","[data-index]",d=>{siteIndex=Number(d.index);paintSites()});
  onPlot("pr-shift-plot","[data-shift]",d=>{shiftSite=Number(d.site);shiftIndex=Number(d.shift);paintShifts()});
  onPlot("pr-staff-plot","[data-index]",d=>{staffIndex=Number(d.index);paintStaff()});
  onPlot("pr-day-plot","[data-day]",d=>{dayIndex=Number(d.day);paintDaily()});
  paintSites();paintShifts();paintStaff();paintDaily();
 }

 function mount(el,{state,defaultMonth}){
  const r=state.planificacion?.restricciones||{},population=state.people.filter(p=>!g.CCTVBajas||!E.monthDates(defaultMonth).every(d=>g.CCTVBajas.code(state,p.id,d))),ops=population.filter(p=>role(p,r)==="operador").length,assist=population.length-ops;
  el.innerHTML='<section class="projection"><div class="pr-toolbar"><h2>Proyección de horas</h2><form id="projection-form" class="projection-form"><label>Mes a proyectar<input name="mes" type="month" required value="'+defaultMonth+'"></label><label>Operadores<input name="ops" type="number" min="0" max="16" required value="'+ops+'"></label><label>Asistentes<input name="assist" type="number" min="0" max="12" required value="'+assist+'"></label><button class="primary" type="submit">Calcular escenario</button></form></div><p class="projection-status" role="status" hidden></p><div class="projection-result"></div></section>';
  const form=el.querySelector("form"),status=el.querySelector(".projection-status"),out=el.querySelector(".projection-result"),button=form.querySelector("button"),fmt=x=>Number(x).toLocaleString("es-PE",{maximumFractionDigits:2}),esc=s=>String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  form.onsubmit=async ev=>{ev.preventDefault();if(!form.reportValidity())return;button.disabled=true;status.hidden=false;status.textContent="Calculando escenario…";out.replaceChildren();try{
    const mes=form.elements.mes.value,operators=Number(form.elements.ops.value),assistants=Number(form.elements.assist.value),first=mes+"-01",last=P.add(first,-1),[year,month]=mes.split("-").map(Number),start=new Date(Date.UTC(year-1,month-1,1)).toISOString().slice(0,10);
    const [history,ctx]=await Promise.all([g.CCTVNube.historial(start,last),g.CCTVNube.contexto(mes)]);if(!el.isConnected)return;
    const result=simulate(state,ctx,history,{operators,assistants,variant:0}),alts=result.synthetic?[1,2].map(variant=>simulate(state,ctx,history,{operators,assistants,variant})):[],range=[result,...alts].map(x=>x.hours);
    status.textContent="";status.hidden=true;
    out.innerHTML='<div class="projection-metrics">'+[["Horas totales programadas",fmt(result.hours)+" h"],["Horas extras estimadas",fmt(sum(result.he))+" h"],["Horas sin cobertura",fmt(result.gap)+" h"],["Jornadas disponibles sin puesto",fmt(result.unassigned)]].map(([k,v])=>'<div><small>'+esc(k)+'</small><strong>'+esc(v)+'</strong></div>').join("")+'</div>';
    renderDashboard(out,result,fmt,esc);
    g.CCTVForecastInsights.attach(out,result,fmt,esc,{state,ctx,history,operators,assistants});
    const note="Base: "+result.training.days+" días históricos completos ("+result.training.first+" a "+result.training.last+"). Demanda del mes: "+fmt(result.nominal)+" h. El escenario estima asignaciones físicas sin superposición dentro de cada día operativo; no es un rol certificado ni registra asistencia efectiva. Las horas extras se calculan con los parámetros del mes proyectado. La dotación actual se toma en el orden del libro; los ingresos hipotéticos son operadores con cobertura general y asistentes TPP4, sin vacaciones futuras conocidas. No se modifica el rol ni el salario. "+(alts.length?"Sensibilidad de horas asignadas ante los descansos hipotéticos: "+fmt(Math.min(...range))+"–"+fmt(Math.max(...range))+" h. ":"")+(result.historyIncomplete?"Advertencia: antecedentes de continuidad incompletos.":"");
    out.insertAdjacentHTML("beforeend",'<details class="pr-method"><summary>Base de cálculo y supuestos</summary><p>'+esc(note)+'</p></details>');
   }catch(err){if(el.isConnected){status.hidden=false;status.textContent="No se pudo calcular: "+err.message}}finally{button.disabled=false}};
 }
 g.CCTVForecast={simulate,learn,assign,mount,renderDashboard};
})(globalThis);