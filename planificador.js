"use strict";
(function(g){
const E=g.CCTV;if(!E)return;
const add=(d,n)=>new Date(Date.parse(d+"T00:00:00Z")+n*864e5).toISOString().slice(0,10),day=d=>new Date(d+"T00:00:00Z").getUTCDay(),night=c=>c==="C8"||c==="C12",work=c=>!!E.shifts[c],group=c=>night(c)?2:c==="B8"?1:0;
const sum=a=>a.reduce((s,v)=>s+v,0),round=v=>Math.round(v*100)/100;
const patterns=[["A12","C12"],["A8","B8","C8"]];
function calendar(year){
 const a=year%19,b=Math.floor(year/100),c=year%100,d=Math.floor(b/4),e=b%4,f=Math.floor((b+8)/25),h=(19*a+b-d-Math.floor((b-f+1)/3)+15)%30,i=Math.floor(c/4),k=c%4,l=(32+2*e+2*i-h-k)%7,m=Math.floor((a+11*h+22*l)/451),n=h+l-7*m+114,easter=year+"-"+String(Math.floor(n/31)).padStart(2,"0")+"-"+String(n%31+1).padStart(2,"0");
 const fixed={"01-01":"Año Nuevo","05-01":"Día del Trabajo","06-07":"Batalla de Arica y Día de la Bandera","06-29":"San Pedro y San Pablo","07-23":"Día de la Fuerza Aérea del Perú","07-28":"Fiestas Patrias","07-29":"Fiestas Patrias","08-06":"Batalla de Junín","08-30":"Santa Rosa de Lima","10-08":"Combate de Angamos","11-01":"Todos los Santos","12-08":"Inmaculada Concepción","12-09":"Batalla de Ayacucho","12-25":"Navidad"};
 const out=Object.fromEntries(Object.entries(fixed).map(([d,n])=>[year+"-"+d,n]));out[add(easter,-3)]="Jueves Santo";out[add(easter,-2)]="Viernes Santo";return out
}
function initialCounter(p,first,lookup,index){
 let streak=0,previous="",phase=0,found=false,known=0,lastPhase=null,prevCycle=null;
 for(let i=1;i<=62;i++){const d=add(first,-i),c=lookup(p.id,d)?.code;if(i===1)previous=c||"";if(!c)break;known++;if(c==="D"||c==="VAC"){found=true;break}if(work(c)){streak++;if(lastPhase===null)lastPhase=group(c)}}
 if(!found){if(!known)streak=(index*3)%8;else streak=Math.min(streak,7)}
 if(lastPhase!==null)phase=lastPhase;else{for(let i=known+1;i<=62;i++){const c=lookup(p.id,add(first,-i))?.code;if(work(c)){prevCycle=group(c);break}}phase=prevCycle===null?index%3:(prevCycle+1)%3}
 return {streak:Math.min(streak,7),previous,phase,uncertain:!found,b8:0}
}
function update(counter,code){
 const prev=counter.previous;
 if(code==="D"){if(prev!=="D"&&prev!=="VAC")counter.phase=(counter.phase+1)%3;counter.streak=0;counter.b8=0}
 else if(code==="VAC"){counter.streak=0;counter.b8=0;if(prev!=="VAC")counter.phase=(counter.phase+1)%3}
 else if(work(code)){counter.streak++;if(code==="B8")counter.b8++;if(night(code))counter.phase=2}
 counter.previous=code
}
function restReason(c,d,reg={}){return reg.finSemana!==false&&c.previous==="D"&&day(add(d,-1))===6?"Fin de semana":c.streak>=(reg.jornadas??7)?"Jornadas consecutivas":null}
function run(state,month,{onlyRests=false,regenerate=false,weight=10}={}){
 const cfg=state.planificacion||{},people=state.people,dates=E.monthDates(month),first=dates[0],changes={},issues=[],assumptions=[],he=Object.fromEntries(E.sites.map(s=>[s,0])),gaps=Object.fromEntries(E.sites.map(s=>[s,0]));
 if(people.length!==12)throw Error("El generador está parametrizado para 12 operadores.");
 const original=state.roster||{},base={...original};if(regenerate)for(const [k,v] of Object.entries(base))if(k.split("|")[1]?.startsWith(month+"-")&&(work(v.code)||v.code==="OTRO"))delete base[k];const ref=cfg.referencia||{},vac=cfg.vacaciones||{},on=cfg.onomasticos||{},restr=cfg.restricciones||{},noNight=new Set(restr.sinNoche||[]),fixedDay=restr.diaFijo||{},reg=restr.reglas||{},banSites=restr.localesProhibidos||{},banCodes=restr.turnosProhibidos||{},personal=Object.fromEntries(people.map(p=>[p.id,0])),periodPersonal={...personal},cut=new Set(E.cutDates(month)),paramsCut={...E.defaults,...state.rules?.[month]};
 const lookup=(id,d)=>base[id+"|"+d]||changes[id+"|"+d]||ref[id+"|"+d]||vac[id+"|"+d],counters=people.map((p,i)=>initialCounter(p,first,lookup,i));
 counters.forEach((c,i)=>{if(c.uncertain)assumptions.push(people[i].name+": historial previo incompleto; revisar descanso inicial")});
 const params={...E.defaults,...state.rules?.[month]},holiday=d=>!!(state.holidays?.[d]||calendar(+d.slice(0,4))[d]);
 const personalHours=(code,d)=>sum(E.rule(code,holiday(d),params));for(const p of people)for(const d of cut){if(d.startsWith(month+"-"))continue;const v=original[p.id+"|"+d]||ref[p.id+"|"+d];if(v)periodPersonal[p.id]+=personalHours(v.code,d)}
 const allowed=(p,code,site,d)=>!(banSites[p.id]||[]).includes(site)&&!(banCodes[p.id]||[]).includes(code)&&!(noNight.has(p.id)&&night(code))&&(!fixedDay[p.id]?.dias.includes(day(d))||(fixedDay[p.id].codigo===code&&fixedDay[p.id].local===site));
 const coverageHours=code=>E.shiftFor(code,params)?.hours||0;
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
    if(night(c.previous)&&work(value.code)&&!night(value.code))issues.push(d+" · "+p.name+": transición nocturna existente prohibida.");
    if(f?.dias.includes(day(d))&&work(value.code)&&(value.code!==f.codigo||value.site!==f.local))issues.push(d+" · "+p.name+": turno fijo existente incompatible.");
   }else available.push(i)
  }
  if(onlyRests){for(let i=0;i<people.length;i++)update(counters[i],record[i]?.code||"A8");continue}
  const fullMask=available.reduce((m,i)=>m|(1<<i),0),siteOptions=[];
  function eligible(i,code,site){const p=people[i],c=counters[i],f=fixedDay[p.id];if(!allowed(p,code,site,d))return false;if(night(c.previous)&&!night(code))return false;if(f?.dias.includes(day(d))&&(code!==f.codigo||site!==f.local))return false;
   // Do not schedule night on the eve of a fixed day unless tomorrow is a known non-work day or due rest.
   if(night(code)&&f&&!night(f.codigo)){for(let delta=1;delta<=7;delta++){const nextDate=add(d,delta),next=base[p.id+"|"+nextDate]||vac[p.id+"|"+nextDate];if((next?.code&&!work(next.code))||c.streak+delta>=(reg.jornadas??7)||on[p.id]===nextDate.slice(5))break;if(f.dias.includes(day(nextDate)))return false}}
   return true
  }
  function preference(i,code,site){const p=people[i],c=counters[i];let want=c.phase===2?2:c.phase===1&&c.streak>=4?1:0;if(noNight.has(p.id)&&want===2)want=c.streak>=4?1:0;let s=group(code)===want?0:10;if(c.previous&&work(c.previous)&&group(c.previous)!==group(code))s+=4;if(code==="B8"&&c.b8>=(reg.maxB8??3))s+=28;if(site!==p.home)s+=5;return s}
  for(let si=0;si<E.sites.length;si++){
   const site=E.sites[si],fixed=locked.filter(i=>record[i].site===site&&work(record[i].code)&&record[i].code!=="REM"),opts=new Map();
   for(const pat of patterns){
    const slots=[...pat];let bad=0;
    for(const i of fixed){const at=slots.indexOf(record[i].code);if(at<0)bad++;else slots.splice(at,1)}
    function rec(j,mask,as,cost,missing){
     if(j===slots.length){const score=cost+missing*(si===3?35:200-si*35)+bad*100;const old=opts.get(mask);if(!old||score<old.score)opts.set(mask,{score,as:[...as],missing,bad,pattern:pat});return}
     const code=slots[j];rec(j+1,mask,as,cost,missing+coverageHours(code));
     for(const i of available){if(mask&(1<<i)||!eligible(i,code,site))continue;
      const hrs=sum(E.rule(code,holiday(d),params));const priority=si===0?4:si===1?2.5:si===2?1.1:0;
      // HE weighted by service site, with accumulated feedback; gaps dominate any preference.
      const imbalance=si>0&&he[E.sites[si-1]]<he[site]?4:0;
      as.push([i,{code,site}]);rec(j+1,mask|(1<<i),as,cost+preference(i,code,site)-hrs*(priority-imbalance+(reg.prioridadPersonas===false?0:people[i].home==="TPP1"?weight:0)+(reg.prioridadPersonas===false?0:people[i].home==="TPP1"?Math.min(6,Math.max(0,(Math.max(...people.filter(p=>p.home==="TPP1").map(p=>personal[p.id]))-personal[people[i].id])/3)):0)),missing);as.pop()
     }
    }
    rec(0,0,[],0,0)
   }
   siteOptions.push(opts)
  }
  let dp=new Map([[0,{score:0,as:[],coverage:[]}]]);
  for(const opts of siteOptions){const next=new Map();for(const [used,v] of dp){let free=fullMask&~used;for(let sub=free;;sub=(sub-1)&free){const o=opts.get(sub);if(o){const mask=used|sub,score=v.score+o.score,old=next.get(mask);if(!old||score<old.score)next.set(mask,{score,as:v.as.concat(o.as),coverage:v.coverage.concat(o)})}if(sub===0)break}}dp=next}
  let best=null;for(const [mask,v] of dp){const leftover=available.filter(i=>!(mask&(1<<i))).length,score=v.score+leftover*130;if(!best||score<best.score)best={...v,score,mask}}
  if(best){best.as.forEach(([i,v])=>record[i]=v);best.coverage.forEach((o,i)=>{if(o.missing||o.bad){gaps[E.sites[i]]+=o.missing;issues.push(d+" · "+E.sites[i]+": "+(o.missing?o.missing+" h de cobertura nominal pendiente":"")+(o.bad?" / turnos existentes incompatibles":""))}})}
  for(const i of available){const p=people[i],k=p.id+"|"+d;if(!record[i]){record[i]={code:"OTRO",site:p.home};issues.push(d+" · "+p.name+": sin asignación compatible; revisar manualmente.")}changes[k]=record[i]}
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
   if(blocked||!patterns.some(p=>p.length===left.length&&p.every(c=>left.some(x=>x.v.code===c)))||!patterns.some(p=>p.length===right.length&&p.every(c=>right.some(x=>x.v.code===c))))continue;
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
 function compatible(p,d,v){if(!allowed(p,v.code,v.site,d))return false;const prev=base[p.id+"|"+add(d,-1)]||changes[p.id+"|"+add(d,-1)]||ref[p.id+"|"+add(d,-1)],next=base[p.id+"|"+add(d,1)]||changes[p.id+"|"+add(d,1)];return !(night(prev?.code)&&!night(v.code))&&!(night(v.code)&&work(next?.code)&&!night(next.code))}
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
 const rankings=people.map(p=>({id:p.id,name:p.name,home:p.home,h:round(personal[p.id]),cut:round(periodPersonal[p.id])})).sort((a,b)=>b.h-a.h);
 return {rankings,regenerate,changes,issues,assumptions,he:Object.fromEntries(Object.entries(he).map(([k,v])=>[k,round(v)])),gaps,onlyRests}
}
function generate(state,month,options={}){return run(state,month,options)}
g.CCTVPlan={generate,calendar,add,day,initialCounter,restReason,update};
})(globalThis);