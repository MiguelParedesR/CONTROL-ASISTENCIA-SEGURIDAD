"use strict";
(function(g){
const URL_BASE="https://erscikvdyhxolnkygoga.supabase.co";const CLAVE_PUBLICA="sb_publishable_foeeXhPqkX15Wrzz99dLuQ_7CX4bFf3";let key="",token="",revision=null,servidor=null,sessionEmail="",baseAceptada=false;
async function request(path,{method="POST",body,auth=true}={}){
 if(!key)throw Error("Falta la clave pública del proyecto.");
 if(auth&&!token)throw Error("Inicia sesión primero.");
 const headers={apikey:key,"Content-Type":"application/json"};if(auth)headers.Authorization="Bearer "+token;
 const r=await fetch(URL_BASE+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body),cache:"no-store",credentials:"omit"});
 let d;try{d=await r.json()}catch{d=null}if(!r.ok)throw Error(d?.message||d?.msg||d?.error_description||("Error HTTP "+r.status));return d;
}
async function connect(publicKey,email,password){publicKey=CLAVE_PUBLICA;if(!/^sb_publishable_[A-Za-z0-9_-]+$/.test(publicKey))throw Error("Usa exclusivamente una clave sb_publishable_ del nuevo proyecto.");disconnect();key=publicKey;const s=await request("/auth/v1/token?grant_type=password",{body:{email,password},auth:false});if(!s?.access_token)throw Error("No se recibió sesión.");token=s.access_token;sessionEmail=email;try{const x=await check();baseAceptada=!x.hasData;return x}catch(e){disconnect();throw e}}
async function check(){const d=await request("/rest/v1/rpc/leer_estado_cctv",{body:{}});if(!d||!Number.isSafeInteger(d.revision)||d.revision<0)throw Error("Respuesta de sincronización inválida.");revision=d.revision;servidor=d.estado;return {revision,hasData:servidor!==null}}
async function upload(state){if(revision===null||!baseAceptada)throw Error("Recupera y confirma la copia del servidor antes de enviar cambios.");const n=await request("/rest/v1/rpc/guardar_estado_cctv",{body:{p_estado:state,p_revision:revision}});if(!Number.isSafeInteger(n))throw Error("Respuesta inválida al guardar.");revision=n;servidor=structuredClone(state);return n}
async function download(){baseAceptada=false;await check();if(servidor===null){baseAceptada=true;return null}return structuredClone(servidor)}
function acceptDownloaded(){if(!token||revision===null||servidor===null)throw Error("No hay copia del servidor pendiente.");baseAceptada=true}
function disconnect(){key="";token="";revision=null;servidor=null;sessionEmail="";baseAceptada=false}
g.CCTVNube={connect,upload,download,acceptDownloaded,disconnect,status:()=>({connected:!!token,revision,email:sessionEmail,canUpload:baseAceptada})};
})(globalThis);