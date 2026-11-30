"use strict";
importScripts("./engine.js?v=19.1","./planificador.js?v=19.1","./planificador-mip.js?v=19.1","./vendor/highs-1.16.js?v=19.1");
let solver;
async function loadSolver(){
 if(solver)return solver;
 const url="https://raw.githubusercontent.com/lovasoa/highs-js/f368887af8e2ed2572601002d89b8a188525ce9a/highs.wasm";
 const response=await fetch(url,{credentials:"omit",referrerPolicy:"no-referrer",signal:AbortSignal.timeout(25000)});
 if(!response.ok)throw Error("No se pudo cargar el solucionador HiGHS.");
 const bytes=new Uint8Array(await response.arrayBuffer()),prefix=new TextEncoder().encode("blob "+bytes.length+"\0"),payload=new Uint8Array(prefix.length+bytes.length);payload.set(prefix);payload.set(bytes,prefix.length);
 const hash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-1",payload))).map(x=>x.toString(16).padStart(2,"0")).join("");
 if(hash!=="07cf759faf0d59a098f84f954ab8e48152ec13db")throw Error("El binario del solucionador no pasó la verificación de integridad.");
 if(bytes.length<8||bytes[0]!==0||bytes[1]!==97||bytes[2]!==115||bytes[3]!==109)throw Error("El recurso descargado no es WebAssembly.");
 const compiled=await WebAssembly.compile(bytes);
 // The shipped Emscripten loader ignores wasmBinary; supply the instance directly.
 const instanceLoader=(imports,receive)=>{const instance=new WebAssembly.Instance(compiled,imports);receive(instance);return instance.exports};
 const runtime=await Module({instantiateWasm:instanceLoader,print:()=>{},printErr:()=>{}});
 const probe=runtime.solve("Maximize\n obj: x\nSubject To\n c: x <= 1\nBinary\n x\nEnd",{output_flag:false,time_limit:2});
 if(probe.Status!=="Optimal"||Math.abs(probe.Columns?.x?.Primal-1)>1e-6||!Number.isFinite(probe.Columns?.x?.Primal))throw Error("El solucionador no superó su prueba de inicialización.");
 solver=runtime;return solver
}
self.onmessage=async e=>{try{const {state,month,options}=e.data;const result=options?.onlyRests?CCTVPlan.generate(state,month,options):CCTVExact.solve(state,month,await loadSolver());self.postMessage({result})}catch(err){self.postMessage({error:err.message||"Error del solucionador"})}};
