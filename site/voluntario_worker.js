// Juega partidas de entrenamiento en segundo plano para el modo voluntario
// la versión viene en el link del worker (?v=...): así el navegador no usa archivos viejos guardados
const V = new URLSearchParams(self.location.search).get("v") || "";
importScripts("motor.js?v=" + V);
let motor = null, activo = false, nodos = 5000, version = null;
const listo = (async () => {
  const bytes = await (await fetch("mkchess.wasm?v=" + V)).arrayBuffer();
  motor = await cargarMotor(bytes);
})();
function semilla() { const a = new Uint32Array(2); crypto.getRandomValues(a); return a; }
async function bucle() {
  while (activo) {
    const v = version, [hi, lo] = semilla();
    const t0 = performance.now();
    const texto = motor.partidaVoluntario(hi, lo, nodos);
    if (v === version) postMessage({ tipo: "partida", version: v, texto, ms: performance.now() - t0 });
    await new Promise((r) => setTimeout(r, 0));  // deja pasar mensajes (pausar, pesos nuevos)
  }
}
onmessage = async (e) => {
  await listo;
  const m = e.data;
  if (m.tipo === "pesos") {
    // los pesos tienen que ser exactamente los del entrenamiento, si no las partidas no sirven
    if (!motor.cargarPesos(m.texto)) { postMessage({ tipo: "error", error: "no se pudieron cargar los pesos" }); return; }
    if (m.red && !motor.cargarRed(m.red)) { postMessage({ tipo: "error", error: "no se pudo cargar la red neuronal" }); return; }
    version = m.version; nodos = m.nodos;
  } else if (m.tipo === "empezar") {
    if (!activo) { activo = true; bucle(); }
  } else if (m.tipo === "parar") activo = false;
};
