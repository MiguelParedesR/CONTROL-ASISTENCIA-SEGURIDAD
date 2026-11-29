"use strict";
(function(g){
const URL_BASE="https://erscikvdyhxolnkygoga.supabase.co",API="sb_publishable_foeeXhPqkX15Wrzz99dLuQ_7CX4bFf3";let clave="",canal="",socket=null,heartbeat=null,reconnect=null,stop=false,ref=0;
const getKey=()=>location.hash.slice(1).replace(/^libro=/,"").trim();
async function rpc(name,body){if(!/^[0-9a-f]{64}$/.test(clave))throw Error("Abre el enlace privado de trabajo.");const response=await fetch(URL_BASE+"/rest/v1/rpc/"+name,{method:"POST",headers:{apikey:API,"Content-Type":"application/json"},body:JSON.stringify({p_clave:clave,...body}),cache:"no-store",credentials:"omit",referrerPolicy:"no-referrer",signal:AbortSignal.timeout(20000)});let d=null;try{d=await response.json()}catch{}if(!response.ok){const e=Error(d?.message||"Error HTTP "+response.status);e.code=d?.code;throw e}return d}
async function read(){const d=await rpc("leer_libro_cctv",{});if(!d||!Number.isSafeInteger(d.revision)||d.revision<0||typeof d.canal!=="string")throw Error("Respuesta del servidor inválida.");canal=d.canal;return d}
async function connect(){clave=getKey();return read()}
async function upload(state,revision){const n=await rpc("guardar_libro_cctv",{p_estado:state,p_revision:revision});if(!Number.isSafeInteger(n)||n!==revision+1)throw Error("Respuesta de guardado inválida.");return n}
function subscribe(onChange,onStatus){
 stop=false;const clean=()=>{clearInterval(heartbeat);clearTimeout(reconnect)};
 function join(){if(stop||!canal)return;clean();try{socket=new WebSocket(URL_BASE.replace("https:","wss:")+"/realtime/v1/websocket?apikey="+encodeURIComponent(API)+"&vsn=1.0.0");const topic="realtime:"+canal;socket.onopen=()=>{socket.send(JSON.stringify({topic,event:"phx_join",payload:{config:{broadcast:{ack:false,self:false},presence:{enabled:false},postgres_changes:[],private:false}},ref:String(++ref)}));heartbeat=setInterval(()=>{if(socket?.readyState===1)socket.send(JSON.stringify({topic:"phoenix",event:"heartbeat",payload:{},ref:String(++ref)}))},20000)};socket.onmessage=e=>{let m;try{m=JSON.parse(e.data)}catch{return}if(m.topic===topic&&m.event==="phx_reply"&&m.payload?.status==="ok"){onStatus(true);onChange()}if(m.topic===topic&&m.event==="broadcast"&&m.payload?.event==="revision")onChange()};socket.onclose=()=>{clean();onStatus(false);if(!stop)reconnect=setTimeout(join,4000)};socket.onerror=()=>socket?.close()}catch{onStatus(false);reconnect=setTimeout(join,5000)}}join();return()=>{stop=true;clean();socket?.close();socket=null}
}
g.CCTVNube={connect,read,upload,subscribe,hasKey:()=>/^[0-9a-f]{64}$/.test(getKey())};
})(globalThis);