// Prueba jugar sin internet en un navegador de verdad: abre la página una vez, apaga el servidor y juega.
// Arma una publicación igual a la real (scripts/preparar_offline.py) en una carpeta temporal.
// Necesita site/mkchess.wasm (make wasm). Usa playwright o playwright-core con Chrome.
const http = require("http"), fs = require("fs"), os = require("os"), path = require("path"), { execFileSync } = require("child_process");
let pw, opc = {};
try { pw = require("playwright"); } catch (e) { pw = require("playwright-core"); opc = { channel: "chrome" }; }
const REPO = path.join(__dirname, ".."), TMP = fs.mkdtempSync(path.join(os.tmpdir(), "mkchess-"));
const TIPO = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".wasm": "application/wasm", ".json": "application/json", ".png": "image/png", ".webmanifest": "application/manifest+json" };
function publicar(version, cambiar) {
  const d = path.join(TMP, version); fs.cpSync(path.join(REPO, "site"), d, { recursive: true });
  for (const f of ["weights.txt", "red.nnue", "data/elo.json", "data/elo_externo.json", "data/niveles.json"]) fs.copyFileSync(path.join(REPO, f), path.join(d, path.basename(f)));
  if (cambiar) cambiar(d);
  for (const f of fs.readdirSync(d).filter((x) => x.endsWith(".html"))) { const r = path.join(d, f); fs.writeFileSync(r, fs.readFileSync(r, "utf8").replaceAll("__VERSION__", version)); }
  console.log(execFileSync("python3", [path.join(__dirname, "preparar_offline.py"), d, version], { encoding: "utf8" }).trim());
  return d;
}
let sitio, colgado = false, pedidos = [], servidor, puerto = 0;
const prender = () => new Promise((ok) => {
  servidor = http.createServer((q, r) => {
    if (colgado) return;  // conexión que no contesta nunca
    const f = path.join(sitio, decodeURIComponent(q.url.split("?")[0]).replace(/\/$/, "/index.html")); pedidos.push(path.relative(sitio, f));
    if (!f.startsWith(sitio) || !fs.existsSync(f)) { r.writeHead(404); return r.end(); }
    r.writeHead(200, { "Content-Type": TIPO[path.extname(f)] || "application/octet-stream" }); fs.createReadStream(f).pipe(r);
  }).listen(puerto, () => { puerto = servidor.address().port; ok(); });
});
const apagar = () => new Promise((ok) => { servidor.close(ok); servidor.closeAllConnections(); });
function verificar(si, que) { if (!si) throw new Error(que); console.log("  ✓", que); }

(async () => {
  let nav;
  try {
    sitio = publicar("aaaaaaaaaa"); await prender();
    const url = (r = "") => `http://localhost:${puerto}/${r}`;
    nav = await pw.chromium.launch(opc);
    const ctx = await nav.newContext({ viewport: { width: 390, height: 844 } }), p = await ctx.newPage(), errores = [];
    p.on("pageerror", (e) => errores.push(e.message));
    const lista = () => p.waitForFunction(() => /^✓ Lista/.test(document.getElementById("offInfo").textContent), null, { timeout: 60000 });
    const tablero = () => p.waitForFunction(() => typeof fen !== "undefined" && fen && legales.length, null, { timeout: 30000 });
    // waitForFunction no espera promesas: para preguntas async se consulta de a poco
    const hasta = async (f) => { for (let i = 0; i < 300; i++) { if (await p.evaluate(f)) return; await p.waitForTimeout(100); } throw new Error("no llegó a tiempo: " + f); };
    const cortar = async () => { await apagar(); await ctx.setOffline(true); };
    const volver = async () => { await prender(); await ctx.setOffline(false); };

    await p.goto(url()); await lista(); verificar(true, "la página se guarda entera en la primera visita");
    await p.goto(url("ejercicios.html?tema=fork")); await p.waitForFunction(() => E && E.fen);
    await hasta(async () => (await (await caches.open("mkchess-sin-conexion")).keys()).some((q) => q.url.includes("ejercicios/fork.json")));

    await cortar();
    await p.goto(url()); await tablero();
    verificar(await p.evaluate(() => VERSION === "aaaaaaaaaa" && !document.getElementById("sinInternet").hidden), "abre sin internet y lo avisa");
    await p.evaluate(() => { document.querySelectorAll("dialog[open]").forEach((d) => d.close()); empezarPartida(INICIAL, "w", 300); });
    await p.waitForFunction(() => legales.includes("e2e4") && !moviendo && !historial.length); await p.evaluate(() => { mover("e2e4"); });
    await p.waitForFunction(() => historial.length === 2 && !pensando, null, { timeout: 30000 }); verificar(true, "MK Chess contesta la jugada sin internet");
    const otros = await p.evaluate(async () => {
      const r = {};
      for (const [n, b] of Object.entries({ SF, SF10, FZ })) r[n] = (await b.pensar(INICIAL, ["e2e4"], 200, n === "FZ" ? 20000 : [])).jugada;
      r.JSCE = await new Promise((ok, mal) => { const w = new Worker(rutaSitio("bots/jsce/worker.js")); w.onerror = () => mal(new Error("JS Chess Engine no cargó")); w.onmessage = (e) => ok(e.data.jugada); w.postMessage({ id: 1, fen: "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1", nivel: 1 }); });
      return r;
    });
    verificar(Object.values(otros).every((j) => /^[a-h][1-8][a-h][1-8]/.test(j)), "los otros rivales juegan sin internet: " + JSON.stringify(otros));
    verificar(await p.evaluate(() => [...document.querySelectorAll("#tablero img")].every((i) => i.complete && i.naturalWidth)), "se ven las piezas");
    verificar(await p.evaluate(async () => {
      const w = new Worker("foto_worker.js?v=" + VERSION), cargo = await new Promise((ok) => { w.onerror = () => ok(false); setTimeout(() => ok(true), 500); });
      return cargo && (await (await fetch("modelo_piezas.json?v=")).text()).length > 1e5;
    }), "está guardado lo que reconoce fotos");
    await p.goto(url("ejercicios.html?tema=fork")); await p.waitForFunction(() => E && E.fen); verificar(true, "abre un tema de ejercicios ya visto");
    await p.goto(url("ejercicios.html?tema=pin")); await p.waitForFunction(() => /no está guardado/.test(document.getElementById("estado").textContent)); verificar(true, "avisa si un tema no está guardado");
    for (const r of ["revisar.html", "informe.html", "laboratorio.html", "ayudar.html"]) { await p.goto(url(r)); await p.waitForSelector("#sinInternet:not([hidden])"); }
    verificar(true, "abren las demás páginas");
    verificar(!errores.length, "sin errores en la página " + errores.join(" | "));

    // publicación nueva: con internet se ve enseguida y se baja solo lo que cambió
    sitio = publicar("bbbbbbbbbb", (d) => fs.appendFileSync(path.join(d, "app.js"), "\nself.NUEVO = 1;\n"));
    pedidos = []; await volver();
    await p.goto(url()); await tablero();
    verificar(await p.evaluate(() => VERSION === "bbbbbbbbbb" && self.NUEVO === 1), "con internet se ve la publicación nueva en la primera visita");
    await hasta(async () => {
      const t = await (await caches.open("mkchess-sin-conexion")).keys(), r = await navigator.serviceWorker.getRegistration();
      return !r.installing && !r.waiting && r.active && r.active.state === "activated" && t.filter((q) => q.url.includes("/app.js?")).length === 1 && (await (await (await caches.open("mkchess-sin-conexion")).match(t.find((q) => q.url.includes("/app.js?")))).text()).includes("NUEVO");
    });
    verificar(pedidos.filter((x) => x.endsWith(".wasm")).length <= 1, "no vuelve a bajar los rivales");
    await cortar(); await p.goto(url()); await tablero();
    const queda = await p.evaluate(() => ({ version: VERSION, nuevo: self.NUEVO }));
    verificar(queda.version === "bbbbbbbbbb" && queda.nuevo === 1, "sin internet queda la publicación nueva " + JSON.stringify(queda));

    // internet que no contesta: abre igual con lo guardado
    colgado = true; await volver();
    const t0 = Date.now(); await p.goto(url(), { waitUntil: "commit" }); await tablero();
    verificar(Date.now() - t0 < 15000, `con una conexión que no contesta abre en ${((Date.now() - t0) / 1000).toFixed(1)} s`);
    console.log("OK: sin conexión");
  } catch (e) { console.error("FALLA", e.message); process.exitCode = 1; }
  finally { if (nav) await nav.close(); if (servidor) { servidor.closeAllConnections(); servidor.close(); } fs.rmSync(TMP, { recursive: true, force: true }); }
})();
