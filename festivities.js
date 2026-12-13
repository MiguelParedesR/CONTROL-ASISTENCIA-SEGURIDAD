"use strict";
(function(g){
const E=g.CCTV,P=g.CCTVPlan,esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])),night=c=>["C8","C12"].includes(c),valid=c=>!!c&&c!=="OTRO"&&(E.shifts[c]||E.conditions[c]),keys=["christmas","newyear"];
function readDay(state,year,k,refs,mode,history={}){
 const date=year+"-12-"+(k==="christmas"?"24":"31"),snap=refs[year],people=state.people||[],live=state.roster||{},useExcel=mode==="excel"&&!!snap;
 let rows,source;
 if(useExcel){rows=snap.rows.map(p=>({id:p.id,name:people.find(x=>x.id===p.id)?.name||p.name,original:p.name,identity:p.identity,...p[k]}));source="Excel · "+snap.sheet.trim()}
 else{const hasLive=people.some(p=>live[p.id+"|"+date]?.code),data=hasLive?live:history;rows=people.map(p=>({id:p.id,name:p.name,...data[p.id+"|"+date]}));source=hasLive?"Rol actual de la aplicación":"Historial Supabase"}
 return {date,year,source,rows,complete:rows.length>0&&rows.every(x=>valid(x.code)),entries:rows.filter(x=>night(x.code)),unknown:rows.filter(x=>!valid(x.code)).length};
}
function compare(state,year,refs={},mode="excel",history={}){
 return keys.map(k=>{
 const past=readDay(state,year-1,k,refs,refs[year-1]?"excel":"live",history),now=readDay(state,year,k,refs,mode,history),ids=[...new Set([...past.entries.map(x=>x.id),...now.entries.map(x=>x.id)])];
 const rows=ids.map(id=>{const a=past.rows.find(p=>p.id===id),b=now.rows.find(p=>p.id===id),an=night(a?.code),bn=night(b?.code);return {id,name:b?.name||a?.name,a,b,status:an&&bn?"repeat":!valid(a?.code)||!valid(b?.code)?"unknown":an&&!bn?"rested":bn&&!an?"rotated":"unknown"}});
 const rank={repeat:0,rotated:1,rested:2,unknown:3};rows.sort((a,b)=>rank[a.status]-rank[b.status]||a.name.localeCompare(b.name,"es"));
 return {key:k,past,now,rows,repeats:rows.filter(r=>r.status==="repeat"),rotated:rows.filter(r=>r.status==="rotated"),rested:rows.filter(r=>r.status==="rested"),uncovered:E.sites.filter(s=>!now.entries.some(x=>x.site===s))};
 });
}
const labels={repeat:"Repite noche",rotated:"Nueva rotación",rested:"No repite",unknown:"Sin antecedente confirmado"};
function mount(el,{state,year,initialMode="excel"}){
 let refs={},history={},mode=initialMode,view=0,selected=year,ticket=0,error="",loading=true;
 const years=[...new Set([year,2026,2025,...Object.keys(state.roster||{}).map(k=>Number(k.split("|")[1]?.slice(0,4))).filter(Number.isInteger)])].sort((a,b)=>b-a);
 el.innerHTML='<section class="fest-v241"><div class="fest-top"><div><h2>Rotación de noches festivas</h2><p>La misma festividad, dos años consecutivos.</p></div><label>Diciembre de <select data-year>'+years.map(y=>'<option '+(y===year?'selected':'')+'>'+y+'</option>').join("")+'</select></label></div><div class="fest-source"><label>Fuente del año seleccionado <select data-source><option value="excel">Excel de referencia</option><option value="live">Rol actual de la aplicación</option></select></label><span data-source-note></span></div><nav class="fest-tabs" aria-label="Festividades"><button data-view="0" type="button">Comparativo</button><button data-view="1" type="button">Navidad</button><button data-view="2" type="button">Año Nuevo</button><span></span><button data-prev type="button" aria-label="Anterior">‹</button><button data-next type="button" aria-label="Siguiente">›</button></nav><p data-status role="status"></p><div data-result></div><p class="fest-foot">Rojo: repite la misma noche festiva. Verde: no repite. Gris: falta un antecedente. Se compara por persona, aunque cambie de local. Programación del rol, no marcaciones reales.</p></section>';
 const $=s=>el.querySelector(s),result=$("[data-result]"),source=$("[data-source]");source.value=mode;
 const shift=x=>valid(x?.code)?night(x.code)?x.code+" · "+x.site:x.code==="RENUNCIA"?"Renuncia":E.conditions[x.code]?.[0]||x.code+" · "+x.site:"Sin registro";
 const row=(r,i)=>'<tr><th scope="row"><button class="fest-row-link" type="button" data-row="'+i+'">'+esc(r.name)+'</button></th><td>'+esc(shift(r.a))+'</td><td>'+esc(shift(r.b))+'</td><td><span class="fest-signal '+r.status+'"><i></i>'+labels[r.status]+'</span></td></tr>';
 let current=[];
 function render(){
 if(!el.isConnected)return;
 el.querySelectorAll("[data-view]").forEach(b=>b.setAttribute("aria-pressed",String(+b.dataset.view===view)));$("[data-prev]").disabled=view===0;$("[data-next]").disabled=view===2;
 $("[data-status]").textContent=loading?"Consultando referencias…":error;
 $("[data-source-note]").textContent=mode==="excel"?(refs[selected]?"Referencia preservada del Excel; no sustituye el rol.":"No hay Excel de referencia para este año."):"Consulta las celdas actuales del rol; los cambios pegados se reflejan al abrir.";
 if(loading){result.innerHTML="";return}
 current=compare(state,selected,refs,mode,history);
 const list=view===0?current:[current[view-1]];
 result.innerHTML='<div class="fest-slide">'+list.map(x=>{const index=current.indexOf(x),title=x.key==="christmas"?"Navidad":"Año Nuevo",date=x.key==="christmas"?"24 → 25 de diciembre":"31 de diciembre → 1 de enero";return '<section class="fest-block" data-block="'+index+'"><div class="fest-blockhead"><div><h3>'+title+'</h3><small>'+date+'</small></div><strong class="fest-repeat-count '+(x.repeats.length?'alert':'')+'">'+x.repeats.length+' '+(x.repeats.length===1?"repetición":"repeticiones")+'</strong></div><p class="fest-sub">'+x.past.entries.length+' nocturnos en '+x.past.year+' · '+x.now.entries.length+' en '+x.now.year+' · '+x.rotated.length+' nuevas rotaciones</p><div class="fest-tablewrap"><table class="fest-table"><thead><tr><th>Colaborador</th><th>'+x.past.year+'</th><th>'+x.now.year+'</th><th>Rotación</th></tr></thead><tbody>'+x.rows.map(row).join("")+'</tbody></table></div><p class="fest-sub">'+esc(x.past.source)+' → '+esc(x.now.source)+'</p>'+(!x.past.complete||!x.now.complete?'<p class="fest-alert">Información incompleta. No se considera una ausencia de registro como rotación confirmada.</p>':'')+(x.uncovered.length?'<p class="fest-alert">'+esc(x.now.complete?"Sin turno nocturno registrado: ":"Sin turno nocturno confirmado: ")+esc(x.uncovered.join(", "))+'</p>':'')+'</section>'}).join("")+'</div><section class="fest-detail" hidden><button type="button" data-back>← Volver al comparativo</button><div data-person></div></section>';
 }
 result.addEventListener("click",e=>{const b=e.target.closest("[data-row]");if(b){const block=b.closest("[data-block]"),x=current[+block.dataset.block],r=x.rows[+b.dataset.row];if(!r)return;result.querySelector(".fest-slide").hidden=true;const panel=result.querySelector(".fest-detail");panel.hidden=false;panel.querySelector("[data-person]").innerHTML='<h3>'+esc(r.name)+'</h3><p>'+esc(x.key==="christmas"?"Navidad":"Año Nuevo")+' · '+labels[r.status]+'</p><dl><div><dt>'+x.past.year+'</dt><dd>'+esc(shift(r.a))+'</dd></div><div><dt>'+x.now.year+'</dt><dd>'+esc(shift(r.b))+'</dd></div></dl><p>'+esc(r.status==="repeat"?"Revisar la asignación y priorizar una alternativa que respete cobertura y descansos.":r.status==="unknown"?"No hay evidencia suficiente para confirmar la rotación.":"No está programado en la misma noche festiva de ambos años.")+'</p>'+(r.a?.identity==="alias"?'<p>Nombre original de 2025: '+esc(r.a.original)+' (vinculado por coincidencia con el padrón).</p>':'');panel.querySelector("[data-back]").focus()}else if(e.target.closest("[data-back]"))render()});
 async function load(){const t=++ticket;loading=true;error="";refs={};history={};render();const jobs=await Promise.allSettled([g.CCTVNube.festividades(selected),g.CCTVNube.historial((selected-1)+"-12-24",selected+"-12-31")]);if(t!==ticket||!el.isConnected)return;refs=jobs[0].status==="fulfilled"?jobs[0].value||{}:{};history=jobs[1].status==="fulfilled"?jobs[1].value||{}:{};if(jobs[0].status==="rejected")error="No se pudo consultar la referencia Excel.";if(!refs[selected]&&mode==="excel"){mode="live";source.value=mode}source.querySelector('option[value="excel"]').disabled=!refs[selected];loading=false;render()}
 function go(n){view=Math.max(0,Math.min(2,n));render()}
 el.querySelectorAll("[data-view]").forEach(b=>b.onclick=()=>go(+b.dataset.view));$("[data-prev]").onclick=()=>go(view-1);$("[data-next]").onclick=()=>go(view+1);$("[data-year]").onchange=e=>{selected=Number(e.target.value);view=0;load()};source.onchange=()=>{mode=source.value;render()};load();
}
function openSidebar(state,year){
 const prior=document.querySelector(".fest-sidebar");if(prior)prior.remove();const d=document.createElement("dialog");d.className="fest-sidebar";d.setAttribute("aria-label","Rotación de noches festivas");d.innerHTML='<header><strong>Rotación de festividades</strong><button type="button" aria-label="Cerrar">Cerrar ×</button></header><div class="fest-sidebody"></div>';document.body.append(d);d.querySelector("button").onclick=()=>d.close();d.addEventListener("close",()=>d.remove(),{once:true});d.showModal();mount(d.querySelector(".fest-sidebody"),{state,year,initialMode:"live"});
}
g.CCTVFestivities={compare,mount,openSidebar};
})(globalThis);