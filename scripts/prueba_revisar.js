// Prueba en un navegador de verdad el botón de Revisar que elige con qué calificar (MK Chess o estilo chess.com).
// Necesita site/ con mkchess.wasm, weights.txt y red.nnue. Usa playwright o playwright-core con Chrome.
// Con CAPTURAS=carpeta guarda imágenes de la página en tamaño de celular.
const http = require("http"), fs = require("fs"), path = require("path");
let pw, opc = {};
try { pw = require("playwright"); } catch (e) { pw = require("playwright-core"); opc = { channel: "chrome" }; }
const SITIO = path.join(__dirname, "..", "site");
const TIPO = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".wasm": "application/wasm", ".json": "application/json", ".txt": "text/plain" };
const servidor = http.createServer((q, r) => {
  const f = path.join(SITIO, decodeURIComponent(q.url.split("?")[0]).replace(/\/$/, "/index.html"));
  if (!f.startsWith(SITIO) || !fs.existsSync(f)) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { "Content-Type": TIPO[path.extname(f)] || "application/octet-stream" }); fs.createReadStream(f).pipe(r);
});
// Morphy contra el duque de Brunswick y el conde Isouard, París 1858 (la "partida de la ópera")
const JUGADAS = "e2e4 e7e5 g1f3 d7d6 d2d4 c8g4 d4e5 g4f3 d1f3 d6e5 f1c4 g8f6 f3b3 d8e7 b1c3 c7c6 c1g5 b7b5 c3b5 c6b5 c4b5 b8d7 e1c1 a8d8 d1d7 d8d7 h1d1 e7e6 b5d7 f6d7 b3b8 d7b8 d1d8".split(" ");
function igual(a, b, que) { if (a !== b) throw new Error(`${que}: se esperaba "${b}" y dio "${a}"`); }

servidor.listen(0, async () => {
  const nav = await pw.chromium.launch(opc);
  try {
    const p = await nav.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 }), errores = [];
    p.on("pageerror", (e) => errores.push(e.message));
    const base = `http://localhost:${servidor.address().port}/`;
    const foto = async (n) => { if (process.env.CAPTURAS) await p.screenshot({ path: path.join(process.env.CAPTURAS, n + ".png"), fullPage: true }); };
    await p.goto(base + "revisar.html?pegar");
    const url = await p.evaluate((jugadas) => Partidas.linkCompartir({ nombre: "Morphy", rival: "Duque de Brunswick", color: "w", jugadas, resultado: "1-0", motivo: "por jaque mate" }), JUGADAS);
    // como si se hubiera traído de chess.com ya revisada
    await p.evaluate((u) => guardarReal(u, { white: 91.2, black: 55.5 }), url);
    await p.goto(url);
    await p.waitForFunction(() => A && A.analizado >= 3, null, { timeout: 60000 });
    igual(await p.evaluate(() => A.modo), "mk", "al abrir se califica con");

    // cambiar en la mitad del análisis: MK Chess se frena y califica Stockfish
    await p.click('.calificar [data-modo="cc"]');
    await p.waitForTimeout(1500);
    const quieto = await p.evaluate(() => MODOS.mk.analizado);
    await p.waitForFunction(() => A.terminado, null, { timeout: 240000 });
    igual(await p.evaluate(() => MODOS.mk.analizado), quieto, "MK Chess espera mientras no se ve");
    const cc = await p.evaluate(() => ({ modo: A.modo, clases: A.clases, sans: A.sans, tabla: $("resumen").innerText, nota: $("notasCc").hidden, acc: precisiones() }));
    igual(cc.modo, "cc", "modo"); igual(cc.nota, false, "aviso de que no es oficial a la vista");
    igual(cc.clases.length, JUGADAS.length, "jugadas calificadas"); igual(cc.clases.every(Boolean), true, "todas con categoría");
    igual(cc.clases[0], "libro", "1.e4"); igual(["mejor", "genial", "brillante"].includes(cc.clases[32]), true, "el mate es la mejor");
    if (!/91\.2/.test(cc.tabla) || !/estimada/.test(cc.tabla)) throw new Error("falta la precisión de chess.com o la estimada: " + cc.tabla);
    console.log(cc.sans.map((s, i) => `${s} ${cc.clases[i]}`).join(", ")); console.log(cc.acc);
    // la imagen va sin la precisión inventada de esta prueba
    await p.evaluate(() => { localStorage.removeItem(REALES); resumen(); ir(31); }); await foto("revisar-estilo-chesscom");

    // volver a MK Chess: sigue desde donde estaba, y la posición que se miraba no cambia
    await p.click('.calificar [data-modo="mk"]');
    igual(await p.evaluate(() => ply), 31, "posición al cambiar de calificación");
    await p.waitForFunction((n) => A.modo === "mk" && A.analizado > n, quieto, { timeout: 60000 });
    igual(/chess\.com/.test(await p.evaluate(() => $("resumen").innerText)), false, "MK Chess sin datos de chess.com");
    if (process.env.CAPTURAS) { await p.waitForFunction(() => A.terminado, null, { timeout: 400000 }); await foto("revisar-mk"); }
    if (errores.length) throw new Error("errores en la página: " + errores.join(" | "));
    console.log("OK: elegir con qué calificar en Revisar");
  } catch (e) { console.error("FALLA", e.message); process.exitCode = 1; }
  finally { await nav.close(); servidor.close(); }
});
