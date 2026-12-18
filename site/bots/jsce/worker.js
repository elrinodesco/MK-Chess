// Worker de JS Chess Engine (ver LEEME.md de esta carpeta): recibe { id, fen, nivel } y contesta { id, jugada } en UCI.
importScripts("js-chess-engine.js?v=" + (new URLSearchParams(self.location.search).get("v") || ""));
const JSCE = self["js-chess-engine"];
self.onmessage = (e) => {
  const { id, fen, nivel } = e.data || {};
  try {
    const juego = new JSCE.Game(fen);
    const [desde, hasta] = Object.entries(juego.aiMove(Math.max(0, Math.min(3, nivel | 0))))[0];
    let jugada = (desde + hasta).toLowerCase();
    // la librería corona siempre en dama
    const pieza = (fen.split(" ")[0].split("/")[8 - +desde[1]] || "").replace(/\d/g, (n) => ".".repeat(+n))["ABCDEFGH".indexOf(desde[0])];
    if ((pieza === "P" && hasta[1] === "8") || (pieza === "p" && hasta[1] === "1")) jugada += "q";
    self.postMessage({ id, jugada });
  } catch (err) {
    self.postMessage({ id, error: String((err && err.message) || err) });
  }
};
