"use strict";
const assert=require("node:assert/strict");
require("./engine.js");
require("./planificador.js");
const E=globalThis.CCTV,P=globalThis.CCTVPlan,night=c=>["C8","C12"].includes(c);
function fixture(n,options={}){
 const people=Array.from({length:12},(_,i)=>({id:"p"+(i+1),name:"Operador "+(i+1),home:"TPP"+(1+Math.floor(i/3))})),roster={},restricciones={turnosProhibidos:{},localesProhibidos:{},diaFijo:{},reglas:{finCicloDiurno:true,jornadas:7,prioridadPersonas:true,maxB8:3,finSemana:true}};
 for(const [i,p] of people.entries()){
  for(const d of E.monthDates("2027-01"))if(d!=="2027-01-01"||i>=n)roster[p.id+"|"+d]={code:"VAC",site:p.home};
  for(let j=1;j<=6;j++)roster[p.id+"|"+P.add("2027-01-01",-j)]={code:options.sixDays?"A8":"D",site:p.home};
  if(options.sixDays)roster[p.id+"|2026-12-25"]={code:"D",site:p.home};
  if(options.onlyTwoNight&&i>=2)restricciones.turnosProhibidos[p.id]=["C8","C12"];
  if(options.restricted&&i<3)restricciones.localesProhibidos[p.id]=["TPP4"];
 }
 return{people,roster,rules:{},holidays:{"2027-01-01":"Año Nuevo"},planificacion:{restricciones}}
}
function measure(s,r,d){
 const vs=s.people.map(p=>r.changes[p.id+"|"+d]||s.roster[p.id+"|"+d]).filter(Boolean),gaps={};
 for(const site of E.sites){const minutes=new Set();for(const v of vs.filter(v=>v.site===site&&v.code!=="REM"&&E.shifts[v.code])){const sh=E.shiftFor(v.code),[h,m]=sh.start.split(":").map(Number);for(let i=0;i<sh.hours*60;i++)minutes.add((h*60+m+i)%1440)}gaps[site]=24-minutes.size/60}return gaps
}
for(let n=5;n<=12;n++){
 const s=fixture(n),r=P.generate(s,"2027-01"),gaps=measure(s,r,"2027-01-01");
 assert.equal(r.unresolved.length,0);
 if(n>=6)assert.equal(gaps.TPP1+gaps.TPP2+gaps.TPP3,0);
 if(n>=8)assert.equal(gaps.TPP4,0);
 if(n===7)assert.equal(gaps.TPP4,12);
}
for(const options of [{sixDays:true},{onlyTwoNight:true},{restricted:true}]){
 const s=fixture(7,options),r=P.generate(s,"2027-01"),v=s.people.slice(0,7).map(p=>r.changes[p.id+"|2027-01-01"]);
 assert.equal(r.unresolved.length,0);
 if(options.sixDays)assert.ok(v.every(x=>!night(x.code)));
 if(options.onlyTwoNight)assert.ok(v.slice(2).every(x=>!night(x.code)));
 if(options.restricted)assert.ok(v.slice(0,3).every(x=>x.site!=="TPP4"));
}
{
 const s=fixture(12);const r=P.generate(s,"2027-01");Object.assign(s.roster,r.changes);
 s.roster["p10|2027-01-01"]={code:"OTRO",site:"TPP4"};
 s.planificacion.restricciones.turnosProhibidos.p10=["C8","C12"];
 const repaired=P.generate(s,"2027-01");
 assert.equal(repaired.strictCycles,true);assert.equal(repaired.regenerate,true);
 assert.ok(E.shifts[repaired.changes["p10|2027-01-01"].code]);
 assert.ok(!night(repaired.changes["p10|2027-01-01"].code));
 assert.deepEqual(measure(s,repaired,"2027-01-01"),{TPP1:0,TPP2:0,TPP3:0,TPP4:0});
 assert.ok(Object.keys(repaired.changes).every(k=>k.endsWith("2027-01-01")));
}
console.log("PASS: 5–12 disponibles, restricciones, fin de ciclo y reparación de OTRO");

{const r={transicionesPermitidas:{p10:["B8>A8"],p1:["C12>B8"],p2:["C8>B8"]}};for(const [id,a,b,ok] of [["p3","B8","A8",false],["p3","B8","A12",false],["p10","B8","A8",true],["p10","B8","A12",false],["p3","A8","B8",true],["p3","A12","B8",true],["p1","C12","B8",true],["p2","C8","B8",true],["p3","C8","B8",false],["p1","C12","A8",false]])assert.equal(P.transition(id,a,b,r).ok,ok);console.log("PASS: matriz individual y descanso nominal")}

{const c={previous:"D",phase:0,streak:0,b8:0};P.update(c,"A8","TPP1");P.update(c,"C12","TPP2");assert.equal(c.phase,0);assert.equal(c.cycleSite,"TPP1");P.update(c,"D","TPP1");assert.equal(c.phase,0);assert.equal(c.cycleSite,"");const people=[{id:"a",home:"TPP2"},{id:"b",home:"TPP2"},{id:"c",home:"TPP4"},{id:"m",home:"TPP2"}],r={cargos:{c:"asistente",m:"asistente_prioritario"},reglas:{prioridadCargo:true}};assert.equal(P.economics(people,r,{a:60,b:50,c:30,m:45}).cargo,0);assert.ok(P.economics(people,r,{a:60,b:50,c:30,m:65}).cargo>0);console.log("PASS: anclaje de ciclo y prioridad de cargos")}

{
 const people=[{id:"x",name:"Caso sintético",home:"TPP1"}],roster={},r={reglas:{continuidadCiclo:true,jornadas:7,maxB8:3,finSemana:true},diaFijo:{}};
 for(let i=1;i<=31;i++){const d="2027-01-"+String(i).padStart(2,"0");roster["x|"+d]={code:[8,16,24].includes(i)?"D":"C12",site:"TPP1"}}
 const st={people,roster,rules:{},holidays:{},planificacion:{restricciones:r}};
 const out=P.generate(st,"2027-01");let prevNight=false,active=[];
 function finish(){if(!active.length)return;const ns=active.filter(night);assert.ok(ns.length===0||ns.length===active.length);assert.ok(!(prevNight&&ns.length));prevNight=ns.length>0;active=[]}
 for(const d of E.monthDates("2027-01")){const v=out.changes["x|"+d]||roster["x|"+d];if(v.code==="D"||v.code==="VAC")finish();else if(E.shifts[v.code])active.push(v.code)}finish();
 assert.equal(out.invalid.length,0);assert.equal(out.unresolved.length,0);assert.equal(out.strictCycles,true);
 console.log("PASS: regeneración de ciclos nocturnos repetidos, sin cortes día/noche")
}

{const st={people:[{id:"x",name:"Sintético",home:"TPP1"}],planificacion:{restricciones:{reglas:{maxB8:3}}}},r={"x|2027-01-01":{code:"A8"},"x|2027-01-02":{code:"C12"},"x|2027-01-03":{code:"D"},"x|2027-01-04":{code:"C8"}};assert.equal(P.auditCycles(st,"2027-01",r).length,2);console.log("PASS: auditor independiente de ciclos")}
