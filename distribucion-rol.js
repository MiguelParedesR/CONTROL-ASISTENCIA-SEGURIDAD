"use strict";
(function(g){
const sites=g.CCTV.sites, monthValid=m=>/^\d{4}-(0[1-9]|1[0-2])$/.test(m), obj=x=>!!x&&typeof x==="object"&&!Array.isArray(x);
function validate(s){
 const map=s.planificacion?.distribucionRol;
 if(map===undefined)return s;
 if(!obj(map)||Object.keys(map).length>240)throw Error("Distribución de filas inválida.");
 for(const [m,groups] of Object.entries(map)){
  if(!monthValid(m)||!obj(groups)||Object.keys(groups).some(k=>!sites.includes(k)))throw Error("Local o periodo de distribución inválido.");
  const ids=new Set();
  for(const values of Object.values(groups)){
   if(!Array.isArray(values)||values.length>100)throw Error("Lista de filas inválida.");
   for(const id of values){if(typeof id!=="string"||!/^[-a-zA-Z0-9_]+$/.test(id)||ids.has(id))throw Error("Fila duplicada o inválida.");ids.add(id)}
  }
  if(ids.size>100)throw Error("Demasiadas filas en el mes.");
 }
 return s;
}
function layout(s,m){
 const pref=s.planificacion?.distribucionRol?.[m]||{},byId=new Map(s.people.map(p=>[p.id,p])),seen=new Set(),result=Object.fromEntries(sites.map(site=>[site,[]]));
 for(const site of sites)for(const id of pref[site]||[])if(byId.has(id)&&!seen.has(id)){result[site].push(id);seen.add(id)}
 for(const p of s.people)if(!seen.has(p.id)){result[p.home].push(p.id);seen.add(p.id)}
 return result;
}
function people(s,m){
 const groups=layout(s,m),vis=new Map(g.CCTVBajas.visiblePeople(s,m).map(p=>[p.id,p]));
 return sites.flatMap(site=>groups[site].filter(id=>vis.has(id)).map(id=>({...vis.get(id),home:site,homeHabitual:vis.get(id).home})));
}
function move(s,m,id,site,before=null){
 validate(s);
 if(!monthValid(m)||!sites.includes(site))throw Error("Local o periodo no válido.");
 if(!people(s,m).some(p=>p.id===id))throw Error("La fila ya no está disponible.");
 const groups=layout(s,m),from=sites.find(k=>groups[k].includes(id));
 if(from!==site&&(s.planificacion?.restricciones?.localesProhibidos?.[id]||[]).includes(site))throw Error("El colaborador tiene prohibido el local "+site+".");
 if(before===id)return s;
 if(before!==null&&!groups[site].includes(before))throw Error("La posición cambió; arrastra nuevamente.");
 const prev=JSON.stringify(groups);groups[from]=groups[from].filter(x=>x!==id);
 const index=before===null?groups[site].length:groups[site].indexOf(before);
 groups[site].splice(index,0,id);
 if(JSON.stringify(groups)===prev)return s;
 return validate({...s,planificacion:{...s.planificacion,distribucionRol:{...s.planificacion?.distribucionRol,[m]:groups}}});
}
g.CCTVRolLayout={validate,layout,people,move};
})(globalThis);
