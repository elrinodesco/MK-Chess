// Prueba el modo análisis en un navegador de verdad:
//  - la mejor jugada y las flechas son siempre las de la posición que se ve (también al volver atrás)
//  - con jugadas muy rápidas o repetidas, el tablero, la lista de jugadas y el motor no se desacomodan
// Necesita site/ con mkchess.wasm, weights.txt y red.nnue. Usa playwright o playwright-core con Chrome.
const http = require("http"), fs = require("fs"), path = require("path");
let pw, opc = {};
try { pw = require("playwright"); } catch (e) { pw = require("playwright-core"); opc = { channel: "chrome" }; }
const SITIO = path.join(__dirname, "..", "site");
const TIPO = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".wasm": "application/wasm", ".json": "application/json" };
const servidor = http.createServer((q, r) => {
  const f = path.join(SITIO, decodeURIComponent(q.url.split("?")[0]).replace(/\/$/, "/index.html"));
  if (!f.startsWith(SITIO) || !fs.existsSync(f)) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { "Content-Type": TIPO[path.extname(f)] || "application/octet-stream" }); fs.createReadStream(f).pipe(r);
});
const FOTO = "8/8/8/8/8/4n1kp/8/7K b - - 0 1";
function igual(a, b, que) { if (a !== b) throw new Error(`${que}: se esperaba "${b}" y dio "${a}"`); }

servidor.listen(0, async () => {
  const nav = await pw.chromium.launch(opc);
  try {
    const p = await nav.newPage({ viewport: { width: 1200, height: 900 } }), errores = [];
    p.on("pageerror", (e) => errores.push(e.message));
    await p.goto(`http://localhost:${servidor.address().port}/index.html`);
    await p.waitForFunction(() => typeof fen !== "undefined" && fen && legales.length);
    await p.evaluate(() => { document.querySelectorAll("dialog[open]").forEach((d) => d.close()); $("tAnalisis").value = 1; });
    const listo = () => p.waitForFunction(() => !pensando && !moviendo && document.querySelector("#lineas .linea"), null, { timeout: 30000 });
    const empezar = async (f) => { await p.evaluate((x) => empezarPartida(x, "a", 1000), f); await listo(); };
    const mover = async (m) => { await p.evaluate((x) => mover(x), m); };
    const panel = () => p.evaluate(() => ({ jug: $("mejorJug").textContent, fen: fenVista(), n: document.querySelectorAll("#lineas .linea").length,
      flecha: flechas[0] ? flechas[0].desde + flechas[0].hasta : "", dibujada: !!document.querySelector("#flechas") }));

    // 1) la posición de la partida de Mati: volver atrás mostraba h2+ (la mejor de otra posición), que ahí ahoga
    await empezar(FOTO);
    const primera = await panel();
    if (/^h2/.test(primera.jug)) throw new Error("recomienda ahogar");
    await mover("e3g4"); await listo(); await mover("h1g1"); await listo();
    igual((await panel()).jug, "h2+", "mejor jugada después de Cg4 Rg1");
    await p.click("#navAtras"); await p.click("#navAtras");
    const vuelta = await panel();
    igual(vuelta.fen, FOTO, "posición al volver"); igual(vuelta.jug, primera.jug, "panel al volver atrás");
    igual(vuelta.flecha, primera.flecha, "flecha al volver atrás"); igual(vuelta.dibujada, true, "flechas dibujadas");

    // 2) volver a una posición sin análisis: no muestra nada viejo, y Analizar analiza esa posición sin perder la partida
    await p.evaluate(() => { analizadas.delete(fenHist[1]); irA(1); });
    igual((await panel()).n, 0, "líneas en una posición sin analizar"); igual((await panel()).flecha, "", "flechas sin analizar");
    await p.click("#analizar"); await listo();
    const an = await p.evaluate(async () => ({ f: fenVista(), g: fenHist[1], blancas: lineasActuales[0].uci[0].startsWith("h1"), h: historial.join(" "), motor: await motor("fen"), fen }));
    igual(an.f, an.g, "posición analizada"); igual(an.blancas, true, "analiza al rey blanco"); igual(an.h, "e3g4 h1g1", "partida después de analizar atrás"); igual(an.motor, an.fen, "motor en la última jugada");

    // 3) tras un final (ahogado) se puede volver y analizar
    await empezar(FOTO); await mover("h3h2"); await p.waitForFunction(() => $("estado").classList.contains("fin") && !moviendo);
    await p.click("#navAtras"); await p.evaluate(() => { analizadas.clear(); irA(0); }); await p.click("#analizar"); await listo();
    if (/^h2/.test((await panel()).jug)) throw new Error("recomienda ahogar después de volver");

    // 4) jugadas rápidas y repetidas, y volver atrás en el medio
    for (let k = 0; k < 6; k++) {
      await empezar("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1");
      await p.evaluate(async (k) => {
        const espera = (t) => new Promise((ok) => setTimeout(ok, t));
        for (let i = 0; i < 8; i++) {
          const x = legales[(i * 7 + k * 5) % legales.length]; mover(x);
          if (i % 2) mover(x);
          if (i === 5) deshacer();
          await espera((i * 97 + k * 61) % 450);
          if (i % 3 === 2) irA(Math.max(0, historial.length - 1));
          if (i % 3 === 2 && k % 2) { const v = verIdx; if (v !== null) cortarLineaEn(v); } else irA(historial.length);
        }
        // al final, analizar lo que quedó
        while (moviendo) await espera(50);
        await espera(300); irA(historial.length); if (!analizadas.get(fen) && !pensando) analizar(false);
      }, k);
      await listo();
      const r = await p.evaluate(async () => {
        const mf = await motor("fen"), h = historial.slice(); let malas = 0;
        await motor("ponerFen", fenInicial); for (const j of h) if (!(await motor("jugar", j))) malas++;
        return { h: h.join(" "), malas, motor: mf, rehecho: await motor("fen"), fen, legal: legales.includes(lineasActuales[0].uci[0]) };
      });
      if (r.malas || r.motor !== r.fen || r.rehecho !== r.fen || !r.legal) throw new Error("se desacomodó: " + JSON.stringify(r));
    }
    if (errores.length) throw new Error("errores en la página: " + errores.join(" | "));
    console.log("OK: modo análisis");
  } catch (e) { console.error("FALLA", e.message); process.exitCode = 1; }
  finally { await nav.close(); servidor.close(); }
});
