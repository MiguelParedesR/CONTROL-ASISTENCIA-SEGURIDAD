import "./engine.js";
import "./planificador.js";
import "./motor-servidor.js";
const origin="https://miguelparedesr.github.io";
const headers={"Access-Control-Allow-Origin":origin,"Access-Control-Allow-Headers":"apikey, authorization, content-type","Access-Control-Allow-Methods":"POST, OPTIONS","Content-Type":"application/json","Cache-Control":"no-store","Vary":"Origin"};
const json=(body,status=200)=>new Response(JSON.stringify(body),{status,headers});
async function rpc(name,body){
 const base=Deno.env.get("SUPABASE_URL"),key=Deno.env.get("SUPABASE_ANON_KEY");
 if(!base||!key)throw new Error("Configuración del servidor incompleta.");
 const r=await fetch(base+"/rest/v1/rpc/"+name,{method:"POST",headers:{apikey:key,Authorization:"Bearer "+key,"Content-Type":"application/json"},body:JSON.stringify(body)});
 const result=await r.json();if(!r.ok){const err=new Error(result?.message||"Error de base de datos");err.code=result?.code;throw err}return result
}
Deno.serve(async req=>{
 if(req.headers.get("origin")&&req.headers.get("origin")!==origin)return json({error:"Origen no autorizado"},403);
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
 if(req.method!=="POST")return json({error:"Método no autorizado"},405);
 try{
  const raw=await req.text();if(raw.length>4096)return json({error:"Solicitud demasiado grande"},413);
  const {clave,mes,revision,regenerar,mode="reset",desde=null}=JSON.parse(raw);
  if(!["complete","reset","restructure"].includes(mode))return json({error:"Modo inválido"},400);
  if(typeof clave!=="string"||!/^[0-9a-f]{64}$/.test(clave)||typeof mes!=="string"||!/^\d{4}-(0[1-9]|1[0-2])$/.test(mes)||!Number.isSafeInteger(revision))return json({error:"Solicitud inválida"},400);
  if(mode==="restructure"&&(typeof desde!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(desde)||!desde.startsWith(mes+"-")||isNaN(Date.parse(desde))||new Date(desde+"T00:00:00Z").toISOString().slice(0,10)!==desde))return json({error:"Fecha de reestructuración inválida"},400);
  // The existing database session capability is validated before any personnel data is returned.
  const ctx=await rpc("motor_contexto_cctv",{p_clave:clave,p_mes:mes+"-01"});
  if(ctx.revision!==revision)return json({status:"REVISION_CONFLICT",error:"El rol cambió. Actualiza el libro antes de generar."},409);
  const result=globalThis.CCTVMotor22.solve(ctx,mode,!!regenerar,regenerar?(Date.now()>>>0):0,desde);
  if(result.status!=="FEASIBLE")return json(result);
  const audit=await rpc("motor_guardar_candidato_cctv",{p_clave:clave,p_mes:mes+"-01",p_revision:revision,p_propuesta:result.changes});
  if(audit.status!=="PASS")return json({plannerVersion:"22.0",month:mes,revision,status:"AUDIT_FAILED",error:"La propuesta no pasó el auditor independiente de Supabase.",audit});
  return json({...result,audit,duplicates:audit.duplicidades_exactas,overlapHours:Number(audit.horas_superpuestas)});
 }catch(err){return json({error:err.code==="42501"?"Sesión vencida o no válida.":err.code==="40001"?"El rol cambió durante la planificación.":"No se pudo completar la planificación en el servidor."},err.code==="42501"?401:err.code==="40001"?409:500)}
});
