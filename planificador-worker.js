"use strict";
importScripts("./engine.js?v=17.0-rc1","./planificador.js?v=17.0-rc1");
self.onmessage=e=>{try{const {state,month,options}=e.data;self.postMessage({result:CCTVPlan.generate(state,month,options)})}catch(err){self.postMessage({error:err.message||"Error de planificación"})}};
