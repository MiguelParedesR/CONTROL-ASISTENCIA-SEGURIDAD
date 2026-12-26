"use strict";
// node tests/bajas-cobertura-nocturna.cjs
require('../engine.js');
require('../bajas.js');
function run(B){
 let passed=0;
 const equal=(actual,expected,label)=>{if(JSON.stringify(actual)!==JSON.stringify(expected))throw Error(label+": "+JSON.stringify(actual)+" !== "+JSON.stringify(expected));passed++;};
 const create=(people,entries,rules={})=>({people:people.map(id=>({id,name:id,home:"TPP1"})),roster:Object.fromEntries(entries.map(([id,d,code,site="TPP1"])=>[id+"|"+d,{code,site}])),rules,hojas:["2026-12","2027-01"],planificacion:{bajas:{}}});
 const d="2027-01-01",p="2026-12-31",n="2027-01-02";
 const s=create(["a","b","c","prev"],[["a",d,"A8"],["b",d,"B8"],["c",d,"C8"]]);
 const snapshot=JSON.stringify(s);
 equal(B.dayCoverage(s,d).TPP1,{missing:7,overlap:0},"A8+B8+C8 sin arrastre");
 equal(B.dayCoverage(s,n).TPP1,{missing:17,overlap:0},"arrastre al día siguiente");
 equal(B.dayCoverage(s,p).TPP1,{missing:24,overlap:0},"no crea horas en el histórico");
 equal(JSON.stringify(s),snapshot,"no muta rol");
 s.roster["prev|"+p]={code:"C8",site:"TPP1"};
 equal(B.dayCoverage(s,d).TPP1,{missing:0,overlap:0},"C8 previo completa el día");
 const transfer=create(["x"],[["x",p,"C12","TPP4"],["x",d,"C12","TPP2"]],{"2026-12":{endC12:360},"2027-01":{endC12:480}});
 equal(B.dayCoverage(transfer,d).TPP4,{missing:18,overlap:0},"C12 anterior usa local y reglas de diciembre");
 equal(B.dayCoverage(transfer,d).TPP2,{missing:19,overlap:0},"C12 actual conserva local");
 equal(B.dayCoverage(transfer,n).TPP2,{missing:16,overlap:0},"C12 actual usa fin de enero");
 const overlap=create(["x","y"],[["x",p,"C12"],["y",d,"A8"]],{"2026-12":{endC12:480}});
 equal(B.dayCoverage(overlap,d).TPP1,{missing:9,overlap:1},"superposición real entre fechas");
 const leave=create(["gone","stay","rest"],[["gone",d,"A8"],["stay",p,"C8"],["stay",d,"C8"],["rest",d,"D"]]);
 const registered=B.register(leave,"gone",d,"CESE");
 const result=B.restructure(registered.state,registered.months,d,leave);
 equal(result.state.roster["stay|"+p],leave.roster["stay|"+p],"histórico protegido");
 equal(result.state.roster["rest|"+d].code,"D","descanso intacto");
 equal(result.state.roster["gone|"+d].code,"CESE","baja intacta");
 equal(result.details.length,31,"la vista previa incluye fechas sin turnos");
 equal(result.details.find(x=>x.date===n).coverage,B.dayCoverage(result.state,n),"vista previa usa día calendario");
 const guard=create(["x","y"],[["x",d,"C8","TPP2"],["y",n,"A8","TPP1"]],{"2027-01":{startA8:360}});
 const proposal=B.repairDay(guard,d);
 equal(Object.keys(proposal.changes).length,0,"no crea superposición el día siguiente");
 return passed;
}
console.log(run(globalThis.CCTVBajas)+' comprobaciones PASS');
