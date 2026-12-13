"use strict";
(function(g){
const E=g.CCTV,P=g.CCTVPlan,esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const nights=["C8","C12"],fmt=n=>Number(n).toLocaleString("es-PE",{maximumFractionDigits:2});
function describe(state,year,history={}){
 const dates=[year+"-12-24",year+"-12-31"],source=state.roster||{},people=state.people||[],local=E.sites;
 // If the selected date has a current role, missing cells remain unknown. Never mix an obsolete historical assignment into an edited day.
 const results=dates.map(date=>{const hasLive=people.some(p=>source[p.id+"|"+date]?.code),data=hasLive?source:history,params={...E.defaults,...state.rules?.[date.slice(0,7)]},entries=[],unknown=[];
 for(const p of people){const v=data[p.id+"|"+date];if(!v?.code||v.code==="OTRO"){unknown.push(p.name);continue}if(!nights.includes(v.code))continue;const shift=E.shiftFor(v.code,params);entries.push({id:p.id,name:p.name,site:v.site,code:v.code,start:shift.start,end:shift.end,hours:shift.hours})}
 const sites=local.map(site=>({site,people:entries.filter(p=>p.site===site)}));
 return {date,next:P.add(date,1),entries,sites,unknown,source:hasLive?"Rol de la aplicación":"Historial consultado",complete:unknown.length===0,uncovered:sites.filter(s=>!s.people.length).map(s=>s.site),multiple:sites.filter(s=>s.people.length>1).map(s=>s.site)}
 });
 const both=results[0].entries.filter(p=>results[1].entries.some(q=>p.id===q.id));
 return {year,christmas:results[0],newyear:results[1],both};
}
function mount(el,{state,year}){
 let history={},view=0,selected=year,ticket=0,loadError="",loading=false;
 const years=[...new Set([year,...Object.keys(state.roster||{}).map(k=>Number(k.split("|")[1]?.slice(0,4))).filter(Number.isInteger)])].sort((a,b)=>b-a);
 el.innerHTML='<section class="fest-view"><div class="fest-head"><div><h2>Turnos nocturnos en festividades</h2><p>Navidad y Año Nuevo · programación del rol</p></div><label>Año <select id="fest-year">'+years.map(y=>'<option '+(y===year?'selected':'')+'>'+y+'</option>').join("")+'</select></label></div><div class="fest-nav"><button type="button" data-fest="0" aria-pressed="true">Comparativo</button><button type="button" data-fest="1" aria-pressed="false">Navidad</button><button type="button" data-fest="2" aria-pressed="false">Año Nuevo</button><span></span><button type="button" id="fest-prev" aria-label="Vista anterior">‹</button><button type="button" id="fest-next" aria-label="Vista siguiente">›</button></div><div id="fest-status" role="status"></div><div id="fest-content"></div><p class="fest-note">Se cuentan los turnos C8 y C12 que comienzan el 24 o el 31 de diciembre, incluso si se cubre otro local. El rol indica programación, no asistencia efectiva.</p></section>';
 const root=el.querySelector("#fest-content"),status=el.querySelector("#fest-status"),sel=el.querySelector("#fest-year");
 const line=(name,value)=>'<div class="fest-line"><span>'+esc(name)+'</span><strong>'+esc(value)+'</strong></div>';
 const dayTitle=(d,i)=>i===0?"24 → 25 de diciembre":"31 de diciembre → 1 de enero";
 const label=d=>d.complete?"Rol completo":d.unknown.length+" colaboradores sin registro confirmado";
 const member=p=>'<div class="fest-person"><div><strong>'+esc(p.name)+'</strong><small>'+esc(p.code+" · "+p.start+"–"+p.end+" · "+fmt(p.hours)+" h")+'</small></div><span>'+esc(p.site)+'</span></div>';
 const bySite=d=>d.sites.map(s=>'<section class="fest-site"><h4>'+esc(s.site)+'</h4>'+(s.people.length?s.people.map(member).join(""):'<p>'+esc(d.complete?"Sin turno nocturno registrado":"Sin turno nocturno confirmado")+'</p>')+'</section>').join("");
 const pane=(d,i)=>'<section class="fest-pane"><header><small>'+esc(i===0?"NAVIDAD":"AÑO NUEVO")+'</small><h3>'+esc(dayTitle(d,i))+'</h3><p><b>'+d.entries.length+'</b> '+(d.entries.length===1?"persona programada":"personas programadas")+' · '+esc(d.source)+'</p><span class="fest-coverage">'+esc(label(d))+'</span></header>'+bySite(d)+(d.unknown.length?'<details><summary>Registros pendientes ('+d.unknown.length+')</summary><p>'+esc(d.unknown.join(", "))+'</p></details>':'')+(d.multiple.length?'<p class="fest-warning">Más de un turno nocturno en '+esc(d.multiple.join(", "))+'. Revisar el rol.</p>':'')+'</section>';
 function render(){if(!el.isConnected)return;const x=describe(state,selected,history),a=x.christmas,b=x.newyear;
  el.querySelectorAll("[data-fest]").forEach(btn=>btn.setAttribute("aria-pressed",String(+btn.dataset.fest===view)));el.querySelector("#fest-prev").disabled=view===0;el.querySelector("#fest-next").disabled=view===2;
  status.textContent=loading?"Consultando historial…":loadError?"Historial no disponible: "+loadError:"";
  root.innerHTML='<div class="fest-slide" key="'+view+'">'+(view===0?'<div class="fest-compare">'+pane(a,0)+pane(b,1)+'</div><section class="fest-repeat"><h3>Programados en ambas festividades</h3>'+(x.both.length?x.both.map(p=>line(p.name,p.site+" → "+b.entries.find(q=>q.id===p.id).site)).join(""):'<p>'+(a.complete&&b.complete?'Ningún colaborador está programado en ambas noches.':'Sin coincidencias confirmadas; existen registros pendientes.')+'</p>')+'</section>':pane(view===1?a:b,view-1))+'</div>';
 }
 async function load(){const t=++ticket;history={};loading=true;loadError="";render();try{const h=await g.CCTVNube.historial(selected+"-12-24",selected+"-12-31");if(t!==ticket||!el.isConnected)return;history=h||{}}catch(e){if(t===ticket)loadError=e.message}finally{if(t===ticket){loading=false;render()}}}
 function go(n){view=Math.max(0,Math.min(2,n));render()}
 el.querySelectorAll("[data-fest]").forEach(b=>b.onclick=()=>go(+b.dataset.fest));el.querySelector("#fest-prev").onclick=()=>go(view-1);el.querySelector("#fest-next").onclick=()=>go(view+1);sel.onchange=()=>{selected=Number(sel.value);view=0;load()};load();
}
g.CCTVFestivities={describe,mount};
})(globalThis);