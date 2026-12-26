// Jugar sin conexión: guarda la página, el motor y los rivales en el aparato (Cache Storage).
// scripts/preparar_offline.py llena VERSION y ARCHIVOS al publicar. Sin eso, la página no lo activa.
//  - Con internet, todo sigue igual que siempre: la página se pide al servidor y se ve la última publicación.
//  - Sin internet (o si tarda demasiado) se usa lo guardado, que siempre es de una misma publicación.
//  - Cada archivo se guarda por su huella (sha256): en una publicación nueva se bajan solo los que cambiaron.
const VERSION = "__VERSION__";
const ARCHIVOS = {}; /*ARCHIVOS*/     // ruta -> huella: se guardan todos
const EJERCICIOS = {}; /*EJERCICIOS*/  // ruta -> huella: pesan más, se guarda cada tema cuando se abre
const CAJA = "mkchess-sin-conexion", ESPERA = 4000;
const RAIZ = new URL("./", self.location.href).href;
const huellaDe = (ruta) => (Object.hasOwn(ARCHIVOS, ruta) ? ARCHIVOS[ruta] : Object.hasOwn(EJERCICIOS, ruta) ? EJERCICIOS[ruta] : null);
const llave = (ruta) => RAIZ + ruta + "?sha256=" + huellaDe(ruta);

// guarda una respuesta solo si es exactamente el archivo de esta publicación
async function guardar(caja, ruta, r) {
  if (!r.ok) return false;
  const datos = await r.arrayBuffer();
  const h = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", datos)), (x) => x.toString(16).padStart(2, "0")).join("");
  if (h !== huellaDe(ruta)) return false;
  await caja.put(llave(ruta), new Response(datos, { headers: { "Content-Type": r.headers.get("Content-Type") || "application/octet-stream" } }));
  return true;
}
async function bajar(caja, ruta) {
  // el segundo intento saltea las copias viejas que puedan quedar en el camino justo después de publicar
  if (await guardar(caja, ruta, await fetch(RAIZ + ruta + "?v=" + VERSION))) return;
  if (await guardar(caja, ruta, await fetch(RAIZ + ruta + "?v=" + VERSION + "&otra=" + Date.now(), { cache: "reload" }))) return;
  throw new Error("no se pudo guardar " + ruta);
}
async function faltantes(caja) {
  const hay = new Set((await caja.keys()).map((q) => q.url));
  return Object.keys(ARCHIVOS).filter((ruta) => !hay.has(llave(ruta)));
}
async function completar() {
  const caja = await caches.open(CAJA), cola = await faltantes(caja);
  await Promise.all([1, 2, 3, 4].map(async () => { while (cola.length) await bajar(caja, cola.shift()); }));
}

self.addEventListener("install", (e) => e.waitUntil(completar().then(() => self.skipWaiting())));
self.addEventListener("activate", (e) => e.waitUntil((async () => {
  const caja = await caches.open(CAJA);
  const sirven = new Set([...Object.keys(ARCHIVOS), ...Object.keys(EJERCICIOS)].map(llave));
  for (const q of await caja.keys()) if (!sirven.has(q.url)) await caja.delete(q);
  await self.clients.claim();
})()));

// la página pregunta si está todo guardado; si falta algo (el celular puede borrar cosas), se vuelve a bajar
let completando = null;
self.addEventListener("message", (e) => {
  if (e.data !== "estado" || !e.ports[0]) return;
  e.waitUntil((async () => {
    try { await (completando = completando || completar().finally(() => { completando = null; })); } catch (err) {}
    const faltan = (await faltantes(await caches.open(CAJA))).length;
    e.ports[0].postMessage({ lista: faltan === 0, faltan });
  })());
});

const guardado = async (ruta) => (await caches.open(CAJA)).match(llave(ruta));
async function delServidor(e, ruta) {
  const r = await fetch(e.request);
  if (r.ok && Object.hasOwn(EJERCICIOS, ruta)) {
    const copia = r.clone();
    e.waitUntil(caches.open(CAJA).then((c) => guardar(c, ruta, copia)).catch(() => {}));
  }
  return r;
}
async function primeroGuardado(e, ruta) { return (await guardado(ruta)) || delServidor(e, ruta); }
async function primeroServidor(e, ruta, espera) {
  const red = delServidor(e, ruta);
  red.catch(() => {});
  let reloj;
  const tarde = new Promise((ok) => { if (espera) reloj = setTimeout(ok, espera); });
  try {
    const r = await Promise.race([red, tarde]);
    if (r && r.status < 500) return r;
  } catch (err) {} finally { clearTimeout(reloj); }
  return (await guardado(ruta)) || red;
}

self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET" || !e.request.url.startsWith(RAIZ)) return;  // chess.com, Lichess, etc. no se tocan
  const u = new URL(e.request.url);
  const ruta = decodeURIComponent(u.href.slice(RAIZ.length).split(/[?#]/)[0]) || "index.html";
  if (!huellaDe(ruta)) return;
  const v = u.searchParams.get("v");
  if (e.request.mode === "navigate") e.respondWith(primeroServidor(e, ruta, ESPERA));
  else if (v === VERSION) e.respondWith(primeroGuardado(e, ruta));
  else if (v) e.respondWith(primeroServidor(e, ruta, 0));               // una página de otra publicación
  else if (ruta.endsWith(".json")) e.respondWith(primeroServidor(e, ruta, ESPERA));  // ELO y otros datos que cambian
  else e.respondWith(primeroGuardado(e, ruta));                         // piezas y archivos fijos de los rivales
});
