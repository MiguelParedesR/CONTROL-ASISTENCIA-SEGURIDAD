"use strict";
(function(g){
const E=g.CCTV;if(!E)return;
const add=(d,n)=>new Date(Date.parse(d+"T00:00:00Z")+n*864e5).toISOString().slice(0,10),day=d=>new Date(d+"T00:00:00Z").getUTCDay(),night=c=>c==="C8"||c==="C12",work=c=>!!E.shifts[c],group=c=>night(c)?2:c==="B8"?1:0;
const sum=a=>a.reduce((s,v)=>s+v,0),round=v=>Math.round(v*100)/100;
const patterns=[["A12","C12"],["A8","B8","C8"]];
const exceptionCodes=["B8>A8","B8>A12","C8>B8","C12>B8"];
function transition(id,from,to,restr={},prevParams=E.defaults,nextParams=prevParams){
 if(!work(from)||!work(to))return {ok:true,exception:false};
 const a=from==="REM"?"A12":from,b=to==="REM"?"A12":to,key=a+">"+b,prev=E.shiftFor(from,prevParams),next=E.shiftFor(to,nextParams),minutes=t=>{const [h,m]=t.split(":").map(Number);return h*60+m},rest=24+(minutes(next.start)-minutes(prev.start))/60-prev.hours;
 const exception=exceptionCodes.includes(key),prohibited=(night(a)&&!night(b))||(a==="B8"&&group(b)===0);
 if(rest<8-1e-8)return {ok:false,exception:false,key,rest,reason:"Menos de 8 h entre jornadas"};
 if(exception){const ok=(restr.transicionesPermitidas?.[id]||[]).includes(key);return {ok,exception:ok,key,rest,reason:ok?"Rotación excepcional autorizada":"Rotación no autorizada"}}
 if(prohibited||rest<12-1e-8)return {ok:false,exception:false,key,rest,reason:"Rotación sin descanso suficiente"};
 return {ok:true,exception:false,key,rest};
}
function transitionAudit(state,roster=state.roster){
 const r=state.planificacion?.restricciones||{},out=[],byId=new Map(state.people.map(p=>[p.id,p]));
 for(const [k,v] of Object.entries(roster||{})){
  if(!work(v?.code))continue;const [id,d]=k.split("|"),p=byId.get(id);if(!p)continue;
  const prevDate=add(d,-1),prev=roster[id+"|"+prevDate];if(!work(prev?.code))continue;
  const t=transition(id,prev.code,v.code,r,{...E.defaults,...state.rules?.[prevDate.slice(0,7)]},{...E.defaults,...state.rules?.[d.slice(0,7)]});
  if(!t.ok||t.exception)out.push({id,date:d,key:t.key,rest:t.rest,exception:t.exception,ok:t.ok,message:d+" · "+p.name+": "+t.key.replace(">"," → ")+" ("+round(t.rest)+" h entre jornadas). "+t.reason});
 }
 return out;
}
function newTransitionWarnings(state,next){const before=new Set(transitionAudit(state).map(x=>x.id+"|"+x.date+"|"+x.key+"|"+x.rest+"|"+x.ok));return transitionAudit(state,next).filter(x=>!before.has(x.id+"|"+x.date+"|"+x.key+"|"+x.rest+"|"+x.ok))}

function calendar(year){
 const a=year%19,b=Math.floor(year/100),c=year%100,d=Math.floor(b/4),e=b%4,f=Math.floor((b+8)/25),h=(19*a+b-d-Math.floor((b-f+1)/3)+15)%30,i=Math.floor(c/4),k=c%4,l=(32+2*e+2*i-h-k)%7,m=Math.floor((a+11*h+22*l)/451),n=h+l-7*m+114,easter=year+"-"+String(Math.floor(n/31)).padStart(2,"0")+"-"+String(n%31+1).padStart(2,"0");
 const fixed={"01-01":"Año Nuevo","05-01":"Día del Trabajo","06-07":"Batalla de Arica y Día de la Bandera","06-29":"San Pedro y San Pablo","07-23":"Día de la Fuerza Aérea del Perú","07-28":"Fiestas Patrias","07-29":"Fiestas Patrias","08-06":"Batalla de Junín","08-30":"Santa Rosa de Lima","10-08":"Combate de Angamos","11-01":"Todos los Santos","12-08":"Inmaculada Concepción","12-09":"Batalla de Ayacucho","12-25":"Navidad"};
 const out=Object.fromEntries(Object.entries(fixed).map(([d,n])=>[year+"-"+d,n]));out[add(easter,-3)]="Jueves Santo";out[add(easter,-2)]="Viernes Santo";return out
}
function initialCounter(p,first,lookup,index){
 let streak=0,previous="",phase=0,found=false,known=0,lastPhase=null,prevCycle=null,b8=0,lastWork="";
 for(let i=1;i<=62;i++){const d=add(first,-i),c=lookup(p.id,d)?.code;if(i===1)previous=c||"";if(!c)break;known++;if(c==="D"||c==="VAC"){found=true;break}if(work(c)){streak++;if(c==="B8")b8++;if(lastPhase===null){lastPhase=group(c);lastWork=c}}}
 if(!found){if(!known)streak=(index*3)%8;else streak=Math.min(streak,7)}
 if(lastPhase!==null)phase=lastPhase;else{for(let i=known+1;i<=62;i++){const c=lookup(p.id,add(first,-i))?.code;if(work(c)){prevCycle=group(c);break}}phase=prevCycle===null?index%3:(prevCycle+1)%3}
 return {streak:Math.min(streak,7),previous,phase,uncertain:!found,b8,lastWork}
}
function update(counter,code){
 const prev=counter.previous;
 if(code==="D"){if(prev!=="D"&&prev!=="VAC")counter.phase=(counter.phase+1)%3;counter.streak=0;counter.b8=0}
 else if(code==="VAC"){counter.streak=0;counter.b8=0;if(prev!=="VAC")counter.phase=(counter.phase+1)%3}
 else if(work(code)){counter.streak++;if(code==="B8")counter.b8++;if(night(code))counter.phase=2}
 if(work(code))counter.lastWork=code;else if(code!=="OTRO")counter.lastWork="";counter.previous=code
}
function restReason(c,d,reg={}){return reg.finSemana!==false&&c.previous==="D"&&day(add(d,-1))===6?"Fin de semana":c.streak>=(reg.jornadas??7)?"Jornadas consecutivas":null}
function run(state,month,{onlyRests=false,regenerate=false,weight=2,variant=0,allowExceptions=false}={}){
 const cfg=state.planificacion||{},people=state.people,dates=E.monthDates(month),first=dates[0],changes={},issues=[],assumptions=[],he=Object.fromEntries(E.sites.map(s=>[s,0])),gaps=Object.fromEntries(E.sites.map(s=>[s,0]));
 if(!people.length||people.length>12)throw Error("El generador admite de 1 a 12 operadores.");
 const original=state.roster||{},base={...original},repairDates=new Set();if(!onlyRests&&!regenerate)for(const [k,v] of Object.entries(base))if(k.split("|")[1]?.startsWith(month+"-")&&v.code==="OTRO")repairDates.add(k.split("|")[1]);if(!onlyRests)for(const [k,v] of Object.entries(base))if(k.split("|")[1]?.startsWith(month+"-")&&(regenerate||repairDates.has(k.split("|")[1]))&&(work(v.code)||v.code==="OTRO"))delete base[k];const ref=cfg.referencia||{},vac=cfg.vacaciones||{},on=cfg.onomasticos||{},restr=cfg.restricciones||{},noNight=new Set(restr.sinNoche||[]),fixedDay=restr.diaFijo||{},reg=restr.reglas||{},banSites=restr.localesProhibidos||{},banCodes=restr.turnosProhibidos||{},personal=Object.fromEntries(people.map(p=>[p.id,0])),periodPersonal={...personal},cut=new Set(E.cutDates(month)),paramsCut={...E.defaults,...state.rules?.[month]};
 const lookup=(id,d)=>base[id+"|"+d]||changes[id+"|"+d]||ref[id+"|"+d]||vac[id+"|"+d],counters=people.map((p,i)=>initialCounter(p,first,lookup,i));
 counters.forEach((c,i)=>{if(c.uncertain)assumptions.push(people[i].name+": historial previo incompleto; revisar descanso inicial")});
 const params={...E.defaults,...state.rules?.[month]},paramsAt=d=>({...E.defaults,...state.rules?.[d.slice(0,7)]}),check=(p,from,to,d)=>transition(p.id,from,to,restr,paramsAt(add(d,-1)),paramsAt(d)),usable=t=>t.ok&&(!t.exception||allowExceptions),holiday=d=>!!(state.holidays?.[d]||calendar(+d.slice(0,4))[d]);
 const personalHours=(code,d)=>sum(E.rule(code,holiday(d),params));for(const p of people)for(const d of cut){if(d.startsWith(month+"-"))continue;const v=original[p.id+"|"+d]||ref[p.id+"|"+d];if(v)periodPersonal[p.id]+=personalHours(v.code,d)}
 const allowed=(p,code,site,d)=>!(banSites[p.id]||[]).includes(site)&&!(banCodes[p.id]||[]).includes(code)&&!(noNight.has(p.id)&&night(code))&&(!fixedDay[p.id]?.dias.includes(day(d))||(fixedDay[p.id].codigo===code&&fixedDay[p.id].local===site));
 const serviceCodes=["A8","B8","C8","A12","C12"],bit=Object.fromEntries(serviceCodes.map((c,i)=>[c,1<<i])),coverage=Array.from({length:32},(_,m)=>{const mins=new Uint8Array(1440);for(const code of serviceCodes)if(m&bit[code]){const s=E.shiftFor(code,params),t=s.start.split(":").map(Number),start=t[0]*60+t[1];for(let k=0;k<Math.round(s.hours*60);k++)mins[(start+k)%1440]=1}return sum(mins)/60});const maskOf=vs=>vs.reduce((m,v)=>m|(bit[v.code]||0),0);const gapCost=(si,h)=>h*(si===3?100000:1000000+(2-si)*1000);const support=[],unresolved=[];
 function validPattern(codes){return codes.every((c,i)=>E.shiftFor(c,params).end===E.shiftFor(codes[(i+1)%codes.length],params).start)}
 if(!patterns.every(validPattern))issues.push("Horarios parametrizados no encadenan 24 h; revisar Parámetros antes de aprobar.");
 for(const d of dates){
  const locked=[],available=[],record={};
  for(let i=0;i<people.length;i++){
   const p=people[i],k=p.id+"|"+d,c=counters[i],old=base[k],v=vac[k],reason=restReason(c,d,reg),birthday=on[p.id]===d.slice(5),f=fixedDay[p.id];
   let value=old?.code?old:null;
   if(!value&&v)value={code:"VAC",site:p.home};
   if(!value&&reason)value={code:"D",site:p.home};
   if(!value&&birthday)value={code:"CUMP",site:p.home};
   if(value){record[i]=value;locked.push(i);if(!old)changes[k]=value;
    if(value.code==="D"&&!reason&&c.streak<(reg.jornadas??7)&&c.previous!=="D")issues.push(d+" · "+p.name+": descanso existente antes de siete jornadas.");
    if(reason&&work(value.code))issues.push(d+" · "+p.name+": turno existente cuando corresponde descanso.");
    if(work(value.code)&&((banSites[p.id]||[]).includes(value.site)||(banCodes[p.id]||[]).includes(value.code)))issues.push(d+" · "+p.name+": local o turno existente restringido.");
    if(noNight.has(p.id)&&night(value.code))issues.push(d+" · "+p.name+": turno nocturno existente prohibido.");
    if(work(value.code)&&work(c.lastWork)){const t=check(p,c.lastWork,value.code,d);if(!t.ok)issues.push(d+" · "+p.name+": "+t.key.replace(">"," → ")+" existente no autorizada ("+round(t.rest)+" h).")}
    if(reg.finCicloDiurno!==false&&night(value.code)&&work(c.lastWork)&&!night(c.lastWork)&&(c.streak>=(reg.jornadas??7)-1||["D","VAC"].includes((base[p.id+"|"+add(d,1)]||vac[p.id+"|"+add(d,1)])?.code)))issues.push(d+" · "+p.name+": ingreso nocturno existente al cierre de ciclo.");
    if(f?.dias.includes(day(d))&&work(value.code)&&(value.code!==f.codigo||value.site!==f.local))issues.push(d+" · "+p.name+": turno fijo existente incompatible.");
   }else available.push(i)
  }
  if(onlyRests){for(let i=0;i<people.length;i++)update(counters[i],record[i]?.code||"A8");continue}
  const fullMask=available.reduce((m,i)=>m|(1<<i),0),siteOptions=[];
  function eligible(i,code,site){const p=people[i],c=counters[i],f=fixedDay[p.id];if(!allowed(p,code,site,d))return false;if(!usable(check(p,c.lastWork,code,d)))return false;const tomorrow=add(d,1),next=base[p.id+"|"+tomorrow]||vac[p.id+"|"+tomorrow];if(work(next?.code)&&!usable(check(p,code,next.code,tomorrow)))return false;if(!next&&f?.dias.includes(day(tomorrow))&&c.streak+1<(reg.jornadas??7)&&on[p.id]!==tomorrow.slice(5)&&!usable(check(p,code,f.codigo,tomorrow)))return false;if(reg.finCicloDiurno!==false&&night(code)&&work(c.lastWork)&&!night(c.lastWork)&&(c.streak>=(reg.jornadas??7)-1||["D","VAC"].includes(next?.code)))return false;if(f?.dias.includes(day(d))&&(code!==f.codigo||site!==f.local))return false;
   // Do not schedule night on the eve of a fixed day unless tomorrow is a known non-work day or due rest.
   if(night(code)&&f&&!night(f.codigo)){for(let delta=1;delta<=7;delta++){const nextDate=add(d,delta),next=base[p.id+"|"+nextDate]||vac[p.id+"|"+nextDate];if((next?.code&&!work(next.code))||c.streak+delta>=(reg.jornadas??7)||on[p.id]===nextDate.slice(5))break;if(f.dias.includes(day(nextDate))&&!usable(check(p,code,f.codigo,nextDate)))return false}}
   return true
  }
  function preference(i,code,site){const p=people[i],c=counters[i];let want=c.phase===2?2:c.phase===1&&c.streak>=4?1:0;if(noNight.has(p.id)&&want===2)want=c.streak>=4?1:0;let s=group(code)===want?0:12;if(c.lastWork&&work(c.lastWork)&&group(c.lastWork)!==group(code))s+=night(code)?(variant===1?45:85):14;if(code==="B8"&&c.b8>=(reg.maxB8??3))s+=35;if(site!==p.home)s+=9;if(variant===2&&c.lastWork===code)s-=4;const t=check(p,c.lastWork,code,d);if(t.exception)s+=1000;const next=base[p.id+"|"+add(d,1)]||vac[p.id+"|"+add(d,1)];if(work(next?.code)&&check(p,code,next.code,add(d,1)).exception)s+=1000;return s}
  for(let si=0;si<E.sites.length;si++){
   const site=E.sites[si],fixed=locked.filter(i=>record[i].site===site&&work(record[i].code)&&record[i].code!=="REM"),opts=new Map();
   for(const pat of patterns){
    const slots=[...pat],fixedMask=maskOf(fixed.map(i=>record[i]));
    for(const i of fixed){const at=slots.indexOf(record[i].code);if(at>=0)slots.splice(at,1)}
    function rec(j,mask,as,cost,coveredMask){
     if(j===slots.length){const missing=24-coverage[coveredMask],score=cost+gapCost(si,missing);const old=opts.get(mask);if(!old||score<old.score)opts.set(mask,{score,as:[...as],missing,pattern:pat});return}
     const code=slots[j];rec(j+1,mask,as,cost,coveredMask);
     for(const i of available){if(mask&(1<<i)||!eligible(i,code,site))continue;
      const hrs=sum(E.rule(code,holiday(d),params));const priority=si===0?1.8:si===1?1.2:si===2?.6:0;
      // HE weighted by service site, with accumulated feedback; gaps dominate any preference.
      const imbalance=si>0&&he[E.sites[si-1]]<he[site]?1:0;
      as.push([i,{code,site}]);rec(j+1,mask|(1<<i),as,cost+preference(i,code,site)-hrs*(priority-imbalance+(reg.prioridadPersonas===false?0:people[i].home==="TPP1"?weight:0)+(reg.prioridadPersonas===false?0:people[i].home==="TPP1"?Math.min(2,Math.max(0,(Math.max(...people.filter(p=>p.home==="TPP1").map(p=>personal[p.id]))-personal[people[i].id])/10)):0)),coveredMask|bit[code]);as.pop()
     }
    }
    rec(0,0,[],0,fixedMask)
   }
   siteOptions.push(opts)
  }
  let dp=new Map([[0,{score:0,as:[],coverage:[]}]]);
  for(const opts of siteOptions){const next=new Map();for(const [used,v] of dp){let free=fullMask&~used;for(let sub=free;;sub=(sub-1)&free){const o=opts.get(sub);if(o){const mask=used|sub,score=v.score+o.score,old=next.get(mask);if(!old||score<old.score)next.set(mask,{score,as:v.as.concat(o.as),coverage:v.coverage.concat(o)})}if(sub===0)break}}dp=next}
  let best=null;for(const [mask,v] of dp){const leftover=available.filter(i=>!(mask&(1<<i))).length,score=v.score+leftover*10000;if(!best||score<best.score)best={...v,score,mask}}
  if(best)best.as.forEach(([i,v])=>record[i]=v);
  // A worker is never left unassigned merely because the canonical pattern is full.
  // First use legal alternative assignments to close real uncovered intervals; then allow explicit support.
  const masks=Object.fromEntries(E.sites.map(s=>[s,maskOf(Object.values(record).filter(v=>v.site===s))]));
  for(const i of available.filter(i=>!record[i])){
   const p=people[i];let choice=null;
   for(const [si,site] of E.sites.entries())for(const code of serviceCodes){
    if(!eligible(i,code,site))continue;
    const gain=coverage[masks[site]|bit[code]]-coverage[masks[site]],cost=preference(i,code,site)+(E.shiftFor(code,params).hours>8?35:0)+(site!==p.home?20:0)-gapCost(si,gain);
    if(!choice||cost<choice.cost)choice={code,site,cost,gain};
   }
   if(choice){record[i]={code:choice.code,site:choice.site};masks[choice.site]|=bit[choice.code];if(choice.gain===0)support.push(d+" · "+p.name+": "+choice.code+" en "+choice.site+" (apoyo; no suma cobertura simultánea).")}
   else{record[i]={code:"OTRO",site:p.home};unresolved.push(d+" · "+p.name+": no existe turno/local compatible con las restricciones y la continuidad.");}
  }
  for(const i of available){const p=people[i];changes[p.id+"|"+d]=record[i]}
  for(const [si,site] of E.sites.entries()){const h=24-coverage[masks[site]];if(h>1e-6){gaps[site]+=h;issues.push(d+" · "+site+": "+round(h)+" h nominales sin cobertura.")}}
  for(let i=0;i<people.length;i++){const v=record[i];if(work(v.code)){const h=personalHours(v.code,d);personal[people[i].id]+=h;if(cut.has(d))periodPersonal[people[i].id]+=h;if(v.code!=="REM")he[v.site]+=h}update(counters[i],v.code)}
 }
 if(!onlyRests){
 // Exchange whole, fully-covered, generated site patterns only. Individual codes/rests stay unchanged.
 const rankPenalty=h=>E.sites.slice(0,-1).reduce((v,s,i)=>v+Math.max(0,.01+h[E.sites[i+1]]-h[s]),0);
 for(let pass=0;pass<12&&rankPenalty(he)>0;pass++){
  let best=null;
  for(const d of dates)for(let a=0;a<3;a++)for(let b=a+1;b<4;b++){
   const sa=E.sites[a],sb=E.sites[b],left=[],right=[];let blocked=false;
   for(const p of people){const k=p.id+"|"+d,v=base[k]||changes[k];if(!v||!work(v.code)||v.code==="REM"||![sa,sb].includes(v.site))continue;
    if(base[k]?.code||fixedDay[p.id]?.dias.includes(day(d))||!allowed(p,v.code,v.site===sa?sb:sa,d)){blocked=true;break}(v.site===sa?left:right).push({p,k,v})}
   if(blocked||coverage[maskOf(left.map(x=>x.v))]!==24||coverage[maskOf(right.map(x=>x.v))]!==24||!patterns.some(p=>p.length===left.length&&p.every(c=>left.some(x=>x.v.code===c)))||!patterns.some(p=>p.length===right.length&&p.every(c=>right.some(x=>x.v.code===c))))continue;
   const h1=sum(left.map(x=>sum(E.rule(x.v.code,holiday(d),params)))),h2=sum(right.map(x=>sum(E.rule(x.v.code,holiday(d),params))));if(h1===h2)continue;
   const h={...he,[sa]:he[sa]+h2-h1,[sb]:he[sb]+h1-h2},gain=rankPenalty(he)-rankPenalty(h);
   if(gain<=0)continue;
   const travel=left.reduce((v,x)=>v+Number(x.p.home!==sb)-Number(x.p.home!==sa),0)+right.reduce((v,x)=>v+Number(x.p.home!==sa)-Number(x.p.home!==sb),0);
   if(!best||gain>best.gain+1e-8||(Math.abs(gain-best.gain)<1e-8&&travel<best.travel))best={sa,sb,left,right,h,gain,travel}
  }
  if(!best)break;for(const x of best.left)changes[x.k]={...x.v,site:best.sb};for(const x of best.right)changes[x.k]={...x.v,site:best.sa};Object.assign(he,best.h)
 }
 for(let i=0;i<3;i++)if(he[E.sites[i]]<=he[E.sites[i+1]])issues.push("Prioridad mensual HE no alcanzada: "+E.sites[i]+" no supera a "+E.sites[i+1]+".");
}
 if(!onlyRests&&reg.prioridadPersonas!==false){
 const tpp=people.filter(p=>p.home==="TPP1"),rest=people.filter(p=>p.home!=="TPP1");
 const penalty=h=>tpp.reduce((s,p)=>s+rest.reduce((n,q)=>n+Math.max(0,.25+h[q.id]-h[p.id]),0),0);
 const score=(a,b)=>penalty(a)+penalty(b)*1.5;
 function compatible(p,d,v){if(!allowed(p,v.code,v.site,d))return false;const get=x=>base[p.id+"|"+x]||changes[p.id+"|"+x]||ref[p.id+"|"+x]||vac[p.id+"|"+x],prev=get(add(d,-1)),next=get(add(d,1)),current=get(d);let streak=0,last=prev?.code;for(let i=1;i<=62;i++){const c=get(add(d,-i))?.code;if(!c||c==="D"||c==="VAC")break;if(work(c)){streak++;if(!work(last))last=c}}const incoming=check(p,last,v.code,d),outgoing=check(p,v.code,next?.code,add(d,1));if(!usable(incoming)||!usable(outgoing))return false;const oldIn=check(p,last,current?.code,d),oldOut=check(p,current?.code,next?.code,add(d,1));if(Number(incoming.exception)+Number(outgoing.exception)>Number(oldIn.exception)+Number(oldOut.exception))return false;if(reg.finCicloDiurno!==false&&night(v.code)&&work(last)&&!night(last)&&(streak>=(reg.jornadas??7)-1||["D","VAC"].includes(next?.code)))return false;if(reg.finCicloDiurno!==false&&!night(v.code)&&night(next?.code)&&(streak>=(reg.jornadas??7)-2||["D","VAC"].includes(get(add(d,2))?.code)))return false;const changesCount=c=>[prev,next].filter(x=>work(x?.code)&&group(x.code)!==group(c)).length;return changesCount(v.code)<=changesCount(current?.code)}
 for(let pass=0;pass<80&&score(personal,periodPersonal)>1e-8;pass++){
  let best=null;
  for(const d of dates)for(const a of people)for(const b of people){if(a.id>=b.id)continue;
   const ka=a.id+"|"+d,kb=b.id+"|"+d,x=changes[ka],y=changes[kb];
   if(!work(x?.code)||!work(y?.code)||x.code==="REM"||y.code==="REM"||!compatible(a,d,y)||!compatible(b,d,x))continue;
   const h=personalHours(y.code,d)-personalHours(x.code,d);if(h===0)continue;
   const pp={...personal,[a.id]:personal[a.id]+h,[b.id]:personal[b.id]-h},cc={...periodPersonal};
   if(cut.has(d)){cc[a.id]+=h;cc[b.id]-=h}const gain=score(personal,periodPersonal)-score(pp,cc);
   if(gain>1e-8&&(!best||gain>best.gain))best={ka,kb,x,y,pp,cc,gain};
  }
  if(!best)break;changes[best.ka]=best.y;changes[best.kb]=best.x;Object.assign(personal,best.pp);Object.assign(periodPersonal,best.cc)
 }
 if(penalty(personal)>0)issues.push("Prioridad individual mensual TPP1 no alcanzada; revisar restricciones, descansos y jornadas bloqueadas.");
 if(penalty(periodPersonal)>0)issues.push("Prioridad individual del corte 19–18 no alcanzada; parte del periodo corresponde a otro mes.");
 }
 if(!onlyRests){support.length=0;for(const d of dates)for(const site of E.sites){const assigned=people.map(p=>({p,v:base[p.id+"|"+d]||changes[p.id+"|"+d]})).filter(x=>x.v?.site===site&&bit[x.v.code]);let coveredMask=0;assigned.sort((a,b)=>Number(!base[a.p.id+"|"+d]?.code)-Number(!base[b.p.id+"|"+d]?.code)||E.shiftFor(b.v.code,params).hours-E.shiftFor(a.v.code,params).hours);for(const x of assigned){const next=coveredMask|bit[x.v.code];if(coverage[next]===coverage[coveredMask]&&changes[x.p.id+"|"+d])support.push(d+" · "+x.p.name+": "+x.v.code+" en "+site+" (apoyo; no suma cobertura simultánea).");coveredMask=next}}}
 const rotations=onlyRests?[]:transitionAudit(state,{...original,...changes}).filter(x=>x.date.startsWith(month+"-")||x.date===add(dates.at(-1),1));const exceptions=rotations.filter(x=>x.ok&&x.exception),invalid=rotations.filter(x=>!x.ok);for(const x of invalid)if(!issues.some(y=>y.includes(x.date)&&y.includes(x.key.replace(">"," → "))))issues.push(x.message);const rankings=people.map(p=>({id:p.id,name:p.name,home:p.home,h:round(personal[p.id]),cut:round(periodPersonal[p.id])})).sort((a,b)=>b.h-a.h);
 return {rankings,exceptions,invalid,regenerate,repairDates:[...repairDates],support,unresolved,changes,issues:issues.concat(unresolved),assumptions,he:Object.fromEntries(Object.entries(he).map(([k,v])=>[k,round(v)])),gaps,onlyRests}
}
function generate(state,month,options={}){if(options.onlyRests)return run(state,month,options);const score=r=>{const g=r.gaps,critical=g.TPP1+g.TPP2+g.TPP3,rank=r.rankings,top=rank.filter(p=>p.home==="TPP1"),other=rank.filter(p=>p.home!=="TPP1"),rankPenalty=state.planificacion?.restricciones?.reglas?.prioridadPersonas===false?0:top.reduce((s,p)=>s+other.reduce((t,q)=>t+Math.max(0,q.h-p.h)+Math.max(0,q.cut-p.cut),0),0);return [r.invalid.length,critical,g.TPP1,g.TPP2,g.TPP3,g.TPP4,r.unresolved.length,r.exceptions.length,r.support.length,rankPenalty]};let best=null,bs=null;const enabled=Object.values(state.planificacion?.restricciones?.transicionesPermitidas||{}).some(a=>a.length);for(const [variant,allowExceptions] of (enabled?[[0,false],[1,false],[2,false],[0,true],[1,true],[2,true]]:[[0,false],[1,false],[2,false]])){const r=run(state,month,{...options,variant,allowExceptions,weight:variant===2?0.5:2}),s=score(r);if(!bs||s.some((v,i)=>v<bs[i]-1e-8&&s.slice(0,i).every((x,j)=>Math.abs(x-bs[j])<1e-8))){best=r;bs=s}}return best}
g.CCTVPlan={generate,calendar,add,day,initialCounter,restReason,update,transition,transitionAudit,newTransitionWarnings,exceptionCodes};
})(globalThis);