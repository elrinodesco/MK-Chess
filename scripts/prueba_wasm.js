// Prueba la version del navegador: varias busquedas largas seguidas no deben romper el motor
// (asi se detecto que la pila de WebAssembly era demasiado chica).
const { cargarMotor } = require("../site/motor.js");
const fs = require("fs");
(async () => {
  const m = await cargarMotor(fs.readFileSync(__dirname + "/../site/mkchess.wasm"));
  m.cargarPesos(fs.readFileSync(__dirname + "/../weights.txt", "utf8"));
  const blancas = "d2d4 e2e4 b1c3 f2f3 f1c4 g1e2 c4b5 b5a4".split(" ");
  for (const x of blancas) {
    if (!m.jugar(x)) break;
    const r = m.pensar(800);
    if (!m.jugar(r.jugada)) throw new Error("el motor devolvio una jugada ilegal: " + r.jugada);
    if (m.estado() < 0 || m.estado() > 3) throw new Error("estado invalido");
    console.log(x, r.jugada, "profundidad", r.profundidad);
  }
  // análisis con 3 líneas: jugadas legales, distintas entre sí
  m.ponerFen("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1");
  const L = m.analizar(900, 3), leg = m.legales();
  if (L.length !== 3) throw new Error("el análisis no devolvió 3 líneas");
  if (new Set(L.map((l) => l.uci[0])).size !== 3) throw new Error("líneas repetidas");
  for (const l of L) if (!leg.includes(l.uci[0]) || l.san.length !== l.uci.length) throw new Error("línea inválida: " + JSON.stringify(l));
  console.log("análisis", L.map((l) => l.puntos + " " + l.san.join(" ")).join(" | "));
  console.log("OK", m.fen());
})().catch((e) => { console.error("FALLA", e.message); process.exit(1); });
