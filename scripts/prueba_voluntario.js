// Las partidas de voluntarios (navegador) tienen que ser identicas a las del programa nativo:
// asi el entrenamiento puede volver a jugarlas y comprobar que son reales.
const { cargarMotor } = require("../site/motor.js");
const fs = require("fs"), { execFileSync } = require("child_process");
(async () => {
  const dir = __dirname + "/..";
  const m = await cargarMotor(fs.readFileSync(dir + "/site/mkchess.wasm"));
  if (!m.cargarPesos(fs.readFileSync(dir + "/weights.txt", "utf8"))) throw new Error("no cargaron los pesos");
  // con red neuronal, el navegador y el programa (que la lee de red.nnue en la carpeta actual) usan la misma
  if (fs.existsSync(dir + "/red.nnue")) {
    if (!m.cargarRed(fs.readFileSync(dir + "/red.nnue"))) throw new Error("no cargó la red");
    process.chdir(dir);
  }
  const nodos = JSON.parse(fs.readFileSync(dir + "/site/voluntarios.json", "utf8")).nodos;
  const wf = fs.readFileSync(dir + "/.github/workflows/entrenar.yml", "utf8").match(/NODOS:\s*(\d+)/)[1];
  if (+wf !== nodos) throw new Error(`site/voluntarios.json usa ${nodos} nodos y entrenar.yml ${wf}: tienen que ser iguales`);
  let lote = "#LOTE 1 0\n";
  for (let k = 0; k < 8; k++) {
    const hi = 1000 + k, lo = 4000000000 - k * 7919;
    const seed = (BigInt(hi) << 32n) | BigInt(lo);
    const w = m.partidaVoluntario(hi, lo, nodos);
    const n = execFileSync(dir + "/mkchess", ["voluntario", dir + "/weights.txt", seed.toString(), String(nodos)]).toString();
    if (w !== n) throw new Error("partida distinta entre navegador y nativo, semilla " + seed);
    lote += w;
  }
  fs.writeFileSync("/tmp/lote_prueba.txt", lote);
  const r = execFileSync(dir + "/mkchess", ["verificar", dir + "/weights.txt", String(nodos), "0", "/tmp/lote_prueba.txt", "/tmp/lote_ok.txt", "8"]).toString();
  if (!r.includes("aceptados=1 rechazados=0")) throw new Error("la verificacion rechazo un lote correcto: " + r);
  fs.writeFileSync("/tmp/lote_prueba.txt", lote.replace(/^#P (\d+) (0\.5|0\.0)$/m, "#P $1 1.0"));
  const r2 = execFileSync(dir + "/mkchess", ["verificar", dir + "/weights.txt", String(nodos), "0", "/tmp/lote_prueba.txt", "/tmp/lote_ok.txt", "8"]).toString();
  if (!r2.includes("rechazados=1")) throw new Error("la verificacion acepto un lote trucho: " + r2);
  console.log("OK: 8 partidas identicas y la verificacion funciona");
})().catch((e) => { console.error("FALLA", e.message); process.exit(1); });
