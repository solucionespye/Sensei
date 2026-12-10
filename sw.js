const CACHE="sensei-v18";
const SHELL=["./","./index.html","./manifest.webmanifest","./icon-192.png","./icon-512.png","./apple-touch-icon.png"];
// Solo se guarda en caché la propia app, las fuentes y las librerías de lectura de archivos.
// Las llamadas a /api y a Supabase (datos del usuario) nunca se cachean.
const EXTERNOS=["fonts.googleapis.com","fonts.gstatic.com","cdn.jsdelivr.net"];
self.addEventListener("install",e=>{e.waitUntil(caches.open(CACHE).then(c=>c.addAll(SHELL)).then(()=>self.skipWaiting()))});
self.addEventListener("activate",e=>{e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x!==CACHE).map(x=>caches.delete(x)))).then(()=>self.clients.claim()))});
self.addEventListener("fetch",e=>{
  const r=e.request;if(r.method!=="GET")return;
  const u=new URL(r.url),mismo=u.origin===location.origin;
  if(mismo&&u.pathname.startsWith("/api/"))return;
  if(!mismo&&!EXTERNOS.includes(u.hostname))return;
  e.respondWith(caches.match(r).then(hit=>{
    const red=fetch(r).then(resp=>{if(resp&&(resp.ok||resp.type==="opaque")){const cp=resp.clone();caches.open(CACHE).then(c=>c.put(r,cp))}return resp}).catch(()=>hit);
    return hit||red;
  }));
});
