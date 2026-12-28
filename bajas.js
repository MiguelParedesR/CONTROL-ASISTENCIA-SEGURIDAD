"use strict";
(function(g){
const E=g.CCTV, physical=["A8","B8","C8","A12","C12"], reasons=["RENUNCIA","CESE","INHABILITADO"], isDate=s=>typeof s==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&!isNaN(Date.parse(s))&&new Date(s+"T00:00:00Z").toISOString().slice(0,10)===s;
const records=s=>s.planificacion?.bajas||{};
const record=(s,id,d)=>records(s)[id]?.find(x=>x.desde<=d&&(!x.hasta||d<x.hasta));
const code=(s,id,d)=>record(s,id,d)?.codigo;
const months=s=>[...new Set([...(s.hojas||[]),...Object.keys(s.roster||{}).map(k=>k.split("|")[1].slice(0,7))])].sort();
const get=(s,p,d)=>s.roster?.[p.id+"|"+d];
// Omitir únicamente a quien no tiene ningún día habilitado del mes. El histórico se conserva.
function visiblePeople(s,m){const days=E.monthDates(m);return s.people.filter(p=>days.some(d=>records(s)[p.id]?.length?!code(s,p.id,d):!reasons.includes(get(s,p,d)?.code)))}
function validate(s){
 const obj=records(s);if(!obj||Array.isArray(obj)||typeof obj!=="object")throw Error("Registro de bajas inválido.");
 for(const [id,arr] of Object.entries(obj)){
  if(!s.people.some(p=>p.id===id)||!Array.isArray(arr)||!arr.length)throw Error("Colaborador de baja inválido.");
  let last=null;for(const r of arr){if(!isDate(r.desde)||!reasons.includes(r.codigo)||(r.hasta&&(!isDate(r.hasta)||r.hasta<=r.desde))||last&&(!last.hasta||last.hasta>r.desde))throw Error("Fechas de baja incompatibles.");last=r}
 }
 // Never allow a work assignment (or erased marker) within a recorded leave period.
 for(const [k,v] of Object.entries(s.roster||{})){const [id,d]=k.split("|"),b=code(s,id,d);if(b&&v?.code!==b)throw Error("La baja registrada impide modificar "+k+".")}
 for(const m of s.hojas||[])for(const p of s.people)if(obj[p.id])for(const d of E.monthDates(m)){const b=code(s,p.id,d);if(b&&get(s,p,d)?.code!==b)throw Error("Falta la condición protegida de baja en "+p.name+" · "+d+".")}
 return s;
}
function stamp(s,month){
 for(const p of s.people)for(const d of E.monthDates(month)){const b=code(s,p.id,d);if(b)s.roster[p.id+"|"+d]={code:b,site:p.home}}
 return s;
}
function preview(s,id,from){
 const ms=months(s).filter(m=>E.monthDates(m).at(-1)>=from),p=s.people.find(p=>p.id===id);if(!p)throw Error("Colaborador inexistente.");
 return {months:ms,affected:ms.reduce((n,m)=>n+E.monthDates(m).filter(d=>d>=from&&E.shifts[get(s,p,d)?.code]).length,0)};
}
function register(s,id,from,reason){
 if(!isDate(from)||!reasons.includes(reason))throw Error("Selecciona una fecha válida y motivo.");
 const p=s.people.find(p=>p.id===id);if(!p)throw Error("Colaborador inexistente.");
 const a=records(s)[id]||[];if(a.some(b=>!b.hasta||b.hasta>from))throw Error("Ya existe una baja para esa fecha.");
 const next=structuredClone(s);next.planificacion??={};next.planificacion.bajas??={};next.planificacion.bajas[id]=[...a,{desde:from,codigo:reason}];
 const ms=preview(s,id,from).months;
 for(const m of ms)stamp(next,m);
 return {state:next,months:ms};
}
function reactivate(s,id,from){
 const a=records(s)[id]||[],b=a.at(-1);if(!b||b.hasta||b.codigo!=="INHABILITADO"||!isDate(from)||from<=b.desde)throw Error("Solo se puede reactivar una deshabilitación desde una fecha posterior a su inicio.");
 const next=structuredClone(s);next.planificacion.bajas[id].at(-1).hasta=from;
 for(const [k,v] of Object.entries(next.roster))if(k.startsWith(id+"|")&&k.split("|")[1]>=from&&v.code===b.codigo){const d=k.split("|")[1];if(g.CCTVPlan?.descansoCorrelativo(next.planificacion,id,d,next.roster))next.roster[k]={code:"D",site:next.people.find(p=>p.id===id).home};else delete next.roster[k]}
 return {state:next,months:months(s).filter(m=>E.monthDates(m).at(-1)>=from)};
}
const adjacent=(d,n)=>new Date(Date.parse(d+"T00:00:00Z")+n*864e5).toISOString().slice(0,10);
const paramsFor=(s,d)=>({...E.defaults,...s.rules?.[d.slice(0,7)]});
// A shift belongs to its start date; its elapsed minutes may extend into the next day.
const hours=(p,c)=>{const a=new Uint8Array(2880),sh=E.shiftFor(c,p);if(!sh)return a;const [h,m]=sh.start.split(":").map(Number),start=h*60+m;for(let j=0;j<Math.round(sh.hours*60);j++)a[start+j]=1;return a};
function dayCoverage(s,d){
 const prev=adjacent(d,-1),result={};
 for(const site of E.sites){
  const a=new Uint16Array(1440);
  for(const [date,offset] of [[prev,1440],[d,0]]){
   const params=paramsFor(s,date);
   for(const p of s.people){
    const v=get(s,p,date);if(v?.site!==site||!physical.includes(v.code))continue;
    const h=hours(params,v.code);for(let i=0;i<1440;i++)a[i]+=h[offset+i];
   }
  }
  result[site]={missing:a.filter(x=>!x).length/60,overlap:a.filter(x=>x>1).length/60};
 }
 return result;
}
// Exact daily reassignment of existing physical shifts. It never changes a person's
// shift, rest, absence, or pay; permitted site options are optimized by coverage priority.
function repairDay(s,d){
 const params={...E.defaults,...s.rules?.[d.slice(0,7)]},r=s.planificacion?.restricciones||{},weekday=new Date(d+"T00:00:00Z").getUTCDay(),bits=physical.map(c=>hours(params,c));
 const conflict=bits.map(a=>bits.map(b=>a.some((v,i)=>v&&b[i]))),duration=physical.map(c=>E.shiftFor(c,params).hours);
 const workers=s.people.flatMap(p=>{const v=get(s,p,d);if(!physical.includes(v?.code))return [];const f=r.diaFijo?.[p.id],idx=physical.indexOf(v.code);
 if(code(s,p.id,d)||r.turnosProhibidos?.[p.id]?.includes(v.code)||r.sinNoche?.includes(p.id)&&["C8","C12"].includes(v.code))return [{p,v,idx,sites:[]}];
 return [{p,v,idx,sites:E.sites.map((site,i)=>i).filter(i=>!(r.localesProhibidos?.[p.id]||[]).includes(E.sites[i])&&(!f?.dias?.includes(weekday)||f.codigo===v.code&&f.local===E.sites[i]))}];
 }).sort((a,b)=>a.sites.length-b.sites.length||b.idx-a.idx);
 if(workers.some(w=>!w.sites.length))return {changes:{},reason:"Restricciones existentes incompatibles; revisar manualmente."};
 const masks=[0,0,0,0],assignment=[],cache=new Map(),weights=[1e6,1e4,100,1],value=Array.from({length:32},(_,mask)=>duration.reduce((sum,h,i)=>sum+(mask&(1<<i)?h:0),0));
 let best=null,bestScore=-Infinity,nodes=0,limited=false;
 function dfs(i,moves){
  if(++nodes>160000){limited=true;return}
  const key=i+":"+masks.join(",");if((cache.get(key)??Infinity)<=moves)return;cache.set(key,moves);
  if(i===workers.length){const score=masks.reduce((sum,m,j)=>sum+value[m]*weights[j],0)-moves*.001;if(score>bestScore){bestScore=score;best=assignment.slice()}return}
  const w=workers[i],opts=w.sites.slice().sort((a,b)=>a-b);
  for(const site of opts){if(conflict[w.idx].some((x,j)=>x&&(masks[site]&(1<<j))))continue;masks[site]|=1<<w.idx;assignment[i]=site;dfs(i+1,moves+(E.sites[site]!==w.v.site));masks[site]^=1<<w.idx;if(limited)return}
 }
 dfs(0,0);if(!best)return {changes:{},reason:"No se encontró distribución sin superposición con los turnos existentes."};
 const changes={};workers.forEach((w,i)=>{const site=E.sites[best[i]];if(site!==w.v.site)changes[w.p.id+"|"+d]={code:w.v.code,site}});
 // Do not ever trade a valid day's coverage for an incomplete/overlapping candidate.
 const candidate={...s,roster:{...s.roster,...changes}},score=x=>E.sites.reduce((a,site,i)=>a+x[site].missing*weights[i],0);
 // Moving a night shift also changes the following calendar date. Protect both.
 for(const date of [d,adjacent(d,1)]){
  const before=dayCoverage(s,date),after=dayCoverage(candidate,date);
  if(E.sites.some(site=>after[site].overlap>0))return {changes:{},reason:"La propuesta no pasó control de superposición en "+date+"."};
  if(score(after)>score(before))return {changes:{},reason:"No mejora la prioridad de cobertura en "+date+"."};
 }
 return {changes,reason:limited?"Búsqueda acotada; se conservó la mejor solución válida encontrada.":""};
}
function restructure(s,months,from,before=s){
 const next=structuredClone(s),details=[];
 for(const m of months)for(const d of E.monthDates(m)){
  if(d<from)continue;
  const hasShift=next.people.some(p=>physical.includes(get(next,p,d)?.code));
  const result=hasShift?repairDay(next,d):{changes:{},reason:"Sin turnos que reasignar."};
  Object.assign(next.roster,result.changes);
  const coverage=dayCoverage(next,d),missing=E.sites.reduce((n,site)=>n+coverage[site].missing,0);
  details.push({date:d,moves:Object.keys(result.changes).length,coverage,missing,reason:result.reason});
 }
 return {state:next,details};
}
g.CCTVBajas={visiblePeople,records,record,code,months,validate,stamp,preview,register,reactivate,dayCoverage,repairDay,restructure,reasons};
})(globalThis);

