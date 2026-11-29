"use strict";
importScripts("./engine.js?v=15.0","./planificador.js?v=15.0");
self.onmessage=e=>{try{const {state,month,options}=e.data;self.postMessage({result:CCTVPlan.generate(state,month,options)})}catch(err){self.postMessage({error:err.message||"Error de planificación"})}};
