"use strict";
(function(g){
const URL_BASE="https://erscikvdyhxolnkygoga.supabase.co",API="sb_publishable_foeeXhPqkX15Wrzz99dLuQ_7CX4bFf3";let clave="",canal="",socket=null,heartbeat=null,reconnect=null,stop=false,ref=0;

async function rpc(name,body,requiresSession=true){if(requiresSession&&!/^[0-9a-f]{64}$/.test(clave))throw Error("Inicia sesión con el PIN.");const response=await fetch(URL_BASE+"/rest/v1/rpc/"+name,{method:"POST",headers:{apikey:API,"Content-Type":"application/json"},body:JSON.stringify(requiresSession?{p_clave:clave,...body}:body),cache:"no-store",credentials:"omit",referrerPolicy:"no-referrer",signal:AbortSignal.timeout(20000)});let d=null;try{d=await response.json()}catch{}if(!response.ok){const e=Error(d?.message||"Error HTTP "+response.status);e.code=d?.code;throw e}return d}
async function read(){const d=await rpc("leer_libro_cctv",{});if(!d||!Number.isSafeInteger(d.revision)||d.revision<0||typeof d.canal!=="string")throw Error("Respuesta del servidor inválida.");canal=d.canal;return d}
const SESSION_KEY="cctv:erscikvdyhxolnkygoga:sesion:v11";function saved(){try{return localStorage.getItem(SESSION_KEY)||""}catch{return ""}}function remember(){try{localStorage.setItem(SESSION_KEY,clave);if(localStorage.getItem(SESSION_KEY)!==clave)throw Error("No persistió el token")}catch{throw Error("El navegador no permite conservar la sesión. Habilita almacenamiento del sitio.")}}function forget(){try{localStorage.removeItem(SESSION_KEY)}catch{}clave=""}async function resume(){clave=saved();if(!/^[0-9a-f]{64}$/.test(clave)){forget();return null}try{return await read()}catch(e){if(e.code==="42501"||e.code==="PGRST301"){forget();return null}throw e}}
async function connect(pin){const d=await rpc("iniciar_sesion_cctv",{p_pin:pin},false);if(!d?.ok||! /^[0-9a-f]{64}$/.test(d.token||""))throw Error(d?.mensaje||"No se pudo iniciar sesión.");clave=d.token;try{const result=await read();remember();return result}catch(e){try{await rpc("cerrar_sesion_cctv",{})}catch{}forget();throw e}}
async function logout(){if(clave)await rpc("cerrar_sesion_cctv",{});forget()}
async function upload(state,revision){const n=await rpc("guardar_libro_cctv",{p_estado:state,p_revision:revision});if(!Number.isSafeInteger(n)||n!==revision+1)throw Error("Respuesta de guardado inválida.");return n}
function subscribe(onChange,onStatus){
 stop=false;const clean=()=>{clearInterval(heartbeat);clearTimeout(reconnect)};
 function join(){if(stop||!canal)return;clean();try{socket=new WebSocket(URL_BASE.replace("https:","wss:")+"/realtime/v1/websocket?apikey="+encodeURIComponent(API)+"&vsn=1.0.0");const topic="realtime:"+canal;socket.onopen=()=>{socket.send(JSON.stringify({topic,event:"phx_join",payload:{config:{broadcast:{ack:false,self:false},presence:{enabled:false},postgres_changes:[],private:false}},ref:String(++ref)}));heartbeat=setInterval(()=>{if(socket?.readyState===1)socket.send(JSON.stringify({topic:"phoenix",event:"heartbeat",payload:{},ref:String(++ref)}))},20000)};socket.onmessage=e=>{let m;try{m=JSON.parse(e.data)}catch{return}if(m.topic===topic&&m.event==="phx_reply"&&m.payload?.status==="ok"){onStatus(true);onChange()}if(m.topic===topic&&m.event==="broadcast"&&m.payload?.event==="revision")onChange()};socket.onclose=()=>{clean();onStatus(false);if(!stop)reconnect=setTimeout(join,4000)};socket.onerror=()=>socket?.close()}catch{onStatus(false);reconnect=setTimeout(join,5000)}}join();return()=>{stop=true;clean();socket?.close();socket=null}
}

async function planificar(month,revision,regenerar=false,mode="reset",desde=null){
 if(!/^[0-9a-f]{64}$/.test(clave))throw Error("Inicia sesión con el PIN.");
 if(!Number.isSafeInteger(revision))throw Error("No hay una revisión del libro válida.");
 const res=await fetch(URL_BASE+"/functions/v1/motor-cctv-v22",{method:"POST",headers:{apikey:API,"Content-Type":"application/json"},body:JSON.stringify({clave,mes:month,revision,regenerar,mode,desde}),cache:"no-store",credentials:"omit",referrerPolicy:"no-referrer",signal:AbortSignal.timeout(45000)});
 let data=null;try{data=await res.json()}catch{}
 if(!res.ok)throw Error(data?.error||"Error del motor en Supabase ("+res.status+").");
 if(!data||data.plannerVersion!=="22.0"||data.month!==month||data.revision!==revision)throw Error("Respuesta de planificación incompatible.");
 if(data.status==="INFEASIBLE_CAPACITY"){
  const details=(data.proof||[]).map(x=>x.fecha+" · "+x.nocturnos_posibles+" nocturnos disponibles de "+x.minimo_nocturnos+" necesarios ("+x.disponibles+" colaboradores)").join(" | ");
  throw Error("Rol incompatible con las restricciones vigentes. "+details+". No se modificó el rol; no se introducirán duplicidades ni se alterarán descansos.");
 }
 if(data.status==="HISTORY_INCOMPLETE")throw Error("El servidor requiere antecedentes verificables del mes anterior para continuar.");
 if(data.status==="SEARCH_LIMIT")throw Error("El servidor agotó la búsqueda sin una propuesta válida. Esto no demuestra que el rol sea imposible; conserva los datos y revisa descansos y restricciones.");
 if(data.status==="AUDIT_FAILED")throw Error("El auditor rechazó la propuesta: "+(data.audit?.errors||[]).slice(0,6).join(" | ")+". No se cambió el rol.");
 if(data.status!=="FEASIBLE"||data.audit?.status!=="PASS")throw Error(data.error||data.reason||"No se encontró un rol compatible con los esquemas y restricciones. No se modificó el rol.");
 return data;
}

async function historial(desde,hasta){return rpc("historial_lectura_cctv",{p_desde:desde,p_hasta:hasta})}
async function contexto(mes){return rpc("motor_contexto_cctv",{p_mes:mes+"-01"})}
async function festividades(year){return rpc("festividades_ref_cctv",{p_anio:year})}
g.CCTVNube={connect,resume,read,upload,subscribe,logout,planificar,historial,contexto,festividades};
})(globalThis);