"use strict";
(function(g){
const E=g.CCTV,V=g.Vue;if(!E||!V)return;
const shifts=Object.keys(E.shifts).filter(k=>k!=="REM"),color=c=>String(c||"").replace(/^#/,"").toUpperCase();
function parse(text,home,palette="",old=null,fill=""){
 const t=String(text??"").trim().toUpperCase().replace(/\s+/g,""),fc=color(fill);if(t==="CESE"||(!t&&["F1CD60","FFD966"].includes(fc)))return {code:"CESE",site:home};if(t==="RENUNCIA"||(!t&&["F4B183","F4B084"].includes(fc)))return {code:"RENUNCIA",site:home};if(!t)return null;
 if(E.sites.includes(t)){const hit=shifts.find(c=>color(E.shifts[c].color)===fc);if(fc&&fc!=="FFFFFF"&&!hit)throw Error("Color de cobertura no reconocido: "+t);const c=hit||(shifts.includes(palette)?palette:"")||(old?.site===t&&shifts.includes(old.code)?old.code:"");if(!c)throw Error("Selecciona el turno de cobertura antes de escribir "+t);return {code:c,site:t}}
 if(t==="A12"&&fc==="FFFF00")return {code:"REM",site:home};
 if(E.codes.includes(t))return {code:t,site:home};
 const m=t.match(/^TPP([1-4])[-:/](A8|B8|C8|A12|C12)$/);if(m)return {code:m[2],site:"TPP"+m[1]};throw Error("Código no reconocido: "+t)
}
function parseExternal(text,home,fill=""){
 const t=String(text??"").trim().toUpperCase().replace(/\s+/g,"");
 if(E.sites.includes(t)&&!shifts.some(c=>color(E.shifts[c].color)===color(fill)))throw Error("Falta el color del turno de "+t+". Pega con formato de Excel o usa "+t+"-A8, "+t+"-C12, etc.");
 return parse(text,home,"",null,fill);
}
function paint(cell,home,tool){if(tool==="BLANCO"){if(!cell)return null;if(cell.code==="REM")return {code:"A12",site:home};if(!shifts.includes(cell.code))throw Error("Blanco solo para jornadas trabajadas.");return {code:cell.code,site:home}}if(E.conditions[tool]||tool==="REM")return {code:tool,site:home};if(shifts.includes(tool)){if(!cell||!shifts.includes(cell.code)||cell.site===home)throw Error("Para pintar cobertura escribe TPP1–TPP4 primero; para turnos locales usa la barra de entrada.");return {code:tool,site:cell.site}}throw Error("Herramienta inválida")}
const cloneCell=c=>c?{code:c.code,site:c.site}:null;
const lastSelection=new Map();
function pasteExtent(matrix,range){
 const h=matrix.length,w=matrix[0].length,sh=range.r1-range.r0+1,sw=range.c1-range.c0+1;
 return {rows:sh>=h&&sw>=w&&sh%h===0&&sw%w===0?sh:h,cols:sh>=h&&sw>=w&&sh%h===0&&sw%w===0?sw:w};
}
function pastePlan(matrix,range,people,dates,current,palette,internal=false,issues=null){
 if(!Array.isArray(matrix)||!matrix.length||!Array.isArray(matrix[0])||!matrix[0].length||matrix.some(r=>!Array.isArray(r)||r.length!==matrix[0].length))throw Error("Bloque no rectangular.");
 const h=matrix.length,w=matrix[0].length,{rows,cols}=pasteExtent(matrix,range);
 if(range.r0+rows>people.length||range.c0+cols>dates.length)throw Error("El bloque no cabe desde la celda seleccionada. Selecciona su esquina superior izquierda.");
 const out={};for(let r=0;r<rows;r++)for(let c=0;c<cols;c++){
  const p=people[range.r0+r],k=p.id+"|"+dates[range.c0+c],v=matrix[r%h][c%w];
  try{if(internal){if(v!==null&&(!v||!E.codes.includes(v.code)||!v.code||!E.sites.includes(v.site)))throw Error("Portapapeles inválido");out[k]=v===null?null:{code:v.code,site:E.conditions[v.code]||v.code==="REM"||v.habitual===true?p.home:v.site}}
   else{const raw=v&&typeof v==="object"?v.text:v;const prev=c>0?out[p.id+"|"+dates[range.c0+c-1]]:null;
    out[k]=!String(raw??"").trim()&&!v?.fill&&prev?.code==="RENUNCIA"?{code:"RENUNCIA",site:p.home}:parseExternal(raw,p.home,v?.fill)}
  }catch(err){if(!issues||internal)throw err;issues.push({key:k,message:err.message})}
 }return out
}
const tsv=s=>{const a=String(s??"").replace(/\r\n/g,"\n").replace(/\r/g,"\n").replace(/\n$/,"").split("\n").map(r=>r.split("\t"));const w=Math.max(...a.map(r=>r.length));return a.map(r=>r.concat(Array(w-r.length).fill("")))};
function clipboardMatrix(raw,plain,html){
 if(raw)return JSON.parse(raw);
 // Excel entrega HTML (colores) y TSV (texto/rango). Si el HTML es incompatible,
 // el TSV sigue permitiendo pegar códigos explícitos sin inventar turnos por color.
 let rich=null,htmlError=null;try{rich=htmlMatrix(html)}catch(e){htmlError=e}
 const text=plain!==""&&plain!==null&&plain!==undefined?tsv(plain):null;
 if(rich?.length&&rich[0]?.length){
  if(text&&text.length===rich.length&&text.every((r,i)=>r.length===rich[i].length)){
   return rich.map((r,i)=>r.map((v,j)=>({...v,text:text[i][j]})));
  }
  if(rich.every(r=>r.length===rich[0].length)||!text)return rich;
 }
 if(text)return text;
 if(htmlError)throw htmlError;
 if(rich?.length)return rich;
 throw Error("El portapapeles está vacío. Copia celdas de Excel y vuelve a pegar.");
}
function pasteCompatible(s,changes,priorIssues=[],manual=false){
 const out={},issues=priorIssues.slice();
 for(const [k,v] of Object.entries(changes)){
  const [id,d]=k.split("|");
  try{
   const baja=g.CCTVBajas?.code(s,id,d);if(baja&&v?.code!==baja)throw Error("Baja registrada; no se modifica.");
   if(!manual)g.CCTVPlan?.validarCambioDescanso(s,k,v);
   out[k]=v;
  }catch(err){issues.push({key:k,message:err.message})}
 }
 return {changes:out,issues};
}
function htmlMatrix(html){
 if(!html)return null;const doc=new DOMParser().parseFromString(html,"text/html"),t=doc.querySelector("table");if(!t)return null;
 // Excel frequently stores the fill in a class instead of a td inline style.
 const rules=new Map();for(const style of doc.querySelectorAll("style"))for(const m of style.textContent.matchAll(/([^{}]+)\{([^{}]*)\}/g)){const fill=m[2].match(/(?:^|;)\s*background(?:-color)?\s*:\s*(#[0-9a-f]{3,8}|rgb\([^)]*\)|[a-z]+)(?=\s|;|$)/i);if(fill)for(const c of m[1].matchAll(/\.([\w-]+)/g))rules.set(c[1],fill[1])}
 const toHex=x=>{let v=String(x||"").trim(),m=v.match(/^rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)$/i);if(m)v="#"+m.slice(1).map(n=>Math.min(255,+n).toString(16).padStart(2,"0")).join("");if(/^#[\da-f]{3}$/i.test(v))v="#"+v.slice(1).split("").map(x=>x+x).join("");return /^#[\da-f]{6}$/i.test(v)?v.toUpperCase():({white:"#FFFFFF",yellow:"#FFFF00",red:"#FF0000",green:"#008000"}[v.toLowerCase()]||"")};
 return [...t.rows].filter(r=>!(r.style.display==="none"||r.style.height==="0px"&&!r.textContent.trim())).map(r=>[...r.cells].flatMap(c=>{
  const value=c.textContent.trim();if(c.rowSpan!==1||c.colSpan!==1&&!/^(RENUNCIA|CESE|LOCAL TPP[1-4]|ROL DE SERVICIO CCTV MES DE .*|ROL CUSTODIAS|)$/i.test(value))throw Error("Celda combinada no reconocida. Copia los encabezados de local, nombres y turnos.");
  const fill=toHex(c.style.backgroundColor||c.getAttribute("bgcolor")||[...c.classList].map(k=>rules.get(k)).filter(Boolean).at(-1));
  return Array.from({length:c.colSpan},()=>({text:value,fill}));
 }));
}


const normalized=v=>String(v??"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toUpperCase().replace(/\s+/g," ").trim();

const textOf=v=>v&&typeof v==="object"?v.text:v;
const nameKey=v=>normalized(v).replace(/[^A-Z0-9]+/g," ").trim();
const aliases={"MAURO":"MAURO TORRES","RAFAEL":"RAFAEL GUILLERMO","YSRAEL":"ISRAEL SANCHEZ"};
function identify(v,people){
 const k=nameKey(v);if(!k)return null;
 const target=aliases[k]||k,exact=people.filter(p=>nameKey(p.name)===target||nameKey(p.id)===k);
 if(exact.length>1)throw Error("Identidad ambigua: "+String(v));return exact[0]||null;
}
function hasNamedRows(matrix,people){
 return matrix.some(row=>{const a=nameKey(textOf(row[0]));return !!identify(textOf(row[0]),people)||/^LOCAL TPP[1-4]$/.test(a)||a.startsWith("ROL DE SERVICIO CCTV MES DE ")||E.sites.includes(a)&&!!identify(textOf(row[1]),people)});
}
function namedPlan(matrix,people,dates,start=0,options=null){
 const changes={},seen=new Set(),mapping=[],month=dates[0].slice(0,7),monthTitle=nameKey(new Date(month+"-01T00:00:00Z").toLocaleDateString("es-PE",{month:"long",timeZone:"UTC"})+" "+month.slice(0,4));
 let site="",dateMap=null,header=false;
 for(const row of matrix){
  const raw=textOf(row[0]),name=nameKey(raw);
  if(!name)continue;
  if(name.startsWith("ROL CUSTODIAS"))break;
  if(name.startsWith("ROL DE SERVICIO CCTV MES DE ")){const t=name.replace(/^ROL DE SERVICIO CCTV MES DE /,"").replace(/ DE (?=\d{4}$)/," ");if(t!==monthTitle)throw Error("El encabezado pertenece a otro mes: "+String(raw));continue}
  const loc=name.match(/^LOCAL (TPP[1-4])$/);if(loc){site=loc[1];dateMap=null;header=false;continue}
  if(name==="DIA")continue;
  if(name==="FECHA"){
   const values=row.slice(1).map(textOf),nonempty=values.filter(v=>String(v??"").trim()!=="");if(!nonempty.length)throw Error("Encabezado sin fechas.");
   dateMap=nonempty.map(v=>{const n=Number(v);if(!Number.isInteger(n)||n<1||n>dates.length)throw Error("Fecha inválida: "+v);return n-1});
   if(new Set(dateMap).size!==dateMap.length||dateMap.some((x,i)=>i>0&&x!==dateMap[i-1]+1))throw Error("Las fechas del encabezado deben ser consecutivas.");
   if(values.slice(0,dateMap.length).some(v=>String(v??"").trim()===""))throw Error("Hay fechas intercaladas vacías.");
   header=true;continue
  }
  let offset=1,sourceSite=site,p=identify(raw,people);
  if(!p&&E.sites.includes(name)&&identify(textOf(row[1]),people)){p=identify(textOf(row[1]),people);sourceSite=name;offset=2}
  if(!p&&options){const known=identify(raw,options.allPeople)||identify(textOf(row[1]),options.allPeople);if(known){options.issues.push({key:known.id,message:"Fila inactiva; se omite completa."});continue}}if(!p)throw Error("Fila sin identidad reconocida: "+String(raw)+". No se guardó el bloque.");
  if(seen.has(p.id))throw Error("Colaborador repetido: "+p.name);seen.add(p.id);
  const base=sourceSite||p.home,values=row.slice(offset),idx=dateMap||Array.from({length:Math.min(values.length,dates.length-start)},(_,i)=>start+i);
  if(!idx.length||values.length<idx.length||values.slice(idx.length).some(v=>String(textOf(v)??"").trim()!==""))throw Error("El rango de fechas no coincide para "+p.name+".");
  mapping.push({id:p.id,name:p.name,source:String(raw),site:base,assumed:!sourceSite});
  let previous=null;
  for(let i=0;i<idx.length;i++){
   const v=values[i],raw=textOf(v),fill=v?.fill,k=p.id+"|"+dates[idx[i]];
   try{changes[k]=!String(raw??"").trim()&&previous?.code==="RENUNCIA"&&(!fill||["F4B183","F4B084"].includes(color(fill)))?{code:"RENUNCIA",site:base}:parseExternal(raw,base,fill)}catch(e){if(!options)throw Error(p.name+" · "+dates[idx[i]]+": "+e.message);options.issues.push({key:k,message:e.message})}
   previous=changes[k];
  }
  if(seen.size===people.length)break;
 }
 if(!mapping.length)throw Error("No se reconocieron colaboradores en el bloque.");
 return {changes,mapping,count:Object.values(changes).filter(Boolean).length};
}

function excelValue(c){const v=c.value;if(v&&typeof v==="object"&&!(v instanceof Date)){if("result" in v)return v.result;if(Array.isArray(v.richText))return v.richText.map(x=>x.text).join("");if("formula" in v||"sharedFormula" in v)throw Error("Fórmula sin valor guardado: "+c.address);return c.text}return v}
function excelFill(c){const f=c.fill;if(f?.pattern!=="solid")return "";const x=f.fgColor||{};if(x.argb&&/^[0-9a-f]{8}$/i.test(x.argb))return "#"+x.argb.slice(-6);if(x.theme===3&&(!x.tint||Math.abs(x.tint)<.001))return "#44546A";if(x.theme===7&&(!x.tint||Math.abs(x.tint)<.001))return "#FFC000";if(x.theme===8&&Math.abs((x.tint??0)-.4)<.005)return "#8EA9DB";if(x.theme===5&&(!x.tint||Math.abs(x.tint)<.001))return "#ED7D31";if(x.theme===7&&Math.abs((x.tint??0)-.4)<.005)return "#F1CD60";if(x.theme===5&&Math.abs((x.tint??0)-.4)<.005)return "#F4B183";return ""}
function importMonth(book,month,people){
 const dates=E.monthDates(month),m=normalized(new Date(month+"-01T00:00:00Z").toLocaleDateString("es-PE",{month:"long",timeZone:"UTC"})),y=month.slice(0,4);
 let matches=book.worksheets.filter(s=>{const title=normalized(excelValue(s.getCell(1,1)));return title.startsWith("ROL DE SERVICIO CCTV MES DE ")&&new RegExp(m+"(?: DE)? "+y+"$").test(title)});
 if(matches.length>1){const visible=matches.filter(s=>s.state==="visible"||!s.state);if(visible.length===1)matches=visible}if(matches.length!==1)throw Error(matches.length?"Hay más de una hoja del mismo mes.":"No se encontró el encabezado del rol para "+month+".");
 const s=matches[0],matrix=[];
 for(let i=1;i<=Math.min(s.rowCount,people.length+30);i++){
  const first=normalized(excelValue(s.getCell(i,1)));if(first==="ROL CUSTODIAS")break;if(!first)continue;
  matrix.push(Array.from({length:dates.length+1},(_,j)=>{const c=s.getCell(i,j+1);return {text:excelValue(c),fill:excelFill(c)}}));
 }
 const result=namedPlan(matrix,people,dates);
 if(result.mapping.length!==people.length||Object.keys(result.changes).length!==people.length*dates.length)throw Error("Faltan colaboradores o fechas del mes. No se modificó ninguna celda.");
 return {...result,sheet:s.name};

}

function mount(el,{state,month,engine:E,commit,onExport,planificar,moveRow}){
 const dates=E.monthDates(month),people=g.CCTVRolLayout.people(state,month),groups=E.sites.map(site=>({site,people:people.filter(p=>p.home===site)})),ids=new Map(people.map((p,i)=>[p.id,i])),key=(r,c)=>people[r].id+"|"+dates[c],title=new Date(month+"-01T00:00:00Z").toLocaleDateString("es-PE",{month:"long",year:"numeric",timeZone:"UTC"}).toUpperCase();
 if(!people.length){const empty=V.createApp({template:'<section class="workbook"><div class="section-head"><div><h2>Rol de servicios</h2><p>No hay personal habilitado durante este mes. Revisa el registro en Personal.</p></div></div></section>'});empty.mount(el);return empty}
 const app=V.createApp({setup(){
 const context=V.ref(null),pasteDialog=V.ref(null),pasteText=V.ref("");const importing=V.ref(false),proposal=V.shallowRef(null),planDialog=V.ref(null),planning=V.ref(false);let alive=true,worker=null,proposalBase=null;V.onUnmounted(()=>{alive=false;worker?.terminate()});const grid=V.ref(null),model=V.shallowRef({...state.roster}),anchor=V.ref({r:0,c:0}),end=V.ref({r:0,c:0}),palette=V.ref(""),input=V.ref(""),editing=V.ref(false),message=V.ref(""),undo=V.shallowRef([]),redo=V.shallowRef([]),drag=V.ref(false);
 const range=V.computed(()=>({r0:Math.min(anchor.value.r,end.value.r),r1:Math.max(anchor.value.r,end.value.r),c0:Math.min(anchor.value.c,end.value.c),c1:Math.max(anchor.value.c,end.value.c)})),count=V.computed(()=>(range.value.r1-range.value.r0+1)*(range.value.c1-range.value.c0+1));
 const cell=(r,c)=>model.value[key(r,c)],display=(p,d)=>E.display(model.value[p.id+"|"+d],p.home),selected=(r,c)=>r>=range.value.r0&&r<=range.value.r1&&c>=range.value.c0&&c<=range.value.c1,focused=(r,c)=>r===anchor.value.r&&c===anchor.value.c;
 const currentText=()=>E.display(cell(anchor.value.r,anchor.value.c),people[anchor.value.r].home).text;
 const targets=()=>{const a=range.value,out=[];for(let r=a.r0;r<=a.r1;r++)for(let c=a.c0;c<=a.c1;c++)out.push({k:key(r,c),p:people[r]});return out},active=()=>({k:key(anchor.value.r,anchor.value.c),p:people[anchor.value.r]});
 function select(r,c,extend=false){r=Math.max(0,Math.min(people.length-1,r));c=Math.max(0,Math.min(dates.length-1,c));if(!extend)anchor.value={r,c};end.value={r,c};if(!editing.value)input.value=currentText();lastSelection.set(month,{anchor:{...anchor.value},end:{...end.value}})}
 const focus=()=>V.nextTick(()=>grid.value?.focus({preventScroll:true})),scroll=()=>V.nextTick(()=>grid.value?.querySelector('[data-grid-cell="'+key(end.value.r,end.value.c)+'"]')?.scrollIntoView({block:"nearest",inline:"nearest"}));
 function apply(changes,record=true,meta={}){const before={},after={},next={...model.value};for(const [k,v] of Object.entries(changes)){const prev=cloneCell(next[k]);if(JSON.stringify(prev)===JSON.stringify(v))continue;before[k]=prev;after[k]=cloneCell(v);if(v)next[k]=v;else delete next[k]}const manual=["manual-paste","manual-import"].includes(meta.source);if(!Object.keys(after).length&&!manual)return;const result=commit(manual?changes:after,meta);if(result?.changes)for(const [k,v] of Object.entries(result.changes)){if(v)next[k]=v;else delete next[k]}model.value=next;if(record&&Object.keys(after).length){undo.value=[...undo.value.slice(-49),{before,after,source:manual?meta.source:null}];redo.value=[]}message.value=Object.keys(after).length+" celdas actualizadas";input.value=currentText();return result}
 function attempt(fn){try{fn();return true}catch(e){message.value=e.message;return false}}
 function historyStep(back){const stack=back?undo:redo,other=back?redo:undo;if(!stack.value.length)return;const x=stack.value.at(-1);if(attempt(()=>apply(back?x.before:x.after,false,x.source?{source:x.source}:{}))){stack.value=stack.value.slice(0,-1);other.value=[...other.value,x]}focus()}
 let originalEdit=null;function start(text,preserve=false){originalEdit=preserve?{text,cell:cloneCell(cell(anchor.value.r,anchor.value.c))}:null;editing.value=true;input.value=text;V.nextTick(()=>{const x=grid.value?.querySelector(".cell-input");x?.focus();x?.setSelectionRange(input.value.length,input.value.length)})}
 function setText(all=true){const ok=attempt(()=>{const changes={};for(const x of all?targets():[active()])changes[x.k]=!all&&originalEdit&&input.value===originalEdit.text?originalEdit.cell:parse(input.value,x.p.home,palette.value,model.value[x.k]);apply(changes);originalEdit=null;editing.value=false;input.value=currentText()});if(ok)focus();return ok}
 function selectAll(){if(editing.value&&!setText(false))return;select(0,0);select(people.length-1,dates.length-1,true);focus()}
 function selectRow(r){if(editing.value&&!setText(false))return;select(r,0);select(r,dates.length-1,true);focus()}
 function selectColumn(c){if(editing.value&&!setText(false))return;select(0,c);select(people.length-1,c,true);focus()}
 function down(e,r,c){if(e.button!==0)return;if(editing.value&&!setText(false))return;context.value=null;select(r,c,e.shiftKey);drag.value=e.pointerType!=="touch";if(drag.value)e.preventDefault();focus()}
 function move(r,c){if(drag.value&&!editing.value)select(r,c,true)}
 let dragFrame=0,lastPointer=null;
 function track(e){if(!drag.value)return;if(e.buttons===0){stop();return}lastPointer={x:e.clientX,y:e.clientY};if(!dragFrame)dragFrame=requestAnimationFrame(trackFrame)}
 function trackFrame(){dragFrame=0;if(!drag.value||!lastPointer||!grid.value)return;const {x,y}=lastPointer,box=grid.value.getBoundingClientRect();const step=(n,min,max)=>n<min+20?-Math.min(24,min+20-n):n>max-20?Math.min(24,n-max+20):0,dx=step(x,box.left,box.right),dy=step(y,box.top,box.bottom);if(dx)grid.value.scrollLeft+=dx;if(dy)grid.value.scrollTop+=dy;const cell=document.elementFromPoint(Math.max(box.left+1,Math.min(box.right-1,x)),Math.max(box.top+1,Math.min(box.bottom-1,y)))?.closest("[data-grid-cell]");if(cell&&grid.value.contains(cell)){const [id,d]=cell.dataset.gridCell.split("|"),r=ids.get(id),c=dates.indexOf(d);if(r!==undefined&&c>=0)move(r,c)}if((dx||dy)&&drag.value)dragFrame=requestAnimationFrame(trackFrame)}
 function stop(){drag.value=false;lastPointer=null;if(dragFrame){cancelAnimationFrame(dragFrame);dragFrame=0}}
 // Arrastre independiente de la selección de celdas, compatible con ratón, lápiz y tacto.
 const rowDrag=V.ref(""),rowTarget=V.ref(null),rowXY=V.ref({x:0,y:0}),rowDialog=V.ref(null),rowPerson=V.ref(null);
 let rowPointer=null,rowFrame=0;
 function locateRow(x,y){
  const tr=document.elementFromPoint(x,y)?.closest("[data-row-site]");
  if(!tr||!grid.value?.contains(tr))return null;
  return {site:tr.dataset.rowSite,before:tr.dataset.rowPerson||null};
 }
 function rowLocate(){rowFrame=0;if(!rowPointer||!rowDrag.value)return;const {x,y}=rowXY.value,box=grid.value?.getBoundingClientRect();if(!box)return;
  if(y<Math.max(box.top,0)+26){if(grid.value.scrollTop>0)grid.value.scrollTop-=16;else window.scrollBy(0,-12)}
  else if(y>Math.min(box.bottom,window.innerHeight)-26){if(grid.value.scrollHeight>grid.value.clientHeight&&grid.value.scrollTop+grid.value.clientHeight<grid.value.scrollHeight-1)grid.value.scrollTop+=16;else window.scrollBy(0,12)}
  rowTarget.value=locateRow(x,y);rowFrame=requestAnimationFrame(rowLocate);
 }
 function rowStart(ev,p){
  if(!moveRow||ev.button!==0||planning.value||rowPointer)return;
  if(editing.value&&!setText(false))return;
  context.value=null;stop();rowPointer={p,id:ev.pointerId,x:ev.clientX,y:ev.clientY};rowXY.value={x:ev.clientX,y:ev.clientY};
  try{ev.currentTarget.setPointerCapture(ev.pointerId)}catch{}
 }
 function rowTrack(ev){
  if(!rowPointer||ev.pointerId!==rowPointer.id)return;
  rowXY.value={x:ev.clientX,y:ev.clientY};
  if(!rowDrag.value&&Math.hypot(ev.clientX-rowPointer.x,ev.clientY-rowPointer.y)>=6){rowDrag.value=rowPointer.p.id;rowFrame=requestAnimationFrame(rowLocate)}
  if(rowDrag.value){ev.preventDefault();rowTarget.value=locateRow(ev.clientX,ev.clientY)}
 }
 function rowCancel(){rowPointer=null;rowTarget.value=null;rowDrag.value="";if(rowFrame){cancelAnimationFrame(rowFrame);rowFrame=0}}
 function rowMove(p,site,before=null){try{if(moveRow)moveRow(p.id,site,before,month)}catch(err){message.value=err.message}}
 function rowFinish(ev){
  if(!rowPointer||ev.pointerId!==rowPointer.id)return;
  const p=rowPointer.p,dragged=!!rowDrag.value,spot=dragged?locateRow(ev.clientX,ev.clientY):null;
  rowCancel();if(dragged){if(spot)rowMove(p,spot.site,spot.before)}else rowOpen(p);
 }
 function rowOpen(p){if(planning.value||!moveRow)return;if(editing.value&&!setText(false))return;rowPerson.value=p;V.nextTick(()=>rowDialog.value?.showModal())}
 function rowChoose(site){const p=rowPerson.value;rowDialog.value?.close();if(p&&site!==p.home)rowMove(p,site)}
 function rowClick(ev,p){if(ev.detail===0)rowOpen(p)}
 function rowKey(ev){if(ev.key==="Escape"&&rowPointer){ev.preventDefault();rowCancel()}}
 const rowForbidden=(p,site)=>!!p&&site!==p.home&&(state.planificacion?.restricciones?.localesProhibidos?.[p.id]||[]).includes(site);
 const rowName=V.computed(()=>people.find(p=>p.id===rowDrag.value)?.name||"");
 V.onMounted(()=>{window.addEventListener("pointermove",rowTrack,{passive:false});window.addEventListener("pointerup",rowFinish);window.addEventListener("pointercancel",rowCancel);window.addEventListener("blur",rowCancel);window.addEventListener("keydown",rowKey)});
 V.onUnmounted(()=>{rowCancel();window.removeEventListener("pointermove",rowTrack);window.removeEventListener("pointerup",rowFinish);window.removeEventListener("pointercancel",rowCancel);window.removeEventListener("blur",rowCancel);window.removeEventListener("keydown",rowKey)});
 function dismissMenu(e){if(context.value&&!e.target.closest(".rol-context"))context.value=null}
 V.onMounted(()=>{window.addEventListener("pointermove",track);window.addEventListener("pointerup",stop);window.addEventListener("pointercancel",stop);window.addEventListener("blur",stop);document.addEventListener("pointerdown",dismissMenu);const saved=lastSelection.get(month);if(saved){select(saved.anchor.r,saved.anchor.c);select(saved.end.r,saved.end.c,true)}else select(0,0)});
 V.onUnmounted(()=>{stop();window.removeEventListener("pointermove",track);window.removeEventListener("pointerup",stop);window.removeEventListener("pointercancel",stop);window.removeEventListener("blur",stop);document.removeEventListener("pointerdown",dismissMenu)});
 function keydown(e){if(editing.value)return;const ctrl=e.ctrlKey||e.metaKey;if(e.key==="Escape"&&context.value){context.value=null;focus();return}if(e.key==="ContextMenu"||e.shiftKey&&e.key==="F10"){e.preventDefault();const x=grid.value?.querySelector('[data-grid-cell="'+key(anchor.value.r,anchor.value.c)+'"]')?.getBoundingClientRect();showContext(e,anchor.value.r,anchor.value.c,x?.left||0,x?.bottom||0);return}if(ctrl){if(e.key.toLowerCase()==="a"){e.preventDefault();selectAll()}else if(e.key==="Home"||e.key==="End"){e.preventDefault();select(e.key==="Home"?0:people.length-1,e.key==="Home"?0:dates.length-1,e.shiftKey);scroll()}else if(e.shiftKey&&e.key.startsWith("Arrow")){e.preventDefault();select(e.key==="ArrowUp"?0:e.key==="ArrowDown"?people.length-1:end.value.r,e.key==="ArrowLeft"?0:e.key==="ArrowRight"?dates.length-1:end.value.c,true);scroll()}else if(e.key.toLowerCase()==="z"){e.preventDefault();historyStep(!e.shiftKey)}else if(e.key.toLowerCase()==="y"){e.preventDefault();historyStep(false)}return}const dirs={ArrowUp:[-1,0],ArrowDown:[1,0],ArrowLeft:[0,-1],ArrowRight:[0,1],Tab:[0,e.shiftKey?-1:1],Enter:[e.shiftKey?-1:1,0]};if(dirs[e.key]){e.preventDefault();const [r,c]=dirs[e.key];select(end.value.r+r,end.value.c+c,e.shiftKey&&e.key.startsWith("Arrow"));scroll();return}if(e.key==="Delete"||e.key==="Backspace"){e.preventDefault();attempt(()=>apply(Object.fromEntries(targets().map(x=>[x.k,null]))));return}if(e.key==="F2"){e.preventDefault();start(currentText(),true);return}if(e.key.length===1&&!e.altKey){e.preventDefault();start(e.key.toUpperCase())}}
 function editKey(e){if(e.key==="Escape"){e.preventDefault();editing.value=false;input.value=currentText();focus()}else if(e.key==="Enter"||e.key==="Tab"){e.preventDefault();if(setText(e.ctrlKey||e.metaKey)){const n=e.shiftKey?-1:1;if(!(e.ctrlKey||e.metaKey))select(anchor.value.r+(e.key==="Enter"?n:0),anchor.value.c+(e.key==="Tab"?n:0));scroll()}}}
 function clipboardPayload(){const a=range.value,m=[],text=[];for(let r=a.r0;r<=a.r1;r++){const row=[],str=[];for(let c=a.c0;c<=a.c1;c++){const v=cloneCell(cell(r,c));row.push(v?{...v,habitual:v.site===people[r].home}:null);str.push(E.display(cell(r,c),people[r].home).text)}m.push(row);text.push(str.join("\t"))}
  return {plain:text.join("\n"),raw:JSON.stringify(m),html:"<table>"+m.map((row,i)=>"<tr>"+row.map(c=>{const v=E.display(c,people[a.r0+i].home);return '<td style="background-color:'+v.color+'">'+v.text+'</td>'}).join("")+"</tr>").join("")+"</table>"}
 }
 function copy(e){if(editing.value||!e.clipboardData)return;const x=clipboardPayload();e.preventDefault();e.clipboardData.setData("text/plain",x.plain);try{e.clipboardData.setData("application/x-cctv-rol+json",x.raw)}catch{}e.clipboardData.setData("text/html",x.html);message.value=count.value+" celdas copiadas"}
 function applyClipboard(raw,plain,html,dest=range.value){
  if(!raw&&!plain&&!html)throw Error("El portapapeles está vacío.");
  const m=clipboardMatrix(raw,plain,html),parseIssues=[];
  let changes,named=false,description="",extent=null;
  if(!raw&&hasNamedRows(m,state.people)){
   const x=namedPlan(m,people,dates,dest.c0,{issues:parseIssues,allPeople:state.people});
   named=true;changes=x.changes;
   if(x.mapping.some(p=>p.assumed))description="Se reconocieron "+x.mapping.length+" colaboradores por nombre; para filas sin encabezado LOCAL se usará el local de la fila.\n";
  }else{
   changes=pastePlan(m,dest,people,dates,model.value,palette.value,!!raw,parseIssues);
   extent=pasteExtent(m,dest);
   if(!raw&&extent.rows>1)description="Confirma el orden de las filas de destino:\n"+people.slice(dest.r0,dest.r0+extent.rows).map((p,i)=>(i+1)+". "+p.name+" · "+p.home).join("\n")+"\n";
  }
  const result=pasteCompatible({...state,roster:model.value},changes,parseIssues,true),n=Object.keys(result.changes).length;
  if(result.issues.length){
   const detail=result.issues.slice(0,8).map(x=>{const [id,d]=x.key.split("|");return (state.people.find(p=>p.id===id)?.name||id)+(d?" · "+d:"")+": "+x.message}).join("\n");
   if(!n)throw Error("No hay celdas compatibles. "+result.issues.length+" omitidas: "+result.issues[0].message);
   description+="\nSe conservarán "+result.issues.length+" celdas protegidas o no reconocidas:\n"+detail+(result.issues.length>8?"\n…":"")+"\n";
  }
  if(description&&!confirm(description+"\n¿Pegar "+n+" celdas compatibles?"))throw Error("Pegado cancelado. No se cambiaron celdas.");
  const effect=apply(result.changes,true,{source:"manual-paste"});
  if(extent){select(dest.r0,dest.c0);select(dest.r0+extent.rows-1,dest.c0+extent.cols-1,true)}
  message.value=n+" celdas procesadas"+(result.issues.length?" · "+result.issues.length+" omitidas (se conservó su valor anterior)":"")+(effect?.affected.length?" · Referencia actualizada para "+effect.month:"")+(effect?.pending.length?" · Regenera la hoja siguiente ya programada":"");
  return true;
 }
 function paste(e){
  if(!e.clipboardData)return;
  const raw=e.clipboardData.getData("application/x-cctv-rol+json"),plain=e.clipboardData.getData("text/plain"),html=e.clipboardData.getData("text/html");
  if(editing.value){let multi=false;try{const m=clipboardMatrix(raw,plain,html);multi=m.length>1||m[0]?.length>1}catch{}if(!multi)return;editing.value=false;originalEdit=null;input.value=currentText()}
  e.preventDefault();const ok=attempt(()=>applyClipboard(raw,plain,html));if(ok&&pasteDialog.value?.open)pasteDialog.value.close();focus();
 }
 function showContext(e,r,c,x=e.clientX,y=e.clientY){e.preventDefault();stop();if(editing.value&&!setText(false))return;if(!selected(r,c))select(r,c);context.value={x:Math.max(4,Math.min(x,window.innerWidth-228)),y:Math.max(4,Math.min(y,window.innerHeight-220))};V.nextTick(()=>document.querySelector(".rol-context button")?.focus({preventScroll:true}))}
 function contextCopy(){context.value=null;const x=clipboardPayload(),n=count.value;focus();(async()=>{try{if(navigator.clipboard?.write&&typeof ClipboardItem!=="undefined")await navigator.clipboard.write([new ClipboardItem({"text/plain":new Blob([x.plain],{type:"text/plain"}),"text/html":new Blob([x.html],{type:"text/html"})})]);else{await V.nextTick();if(!document.execCommand("copy"))throw Error("Copia con Ctrl+C.")}if(alive)message.value=n+" celdas copiadas"}catch{if(alive)message.value="Usa Ctrl+C para copiar el rango seleccionado."}})()}
 let pendingPaste=null,pendingClipboard=null;
 function showPasteDialog(dest){pendingPaste={...dest};pendingClipboard=null;pasteText.value="";message.value="";pasteDialog.value.showModal();V.nextTick(()=>pasteDialog.value?.querySelector("textarea")?.focus())}
 async function contextPaste(){const dest={...range.value};context.value=null;try{if(!navigator.clipboard?.read)throw Error("Portapapeles restringido");const items=await navigator.clipboard.read();if(!alive)return;let raw="",plain="",html="";for(const item of items){for(const type of ["application/x-cctv-rol+json","text/html","text/plain"]){if(!item.types.includes(type))continue;const value=await (await item.getType(type)).text();if(type==="text/html")html=value;else if(type==="text/plain")plain=value;else raw=value}}if(!alive)return;if(!raw&&!plain&&!html)throw Error("Portapapeles vacío");attempt(()=>applyClipboard(raw,plain,html,dest));focus()}catch{if(alive)showPasteDialog(dest)}}
 function dialogPaste(e){if(!e.clipboardData)return;e.preventDefault();const raw=e.clipboardData.getData("application/x-cctv-rol+json"),plain=e.clipboardData.getData("text/plain"),html=e.clipboardData.getData("text/html");pendingClipboard={raw,plain,html};pasteText.value=plain;if(attempt(()=>applyClipboard(raw,plain,html,pendingPaste||range.value))){pasteDialog.value.close();focus()}}
 function dialogApply(){const saved=pendingClipboard&&pendingClipboard.plain===pasteText.value?pendingClipboard:{raw:"",plain:pasteText.value,html:""};if(attempt(()=>applyClipboard(saved.raw,saved.plain,saved.html,pendingPaste||range.value))){pasteDialog.value.close();focus()}}
 function clearRange(){context.value=null;attempt(()=>apply(Object.fromEntries(targets().map(x=>[x.k,null]))));focus()}
 function contextKey(e){if(e.key==="Escape"){e.preventDefault();context.value=null;focus()}else if(e.key==="ArrowDown"||e.key==="ArrowUp"){e.preventDefault();const buttons=[...e.currentTarget.querySelectorAll("button")],i=buttons.indexOf(document.activeElement);buttons[(i+(e.key==="ArrowDown"?1:buttons.length-1))%buttons.length]?.focus()}}
 function choose(k){if(editing.value&&!setText(false))return;palette.value=k;message.value=shifts.includes(k)?"Cobertura "+k+": escribe TPP1–TPP4; el color se asigna automáticamente.":"Herramienta "+k+": aplica al rango.";focus()}
 function paintRange(){attempt(()=>{const changes={};for(const x of targets())changes[x.k]=paint(model.value[x.k],x.p.home,palette.value);apply(changes)});focus()}
 function dbl(r,c){select(r,c);start(currentText(),true)}

 function choosePlanningMode(){
  const filled=dates.flatMap(d=>people.map(p=>model.value[p.id+"|"+d])).filter(v=>v?.code&&v.code!=="OTRO").length,total=dates.length*people.length;
  if(!filled)return Promise.resolve("reset");
  let last=0;for(const d of dates){if(!people.every(p=>{const v=model.value[p.id+"|"+d];return v?.code&&v.code!=="OTRO"}))break;last++}
  return new Promise(resolve=>{
   const dlg=document.createElement("dialog");dlg.className="planning-choice";dlg.innerHTML='<div class="planning-mode-head"><small>PLANIFICACIÓN INTELIGENTE</small><h2>¿Cómo deseas generar el rol?</h2><p>'+filled+' de '+total+' celdas registradas. '+(last?'Días completos consecutivos: 1–'+last+'.':'Existen celdas pendientes desde el inicio.')+'</p></div><div class="planning-mode-options"><button type="button" data-mode="complete" '+(filled===total?'disabled':'')+'><strong>Completar días pendientes</strong><span>Conserva todas las celdas existentes, incluso si están fuera del tramo continuo. Solo llena celdas vacías o pendientes.</span></button><button type="button" data-mode="reset"><strong>Regenerar desde cero</strong><span>Recalcula la distribución mensual, conservando vacaciones y condiciones protegidas.</span></button></div><button class="planning-cancel" type="button">Cancelar</button>';
   let done=false;function finish(v){if(done)return;done=true;dlg.close();dlg.remove();resolve(v)}dlg.querySelectorAll("[data-mode]").forEach(b=>b.onclick=()=>finish(b.dataset.mode));dlg.querySelector(".planning-cancel").onclick=()=>finish(null);dlg.addEventListener("cancel",ev=>{ev.preventDefault();finish(null)});document.body.appendChild(dlg);dlg.showModal();
  });
 }

 function calculate(snapshot,regenerate,mode){if(typeof planificar!=="function")return Promise.reject(Error("El motor de Supabase no está conectado."));return planificar(month,regenerate,mode)}
 async function suggest(regenerate=false){if(!g.CCTVPlan||!state.planificacion?.restricciones){message.value="No está disponible la configuración de planificación en Supabase.";return}if(planning.value)return;if(editing.value&&!setText(false))return;planning.value=true;try{const mode=regenerate?"reset":await choosePlanningMode();if(!mode||!alive)return;message.value="Consultando el histórico y el motor de planificación de Supabase…";await V.nextTick();const snapshot=JSON.parse(JSON.stringify({...state,roster:model.value}));proposalBase=JSON.stringify(model.value);const result=await calculate(snapshot,regenerate,mode);if(!alive)return;if(proposalBase!==JSON.stringify(model.value))throw Error("El rol cambió durante el cálculo. Genera otra propuesta.");if(!result?.changes||result.plannerVersion!=="22.0"||result.month!==month||result.audit?.status!=="PASS")throw Error("Versión de cálculo incompatible. Actualiza la aplicación y genera nuevamente.");proposal.value=result;await V.nextTick();planDialog.value.showModal();message.value=""}catch(err){if(alive)message.value=err.message}finally{if(alive)planning.value=false}}

 function applySuggestion(){if(!proposal.value)return;const p=proposal.value;try{if(proposalBase!==JSON.stringify(model.value))throw Error("El rol cambió: cancela y genera otra propuesta.");const critical=p.gaps.TPP1+p.gaps.TPP2+p.gaps.TPP3;if((critical>0||p.gaps.TPP4>0||p.unresolved?.length||p.invalid?.length||p.cycleObservations?.length||p.localExceptions?.length||p.boundaryObservations?.length)&&!confirm("Revisión de excepciones: "+critical+" h sin cobertura en TPP1–3, "+p.gaps.TPP4+" h en TPP4, "+(p.unresolved?.length||0)+" pendientes, "+(p.cycleObservations?.length||0)+" desviaciones del patrón semanal y "+(p.localExceptions?.length||0)+" coberturas fuera del local del ciclo y "+(p.boundaryObservations?.length||0)+" conflictos con la hoja siguiente. ¿Confirmar esta propuesta con observaciones?"))return;if(p.cessationCorrections?.length&&!confirm("El calendario contiene "+p.cessationCorrections.length+" descansos antiguos posteriores a una baja. Se actualizarán exclusivamente esas condiciones al estado de baja correspondiente, conservando las demás celdas existentes. ¿Confirmar?"))return;if(p.restCorrections?.length&&!confirm("Se reajustarán "+p.restCorrections.length+" celdas incompatibles con el descanso correlativo real del mes anterior. ¿Confirmar?"))return;const changes={};if(p.plannerVersion!=="22.0"||p.month!==month||p.audit?.status!=="PASS")throw Error("Propuesta de otra versión o periodo.");for(const [k,v] of Object.entries(p.changes)){if(!k.split("|")[1]?.startsWith(month+"-"))throw Error("La propuesta contiene otro mes.");const old=model.value[k];if(p.mode==="complete"&&old?.code&&old.code!=="OTRO"&&!(old.code==="D"&&["RENUNCIA","CESE","INHABILITADO"].includes(v.code)&&p.cessationCorrections?.includes(k))&&!p.restCorrections?.includes(k)){if(old.code!==v.code||old.site!==v.site)throw Error("La propuesta alteró una celda protegida.");continue}if(old?.code&&!E.shifts[old.code]&&!["D","OTRO"].includes(old.code)){if(old.code!==v.code||old.site!==v.site)throw Error("La propuesta intenta modificar una condición protegida.");continue}changes[k]=v}apply(changes,true,{source:"planner",month,revision:p.revision});message.value="Propuesta aplicada: "+Object.keys(changes).length+" celdas · "+p.issues.length+" observaciones.";planDialog.value.close();proposal.value=null}catch(err){message.value=err.message}}
 function dismissSuggestion(){planDialog.value.close();proposal.value=null}
 function importReference(){const r=state.planificacion?.referencia||{},changes={};for(const [k,v] of Object.entries(r))if(k.split("|")[1]?.startsWith(month+"-")&&!model.value[k]?.code)changes[k]=v;const count=Object.keys(changes).length;if(!count){message.value="No hay celdas de referencia pendientes para este mes.";return}if(!confirm("Cargar "+count+" celdas históricas del Excel como rol de referencia. No sustituye marcaciones oficiales y conserva las celdas existentes. ¿Continuar?"))return;apply(changes);message.value="Referencia cargada: "+count+" celdas. Las excepciones históricas se mantienen."}
 const hasReference=Object.keys(state.planificacion?.referencia||{}).some(k=>k.split("|")[1]?.startsWith(month+"-"));
 async function readRole(ev){const file=ev.target.files?.[0];ev.target.value="";if(!file)return;importing.value=true;try{if(!file.name.toLowerCase().endsWith(".xlsx")||file.size>25*1024*1024)throw Error("Selecciona un XLSX mensual de hasta 25 MB. Si el libro anual es mayor, guarda una copia de la hoja mensual.");const book=new g.ExcelJS.Workbook();await book.xlsx.load(await file.arrayBuffer());if(!alive)return;const result=importMonth(book,month,people);if(!confirm("Hoja "+result.sheet+" · "+result.count+" jornadas. ¿Reemplazar únicamente el rol de "+month+"? No cambia RRHH, salarios ni otros meses."))return;const compatible=pasteCompatible({...state,roster:model.value},result.changes,[],true);if(compatible.issues.length&&!confirm("Hay "+compatible.issues.length+" celdas de baja registradas. Se conservarán esas condiciones. ¿Continuar con el resto?"))return;const effect=apply(compatible.changes,true,{source:"manual-import"});message.value="Rol importado: "+Object.keys(compatible.changes).length+" celdas; puedes deshacer esta operación."+(effect?.affected.length?" Referencia del siguiente mes actualizada.":"")}catch(err){message.value=err.message}finally{importing.value=false}}
 const day=d=>new Date(d+"T00:00:00Z").getUTCDay(),tip=(p,d)=>{const x=model.value[p.id+"|"+d];return p.name+" · "+d+" · "+(x?.code||"Sin programación")+" · "+(x?.site||p.home)};
 return {rowDrag,rowTarget,rowXY,rowDialog,rowPerson,rowName,rowStart,rowChoose,rowClick,rowForbidden,context,pasteDialog,pasteText,drag,range,selectAll,selectRow,selectColumn,showContext,contextCopy,contextPaste,dialogPaste,dialogApply,clearRange,contextKey,focus,showFestivities:()=>g.CCTVFestivities.openSidebar({...state,roster:model.value},Number(month.slice(0,4))),month,readRole,importing,proposal,planDialog,planning,suggest,applySuggestion,dismissSuggestion,importReference,hasReference,isEditing:(r,c)=>editing.value&&focused(r,c),grid,anchor,palette,input,editing,message,undo,redo,count,groups,dates,week:["D","L","M","M","J","V","S"],title,day,display,tip,ids,selected,focused,down,move,keydown,editKey,copy,paste,choose,paintRange,historyStep,dbl,setText,state,E,onExport,shifts,people};
 },template:`<section class="workbook" :data-planning="planning" :data-row-moving="!!rowDrag"><div class="section-head"><div><h2>Rol de servicios</h2><p>Arrastra el asa de una fila a otro local. Se conserva la programación existente.</p></div><div class="ribbon-actions"><label class="audit-upload">{{importing?"Leyendo…":"Importar rol XLSX"}}<input type="file" accept=".xlsx" :disabled="importing" @change="readRole"></label><button v-if="hasReference" @click="importReference">Cargar referencia</button><button @click="contextPaste" :disabled="planning">Pegar Excel</button><button @click="onExport">Exportar Excel ↓</button><button @click="showFestivities">Rotación festiva ›</button><button class="suggest-role" :disabled="planning" @click="suggest(false)">{{planning?"Calculando…":"Generar rol sugerido"}}</button><button :disabled="planning" @click="suggest(true)">Regenerar turnos</button></div></div><div class="ribbon"><div class="ribbon-group"><span class="ribbon-label">Turnos de cobertura</span><div class="palette"><button v-for="k in shifts" :key="k" :class="{chosen:palette===k}" @click="choose(k)"><i :style="{background:E.shifts[k].color}"></i>{{k}}</button><button :class="{chosen:palette==='BLANCO'}" @click="choose('BLANCO')"><i style="background:#fff"></i>Blanco</button></div></div><div class="ribbon-group"><span class="ribbon-label">Condiciones</span><div class="palette"><button :class="{chosen:palette==='REM'}" @click="choose('REM')"><i style="background:#ffff00"></i>REM</button><button v-for="(v,k) in E.conditions" :key="k" :title="v[0]" :class="{chosen:palette===k}" @click="choose(k)"><i :style="{background:v[1]}"></i>{{k}}</button></div></div><div class="ribbon-actions"><button :disabled="!palette" @click="paintRange">Aplicar color al rango</button><button :disabled="!undo.length" @click="historyStep(true)" title="Ctrl+Z">↶</button><button :disabled="!redo.length" @click="historyStep(false)" title="Ctrl+Y">↷</button></div></div><div class="formula-strip"><span>{{people[anchor.r].name}} · {{dates[anchor.c]}}</span><input aria-label="Código para selección" v-model="input" @keydown.enter.prevent="setText(true)" placeholder="A12, C12, TPP2…"><button @click="setText(true)">Aplicar al rango</button><button @click="selectAll" title="Ctrl+A">Seleccionar todo</button><button @click="contextPaste" title="Pegar bloque desde Excel">Pegar</button><span aria-live="polite">{{count}} celdas</span></div><div class="scroll grid-scroll" ref="grid" tabindex="0" :data-selecting="drag" :data-context="!!context" role="region" aria-label="Rol editable; Ctrl+A selecciona todo, Shift y flechas amplían, Ctrl+V pega" @keydown="keydown" @copy="copy" @paste="paste"><table class="roster"><colgroup><col class="roster-person"><col v-for="d in dates" :key="d"></colgroup><tbody><tr class="title"><th :colspan="dates.length+1">ROL DE SERVICIO CCTV MES DE {{title}}</th></tr><tr class="spacer-row"><td :colspan="dates.length+1"></td></tr><template v-for="group in groups" :key="group.site"><tr class="local" :data-row-site="group.site" :class="{'row-drop-local':rowTarget?.site===group.site}"><th :colspan="dates.length+1">LOCAL {{group.site}}</th></tr><tr class="weekday" :data-row-site="group.site"><th class="name">DIA</th><th v-for="d in dates" :key="d" :class="{sun:day(d)===0,holiday:!!state.holidays[d]}">{{week[day(d)]}}</th></tr><tr class="date" :data-row-site="group.site"><th class="name"><button class="rol-select-header" @click="selectAll" title="Seleccionar todo el rol" aria-label="Seleccionar todas las celdas">FECHA ↖</button></th><th v-for="(d,c) in dates" :key="d" :class="{holiday:!!state.holidays[d]}" :title="state.holidays[d]||d"><button class="rol-select-header" @click="selectColumn(c)" :aria-label="'Seleccionar día '+Number(d.slice(-2))">{{Number(d.slice(-2))}}</button></th></tr><tr v-for="p in group.people" :key="p.id" :data-row-site="group.site" :data-row-person="p.id" :class="{'row-being-dragged':rowDrag===p.id,'row-drop-before':rowTarget?.before===p.id&&rowDrag!==p.id}"><td class="name" :title="p.name"><div class="rol-person-name"><button type="button" class="rol-row-handle" :aria-label="'Mover fila de '+p.name" title="Arrastra para mover o pulsa para elegir local" @pointerdown.stop.prevent="rowStart($event,p)" @click.stop="rowClick($event,p)" @keydown.stop><span aria-hidden="true">⠿</span></button><button class="rol-select-header rol-select-person" @click="selectRow(ids.get(p.id))" :aria-label="'Seleccionar fila de '+p.name">{{p.name}}</button></div></td><td v-for="(d,c) in dates" :key="d" :data-grid-cell="p.id+'|'+d" :class="{selected:selected(ids.get(p.id),c),active:focused(ids.get(p.id),c)}" :style="{background:display(p,d).color,color:display(p,d).ink}" :title="tip(p,d)" @pointerdown="down($event,ids.get(p.id),c)" @contextmenu.prevent="showContext($event,ids.get(p.id),c)" :aria-selected="selected(ids.get(p.id),c)" @pointerenter="move(ids.get(p.id),c)" @dblclick.prevent="dbl(ids.get(p.id),c)"><input v-if="isEditing(ids.get(p.id),c)" class="cell-input" v-model="input" @pointerdown.stop @contextmenu.stop @keydown.stop="editKey" aria-label="Editar turno"><span v-else class="cell-value">{{display(p,d).text}}</span></td></tr></template></tbody></table></div><div v-if="context" class="rol-context" role="menu" aria-label="Acciones del rango seleccionado" :style="{left:context.x+'px',top:context.y+'px'}" @keydown="contextKey"><small>{{count}} celdas seleccionadas</small><button role="menuitem" @click="contextCopy">Copiar <kbd>Ctrl+C</kbd></button><button role="menuitem" @click="contextPaste">Pegar <kbd>Ctrl+V</kbd></button><button role="menuitem" @click="selectAll();context=null">Seleccionar todo <kbd>Ctrl+A</kbd></button><button role="menuitem" @click="clearRange">Borrar contenido <kbd>Supr</kbd></button></div><dialog ref="pasteDialog" class="rol-paste-dialog"><h3>Pegar rango desde Excel</h3><p>El navegador requiere que pegues directamente. Usa Ctrl+V o clic derecho → Pegar dentro del área. Se mantendrán los colores si el portapapeles incluye formato Excel.</p><textarea v-model="pasteText" @paste.stop="dialogPaste" aria-label="Pegar rango de Excel" rows="4"></textarea><div role="status">{{message}}</div><div class="buttons"><button @click="pasteDialog.close();focus()">Cancelar</button><button class="primary" @click="dialogApply">Aplicar texto pegado</button></div></dialog><div class="sheet-status" role="status">{{message||'Arrastra o usa Shift+flechas · Ctrl+A: todo · Ctrl+C / Ctrl+V · clic derecho'}}<span>Blanco = local de la fila · TPP = cobertura · A12 amarillo = remoto</span></div><p class="muted">Color derivado del turno y local, no formato libre. Pega incluyendo los nombres y encabezados LOCAL/FECHA para asignar por identidad, sin depender del orden. Si el bloque solo contiene turnos, confirma sus filas. Las coberturas externas requieren color reconocido o código explícito. Los descansos pegados se respetan y sirven de referencia para el mes siguiente.</p><dialog ref="planDialog" class="plan-dialog" @cancel="proposal=null"><div v-if="proposal"><div class="plan-head"><h2>Propuesta de rol · {{month}}</h2><p>{{proposal.strictCycles?"Motor de Supabase: memoria individual, continuidad histórica, esquemas exclusivos y auditoría independiente. Las excepciones de rotación se evalúan por necesidad de servicio.":proposal.regenerate?"Regenera turnos de trabajo del mes; conserva descansos, vacaciones y otras condiciones. No modifica otros meses.":proposal.repairDates?.length?"Completa vacíos y repara las fechas con OTRO, pudiendo reasignar turnos de esos días. Conserva descansos y vacaciones.":"Completa las celdas vacías y conserva los turnos ya registrados."}} Revisa las observaciones antes de aplicar.</p></div><table class="plan-summary"><thead><tr><th>Local de servicio</th><th>H.E. estimadas</th><th>Horas nominales sin cobertura</th></tr></thead><tbody><tr v-for="site in E.sites" :key="site"><td>{{site}}</td><td>{{proposal.he[site].toFixed(2)}}</td><td>{{proposal.gaps[site]}}</td></tr></tbody></table><h3>Continuidad y distribución por cargo</h3><p v-if="proposal.strictCycles"><strong>Planificación por ciclos completos:</strong> {{proposal.cycleSummary.length}} ciclos · {{proposal.cycleObservations.length}} desviaciones del patrón ideal · {{proposal.localExceptions.length}} reasignaciones respecto al local inicial. Las necesidades del servicio pueden justificar cambios sin alterar la familia nocturna. La estabilidad de los ciclos es preferente; se permiten excepciones de rotación por necesidad del servicio, sin modificar descansos ni prohibiciones individuales. Conflictos con la hoja siguiente: {{proposal.boundaryObservations?.length||0}}. Infracciones estructurales: {{proposal.cycleViolations?.length||0}}.</p><p v-if="proposal.quality">Cambios consecutivos de local: {{proposal.quality.locales}} · cambios de familia: {{proposal.quality.familias}} · B8 sobre objetivo: {{proposal.quality.b8Exceso}}</p><table v-if="proposal.economicMonth" class="plan-summary"><thead><tr><th>Media / objetivo</th><th>Mes</th><th>Corte 19–18</th></tr></thead><tbody><tr v-for="item in [['Otros asistentes','asistentes'],['Asistente prioritario','prioritario'],['Operadores TPP2','operadoresTPP2']]" :key="item[1]"><td>{{item[0]}}</td><td>{{proposal.economicMonth[item[1]]==null?"—":proposal.economicMonth[item[1]].toFixed(2)}}</td><td>{{proposal.economicCut[item[1]]==null?"—":proposal.economicCut[item[1]].toFixed(2)}}</td></tr></tbody></table><p v-if="proposal.economicMonth?.cargo>0||proposal.economicCut?.cargo>0" class="muted">La distribución por cargo no cumple todos los objetivos; revisa las observaciones. No se sacrifica cobertura para forzar horas extras.</p><h3>Prioridad individual · mes y liquidación 19–18</h3><div class="plan-rank-scroll"><table class="plan-summary"><thead><tr><th>Colaborador</th><th>Cargo</th><th>Local habitual</th><th>HE mes</th><th>HE corte</th></tr></thead><tbody><tr v-for="p in proposal.rankings" :key="p.id"><td>{{p.name}}</td><td>{{p.cargo==="asistente_prioritario"?"Asist. prioritario":p.cargo==="asistente"?"Asistente":"Operador"}}</td><td>{{p.home}}</td><td>{{p.h.toFixed(2)}}</td><td>{{p.cut.toFixed(2)}}</td></tr></tbody></table></div><p v-if="proposal.cessationCorrections?.length" class="muted">{{proposal.cessationCorrections.length}} descansos anteriores a la actualización de una baja serán corregidos a RENUNCIA, previa confirmación.</p><p v-if="proposal.audit?.excepciones?.length">Brechas auditadas: <span v-for="x in proposal.audit.excepciones" :key="x.fecha">{{x.fecha}} · {{x.local}} · {{x.horas}} h ({{x.motivo==='RESTRICCIONES_TRANSICION'?'transición entre jornadas':'dotación nocturna insuficiente'}}). </span></p><p>{{Object.keys(proposal.changes).length}} celdas propuestas · {{proposal.issues.length}} observaciones · {{proposal.assumptions.length}} antecedentes incompletos</p><p v-if="proposal.exceptions?.length">Rotaciones excepcionales autorizadas: {{proposal.exceptions.length}}. Se priorizan escenarios sin ellas.</p><div class="plan-notes" v-if="proposal.issues.length||proposal.assumptions.length||proposal.support?.length||proposal.exceptions?.length||proposal.forceChanges?.length"><p v-for="(v,i) in proposal.exceptions" :key="'r'+i">{{v.message}}</p><p v-for="(v,i) in proposal.assumptions" :key="'a'+i">{{v}}</p><p v-for="(v,i) in proposal.issues" :key="'i'+i">{{v}}</p><p v-for="(v,i) in proposal.forceChanges" :key="\'fm\'+i">{{v}}</p><p v-for="(v,i) in proposal.support" :key="'s'+i">{{v}}</p></div><p class="muted">Solucionador de servidor: {{proposal.solverStatus}} · auditoría Supabase: {{proposal.audit?.status}}. <span v-if="proposal.learning">Perfiles individuales: {{proposal.learning.profiles}} · mejoras aceptadas: {{proposal.learning.accepted}}.</span> Duplicidades exactas: {{proposal.duplicates??0}}. Horas superpuestas: {{proposal.overlapHours??0}}. Cobertura nominal por unión de intervalos; no se genera REM por excedente. <span v-if="proposal.support?.length">Solapamientos residuales: {{proposal.support.length}}. Revisar si se requiere una redistribución adicional.</span></p><div class="buttons"><button @click="dismissSuggestion">Cancelar</button><button class="primary" @click="applySuggestion">{{proposal.regenerate?"Confirmar regeneración":"Aplicar propuesta"}}</button></div></div></dialog><div v-if="rowDrag" class="rol-row-ghost" :style="{left:(rowXY.x+14)+'px',top:(rowXY.y+14)+'px'}" aria-hidden="true"><strong>{{rowName}}</strong><span>{{rowTarget?' → '+rowTarget.site:' · Mover fila'}}</span></div><dialog ref="rowDialog" class="row-move-dialog"><div class="row-move-inner"><h3>Mover fila</h3><p>{{rowPerson?.name}} · {{rowPerson?.home}}</p><p class="muted">Solo se reorganiza la hoja mensual. Los turnos asignados conservan su local de servicio.</p><div class="row-move-options"><button v-for="site in E.sites" :key="site" :disabled="site===rowPerson?.home||rowForbidden(rowPerson,site)" @click="rowChoose(site)">{{site}}<small v-if="site===rowPerson?.home">Actual</small><small v-else-if="rowForbidden(rowPerson,site)">Restringido</small></button></div><button @click="rowDialog.close()">Cancelar</button></div></dialog></section>`});app.mount(el);return app;
}
g.CCTVGrid={parse,parseExternal,paint,pastePlan,pasteExtent,pasteCompatible,clipboardMatrix,tsv,htmlMatrix,importMonth,identify,hasNamedRows,namedPlan,mount};
})(globalThis);
