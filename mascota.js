"use strict";
(function(){
const stage=document.getElementById("mascotStage"),input=document.getElementById("pin");if(!stage||!input)return;
let closed=false,mode="idle",paused=false,until=0,px=0,py=0;stage.dataset.renderer="css";
const reduce=matchMedia("(prefers-reduced-motion: reduce)").matches;
function privacy(v){closed=!!v;stage.classList.toggle("privacy",closed);stage.dataset.privacy=closed?"covered":"open"}
function focus(){privacy(document.activeElement===input&&input.type==="password")}
input.addEventListener("focus",focus);input.addEventListener("blur",focus);input.addEventListener("input",focus);
document.addEventListener("pointermove",e=>{if(paused)return;const r=stage.getBoundingClientRect();px=Math.max(-1,Math.min(1,(e.clientX-r.left-r.width/2)/(r.width/2)));py=Math.max(-1,Math.min(1,(e.clientY-r.top-r.height/2)/(r.height/2)));stage.style.setProperty("--look-x",(px*5)+"px");stage.style.setProperty("--look-y",(py*4)+"px")},{passive:true});
window.CCTVMascota={privacy,react(s){mode=s;stage.dataset.reaction=s;until=performance.now()+950;setTimeout(()=>{if(stage.dataset.reaction===s)stage.dataset.reaction="idle"},950)},pause(){paused=true}};
const T=window.THREE;if(!T)return;
try{
const renderer=new T.WebGLRenderer({antialias:true,alpha:true,powerPreference:"low-power"});renderer.setPixelRatio(Math.min(devicePixelRatio,1.6));renderer.outputColorSpace=T.SRGBColorSpace;renderer.shadowMap.enabled=true;renderer.shadowMap.type=T.PCFSoftShadowMap;
const scene=new T.Scene(),camera=new T.PerspectiveCamera(35,1,.1,100);camera.position.set(0,2.1,7.45);camera.lookAt(0,1.65,0);
scene.add(new T.HemisphereLight(0xfff5e9,0x738f97,2.0));const key=new T.DirectionalLight(0xfff3da,3.0);key.position.set(-4,7,6);scene.add(key);const rim=new T.DirectionalLight(0xa7d7de,1.8);rim.position.set(4,3,-4);scene.add(rim);
const navy=new T.MeshStandardMaterial({color:0x263942,roughness:.65}),face=new T.MeshStandardMaterial({color:0xaeb8b9,roughness:.82}),inner=new T.MeshStandardMaterial({color:0x65757b,roughness:.85}),white=new T.MeshStandardMaterial({color:0xfffcf6,roughness:.3}),iris=new T.MeshStandardMaterial({color:0x8c6338,roughness:.35}),black=new T.MeshStandardMaterial({color:0x111c2b,roughness:.4}),shine=new T.MeshStandardMaterial({color:0xffffff,emissive:0xffffff,emissiveIntensity:.35}),mint=new T.MeshStandardMaterial({color:0xbaa46a,roughness:.55});
const root=new T.Group();scene.add(root);const head=new T.Group();head.position.set(0,2.05,0);root.add(head);
const sphere=new T.SphereGeometry(1,40,28);
function ell(parent,mat,x,y,z,sx,sy,sz){const m=new T.Mesh(sphere,mat);m.position.set(x,y,z);m.scale.set(sx,sy,sz);parent.add(m);return m}
const uniform=new T.MeshStandardMaterial({color:0x172b37,roughness:.73}),fur=new T.MeshStandardMaterial({color:0x62737a,roughness:.8}),dark=new T.MeshStandardMaterial({color:0x101e26,roughness:.6});
ell(root,uniform,0,.73,0,.86,.82,.54);ell(root,uniform,-.73,1.02,0,.35,.44,.38);ell(root,uniform,.73,1.02,0,.35,.44,.38);
ell(root,dark,0,.23,.13,.69,.18,.44);ell(root,mint,0,.25,.54,.13,.075,.04);
function box(parent,mat,x,y,z,sx,sy,sz,rz=0){const m=new T.Mesh(new T.BoxGeometry(sx,sy,sz),mat);m.position.set(x,y,z);m.rotation.z=rz;parent.add(m);return m}
box(root,fur,-.20,1.28,.42,.28,.18,.10,-.55);box(root,fur,.20,1.28,.42,.28,.18,.10,.55);
box(root,mint,-.39,.99,.50,.16,.12,.04);box(root,fur,.36,.98,.50,.20,.04,.04);
const tail=new T.Group();tail.position.set(.61,.47,-.43);tail.rotation.z=-.64;root.add(tail);ell(tail,fur,.12,.39,0,.22,.55,.20);ell(tail,navy,.13,.77,0,.19,.24,.18);
for(const side of [-1,1]){
 const ear=new T.Mesh(new T.ConeGeometry(.40,.95,4),fur);ear.rotation.y=Math.PI/2;ear.rotation.z=-side*.32;ear.position.set(side*.72,.88,-.04);head.add(ear);
 const ie=new T.Mesh(new T.ConeGeometry(.20,.51,4),inner);ie.rotation.y=Math.PI/2;ie.rotation.z=-side*.32;ie.position.set(side*.74,.91,.21);head.add(ie);
 ell(root,dark,side*.49,.15,.33,.34,.20,.40)
}
ell(head,fur,0,0,0,1.02,.81,.70);ell(head,navy,0,.28,.12,.91,.48,.59);ell(head,face,0,-.29,.48,.76,.46,.41);
for(const side of [-1,1]){ell(head,fur,side*.79,-.24,.14,.30,.28,.34);ell(head,face,side*.43,-.30,.70,.43,.29,.21)}
ell(head,face,0,-.31,.85,.36,.27,.36);
const eyes=[],paws=[];
for(const side of [-1,1]){
 const eye=new T.Group();eye.position.set(side*.38,.02,.76);eye.rotation.z=side*.09;head.add(eye);ell(eye,white,0,0,0,.19,.145,.085);const pupil=new T.Group();eye.add(pupil);ell(pupil,iris,0,0,.062,.10,.115,.048);ell(pupil,black,0,0,.10,.052,.08,.03);ell(pupil,shine,-.025,.042,.125,.018,.025,.013);eyes.push({eye,pupil});
 const paw=new T.Group();root.add(paw);ell(paw,uniform,0,-.12,0,.25,.42,.24);ell(paw,fur,0,.12,.10,.28,.32,.26);for(let j=-1;j<=1;j++)ell(paw,navy,j*.09,.24,.25,.043,.075,.025);paws.push({paw,side});
 box(head,navy,side*.37,.22,.82,.39,.09,.10,side*.17);
}
ell(head,black,0,-.22,1.15,.17,.11,.105);const curve=new T.CatmullRomCurve3([new T.Vector3(-.20,-.41,1.02),new T.Vector3(0,-.46,1.13),new T.Vector3(.20,-.40,1.02)]);head.add(new T.Mesh(new T.TubeGeometry(curve,20,.025,8,false),black));
const shadow=new T.Mesh(new T.CircleGeometry(1.12,48),new T.MeshBasicMaterial({color:0x98aaa7,transparent:true,opacity:.33}));shadow.rotation.x=-Math.PI/2;shadow.position.y=-.085;shadow.scale.set(1.1,.63,1);scene.add(shadow);
function resize(){const r=stage.getBoundingClientRect();if(r.width<1||r.height<1)return;renderer.setSize(r.width,r.height,false);camera.aspect=r.width/r.height;camera.updateProjectionMatrix()}
stage.appendChild(renderer.domElement);resize();const ro=new ResizeObserver(resize);ro.observe(stage);let rendered=false,failed=false;function fallback(){failed=true;stage.dataset.renderer="css";stage.classList.remove("three-ready");renderer.domElement.remove();ro.disconnect();renderer.dispose()}renderer.domElement.addEventListener("webglcontextlost",e=>{e.preventDefault();fallback()});
let cover=0,nextBlink=performance.now()+3000,blinkEnd=0;
function frame(t){if(failed)return;if(paused){ro.disconnect();renderer.dispose();return}requestAnimationFrame(frame);if(t>until&&mode!=="idle")mode="idle";
 const desired=closed?1:0;cover=reduce?desired:cover+(desired-cover)*.13;const motion=reduce?0:1;const blink=t>nextBlink&&t<nextBlink+150;if(t>nextBlink+150)nextBlink=t+2800;
 head.rotation.y+=( (closed?0:px*.13)*motion-head.rotation.y)*.1;head.rotation.x+=( (closed?.035:py*.06)*motion-head.rotation.x)*.1;head.rotation.z=(mode==="error"?Math.sin(t*.024)*.075:0)*motion;
 root.position.y=(mode==="success"?Math.abs(Math.sin(t*.018))*.16:Math.sin(t*.002)*.025)*motion;
 for(const {eye,pupil} of eyes){eye.scale.y=closed||blink?.08:1;pupil.position.x=closed?0:px*.055;pupil.position.y=closed?0:-py*.042}
 for(const {paw,side} of paws){paw.position.set(side*(.85-.47*cover),.79+1.28*cover,.46+.66*cover);paw.rotation.z=side*(-.40+.27*cover)}
 try{renderer.render(scene,camera);if(!rendered){rendered=true;stage.dataset.renderer="threejs";stage.classList.add("three-ready")}}catch(err){fallback()}}
requestAnimationFrame(frame);
}catch(e){stage.dataset.renderer="css";stage.classList.remove("three-ready");stage.querySelector("canvas")?.remove()}
})();
