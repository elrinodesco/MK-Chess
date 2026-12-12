// Corre el motor en segundo plano para que la pagina no se congele mientras piensa
// la versión viene en el link del worker (?v=...): así el navegador no usa archivos viejos guardados
const V = new URLSearchParams(self.location.search).get("v") || "";
importScripts("motor.js?v=" + V);
let motor = null;
const listo = (async () => {
  const bytes = await (await fetch("mkchess.wasm?v=" + V)).arrayBuffer();
  motor = await cargarMotor(bytes);
  try {
    const r = await fetch("weights.txt?v=" + V);
    if (r.ok) motor.cargarPesos(await r.text());
  } catch (e) {}
  try {
    // ~3 MB: con la versión en el link, el navegador la guarda y no la vuelve a bajar en cada visita
    const r = await fetch("red.nnue?v=" + V);
    if (r.ok) motor.cargarRed(await r.arrayBuffer());
  } catch (e) {}
})();
onmessage = async (ev) => {
  await listo;
  const { id, cmd, args } = ev.data;
  let res;
  try {
    res = motor[cmd](...(args || []));
  } catch (e) {
    res = { error: String(e) };
  }
  postMessage({ id, res });
};
