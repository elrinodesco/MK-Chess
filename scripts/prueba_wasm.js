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
  console.log("OK", m.fen());
})().catch((e) => { console.error("FALLA", e.message); process.exit(1); });
