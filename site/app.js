// MK Chess - página principal: jugar contra el motor, analizar y editar el tablero.
// Piezas "cburnett" de Colin M.L. Burnett (licencia GPLv2+), ver site/piezas/LEEME.md
function imgPieza(p) {
  const im = document.createElement("img");
  im.className = "p"; im.alt = p; im.draggable = false;
  im.src = `piezas/${p === p.toUpperCase() ? "w" : "b"}${p.toUpperCase()}.svg`;
  return im;
}
const $ = (id) => document.getElementById(id);
const REPO_RAW = "https://raw.githubusercontent.com/elrinodesco/MK-Chess/main/data/elo.json";
const REPO_RAW_NIV = "https://raw.githubusercontent.com/elrinodesco/MK-Chess/main/data/niveles.json";
const REPO_RAW_EXT = "https://raw.githubusercontent.com/elrinodesco/MK-Chess/main/data/elo_externo.json";

// ---------------- el motor corre en un Web Worker
let worker, pedidos = 0, esperando = {}, reconstruyendo = false;
function crearWorker() {
  worker = new Worker("worker.js?v=" + VERSION);
  worker.onmessage = (e) => { const cb = esperando[e.data.id]; delete esperando[e.data.id]; if (cb) cb(e.data.res); };
  // si el worker se cae (por ejemplo, el celular lo cierra por memoria) se avisa a todos los pedidos pendientes
  worker.onerror = () => { const p = esperando; esperando = {}; Object.values(p).forEach((cb) => cb({ error: "el motor se cerró" })); };
}
crearWorker();
// Llama al motor. Si falla o no contesta a tiempo, se reinicia, se vuelve a poner la partida y se avisa.
async function motor(cmd, ...args) {
  const limite = cmd === "pensar" || cmd === "pensarHumano" || cmd === "analizar" ? args[0] + 15000 : 30000;
  const res = await new Promise((ok) => {
    const id = ++pedidos; esperando[id] = ok; worker.postMessage({ id, cmd, args });
    setTimeout(() => { if (esperando[id] === ok) { delete esperando[id]; ok({ error: "el motor no respondió a tiempo" }); } }, limite);
  });
  if (res && typeof res === "object" && !Array.isArray(res) && res.error) {
    cortarMotor();
    if (!reconstruyendo) { reconstruyendo = true; try { await reconstruir(); } catch (e) {} reconstruyendo = false; }
    $("estado").innerHTML = "<b>El motor tuvo un problema y se reinició.</b> La partida sigue donde estaba. (" + res.error + ")";
    throw new Error(res.error);
  }
  return res;
}

const INICIAL = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
let fen = "", legales = [], sel = null, ultima = null, girado = false, pensando = false, historial = [], sanHist = [], numInicial = 1, turnoInicial = "w";
// fenHist[i] = posición después de i jugadas (para ir para atrás y adelante con las flechas)
let fenHist = [], verIdx = null;
// automatico: motor contra motor. analisis: modo análisis (movés los dos colores y el motor analiza cada posición).
let automatico = false, pausado = false, analisis = false;
// yo: color del jugador. partida: sube cada vez que se empieza o se deshace, para ignorar respuestas viejas del motor.
// estilo: "ia" (la jugada más fuerte) o "humano" (entre las casi igual de buenas, la que jugaría un humano fuerte)
let estilo = "ia";
let yo = "w", tiempoMs = 1000, fenInicial = INICIAL, partida = 0, eligiendo = false, jaqueActual = false;
// Corta lo que el motor esté pensando: el worker se descarta y se crea uno nuevo (las respuestas viejas nunca llegan).
let moviendo = null;  // la jugada (o el corte de línea) que se está terminando de pasar al motor: hasta que termine no entra otra
function cortarMotor() { moviendo = null; worker.terminate(); esperando = {}; crearWorker(); pensando = false; if (typeof SF !== "undefined") for (const b of [SF, SF10, FZ, JSCE]) b.cortar(); }
// Vuelve a poner en el motor la posición de la partida actual
async function reconstruir() { await motor("ponerFen", fenInicial); for (const j of historial) await motor("jugar", j); }

// ---------------- otros bots para jugar en contra (no tienen nada que ver con cómo piensa MK Chess)
// Cada uno corre en su propio Web Worker y se baja recién la primera vez que alguien juega contra él.
// Ver site/stockfish/LEEME.md y site/bots/LEEME.md (origen y licencia de cada uno).
// Motor que habla UCI (Stockfish 19 Lite y Stockfish 10). url(): dirección del worker.
function crearUci(nombre, url) {
  let w = null, arranque = null, pend = null, ultimaInfo = null;
  function crear() {
    w = new Worker(url());
    let alListo = null;
    arranque = new Promise((ok, mal) => { alListo = ok; setTimeout(() => { if (alListo) { alListo = null; mal(new Error(nombre + " no cargó a tiempo")); } }, 60000); });
    arranque.catch(() => {});
    w.onmessage = (e) => {
      const l = String(e.data || "");
      if (l === "uciok") w.postMessage("isready");
      else if (l === "readyok" && alListo) { alListo(); alListo = null; }
      else if (l.startsWith("info ") && / score /.test(l)) ultimaInfo = l;
      else if (l.startsWith("bestmove") && pend) { const p = pend; pend = null; p.ok(l.split(" ")[1]); }
    };
    w.onerror = (e) => { if (e.preventDefault) e.preventDefault(); cortar(new Error(nombre + " se cerró")); };
    w.postMessage("uci");
  }
  function cortar(err) {
    if (w) w.terminate();
    w = null; arranque = null;
    if (pend) { const p = pend; pend = null; p.mal(err || new Error("cortado")); }
  }
  return {
    cargado: () => !!w,
    cortar: () => cortar(),
    // opciones: líneas "setoption ..." que se mandan antes de cada jugada (para limitar la fuerza)
    async pensar(fenIni, jugadas, ms, opciones = []) {
      if (!w) crear();
      const este = w;
      await arranque;
      if (w !== este) throw new Error("cortado");
      ultimaInfo = null;
      const res = new Promise((ok, mal) => {
        pend = { ok, mal };
        setTimeout(() => { if (pend && pend.ok === ok) cortar(new Error(nombre + " no respondió a tiempo")); }, ms + 20000);
      });
      for (const o of opciones) w.postMessage(o);
      w.postMessage("position fen " + fenIni + (jugadas.length ? " moves " + jugadas.join(" ") : ""));
      w.postMessage("go movetime " + ms);
      const jugada = await res;
      const info = ultimaInfo || "";
      const prof = +((info.match(/ depth (\d+)/) || [])[1] || 0);
      const cp = info.match(/ score cp (-?\d+)/), mate = info.match(/ score mate (-?\d+)/);
      const puntos = mate ? Math.sign(+mate[1] || -1) * (32000 - (2 * Math.abs(+mate[1]) - 1)) : cp ? +cp[1] : null;
      return { jugada, puntos, profundidad: prof };
    },
  };
}
const rutaSitio = (r) => new URL(r + (r.includes("?") ? "&" : "?") + "v=" + VERSION, location.href).href;
// Stockfish 19 Lite (un solo hilo, WebAssembly, GPLv3): el worker recibe la dirección del .wasm después del #
const SF = crearUci("Stockfish 19", () => rutaSitio("stockfish/stockfish-19-lite-single.js") + "#" + encodeURIComponent(rutaSitio("stockfish/stockfish-19-lite-single.wasm")));
// Stockfish 10 (2018, evaluación clásica sin red neuronal, compilado por lichess; GPLv3): busca solo stockfish.wasm al lado
const SF10 = crearUci("Stockfish 10", () => rutaSitio("bots/stockfish10/stockfish.wasm.js"));
// Frozenight (motor en Rust con red neuronal propia, MIT/Apache; compilado a WebAssembly por chess-engine-kit).
// Su worker recibe el .wasm ya compilado y contesta a pedidos "analyze" (una búsqueda a la vez).
const FZ = (() => {
  let w = null, arranque = null, pend = null, n = 0;
  const DIR = "bots/frozenight/", WASM = "engine-48fc920b7d700b64.wasm", WORKER = "worker-7277835d120e808f.js";
  function crear() {
    const este = w = new Worker(rutaSitio(DIR + WORKER), { type: "module" });
    arranque = (async () => {
      const r = await fetch(rutaSitio(DIR + WASM)); if (!r.ok) throw new Error("no se pudo bajar Frozenight");
      const mod = await WebAssembly.compile(await r.arrayBuffer());
      await new Promise((ok, mal) => {
        este.onmessage = (e) => { if (e.data && e.data.type === "ready") ok(); else if (e.data && e.data.type === "failed") mal(new Error(e.data.error && e.data.error.message)); };
        setTimeout(() => mal(new Error("Frozenight no cargó a tiempo")), 60000);
        este.postMessage({ type: "initialize", module: mod });
      });
      este.onmessage = (e) => {
        const d = e.data || {}; if (!pend || d.jobId !== pend.id) return;
        if (d.type === "completed") { const p = pend; pend = null; p.ok(d.result); }
        else if (d.type === "failed") { const p = pend; pend = null; p.mal(new Error((d.error && d.error.message) || "Frozenight falló")); }
      };
    })();
    arranque.catch(() => {});
    este.onerror = (e) => { if (e.preventDefault) e.preventDefault(); cortar(new Error("Frozenight se cerró")); };
  }
  function cortar(err) {
    if (w) w.terminate();
    w = null; arranque = null;
    if (pend) { const p = pend; pend = null; p.mal(err || new Error("cortado")); }
  }
  return {
    cargado: () => !!w,
    cortar: () => cortar(),
    // nodos: tope de posiciones que mira por jugada (así se le baja la fuerza); ms: tope de tiempo
    async pensar(fenIni, jugadas, ms, nodos) {
      if (!w) crear();
      const este = w;
      await arranque;
      if (w !== este) throw new Error("cortado");
      const id = "j" + ++n, t0 = Date.now();
      const res = new Promise((ok, mal) => {
        pend = { id, ok, mal };
        setTimeout(() => { if (pend && pend.id === id) cortar(new Error("Frozenight no respondió a tiempo")); }, ms + 20000);
      });
      w.postMessage({ type: "analyze", hashMiB: 32, request: { apiVersion: 1, jobId: id, positionId: id,
        position: { rootFen: fenIni, movesUci: jugadas.slice() }, limits: { maxNodes: nodos, maxTimeMs: Math.max(10, Math.min(30000, ms)) }, multiPv: 1 } });
      const r = await res, l = r.lines && r.lines[0];
      if (Date.now() - t0 < 350) await new Promise((ok) => setTimeout(ok, 350 - (Date.now() - t0)));  // en niveles bajos contesta en el acto
      if (!l) throw new Error("Frozenight no devolvió jugada");
      // su puntaje viene desde el lado de las blancas
      const blancas = l.score.kind === "mate" ? Math.sign(l.score.value) * (32000 - Math.abs(l.score.value)) : l.score.value;
      const turno = (fenIni.split(" ")[1] === "w") === (jugadas.length % 2 === 0) ? 1 : -1;
      return { jugada: l.rootMove, puntos: blancas * turno, profundidad: r.depth || 0, nodos: r.nodes };
    },
  };
})();
// JS Chess Engine (minimax simple en JavaScript, MIT): niveles 0 a 3. Corre en site/bots/jsce/worker.js.
const JSCE = (() => {
  let w = null, pend = null, n = 0;
  function cortar(err) { if (w) w.terminate(); w = null; if (pend) { const p = pend; pend = null; p.mal(err || new Error("cortado")); } }
  return {
    cargado: () => !!w,
    cortar: () => cortar(),
    async pensar(fenActual, nivel) {
      if (!w) {
        w = new Worker(rutaSitio("bots/jsce/worker.js"));
        w.onmessage = (e) => { const d = e.data || {}; if (pend && d.id === pend.id) { const p = pend; pend = null; d.error ? p.mal(new Error(d.error)) : p.ok(d.jugada); } };
        w.onerror = (e) => { if (e.preventDefault) e.preventDefault(); cortar(new Error("JS Chess Engine se cerró")); };
      }
      const id = ++n, t0 = Date.now();
      const jugada = await new Promise((ok, mal) => {
        pend = { id, ok, mal };
        setTimeout(() => { if (pend && pend.id === id) cortar(new Error("JS Chess Engine no respondió a tiempo")); }, 120000);
        w.postMessage({ id, fen: fenActual, nivel });
      });
      if (Date.now() - t0 < 350) await new Promise((r) => setTimeout(r, 350 - (Date.now() - t0)));  // para que se llegue a ver
      return { jugada, puntos: null, profundidad: 0 };
    },
  };
})();
// Bot "Al azar": elige cualquier jugada legal, todas con la misma probabilidad.
async function pensarAlAzar() {
  const lista = await motor("legales");
  await new Promise((r) => setTimeout(r, 350));  // si contestara en el acto no se llegaría a ver la jugada
  const k = crypto.getRandomValues(new Uint32Array(1))[0] % lista.length;
  return { jugada: lista[k], puntos: null, profundidad: 0, entre: lista.length };
}
// Los otros bots y sus niveles. Los niveles los define cada motor (no son ELO medidos por nosotros).
const BOTS = {
  sf: { nombre: "Stockfish 19 Lite", corto: "Stockfish 19", mb: "1,9 MB" },
  sf10: { nombre: "Stockfish 10", corto: "Stockfish 10", mb: "0,6 MB", porDefecto: 20,
    niveles: Array.from({ length: 21 }, (_, i) => ({ v: i, t: i === 20 ? "Nivel 20 de 20 (fuerza máxima)" : `Nivel ${i} de 20` })) },
  fz: { nombre: "Frozenight", corto: "Frozenight", mb: "3,2 MB", porDefecto: 10000000,
    niveles: [[1000, "Muy fácil: mira hasta 1.000 posiciones por jugada"], [10000, "Fácil: hasta 10.000 posiciones"], [100000, "Medio: hasta 100.000 posiciones"],
      [1000000, "Difícil: hasta 1 millón de posiciones"], [10000000, "Máximo: hasta 10 millones de posiciones"]].map(([v, t]) => ({ v, t })) },
  jsce: { nombre: "JS Chess Engine", corto: "JS Chess Engine", mb: "26 KB", porDefecto: 1,
    niveles: [[0, "Nivel 0: mira 1 o 2 jugadas"], [1, "Nivel 1 (principiante): 2 a 4 jugadas"], [2, "Nivel 2 (intermedio): 2 a 4 jugadas, más a fondo"], [3, "Nivel 3 (avanzado): 3 a 5 jugadas, tarda más"]].map(([v, t]) => ({ v, t })) },
  azar: { nombre: "Bot al azar", corto: "Bot al azar" },
};
function nivelCorto(r) {
  if (r.tipo === "sf10") return r.nivel === 20 ? "nivel máximo" : `nivel ${r.nivel} de 20`;
  if (r.tipo === "fz") return r.nivel >= 10000000 ? "fuerza máxima" : `hasta ${r.nivel.toLocaleString("es-AR")} posiciones`;
  if (r.tipo === "jsce") return `nivel ${r.nivel}`;
  return "";
}
// rival de la partida: { tipo: "mk" } | { tipo: "sf", elo } (elo null = fuerza máxima) | { tipo: "sf10" | "fz" | "jsce", nivel } | { tipo: "azar" }
// mkColor: en "Simular" contra otro bot, el color con el que juega MK Chess
let rival = { tipo: "mk" }, mkColor = "w";
const contraOtro = () => rival.tipo !== "mk";
function rivalTexto(r = rival) {
  if (r.tipo === "sf") return "Stockfish 19 Lite" + (r.elo ? ` (ELO ${r.elo})` : " (fuerza máxima)");
  if (BOTS[r.tipo]) return BOTS[r.tipo].nombre + (r.nivel != null ? ` (${nivelCorto(r)})` : "");
  return "MK Chess" + (versionMotor != null ? " v" + versionMotor : "");
}
const rivalCorto = (r = rival) => (BOTS[r.tipo] ? BOTS[r.tipo].corto : "MK Chess");
// quién juega con ese color: "yo", "mk" o el tipo del otro bot
function quienJuega(c) {
  if (automatico) return contraOtro() && c !== mkColor ? rival.tipo : "mk";
  return c === yo ? "yo" : rival.tipo;
}
// nombre para mostrar de quien juega con ese color (sin HTML)
function nombreDe(c) { const q = quienJuega(c); return q === "yo" ? (Partidas.nombre() || "Vos") : q === "mk" ? "MK Chess" : rivalCorto(); }
let versionMotor = null, eloMotor = null;
// ELO elegido para MK Chess: null = fuerza máxima; si no, { nivel, elo, error } (un nivel de fuerza medido, ver data/niveles.json)
let nivelJuego = null, nivelesMedidos = [];

function parseFen(f) {
  const tablero = {}; const [pos, turno] = f.split(" ");
  pos.split("/").forEach((fila, i) => { let c = 0; for (const ch of fila) { if (/\d/.test(ch)) c += +ch; else { tablero["abcdefgh"[c] + (8 - i)] = ch; c++; } } });
  return { tablero, turno };
}
const fenVista = () => (verIdx !== null && fenHist[verIdx]) || fen;

// ---------------- barras de los jugadores (arriba y abajo del tablero)
const VALOR = { p: 1, n: 3, b: 3, r: 5, q: 9 };
function barras() {
  const deFen = editando ? casillasAFenSimple(edCas) : fenVista();
  const { tablero } = parseFen(deFen);
  const cuenta = {}; Object.values(tablero).forEach((p) => (cuenta[p] = (cuenta[p] || 0) + 1));
  // lo comido se cuenta desde la posición con la que empezó la partida (no siempre la inicial)
  const deInicio = {}; Object.values(parseFen(editando ? INICIAL : fenInicial).tablero).forEach((p) => (deInicio[p] = (deInicio[p] || 0) + 1));
  let mat = { w: 0, b: 0 };
  Object.values(tablero).forEach((p) => { const v = VALOR[p.toLowerCase()] || 0; mat[p === p.toUpperCase() ? "w" : "b"] += v; });
  const comidas = (rival) => ["p", "n", "b", "r", "q"].map((t) => {
    const letra = rival === "w" ? t.toUpperCase() : t;
    const n = Math.max(0, (deInicio[letra] || 0) - (cuenta[letra] || 0));
    if (!n) return "";
    return `<span class="grupo">${Array.from({ length: n }, () => `<img src="piezas/${rival}${t.toUpperCase()}.svg" alt="">`).join("")}</span>`;
  }).join("");
  const abajo = girado ? "b" : "w", arriba = abajo === "w" ? "b" : "w";
  const mk = nivelJuego && !analisis && !editando ? `MK Chess <small>nivel ${nivelJuego.nivel} · ELO ~${nivelJuego.elo}</small>`
    : `MK Chess <small>${versionMotor != null ? "v" + versionMotor : ""}${eloMotor ? " · ELO ~" + eloMotor : ""}</small>`;
  const otro = rival.tipo === "sf" ? `Stockfish 19 <small>${rival.elo ? "ELO " + rival.elo + " (limitado)" : "fuerza máxima"}</small>`
    : rival.tipo === "azar" ? `Bot al azar <small>jugadas al azar</small>`
    : BOTS[rival.tipo] ? `${BOTS[rival.tipo].corto} <small>${nivelCorto(rival)}</small>` : "";
  const nombre = (c) => {
    if (editando || analisis) return c === "w" ? "Blancas" : "Negras";
    const q = quienJuega(c);
    return q === "yo" ? esc(Partidas.nombre() || "Vos") : q === "mk" ? mk : otro;
  };
  const fila = (c) => {
    const ventaja = mat[c] - mat[c === "w" ? "b" : "w"];
    return `<div class="av"><img src="piezas/${c}K.svg" alt=""></div><div class="nom">${nombre(c)}</div>` +
      (editando ? "" : `<div class="cap">${comidas(c === "w" ? "b" : "w")}${ventaja > 0 ? `<b>+${ventaja}</b>` : ""}</div>`);
  };
  $("barraArriba").innerHTML = fila(arriba);
  $("barraAbajo").innerHTML = fila(abajo);
}

function listaJugadas() {
  const L = $("jugadas"); let h = "";
  let n = numInicial, i = 0;
  if (turnoInicial === "b" && sanHist.length) { h += `<div class="n">${n}.</div><div>…</div><div data-i="0">${sanHist[0]}</div>`; i = 1; n++; }
  for (; i < sanHist.length; i += 2, n++) {
    h += `<div class="n">${n}.</div><div data-i="${i}">${sanHist[i]}</div>${sanHist[i + 1] ? `<div data-i="${i + 1}">${sanHist[i + 1]}</div>` : "<div></div>"}`;
  }
  L.innerHTML = h;
  const marcada = (verIdx === null ? sanHist.length : verIdx) - 1;
  const u = L.querySelector(`[data-i="${marcada}"]`);
  if (u) { u.classList.add("ult"); if (verIdx === null) L.scrollTop = L.scrollHeight; else u.scrollIntoView({ block: "nearest" }); }
}
$("jugadas").addEventListener("click", (e) => { const d = e.target.closest("[data-i]"); if (d) irA(+d.dataset.i + 1); });

let ultimaEval = 0;
function barraEval(puntosBlancas) {
  ultimaEval = puntosBlancas;
  let frac;
  if (Math.abs(puntosBlancas) > 31000) frac = puntosBlancas > 0 ? 1 : 0;
  else frac = 1 / (1 + Math.pow(10, -puntosBlancas / 400));
  frac = Math.min(0.97, Math.max(0.03, frac));
  $("evalblanco").style.height = frac * 100 + "%";  // parte blanca = chances de las blancas (arriba si el tablero está girado)
  $("evalblanco").style.top = girado ? "0" : ""; $("evalblanco").style.bottom = girado ? "" : "0";
  const mate = Math.abs(puntosBlancas) > 31000, terminada = Math.abs(puntosBlancas) >= 32000;
  const t = terminada ? (puntosBlancas > 0 ? "1-0" : "0-1") : mate ? "M" + Math.ceil((32000 - Math.abs(puntosBlancas)) / 2) : (Math.abs(puntosBlancas) / 100).toFixed(1);
  $("evaltxt").textContent = t;
  // el número va del lado del que va ganando: oscuro sobre la parte blanca, claro sobre la negra
  $("evaltxt").style.color = puntosBlancas >= 0 ? "#333" : "#eee";
  $("evaltxt").style.top = (puntosBlancas >= 0) !== girado ? "" : "2px"; $("evaltxt").style.bottom = (puntosBlancas >= 0) !== girado ? "2px" : "";
}

// ---------------- dibujar el tablero
let flechas = [];  // [{ desde, hasta, n }]
function dibujar(jaque = jaqueActual) {
  if (editando) return dibujarEditor();
  const f = fenVista(), enVivo = verIdx === null;
  const { tablero, turno } = parseFen(f);
  const t = $("tablero"); t.innerHTML = "";
  const destinos = sel && enVivo ? legales.filter((m) => m.startsWith(sel)).map((m) => m.slice(2, 4)) : [];
  const ult = enVivo ? ultima : historial[verIdx - 1] || null;
  for (let i = 0; i < 64; i++) {
    const r = girado ? i >> 3 : 7 - (i >> 3), c = girado ? 7 - (i & 7) : i & 7;
    const sq = "abcdefgh"[c] + (r + 1);
    const d = document.createElement("div");
    d.className = "c " + ((r + c) % 2 ? "l" : "d");
    d.dataset.sq = sq;
    if (ult && (ult.slice(0, 2) === sq || ult.slice(2, 4) === sq)) d.classList.add("ult");
    if (sq === sel && enVivo) d.classList.add("sel");
    const p = tablero[sq];
    if (enVivo && jaque === true && p === (turno === "w" ? "K" : "k")) d.classList.add("jaque");
    if (destinos.includes(sq)) { d.classList.add("dest"); if (p) d.classList.add("ocup"); }
    if (p) d.appendChild(imgPieza(p));
    coordenadas(d, i, r, c);
    t.appendChild(d);
  }
  dibujarFlechas();
  $("navAtras").disabled = posActual() === 0; $("navAdelante").disabled = enVivo;
  barras(); listaJugadas(); mostrarFen();
}
function coordenadas(d, i, r, c) {
  if (i % 8 === 0) { const s = document.createElement("span"); s.className = "coord r"; s.textContent = r + 1; d.appendChild(s); }
  if (i >= 56) { const s = document.createElement("span"); s.className = "coord f"; s.textContent = "abcdefgh"[c]; d.appendChild(s); }
}
// flechas de las mejores jugadas, numeradas como las líneas del análisis
function dibujarFlechas() {
  if (!flechas.length) return;
  const pos = (sq) => { const c = "abcdefgh".indexOf(sq[0]), r = +sq[1] - 1; return girado ? [7 - c + 0.5, r + 0.5] : [c + 0.5, 7 - r + 0.5]; };
  const colores = ["#3fbf6f", "#3fbf6f", "#3fbf6f"], opac = [0.92, 0.6, 0.45];
  let s = `<svg id="flechas" viewBox="0 0 8 8">`;
  flechas.slice().reverse().forEach((f) => {
    const k = f.n - 1, [x1, y1] = pos(f.desde), [x2, y2] = pos(f.hasta);
    const dx = x2 - x1, dy = y2 - y1, L = Math.hypot(dx, dy), ux = dx / L, uy = dy / L;
    const ex = x2 - ux * 0.32, ey = y2 - uy * 0.32, px = -uy, py = ux;
    s += `<g opacity="${opac[k]}"><line x1="${x1}" y1="${y1}" x2="${ex}" y2="${ey}" stroke="${colores[k]}" stroke-width="0.17" stroke-linecap="round"/>` +
      `<polygon points="${x2},${y2} ${ex + px * 0.24},${ey + py * 0.24} ${ex - px * 0.24},${ey - py * 0.24}" fill="${colores[k]}"/>` +
      `<circle cx="${x1 + ux * 0.62}" cy="${y1 + uy * 0.62}" r="0.21" fill="${colores[k]}" stroke="#fff" stroke-width="0.03"/>` +
      `<text x="${x1 + ux * 0.62}" y="${y1 + uy * 0.62 + 0.075}" font-size="0.22" font-weight="900" text-anchor="middle" fill="#0b2a17" font-family="system-ui,sans-serif">${f.n}</text>` +
      // si corona, se dibuja en qué pieza (a veces coronar dama ahoga y hay que pedir torre)
      (f.corona ? `<circle cx="${x2}" cy="${y2}" r="0.36" fill="#fff" stroke="${colores[k]}" stroke-width="0.06"/><image href="piezas/${f.corona}.svg" x="${x2 - 0.3}" y="${y2 - 0.3}" width="0.6" height="0.6"/>` : "") + `</g>`;
  });
  $("tablero").insertAdjacentHTML("beforeend", s + "</svg>");
}
function mostrarFen() {
  const f = fenVista();
  if (document.activeElement !== $("fenVer")) $("fenVer").value = f;
  $("fenTurno").src = `piezas/${f.split(" ")[1] === "b" ? "b" : "w"}K.svg`;
  $("fenTurno").title = f.split(" ")[1] === "b" ? "Mueven negras" : "Mueven blancas";
}

async function actualizar() {
  fen = await motor("fen"); legales = await motor("legales");
  const est = await motor("estado"), jaque = await motor("enJaque");
  const turno = fen.split(" ")[1];
  fenHist[historial.length] = fen; fenHist.length = historial.length + 1;
  verIdx = null; flechas = []; limpiarLineas();
  jaqueActual = jaque; dibujar(jaque);
  $("estado").classList.remove("fin");
  if (est === 1) {
    const ganador = turno === "w" ? "b" : "w";
    $("estado").innerHTML = `<b>${analisis || (automatico && !contraOtro()) ? (ganador === "w" ? "Ganan las blancas." : "Ganan las negras.") : !automatico && ganador === yo ? "¡Ganaste!" : `Ganó ${nombreDe(ganador)}.`}</b> Jaque mate.`;
    $("estado").classList.add("fin"); barraEval(ganador === "w" ? 32000 : -32000);
    terminar(ganador === "w" ? "1-0" : "0-1", "por jaque mate"); return true;
  }
  if (est === 2 || est === 3) {
    const motivo = est === 2 ? "Rey ahogado." : "Por repetición, 50 jugadas sin capturas ni peones, o material insuficiente.";
    $("estado").innerHTML = "<b>Tablas.</b> " + motivo;
    $("estado").classList.add("fin"); barraEval(0);
    terminar("1/2-1/2", est === 2 ? "por rey ahogado" : "por repetición, regla de 50 jugadas o material insuficiente"); return true;
  }
  registrarPartida("*", "");
  return false;
}

// ---------------- ir para atrás y adelante en la partida
function irA(i) {
  if (editando || eligiendo) return;
  const n = historial.length;
  i = Math.max(0, Math.min(n, i));
  if (i === posActual() + 1) Sonido.jugada(sanHist[i - 1], true);  // avanzar de a una jugada suena como en chess.com
  verIdx = i === n ? null : i; sel = null;
  pintarAnalisis(); dibujar();
  const vf = fenVista();
  $("navAtras").disabled = i === 0; $("navAdelante").disabled = i === n;
  if (verIdx !== null) $("estado").textContent = analisis ? `Mirando la jugada ${i} de ${n}. Si movés desde acá, la línea sigue desde esta posición.` : `Mirando la jugada ${i} de ${n}. Tocá el tablero o la flecha de la derecha para volver a la partida.`;
  else if (vf === fen && !$("estado").classList.contains("fin") && !pensando) estadoTurno();
}
const posActual = () => (verIdx === null ? historial.length : verIdx);
$("navAtras").onclick = () => irA(posActual() - 1);
$("navAdelante").onclick = () => irA(posActual() + 1);
document.addEventListener("keydown", (e) => {
  if (e.target.closest("input, select, textarea, dialog")) return;
  if (e.key === "ArrowLeft") { irA(posActual() - 1); e.preventDefault(); }
  if (e.key === "ArrowRight") { irA(posActual() + 1); e.preventDefault(); }
});
function estadoTurno() {
  const turno = fen.split(" ")[1];
  if (analisis) $("estado").textContent = `Modo análisis: movés los dos colores. Mueven ${turno === "w" ? "blancas" : "negras"}.`;
  else if (automatico) $("estado").textContent = pausado ? "Pausado. Tocá \"Seguir\" para que el motor siga jugando." : "";
  else if (turno === yo) $("estado").textContent = "Tu turno.";
}
// en modo análisis, mover desde una posición vieja corta la línea ahí
async function cortarLineaEn(i) {
  if (moviendo) return;
  if (pensando) { ++partida; cortarMotor(); }
  const yoM = moviendo = {};
  historial = historial.slice(0, i); sanHist = sanHist.slice(0, i);
  ultima = historial[i - 1] || null; verIdx = null;
  try { await reconstruir(); await actualizar(); } finally { if (moviendo === yoM) moviendo = null; }
}

// ---------------- registro de partidas
let partidaId = null, partidaFecha = null, finMostrado = false, ultimaConfig = null;
function nuevaId() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
function datosPartida(resultado, motivo) {
  const d = { id: partidaId, fecha: partidaFecha, nombre: Partidas.nombre() || "Jugador", color: yo, fenInicial,
    jugadas: historial.slice(), resultado, motivo, version: versionMotor, tiempo: tiempoMs, estilo };
  const mk = "MK Chess" + (versionMotor != null ? " v" + versionMotor : "");
  if (automatico && !contraOtro()) Object.assign(d, { nombre: mk, color: "w", rival: mk, auto: true });
  else if (automatico) Object.assign(d, { nombre: mk, color: mkColor, rival: rivalTexto(), auto: true });
  else if (contraOtro()) d.rival = rivalTexto();
  return d;
}
function registrarPartida(resultado, motivo) {
  if (analisis || !partidaId || !historial.length) return;  // el análisis y una partida sin jugadas no se registran
  Partidas.registrar(datosPartida(resultado, motivo));
  listarPartidas();
}
// Las jugadas de las partidas contra personas también sirven para aprender: se mandan solo las jugadas
// (nada personal). El entrenamiento vuelve a evaluar cada posición con su propia búsqueda.
const partidasEnviadas = new Set();
async function enviarParaAprender() {
  if ((automatico && !contraOtro()) || rival.tipo === "azar" || analisis || !partidaId || historial.length < 10 || partidasEnviadas.has(partidaId)) return;
  partidasEnviadas.add(partidaId);
  try {
    const c = await (await fetch("voluntarios.json", { cache: "no-store" })).json();
    if (!c.servidor) return;
    fetch(c.servidor + "/humana", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fen: fenInicial, jugadas: historial.slice(0, 600).join(" ") }), keepalive: true }).catch(() => {});
  } catch (e) {}
}
function terminar(resultado, motivo) {
  if (!historial.length || analisis) return;
  registrarPartida(resultado, motivo);
  enviarParaAprender();
  if (finMostrado) return;
  finMostrado = true;
  setTimeout(() => Sonido.tocar("terminar"), 280);
  const n = Partidas.nombre() || "Vos";
  const gana = resultado === "1-0" ? "w" : resultado === "0-1" ? "b" : null;
  $("finTitulo").textContent = gana === null ? "Tablas" : automatico && !contraOtro() ? (gana === "w" ? "Ganaron las blancas" : "Ganaron las negras") : gana === yo && !automatico ? `¡Ganó ${n}!` : `Ganó ${nombreDe(gana)}`;
  $("pausa").hidden = true;
  $("finSub").textContent = motivo.charAt(0).toUpperCase() + motivo.slice(1);
  $("finYo").src = `piezas/${yo}K.svg`; $("finMotor").src = `piezas/${yo === "w" ? "b" : "w"}K.svg`;
  $("finYo").classList.toggle("gana", gana === yo); $("finMotor").classList.toggle("gana", gana !== null && gana !== yo);
  if (automatico) { $("finYo").src = "piezas/wK.svg"; $("finMotor").src = "piezas/bK.svg"; $("finYo").classList.toggle("gana", gana === "w"); $("finMotor").classList.toggle("gana", gana === "b"); }
  $("finAviso").textContent = ""; $("finGuardar").disabled = false;
  setTimeout(() => { if (!$("dlgFin").open) $("dlgFin").showModal(); }, 600);
}

// --------- mover piezas: tocar origen y destino, o arrastrar (con el dedo o el mouse)
function piezaPropia(sq) {
  const { tablero, turno } = parseFen(fen); const p = tablero[sq];
  if (!p || automatico || (!analisis && turno !== yo)) return false;
  return (p === p.toUpperCase()) === (turno === "w");
}
// Coronación como en chess.com: una columna con dama, caballo, torre y alfil sobre la casilla de llegada
function elegirCoronacion(desde, hasta) {
  return new Promise((listo) => {
    const blanco = fen.split(" ")[1] === "w";
    const f = "abcdefgh".indexOf(hasta[0]), r = +hasta[1] - 1;
    const col = girado ? 7 - f : f, fila = girado ? r : 7 - r;
    const celdaDesde = $("tablero").querySelector(`[data-sq="${desde}"] .p`); if (celdaDesde) celdaDesde.remove();
    const capa = document.createElement("div"); capa.id = "promo";
    const caja = document.createElement("div"); caja.className = "col" + (fila === 0 ? "" : " arriba");
    caja.style.left = col * 12.5 + "%";
    if (fila === 0) caja.style.top = "0"; else caja.style.bottom = "0";
    const creado = performance.now();
    const fin = (p) => { if (performance.now() - creado < 250) return; capa.remove(); listo(p); };
    ["q", "n", "r", "b"].forEach((t) => {
      const b = document.createElement("button"); b.type = "button"; b.dataset.p = t;
      b.title = { q: "Dama", n: "Caballo", r: "Torre", b: "Alfil" }[t];
      b.appendChild(imgPieza(blanco ? t.toUpperCase() : t));
      b.onclick = (e) => { e.stopPropagation(); fin(t); };
      caja.appendChild(b);
    });
    const x = document.createElement("button"); x.type = "button"; x.className = "x"; x.textContent = "✕"; x.title = "Cancelar";
    x.onclick = (e) => { e.stopPropagation(); fin(null); };
    caja.appendChild(x);
    capa.appendChild(caja);
    capa.addEventListener("pointerdown", (e) => e.stopPropagation());
    capa.addEventListener("click", (e) => { if (e.target === capa) fin(null); });
    $("tablero").appendChild(capa);
  });
}
async function intentar(desde, hasta) {
  const cand = legales.filter((m) => m.startsWith(desde + hasta));
  if (!cand.length) return false;
  let jug = cand[0];
  if (jug.length === 5) {
    const gen = partida;
    sel = null; dibujar(); eligiendo = true;
    const p = await elegirCoronacion(desde, hasta);
    eligiendo = false;
    if (gen !== partida) return true;
    if (!p) { dibujar(); return true; }
    jug = desde + hasta + p;
  }
  sel = null; await mover(jug); return true;
}
// arrastre: sirve para el juego y para el editor
//   { tipo: "juego" | "tablero" | "paleta", desde, pieza, x0, y0, tam, movio }
let arrastre = null;
function casillaEn(x, y) {
  const el = document.elementFromPoint(x, y), c = el && el.closest("#tablero .c");
  return c ? c.dataset.sq : null;
}
function mostrarFantasma(pieza, tam, x, y) {
  const f = $("fantasma");
  f.innerHTML = ""; f.appendChild(imgPieza(pieza));
  f.style.width = f.style.height = tam + "px"; f.style.display = "block";
  f.style.left = x - tam / 2 + "px"; f.style.top = y - tam / 2 + "px";
}
let ultimaEncima = null;
function marcarEncima(sq) {
  if (sq === ultimaEncima) return;
  if (ultimaEncima) { const c = $("tablero").querySelector(`[data-sq="${ultimaEncima}"]`); if (c) c.classList.remove("encima"); }
  ultimaEncima = sq;
  if (sq) { const c = $("tablero").querySelector(`[data-sq="${sq}"]`); if (c) c.classList.add("encima"); }
}
$("tablero").addEventListener("pointerdown", async (e) => {
  const c = e.target.closest(".c"); if (!c || eligiendo) return;
  e.preventDefault();
  if (editando) return editorPointerDown(e, c.dataset.sq);
  if (verIdx !== null) {
    if (analisis) { const i = verIdx; await cortarLineaEn(i); }
    else { irA(historial.length); return; }
  }
  if (pensando && !analisis) return;
  const sq = c.dataset.sq;
  if (sel && sel !== sq && !piezaPropia(sq)) { intentar(sel, sq).then((ok) => { if (!ok) { sel = null; dibujar(false); } }); return; }
  if (!piezaPropia(sq)) { sel = null; dibujar(false); return; }
  sel = sq; dibujar(false);
  const img = $("tablero").querySelector(`[data-sq="${sq}"] .p`); if (!img) return;
  arrastre = { tipo: "juego", desde: sq, pieza: parseFen(fen).tablero[sq], x0: e.clientX, y0: e.clientY, tam: img.getBoundingClientRect().width, movio: false };
});
window.addEventListener("pointermove", (e) => {
  if (!arrastre) return;
  if (!arrastre.movio && Math.hypot(e.clientX - arrastre.x0, e.clientY - arrastre.y0) < 5) return;
  if (!arrastre.movio) {
    arrastre.movio = true;
    if (arrastre.tipo !== "paleta") { const c = $("tablero").querySelector(`[data-sq="${arrastre.desde}"]`); if (c) c.classList.add("arrastrando"); }
  }
  mostrarFantasma(arrastre.pieza, arrastre.tam, e.clientX, e.clientY);
  marcarEncima(casillaEn(e.clientX, e.clientY));
  e.preventDefault();
}, { passive: false });
async function soltar(e, cancelado) {
  if (!arrastre) return;
  const a = arrastre; arrastre = null; $("fantasma").style.display = "none"; marcarEncima(null);
  const sq = cancelado ? null : casillaEn(e.clientX, e.clientY);
  if (a.tipo !== "juego") return editorSoltar(a, sq);
  if (!a.movio) return;
  if (!sq || !(await intentar(a.desde, sq))) { if (sq && sq !== a.desde) Sonido.tocar("ilegal"); if (sq !== a.desde) sel = null; dibujar(false); }
}
window.addEventListener("pointerup", (e) => soltar(e, false));
window.addEventListener("pointercancel", (e) => soltar(e, true));
// en el iPhone, sin esto la página se desplaza mientras arrastrás una pieza
document.addEventListener("touchmove", (e) => { if (arrastre) e.preventDefault(); }, { passive: false });

async function mover(jug) {
  // de a una: si entraran dos juntas, el tablero, la lista de jugadas y el motor podrían quedar en posiciones distintas
  if (moviendo) return;
  const cortar = analisis && pensando;
  if (cortar) { ++partida; cortarMotor(); }
  const yoM = moviendo = {}, gen = partida;
  try {
    if (cortar) await reconstruir();
    const san = await motor("san", jug);
    if (gen !== partida || !(await motor("jugar", jug)) || gen !== partida) return;
    Sonido.jugada(san, true);
    historial.push(jug); sanHist.push(san); ultima = jug;
    if (await actualizar() || gen !== partida) return;
    moviendo = null;
    await turnoMotor();
  } catch (e) {} finally { if (moviendo === yoM) moviendo = null; }
}

// qué se muestra al lado de cada jugada del motor
function notaJugada(r, quien = "mk") {
  if (quien === "azar") return ` (elegida al azar entre ${r.entre} jugadas legales)`;
  if (quien === "sf") return ` (Stockfish 19 Lite, ${rival.elo ? "limitado a ELO " + rival.elo : "fuerza máxima"}; vio ${r.profundidad} jugadas de profundidad)`;
  if (quien === "sf10" || quien === "fz") return ` (${BOTS[quien].corto}, ${nivelCorto(rival)}; vio ${r.profundidad} jugadas de profundidad)`;
  if (quien === "jsce") return ` (JS Chess Engine, ${nivelCorto(rival)})`;
  const base = ` (vio ${r.profundidad} jugadas de profundidad`;
  if (nivelJuego) return base + `; nivel ${nivelJuego.nivel}, ELO ~${nivelJuego.elo})`;
  if (estilo !== "humano") return base + ")";
  if (r.mejor && r.mejor !== r.jugada) return base + `; modo humano: el modo IA habría jugado <b>${esc(r.mejorSan || r.mejor)}</b>)`;
  return base + "; modo humano)";
}

async function turnoMotor(reintento = false) {
  const gen = partida, turno = fen.split(" ")[1];
  if (analisis) { estadoTurno(); return analizar(true); }
  if (!automatico && turno === yo) { $("estado").textContent = "Tu turno."; return; }
  if (automatico && pausado) { $("estado").textContent = "Pausado. Tocá \"Seguir\" para que el motor siga jugando."; return; }
  const quien = quienJuega(turno), nom = quien === "mk" ? "MK Chess" : rivalCorto();
  pensando = true; $("estado").textContent = automatico ? `${nom} está pensando con ${turno === "w" ? "blancas" : "negras"}…` : `${nom} está pensando…`;
  const bot = { sf: SF, sf10: SF10, fz: FZ, jsce: JSCE }[quien];
  if (bot && !bot.cargado()) $("estado").textContent = `Cargando ${BOTS[quien].corto} (la primera vez baja unos ${BOTS[quien].mb})…`;
  try {
    let r;
    if (quien === "sf") r = await SF.pensar(fenInicial, historial, tiempoMs, rival.elo
      ? ["setoption name UCI_LimitStrength value true", "setoption name UCI_Elo value " + rival.elo] : ["setoption name UCI_LimitStrength value false"]);
    else if (quien === "sf10") r = await SF10.pensar(fenInicial, historial, tiempoMs, ["setoption name Skill Level value " + rival.nivel]);
    else if (quien === "fz") r = await FZ.pensar(fenInicial, historial, tiempoMs, rival.nivel);
    else if (quien === "jsce") r = await JSCE.pensar(fen, rival.nivel);
    else if (quien === "azar") r = await pensarAlAzar();
    else r = nivelJuego ? await motor("pensarNivel", nivelJuego.nivel) : estilo === "humano" ? await motor("pensarHumano", tiempoMs) : await motor("pensar", tiempoMs);
    if (gen !== partida) return;
    if (!r.jugada || !legales.includes(r.jugada)) throw new Error(nom + " devolvió una jugada inválida (" + r.jugada + ")");
    const san = await motor("san", r.jugada);
    if (r.mejor && r.mejor !== r.jugada) r.mejorSan = await motor("san", r.mejor);
    await motor("jugar", r.jugada); if (gen !== partida) return;
    Sonido.jugada(san, automatico && turno === "w");
    historial.push(r.jugada); sanHist.push(san); ultima = r.jugada; pensando = false;
    // la barra muestra solo la evaluación de MK Chess (no la de otro bot)
    if (quien === "mk" && r.puntos != null) barraEval(turno === "w" ? r.puntos : -r.puntos);
    if (await actualizar() || gen !== partida) return;
    if (automatico) {
      $("estado").innerHTML = contraOtro() ? `${nom} (${turno === "w" ? "blancas" : "negras"}) jugó <b>${san}</b>${notaJugada(r, quien)}.` : `${turno === "w" ? "Blancas" : "Negras"} jugaron <b>${san}</b>${notaJugada(r)}.`;
      setTimeout(() => { if (gen === partida && !pausado) turnoMotor(); }, 400);  // una pausa corta para poder ver cada jugada
      return;
    }
    $("estado").innerHTML = `${nom} jugó <b>${san}</b>${notaJugada(r, quien)}. Tu turno.`;
  } catch (e) {
    if (gen !== partida) return;
    pensando = false;
    if (!reintento) { partida++; turnoMotor(true); }  // un reintento automático
    else if (quien !== "mk") $("estado").innerHTML = `<b>${nom} no pudo jugar</b> (${esc(e && e.message || e)}). Tocá <b>Deshacer</b> y volvé a mover, o empezá una partida nueva.`;
  }
}

// ---------------- análisis: las 3 mejores jugadas con su línea
function textoPuntos(p) {
  if (Math.abs(p) > 31000) return (p > 0 ? "" : "-") + "M" + Math.ceil((32000 - Math.abs(p)) / 2);
  return (p > 0 ? "+" : p < 0 ? "−" : "") + Math.abs(p / 100).toFixed(1);
}
const segAnalisis = () => [0.5, 1, 2, 3, 5, 8, 12, 20][+$("tAnalisis").value - 1];
function textoSeg(s) { return String(s).replace(".", ",") + " s"; }
$("tAnalisis").oninput = () => { $("tAnalisisTxt").textContent = textoSeg(segAnalisis()); };
$("tAnalisisTxt").textContent = textoSeg(segAnalisis());
function limpiarLineas() {
  $("mejorJug").className = "jug vacio";
  $("mejorJug").innerHTML = pensando && analizandoFen === fenVista() ? "Analizando…" : "Tocá <b>Analizar</b> para ver qué jugaría MK Chess acá.";
  $("mejorEval").hidden = true; $("mejorPieza").hidden = true;
  $("lineas").innerHTML = "";
}
let lineasActuales = [];
// Lo analizado de cada posición (fen -> { lineas, seg }). El panel y las flechas muestran siempre el análisis de la
// posición que se ve en el tablero: antes, al volver atrás, quedaba la mejor jugada de otra posición.
const analizadas = new Map();
let analizandoFen = null;
function pintarAnalisis() {
  const f = fenVista(), a = analizadas.get(f);
  if (a) mostrarLineas(a.lineas, f, a.seg); else { flechas = []; lineasActuales = []; limpiarLineas(); }
}
function mostrarLineas(lineas, f, seg) {
  const turno = f.split(" ")[1], num = +(f.split(" ")[5] || 1);
  const blancas = (p) => (turno === "w" ? p : -p);
  lineasActuales = lineas;
  const b = lineas[0];
  const { tablero } = parseFen(f);
  const pieza = tablero[b.uci[0].slice(0, 2)];
  $("mejorPieza").src = `piezas/${pieza === pieza.toUpperCase() ? "w" : "b"}${pieza.toUpperCase()}.svg`; $("mejorPieza").hidden = false;
  const NOMBRES = { q: "dama", r: "torre", b: "alfil", n: "caballo" };
  const corona = (l) => l.uci[0][4] || "";
  $("mejorJug").className = "jug"; $("mejorJug").textContent = b.san[0];
  const ev = blancas(b.puntos);
  $("mejorEval").hidden = false; $("mejorEval").textContent = textoPuntos(ev); $("mejorEval").className = "pastilla" + (ev >= 0 ? " blanca" : "");
  $("lineas").innerHTML = lineas.map((l, k) => {
    let n = num, t = turno, s = "";
    l.san.forEach((m, i) => {
      if (t === "w") s += `${n}. `; else if (i === 0) s += `${n}… `;
      s += i === 0 ? `<b>${m}</b> ` : m + " ";
      if (t === "b") n++;
      t = t === "w" ? "b" : "w";
    });
    const e = blancas(l.puntos);
    return `<button type="button" class="linea" data-k="${k}" title="Profundidad ${l.profundidad}"><span class="num">${k + 1}</span><span class="ev${e >= 0 ? " blanca" : ""}">${textoPuntos(e)}</span><span class="mov">${s.trim()}${l.ahoga ? " <b>(ahoga: tablas)</b>" : ""}</span></button>`;
  }).join("") + (corona(b) && corona(b) !== "q" ? `<p class="nota"><b>Ojo: acá hay que coronar ${NOMBRES[corona(b)]}, no dama.</b></p>` : "") + `<p class="nota">Profundidad ${lineas.map((l) => l.profundidad).join(" / ")} en ${textoSeg(seg)} · evaluación desde el lado de las blancas.${analisis ? " Tocá una línea para jugar su primera jugada." : ""}</p>`;
  // las jugadas que ahogan no llevan flecha (salvo que sean la mejor: ahí empatar es lo que conviene)
  flechas = lineas.map((l, k) => ({ desde: l.uci[0].slice(0, 2), hasta: l.uci[0].slice(2, 4), n: k + 1, ahoga: l.ahoga,
    corona: corona(l) && (turno === "w" ? "w" : "b") + corona(l).toUpperCase() })).filter((x) => x.n === 1 || !x.ahoga);
  barraEval(ev);
}
$("lineas").addEventListener("click", async (e) => {
  const b = e.target.closest(".linea"); if (!b || !analisis || moviendo) return;
  const l = lineasActuales[+b.dataset.k]; if (!l) return;
  if (verIdx !== null) await cortarLineaEn(verIdx);
  mover(l.uci[0]);
});
// analiza la posición que se ve en el tablero (también si se volvió a una jugada anterior)
async function analizar(auto) {
  const i = posActual(), atras = verIdx !== null;
  if (eligiendo || editando || moviendo || (!atras && $("estado").classList.contains("fin"))) return;
  if (pensando && !analisis) return;
  if (automatico && !pausado) { $("estado").textContent = "Para analizar, primero pausá la partida."; return; }
  const f = fenVista(), seg = segAnalisis();
  if (pensando) { const g = ++partida; cortarMotor(); await reconstruir(); if (g !== partida || moviendo) return; }
  const gen = partida; pensando = true; analizandoFen = f;
  flechas = []; limpiarLineas(); dibujar();
  if (!auto && !atras) $("estado").textContent = "Analizando…";
  $("analizar").disabled = true;
  try {
    if (atras) {
      await motor("ponerFen", fenInicial);
      for (const j of historial.slice(0, i)) { if (gen !== partida) return; await motor("jugar", j); }
    }
    const r = await motor("analizar", Math.round(seg * 1000), 3);
    if (gen !== partida) return;
    for (const l of r) l.ahoga = l.uci.length === 1 && l.puntos === 0 && await motor("ahoga", l.uci[0]);
    if (gen !== partida) return;
    if (atras) await reconstruir();   // el motor vuelve a la última jugada
    if (gen !== partida) return;
    pensando = false; analizandoFen = null;
    // la 1 es la de la búsqueda más larga; las otras se ordenan por evaluación
    if (r.length) analizadas.set(f, { lineas: [r[0], ...r.slice(1).sort((a, b) => b.puntos - a.puntos)], seg });
    pintarAnalisis(); dibujar();
    if (!auto && verIdx === null && !$("estado").classList.contains("fin")) {
      estadoTurno();
      if (!analisis && fen.split(" ")[1] === yo) $("estado").textContent = "Tu turno.";
    }
  } catch (e) {
    if (gen === partida) { pensando = false; analizandoFen = null; limpiarLineas(); $("mejorJug").textContent = "No se pudo analizar. Probá de nuevo."; }
  }
  finally { $("analizar").disabled = false; }
}
$("analizar").onclick = () => analizar(false);

// Empieza una partida nueva. color: "w", "b", "m" (motor contra motor) o "a" (análisis).
// riv: contra quién (ver "rival"); en "m" con otro bot, MK Chess juega contra ese bot con un color al azar.
async function empezarPartida(f, color, ms, riv = rival) {
  const auto = color === "m", anal = color === "a";
  if (auto || anal) color = "w";
  enviarParaAprender();  // la partida anterior, aunque haya quedado sin terminar
  const gen = ++partida;
  if (pensando) cortarMotor();
  const quitar = $("promo"); if (quitar) quitar.remove(); eligiendo = false;
  if (!(await motor("ponerFen", f))) {
    // posición inválida: se vuelve a dejar la partida que había
    await reconstruir(); if (gen === partida && !analisis && fen.split(" ")[1] !== yo) turnoMotor();
    return false;
  }
  if (gen !== partida) return true;
  if (!anal) {
    rival = riv; mkColor = Math.random() < 0.5 ? "w" : "b";
    yo = color; girado = auto && riv.tipo !== "mk" ? mkColor === "b" : yo === "b";
  }
  tiempoMs = ms; fenInicial = f;
  automatico = auto; analisis = anal; pausado = false; $("pausa").hidden = !auto; $("pausa").textContent = "Pausar";
  partidaId = nuevaId(); partidaFecha = new Date().toISOString(); finMostrado = false;
  historial = []; sanHist = []; ultima = null; sel = null; fenHist = []; verIdx = null;
  analizadas.clear();
  numInicial = +(f.split(" ")[5] || 1); turnoInicial = f.split(" ")[1] || "w";
  barraEval(0);
  if (await actualizar() || gen !== partida) return true;
  Sonido.tocar("empezar");
  turnoMotor();
  return true;
}

// ---------------- ventana "Nueva partida"
let elColor = "w", laPos = "normal", fenEditor = null;
function segmento(id, alElegir) {
  $(id).querySelectorAll("button").forEach((b) => b.onclick = () => {
    $(id).querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b)); alElegir(b.dataset.v);
  });
}
function elegirPos(v) {
  laPos = v; $("nuevaError").textContent = "";
  $("segPos").querySelectorAll("button").forEach((x) => x.classList.toggle("on", x.dataset.v === v));
}
segmento("segColor", (v) => { elColor = v; pintarRival(); });
// ---------------- "Jugar contra": MK Chess (siempre elegido al abrir la ventana), otros motores o el bot al azar
let elRival = "mk", sfElo = null;  // sfElo null = fuerza máxima
try { const v = localStorage.getItem("mkSfElo"); if (v && /^\d+$/.test(v)) sfElo = Math.max(1320, Math.min(3190, +v)); } catch (e) {}
// nivel elegido para cada bot (se acuerda en este navegador)
const nivelesBot = {};
for (const k in BOTS) if (BOTS[k].niveles) nivelesBot[k] = BOTS[k].porDefecto;
try {
  const g = JSON.parse(localStorage.getItem("mkNivelBot") || "{}");
  for (const k in nivelesBot) if (BOTS[k].niveles.some((n) => n.v === g[k])) nivelesBot[k] = g[k];
} catch (e) {}
const NOTA_RIVAL = {
  mk: "Nuestro motor, con todo lo que aprendió. Abajo elegís cómo mueve y con qué ELO.",
  sf: "Stockfish 19 es otro motor, hecho por otra gente (código abierto, licencia GPL). Corre en tu aparato, en la versión liviana para navegadores (red neuronal chica), que es más débil que el Stockfish completo. No tiene nada que ver con cómo piensa MK Chess: está acá solamente como rival.",
  sf10: "Stockfish 10 es la versión de 2018 de Stockfish, de antes de que usara red neuronal: evalúa la posición con reglas escritas a mano por sus autores. Hecho por otra gente (licencia GPL), compilado para el navegador por lichess. Corre en tu aparato. Su nivel (Skill Level, de 0 a 20) lo define Stockfish: nosotros no lo medimos, así que no tiene un ELO medido.",
  fz: "Frozenight es un motor hecho por otra persona (MinusKelvin), escrito en Rust, con su propia red neuronal (licencia MIT/Apache). Corre en tu aparato. Se le baja la fuerza limitando cuántas posiciones mira por jugada. Nosotros no medimos su ELO.",
  jsce: "JS Chess Engine es un motor sencillo escrito en JavaScript (licencia MIT): mira pocas jugadas adelante y no tiene red neuronal. Sirve para empezar o practicar. Los niveles 0 a 3 los define la librería; no tiene un ELO medido.",
  azar: "Elige cualquier jugada legal, todas con la misma probabilidad. No piensa nada: sirve para probar cosas o para practicar mates. No tiene un ELO medido.",
};
function pintarRival() {
  $("segRival").querySelectorAll("button").forEach((x) => x.classList.toggle("on", x.dataset.v === elRival));
  $("notaRival").textContent = NOTA_RIVAL[elRival];
  const sim = elColor === "m", nom = elRival === "azar" ? "el bot al azar" : BOTS[elRival] ? BOTS[elRival].corto : "";
  $("txtSimular").textContent = elRival === "mk" ? "Simular sola" : elRival === "azar" ? "MK Chess vs al azar" : "MK Chess vs " + BOTS[elRival].corto;
  $("notaAuto").hidden = !sim;
  $("notaAuto").innerHTML = elRival === "mk"
    ? "El motor juega con los dos colores solo hasta el final y te dice quién gana. Podés pausarlo cuando quieras con el botón <b>Pausar</b>."
    : `MK Chess juega contra ${nom} hasta el final (el color de MK Chess se sortea) y se ve quién gana. Podés pausarlo con <b>Pausar</b>.`;
  $("opcMK").hidden = !(elRival === "mk" || sim);
  $("opcSF").hidden = elRival !== "sf";
  const b = BOTS[elRival];
  $("opcNivel").hidden = !(b && b.niveles);
  if (b && b.niveles) {
    $("etqNivel").textContent = "Nivel de " + b.corto;
    $("nivelBot").innerHTML = b.niveles.map((n) => `<option value="${n.v}"${n.v === nivelesBot[elRival] ? " selected" : ""}>${n.t}</option>`).join("");
  }
  // JS Chess Engine y el bot al azar no usan el tiempo por jugada (sí MK Chess cuando los enfrenta en "Simular")
  const sinTiempo = elRival === "azar" || elRival === "jsce";
  $("opcTiempo").hidden = sinTiempo && !sim;
  $("etqTiempo").textContent = elRival === "mk" ? "Tiempo que piensa el motor por jugada" : sim && sinTiempo ? "Tiempo que piensa MK Chess por jugada" : "Tiempo que piensa cada motor por jugada";
  pintarSf();
}
$("nivelBot").onchange = () => {
  if (!BOTS[elRival] || !BOTS[elRival].niveles) return;
  nivelesBot[elRival] = +$("nivelBot").value;
  try { localStorage.setItem("mkNivelBot", JSON.stringify(nivelesBot)); } catch (e) {}
};
function pintarSf() {
  const v = sfElo == null ? 3190 : sfElo;
  $("sfRango").value = v; $("sfNum").value = v;
  $("sfMax").classList.toggle("am", sfElo == null);
  $("sfNota").innerHTML = (sfElo == null
    ? "<b>Fuerza máxima</b>: juega lo mejor que puede en el tiempo por jugada que elijas abajo."
    : `Stockfish se limita a sí mismo a <b>ELO ${sfElo}</b> eligiendo a propósito jugadas peores. Ese número lo dice Stockfish, no lo medimos nosotros: según Stockfish, su modo limitado está calibrado a 60 s + 0,6 s por partida y anclado a la lista CCRL 40/4, la misma escala con la que medimos el ELO de MK Chess. Como esta es la versión liviana, puede jugar algo más débil que ese número.`)
    + " Va de 1320 (lo mínimo que permite Stockfish) a 3190.";
}
function ponerSf(v, guardar = true) {
  if (!Number.isFinite(v)) return;
  v = Math.round(Math.max(1320, Math.min(3190, v)));
  sfElo = v >= 3190 ? null : v;
  if (guardar) try { localStorage.setItem("mkSfElo", sfElo == null ? "" : String(sfElo)); } catch (e) {}
  pintarSf();
}
$("sfRango").oninput = () => ponerSf(+$("sfRango").value);
$("sfNum").onchange = () => ponerSf($("sfNum").value === "" ? 3190 : +$("sfNum").value);
$("sfMax").onclick = () => ponerSf(3190);
segmento("segRival", (v) => { elRival = v; pintarRival(); });
let elEstilo = "ia";
try { if (localStorage.getItem("mkEstilo") === "humano") elEstilo = "humano"; } catch (e) {}
function elegirEstilo(v) {
  elEstilo = v;
  $("segEstilo").querySelectorAll("button").forEach((x) => x.classList.toggle("on", x.dataset.v === v));
  $("notaEstilo").innerHTML = v === "humano"
    ? "Hace la misma búsqueda que el modo IA, pero entre las jugadas casi igual de buenas elige la que jugaría un humano fuerte: las que se ven a simple vista, las recapturas, enrocar y desarrollar, y cambiar piezas si va ganando. Nunca deja pasar un mate ni pasa de ganar a no ganar. Piensa un 70% más de tiempo para revisar las otras jugadas. <b>Medido:</b> en 200 partidas contra el modo IA (0,1 s por jugada) sacó el 42,8% de los puntos, unos 50 ELO menos (±35), y eligió otra jugada que la IA en 1 de cada 4."
    : "Juega siempre la jugada que su búsqueda encuentra como la más fuerte.";
}
segmento("segEstilo", (v) => { elegirEstilo(v); try { localStorage.setItem("mkEstilo", v); } catch (e) {} });
elegirEstilo(elEstilo);
segmento("segPos", elegirPos);
// ---------------- ELO de MK Chess (barrita o número; de 0 hasta el ELO actual medido)
const eloTope = () => eloMotor || 3000;
let eloPedido = null;  // null = máximo
try { const v = localStorage.getItem("mkElo"); if (v && /^\d+$/.test(v)) eloPedido = +v; } catch (e) {}
// el nivel medido más cercano al ELO pedido (o null si lo más cercano es la fuerza máxima)
function nivelElegido() {
  if (eloPedido == null || eloPedido >= eloTope() || !nivelesMedidos.length) return null;
  let mejor = null;
  for (const n of nivelesMedidos) if (!mejor || Math.abs(n.elo - eloPedido) < Math.abs(mejor.elo - eloPedido)) mejor = n;
  return Math.abs(eloTope() - eloPedido) < Math.abs(mejor.elo - eloPedido) ? null : mejor;
}
function pintarElo() {
  const tope = eloTope(), v = eloPedido == null ? tope : Math.min(tope, eloPedido);
  $("eloRango").max = $("eloNum").max = tope; $("eloRango").value = v; $("eloNum").value = v;
  $("eloMax").classList.toggle("am", eloPedido == null || eloPedido >= tope);
  const n = nivelElegido();
  let t;
  if (!n) t = `<b>Fuerza máxima</b>${eloMotor ? ` (ELO ${eloMotor}, medido contra Stockfish)` : ""}: usa el tiempo por jugada que elijas abajo.`;
  else {
    t = `Juega con el <b>nivel ${n.nivel}</b>, que en ${n.partidas.toLocaleString("es-AR")} partidas de prueba se midió en <b>${n.elo} ± ${n.error} ELO</b>. Es el nivel medido más cercano a ${eloPedido}.`;
    if (Math.abs(n.elo - eloPedido) > 150) t += ` No hay un nivel medido más cerca de ese número.`;
    t += " Con un ELO elegido, el motor no usa el tiempo de abajo ni el movimiento humano: piensa siempre lo mismo, así juega igual en cualquier aparato.";
  }
  if (!nivelesMedidos.length && eloPedido != null && eloPedido < tope) t = "Los niveles más débiles todavía se están midiendo (partidas contra Stockfish). Hasta que estén medidos, MK Chess juega con su fuerza máxima.";
  $("eloNota").innerHTML = t + " La escala es la misma que el ELO de MK Chess (la de Stockfish limitado, parecida a CCRL), no la de chess.com.";
}
function ponerElo(v, guardar = true) {
  const tope = eloTope();
  if (!Number.isFinite(v)) return;
  v = Math.round(Math.max(0, Math.min(tope, v)));
  eloPedido = v >= tope ? null : v;
  if (guardar) try { localStorage.setItem("mkElo", eloPedido == null ? "" : String(eloPedido)); } catch (e) {}
  pintarElo();
}
$("eloRango").oninput = () => ponerElo(+$("eloRango").value);
// al escribir: no se deja pasar del ELO actual ni bajar de 0
$("eloNum").oninput = () => { const t = $("eloNum").value; if (t !== "") ponerElo(+t); };
$("eloNum").onchange = () => ponerElo($("eloNum").value === "" ? eloTope() : +$("eloNum").value);
$("eloMax").onclick = () => ponerElo(eloTope());
async function cargarNiveles() {
  for (const url of [REPO_RAW_NIV + "?t=" + Date.now(), "niveles.json?t=" + Date.now()]) {
    try { const r = await fetch(url, { cache: "no-store" }); if (r.ok) { const d = await r.json(); nivelesMedidos = (d.niveles || []).filter((n) => n.partidas >= 50); break; } } catch (e) {}
  }
  pintarElo();
}
cargarNiveles();

function abrirNueva(pos) {
  elRival = "mk";  // al tocar "Nueva partida" siempre aparece elegido MK Chess (los otros motores se eligen a mano)
  pintarElo(); pintarRival();
  $("nuevaError").textContent = ""; $("nombre").value = Partidas.nombre();
  $("segPos").querySelector('[data-v="editor"]').hidden = !fenEditor;
  elegirPos(pos === "editor" && fenEditor ? "editor" : "normal");
  if (!$("dlgNueva").open) $("dlgNueva").showModal();
}
$("nueva").onclick = () => abrirNueva();
// "Empezar desde": armar la posición en el editor o sacarla de una foto. Al tocar "Jugar desde acá" en el editor,
// vuelve esta ventana con "La posición que armaste" elegida.
$("nuevaArmar").onclick = () => { $("dlgNueva").close(); abrirEditor(); };
$("nuevaFoto").onclick = () => { $("dlgNueva").close(); abrirFoto(); };
$("hNueva").onclick = () => abrirNueva();
$("cancelarNueva").onclick = () => $("dlgNueva").close();
$("dlgNueva").addEventListener("click", (e) => { if (e.target === $("dlgNueva")) $("dlgNueva").close(); });
$("empezar").onclick = async () => {
  const f = laPos === "editor" && fenEditor ? fenEditor : INICIAL;
  const nom = $("nombre").value.trim().slice(0, 24);
  if (nom) Partidas.ponerNombre(nom);
  const color = elColor === "r" ? (Math.random() < 0.5 ? "w" : "b") : elColor;
  $("empezar").disabled = true;
  try {
    if (editando) cerrarEditor(false);
    const antes = estilo, nivAntes = nivelJuego; estilo = elEstilo; nivelJuego = nivelElegido();
    const riv = elRival === "sf" ? { tipo: "sf", elo: sfElo } : nivelesBot[elRival] != null ? { tipo: elRival, nivel: nivelesBot[elRival] } : { tipo: elRival };
    const ok = await empezarPartida(f, color, +$("tiempo").value, riv);
    if (!ok) { estilo = antes; nivelJuego = nivAntes; }
    if (!ok) { $("nuevaError").textContent = "Esa posición no es válida. Revisala en el editor."; return; }
    ultimaConfig = { f, color: elColor, ms: +$("tiempo").value, riv };
    $("dlgNueva").close();
    if (!automatico && fen.split(" ")[1] === yo && !$("estado").classList.contains("fin"))
      $("estado").textContent = `Tu turno. Jugás con ${yo === "w" ? "blancas" : "negras"}.`;
  } catch (e) {} finally { $("empezar").disabled = false; }
};

async function deshacer() {
  if (editando || moviendo || !historial.length) return;
  if (automatico) return deshacerAuto();
  const gen = ++partida;
  const quitar = $("promo"); if (quitar) quitar.remove(); eligiendo = false;
  try {
    const cortado = pensando;
    if (cortado) {
      // el motor estaba pensando su respuesta (o analizando): se corta
      cortarMotor();
      if (!analisis) { historial.pop(); sanHist.pop(); }
      await reconstruir();
    }
    if (analisis) { await motor("deshacer"); historial.pop(); sanHist.pop(); }
    else {
      if (!cortado) { await motor("deshacer"); historial.pop(); sanHist.pop(); }
      if ((await motor("fen")).split(" ")[1] !== yo && historial.length) { await motor("deshacer"); historial.pop(); sanHist.pop(); }
    }
    if (gen !== partida) return;
    ultima = historial[historial.length - 1] || null; sel = null; finMostrado = false;
    await actualizar();
    if (analisis) turnoMotor();
    else if (fen.split(" ")[1] !== yo) turnoMotor(); else $("estado").textContent = "Jugada deshecha. Tu turno.";
  } catch (e) {}
}
$("deshacer").onclick = deshacer; $("hDeshacer").onclick = deshacer; $("mDeshacer").onclick = deshacer;
// motor contra motor: deshacer saca la última jugada y deja la partida en pausa
async function deshacerAuto() {
  const gen = ++partida; pausado = true; $("pausa").textContent = "Seguir";
  try {
    if (pensando) { cortarMotor(); await reconstruir(); }
    await motor("deshacer"); historial.pop(); sanHist.pop();
    if (gen !== partida) return;
    ultima = historial[historial.length - 1] || null; finMostrado = false;
    if (!(await actualizar())) $("estado").textContent = "Jugada deshecha. Pausado: tocá \"Seguir\" para que el motor siga jugando.";
  } catch (e) {}
}
$("pausa").onclick = async () => {
  if (!automatico || $("estado").classList.contains("fin")) return;
  pausado = !pausado; $("pausa").textContent = pausado ? "Seguir" : "Pausar";
  if (pausado) {
    if (pensando) { ++partida; cortarMotor(); try { await reconstruir(); } catch (e) {} }
    $("estado").textContent = "Pausado. Tocá \"Seguir\" para que el motor siga jugando.";
  } else turnoMotor();
};
function girar() { girado = !girado; sel = null; dibujar(); barraEval(ultimaEval); }
$("hGirar").onclick = girar; $("mGirar").onclick = girar;

// ---------------- botones chicos: barra de evaluación y sonido (se acuerda en este navegador)
function pintarOpciones() {
  let sinEval = false; try { sinEval = localStorage.getItem("mkchess_evalbar") === "0"; } catch (e) {}
  document.body.classList.toggle("sinEval", sinEval);
  for (const id of ["hEval", "mEval"]) { $(id).classList.toggle("apagado", sinEval); $(id).title = sinEval ? "Mostrar la barra de quién va ganando" : "Ocultar la barra de quién va ganando"; }
  const son = Sonido.activo();
  for (const id of ["hSonido", "mSonido"]) {
    $(id).classList.toggle("apagado", !son); $(id).title = son ? "Apagar el sonido de las piezas" : "Prender el sonido de las piezas";
    $(id).querySelector("use").setAttribute("href", son ? "#i-sonido" : "#i-mudo");
  }
}
function alternarEval() {
  try { localStorage.setItem("mkchess_evalbar", document.body.classList.contains("sinEval") ? "1" : "0"); } catch (e) {}
  pintarOpciones();
}
function alternarSonido() { Sonido.encender(!Sonido.activo()); pintarOpciones(); }
$("hEval").onclick = alternarEval; $("mEval").onclick = alternarEval;
$("hSonido").onclick = alternarSonido; $("mSonido").onclick = alternarSonido;
pintarOpciones();

async function copiar(texto, aviso) {
  try { await navigator.clipboard.writeText(texto); aviso("Copiado."); }
  catch (e) { prompt("Copiá esto:", texto); }
}
$("fenCopiar").onclick = () => copiar(fenVista(), (t) => { $("fenAviso").textContent = "FEN copiado."; setTimeout(() => ($("fenAviso").textContent = ""), 2000); });

// ---------------- fin de partida y lista de partidas
const esc = (t) => String(t).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
$("finSalir").onclick = () => $("dlgFin").close();
$("dlgFin").addEventListener("click", (e) => { if (e.target === $("dlgFin")) $("dlgFin").close(); });
$("finRevisar").onclick = () => { location.href = "revisar.html?id=" + encodeURIComponent(partidaId); };
$("finOtra").onclick = async () => {
  $("dlgFin").close();
  const c = ultimaConfig || { f: INICIAL, color: yo, ms: tiempoMs };
  const color = c.color === "r" ? (Math.random() < 0.5 ? "w" : "b") : c.color;
  await empezarPartida(c.f, color, c.ms, c.riv || rival);
  if (!automatico && fen.split(" ")[1] === yo && !$("estado").classList.contains("fin")) $("estado").textContent = `Tu turno. Jugás con ${yo === "w" ? "blancas" : "negras"}.`;
};
const AVISO_GUARDAR = { ok: "Partida guardada. No se va a borrar.", ya: "Esta partida ya estaba guardada.",
  lleno: "Ya tenés 5 partidas guardadas y no se pueden borrar, así que no entra otra.", no: "No se pudo guardar (el navegador no deja guardar datos)." };
function guardarPartida(id, aviso) { const r = Partidas.guardar(id); aviso(AVISO_GUARDAR[r]); listarPartidas(); if (r === "ok") nube(); return r; }
// copia en la nube de las guardadas: se puede recuperar en otro navegador con el código
async function nube() {
  const r = await Partidas.sincronizar();
  const cod = Partidas.codigo();
  if (!r.nube) { $("nubeInfo").innerHTML = "Las guardadas están en este navegador. La copia en la nube se activa cuando esté conectado el servidor."; return; }
  listarPartidas();
  $("nubeInfo").innerHTML = `Copia en la nube: ${r.enNube} de ${r.total} guardadas.${r.bajadas ? ` Se recuperaron ${r.bajadas}.` : ""} ` +
    `Tu código para recuperarlas en otro navegador: <b style="font-family:ui-monospace,monospace;color:var(--text)">${esc(cod)}</b> · <a href="#" id="otroCodigo" style="color:var(--accent)">usar otro código</a>`;
  $("otroCodigo").onclick = (e) => { e.preventDefault(); $("recuperar").hidden = false; $("codigoNube").focus(); };
}
$("usarCodigo").onclick = async () => {
  if (!Partidas.ponerCodigo($("codigoNube").value)) { $("nubeInfo").textContent = "Ese código no es válido: son 12 letras y números."; return; }
  $("recuperar").hidden = true; $("nubeInfo").textContent = "Buscando tus partidas…"; await nube();
};
async function compartir(p, aviso) {
  const url = Partidas.linkCompartir(p);
  try {
    if (navigator.share) { await navigator.share({ title: "Partida contra MK Chess", url }); return; }
  } catch (e) { if (e.name === "AbortError") return; }
  try { await navigator.clipboard.writeText(url); aviso("Link copiado: pegalo donde quieras."); }
  catch (e) { prompt("Copiá este link:", url); }
}
$("finGuardar").onclick = () => { if (guardarPartida(partidaId, (t) => ($("finAviso").textContent = t)) === "ok") $("finGuardar").disabled = true; };
$("finCompartir").onclick = () => { const p = Partidas.buscar(partidaId); if (p) compartir(p, (t) => ($("finAviso").textContent = t)); };

let tabPartidas = "recientes";
$("tabRec").onclick = () => { tabPartidas = "recientes"; listarPartidas(); };
$("tabGua").onclick = () => { tabPartidas = "guardadas"; listarPartidas(); };
function listarPartidas() {
  const d = Partidas.leer();
  $("tabRec").classList.toggle("on", tabPartidas === "recientes"); $("tabGua").classList.toggle("on", tabPartidas === "guardadas");
  $("tabGua").textContent = `Guardadas (${d.guardadas.length}/${Partidas.MAX_GUARDADAS})`;
  const lista = d[tabPartidas], guardadas = new Set(d.guardadas.map((x) => x.id));
  if (!lista.length) {
    $("listaPartidas").innerHTML = `<p class="nota">${tabPartidas === "recientes" ? "Todavía no jugaste ninguna partida en este navegador." : "Todavía no guardaste ninguna. Al terminar una partida tocá \"Guardar partida\"."}</p>`;
    return;
  }
  $("listaPartidas").innerHTML = lista.map((p) => {
    const gana = p.resultado === "1-0" ? "w" : p.resultado === "0-1" ? "b" : null;
    const [cl, letra, txt] = p.resultado === "*" ? ["s", "…", "Sin terminar"] : gana === null ? ["t", "½", "Tablas"] : p.auto ? ["t", gana === "w" ? "B" : "N", gana === "w" ? "Ganaron blancas" : "Ganaron negras"] : gana === p.color ? ["g", "G", "Ganada"] : ["p", "P", "Perdida"];
    const movs = Math.ceil(p.jugadas.length / 2);
    const fecha = new Date(p.fecha).toLocaleString("es-AR", { dateStyle: "short", timeStyle: "short" });
    return `<div class="partida" data-id="${esc(p.id)}"><div class="res ${cl}" title="${txt}">${letra}</div>
      <div class="info"><b>${txt}</b> ${p.auto ? (p.rival && p.rival !== p.nombre ? `MK Chess${p.version != null ? " v" + esc(p.version) : ""} (${p.color === "w" ? "blancas" : "negras"}) vs ${esc(p.rival)}` : `MK Chess contra sí mismo${p.version != null ? " v" + esc(p.version) : ""}`) : p.rival ? `con ${p.color === "w" ? "blancas" : "negras"} vs ${esc(p.rival)}` : `con ${p.color === "w" ? "blancas" : "negras"} vs MK Chess${p.version != null ? " v" + esc(p.version) : ""}`}<div>${fecha} · ${movs} jugada${movs === 1 ? "" : "s"}</div></div>
      <div class="acc"><button type="button" class="btn" data-a="rev">Revisar</button>${tabPartidas === "recientes" && !guardadas.has(p.id) ? `<button type="button" class="btn" data-a="gua">Guardar</button>` : ""}<button type="button" class="btn" data-a="com">Compartir</button></div></div>`;
  }).join("");
}
$("listaPartidas").addEventListener("click", (e) => {
  const b = e.target.closest("button"); if (!b) return;
  const id = b.closest(".partida").dataset.id, p = Partidas.buscar(id); if (!p) return;
  const aviso = (t) => ($("notaPartidas").textContent = t);
  if (b.dataset.a === "rev") location.href = "revisar.html?id=" + encodeURIComponent(id);
  if (b.dataset.a === "gua") guardarPartida(id, aviso);
  if (b.dataset.a === "com") compartir(p, aviso);
});
listarPartidas(); nube();

// ---------------- secciones (barra lateral)
let versionesElo = [];
function mostrarVista(v) {
  document.querySelectorAll("#lado button[data-vista]").forEach((b) => b.classList.toggle("on", b.dataset.vista === v));
  document.querySelectorAll(".vista").forEach((s) => s.classList.toggle("on", s.id === "vista" + v));
  if (v === "Elo") { graficar(versionesElo); graficarExt(); }
  window.scrollTo(0, 0);
}
document.querySelectorAll("#lado button[data-vista]").forEach((b) => (b.onclick = () => mostrarVista(b.dataset.vista)));

// ---------------- ELO
function graficar(vers) {
  graficoElo($("grafico"), $("graficoInfo"), vers.map((v) => ({ fecha: v.fecha, elo: v.elo, version: v.version })), { vacio: "El gráfico aparece cuando el motor apruebe su primera mejora.", prefijo: "Versión actual: " });
}
function graficarExt() {
  graficoElo($("graficoExt"), $("graficoExtInfo"), medicionesExt, { conBanda: true, vacio: "El gráfico aparece con la segunda medición contra Stockfish." });
}
let medicionesExt = [];
addEventListener("resize", () => { if ($("vistaElo").classList.contains("on")) { graficar(versionesElo); graficarExt(); } });

const FASES = { compilar: "preparando el motor", selfplay: "jugando partidas contra sí mismo", guardar: "guardando las partidas para aprender de ellas" };
async function estadoVivo() {
  try {
    const api = "https://api.github.com/repos/elrinodesco/MK-Chess/actions";
    const runs = await (await fetch(`${api}/workflows/entrenar.yml/runs?per_page=1`)).json();
    const run = runs.workflow_runs && runs.workflow_runs[0];
    if (!run) { $("vivo").textContent = "El entrenamiento todavía no arrancó."; return; }
    const hace = Math.round((Date.now() - new Date(run.run_started_at || run.created_at)) / 60000);
    if (run.status !== "in_progress" && run.status !== "queued") {
      if (hace > 240) { $("vivo").innerHTML = `<b>⚠ El entrenamiento está frenado:</b> la última ronda arrancó hace ${Math.round(hace / 60)} horas (lo normal es una por hora).`; return; }
      $("vivo").textContent = `Última ronda terminada (${run.conclusion === "success" ? "bien" : "con error"}). La siguiente arranca enseguida.`; return;
    }
    const jobs = await (await fetch(`${api}/runs/${run.id}/jobs?per_page=50`)).json();
    const activos = (jobs.jobs || []).filter((j) => j.status === "in_progress").map((j) => j.name.split(" ")[0]);
    const fase = Object.keys(FASES).find((f) => activos.includes(f));
    const maquinas = activos.length;
    $("vivo").innerHTML = `<b>Ronda de entrenamiento en curso</b> (empezó hace ${hace} min): ${fase ? FASES[fase] : "esperando máquinas libres"}` + (maquinas > 1 ? ` en ${maquinas} máquinas a la vez.` : ".");
  } catch (e) { $("vivo").textContent = "No pude consultar el estado del entrenamiento."; }
}

// cuántas redes se probaron sin éxito desde la última versión aprobada (se muestra tal cual)
function textoSinMejora(d, probadas) {
  const v = d.versiones[d.versiones.length - 1], dias = (Date.now() - new Date(v.fecha)) / 86400000;
  const n = probadas.filter((r) => new Date(r.fecha) > new Date(v.fecha)).length;
  if (dias < 2 || !n) return "";
  return `<b>⚠ Sin mejoras desde v${v.version}</b> (hace ${Math.round(dias)} días): se ${n === 1 ? "probó 1 red nueva" : `probaron ${n} redes nuevas`} y ninguna le ganó a la actual. El entrenamiento sigue jugando y probando.`;
}

async function cargarEloExterno() {
  let d = null;
  for (const url of [REPO_RAW_EXT + "?t=" + Date.now(), "elo_externo.json?t=" + Date.now()]) {
    try { const r = await fetch(url, { cache: "no-store" }); if (r.ok) { d = await r.json(); break; } } catch (e) {}
  }
  if (!d || !d.externo || !d.externo.length) return;
  const m = d.externo[d.externo.length - 1];
  medicionesExt = d.externo;
  if ($("vistaElo").classList.contains("on")) graficarExt();
  $("xElo").textContent = `${m.elo} ± ${m.error}`;
  eloMotor = m.elo; if (fen) barras(); pintarElo();
  $("xPart").textContent = m.partidas.toLocaleString("es-AR");
  $("xRivales").innerHTML = Object.entries(m.rivales).map(([r, v]) => `<tr><td>${r.startsWith("n") ? `Stockfish completo, ${Number(r.slice(1)).toLocaleString("es-AR")} nodos (${v.elo ?? "?"})` : r}</td><td>${v.ganadas}</td><td>${v.tablas}</td><td>${v.perdidas}</td></tr>`).join("");
  $("xNota").textContent = d.nota + ` Medición del ${new Date(m.fecha).toLocaleString("es-AR")}` + (m.version != null ? ` con la versión v${m.version}.` : ".") + " El ± es el margen de error con 95% de confianza.";
}

async function cargarElo() {
  cargarEloExterno();
  let d = null;
  for (const url of [REPO_RAW + "?t=" + Date.now(), "elo.json?t=" + Date.now()]) {
    try { const r = await fetch(url, { cache: "no-store" }); if (r.ok) { d = await r.json(); break; } } catch (e) {}
  }
  if (!d) { $("nota").textContent = "Todavía no hay datos de entrenamiento."; return; }
  const v = d.versiones[d.versiones.length - 1];
  $("sElo").textContent = Math.round(v.elo);
  $("sVer").textContent = "v" + v.version;
  versionMotor = v.version; if (fen) barras();
  $("sPart").textContent = (d.partidas_selfplay_total || 0).toLocaleString("es-AR");
  versionesElo = d.versiones;
  if ($("vistaElo").classList.contains("on")) graficar(d.versiones);
  $("nota").textContent = d.nota + " Última actualización: " + new Date(d.ultima_actualizacion).toLocaleString("es-AR") + ".";
  let probadas = [];
  for (const url of [REPO_RAW.replace("elo.json", "redes_probadas.json") + "?t=" + Date.now(), "redes_probadas.json?t=" + Date.now()]) {
    try { const r = await fetch(url, { cache: "no-store" }); if (r.ok) { probadas = await r.json(); break; } } catch (e) {}
  }
  $("sinMejora").innerHTML = textoSinMejora(d, probadas);
  const cuando = (f) => new Date(f).toLocaleString("es-AR", { dateStyle: "short", timeStyle: "short" });
  $("probadas").innerHTML = probadas.slice(-12).reverse().map((r) =>
    `<tr><td>${cuando(r.fecha)}</td><td>${r.partidas.toLocaleString("es-AR")}</td><td>${r.elo >= 0 ? "+" : ""}${r.elo.toFixed(1)} ± ${r.error.toFixed(1)}</td><td class="${r.adoptada ? "ok" : "no"}">${r.adoptada ? "Aprobada" : "Descartada"}</td></tr>`).join("") || `<tr><td colspan="4">Sin redes probadas todavía.</td></tr>`;
  $("rondas").innerHTML = (d.rondas || []).slice(-12).reverse().map((r) =>
    `<tr><td>${cuando(r.fecha)}</td><td>${(r.partidas_selfplay || 0).toLocaleString("es-AR")}</td></tr>`).join("") || `<tr><td colspan="2">Sin rondas todavía.</td></tr>`;
}

// =====================================================================
// Editor de tablero
//   edCas: 64 casillas ("." o la pieza), empezando por a8 (como en el FEN)
// =====================================================================
let editando = false, edCas = null, edTurnoV = "w", edPieza = null, borrador = false, edDudas = [], edMedio = "0", edNum = "1";
const idx = (sq) => (8 - +sq[1]) * 8 + "abcdefgh".indexOf(sq[0]);
function casillasDeFen(f) {
  const filas = (f.trim().split(/\s+/)[0] || "").split("/");
  if (filas.length !== 8) return null;
  const cas = [];
  for (const fila of filas) {
    let n = 0;
    for (const ch of fila) {
      if (/[1-8]/.test(ch)) { for (let k = 0; k < +ch; k++) cas.push("."); n += +ch; }
      else if (/[KQRBNPkqrbnp]/.test(ch)) { cas.push(ch); n++; }
      else return null;
    }
    if (n !== 8) return null;
  }
  return cas;
}
function casillasAFenSimple(cas) {
  let s = "";
  for (let r = 0; r < 8; r++) {
    let v = 0;
    for (let c = 0; c < 8; c++) { const p = cas[r * 8 + c]; if (p === ".") v++; else { if (v) s += v; v = 0; s += p; } }
    if (v) s += v;
    if (r < 7) s += "/";
  }
  return s + " " + edTurnoV + " - - 0 1";
}
function abrirEditor(desdeFen, dudas) {
  if (eligiendo) return;
  const f = desdeFen || fenVista();
  edCas = casillasDeFen(f) || casillasDeFen(INICIAL);
  const p = f.trim().split(/\s+/);
  edTurnoV = p[1] === "b" ? "b" : "w";
  edMedio = /^\d+$/.test(p[4] || "") ? p[4] : "0"; edNum = /^\d+$/.test(p[5] || "") ? p[5] : "1";
  edDudas = dudas || [];
  editando = true; document.body.classList.add("editando"); sel = null;
  if (!dudas) { $("fotoCanvas").style.display = "none"; $("fotoEstado").textContent = ""; }
  $("edError").textContent = "";
  ["K", "Q", "k", "q"].forEach((e) => delete $("e" + e).dataset.tocado);
  ponerTurno(edTurnoV);
  detalles({ turno: edTurnoV, enroques: p[2] || "-", alPaso: p[3] || "-" });
  mostrarVista("Jugar");
  dibujar(); actualizarFenEditor();
}
function cerrarEditor(redibujar = true) {
  editando = false; document.body.classList.remove("editando");
  edPieza = null; borrador = false; marcarPaleta();
  if (redibujar) { dibujar(); barraEval(ultimaEval); }
}
$("abrirEditor").onclick = () => abrirEditor();
$("fenEditar").onclick = () => abrirEditor();
$("edCancelar").onclick = () => cerrarEditor();
function dibujarEditor() {
  const t = $("tablero"); t.innerHTML = "";
  for (let i = 0; i < 64; i++) {
    const r = girado ? i >> 3 : 7 - (i >> 3), c = girado ? 7 - (i & 7) : i & 7;
    const sq = "abcdefgh"[c] + (r + 1), k = idx(sq), p = edCas[k];
    const d = document.createElement("div");
    d.className = "c " + ((r + c) % 2 ? "l" : "d") + (edDudas.includes(k) ? " duda" : "");
    d.dataset.sq = sq;
    if (p !== ".") d.appendChild(imgPieza(p));
    coordenadas(d, i, r, c);
    t.appendChild(d);
  }
  barras();
}
function cambioEditor() { dibujarEditor(); detalles(); actualizarFenEditor(); $("edError").textContent = ""; }
function ponerEn(k, p) { edCas[k] = p; edDudas = edDudas.filter((x) => x !== k); }
function editorPointerDown(e, sq) {
  const k = idx(sq), p = edCas[k];
  if (borrador) { if (p !== ".") { ponerEn(k, "."); cambioEditor(); } return; }
  if (edPieza) { ponerEn(k, edPieza); cambioEditor(); return; }
  if (p === ".") return;
  const img = $("tablero").querySelector(`[data-sq="${sq}"] .p`);
  arrastre = { tipo: "tablero", desde: sq, pieza: p, x0: e.clientX, y0: e.clientY, tam: img ? img.getBoundingClientRect().width : 50, movio: false };
}
function editorSoltar(a, sq) {
  if (!editando) return;
  if (a.tipo === "tablero") {
    if (!a.movio) { dibujarEditor(); return; }
    const k0 = idx(a.desde);
    if (!sq) { ponerEn(k0, "."); cambioEditor(); return; }  // afuera del tablero: se borra
    if (sq === a.desde) { dibujarEditor(); return; }
    ponerEn(k0, "."); ponerEn(idx(sq), a.pieza); cambioEditor();
    return;
  }
  // desde la paleta
  if (!a.movio) {  // un toque: elegir esa pieza para ir poniendo (o dejar de elegirla)
    edPieza = edPieza === a.pieza ? null : a.pieza; borrador = false; marcarPaleta(); return;
  }
  if (sq) { ponerEn(idx(sq), a.pieza); cambioEditor(); }
}
function marcarPaleta() {
  $("paleta").querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.p === edPieza));
  $("borrador").classList.toggle("on", borrador);
  $("borrador").lastChild.textContent = borrador ? "Borrador (prendido)" : "Borrador";
}
(function armarPaleta() {
  const pal = $("paleta");
  ["K", "Q", "R", "B", "N", "P", "k", "q", "r", "b", "n", "p"].forEach((p) => {
    const b = document.createElement("button"); b.type = "button"; b.dataset.p = p;
    b.title = { k: "Rey", q: "Dama", r: "Torre", b: "Alfil", n: "Caballo", p: "Peón" }[p.toLowerCase()] + (p === p.toUpperCase() ? " blanco" : " negro");
    b.appendChild(imgPieza(p));
    b.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      const r = $("tablero").querySelector(".c"), tam = r ? r.getBoundingClientRect().width : 50;
      arrastre = { tipo: "paleta", pieza: p, x0: e.clientX, y0: e.clientY, tam, movio: false };
    });
    pal.appendChild(b);
  });
})();
$("borrador").onclick = () => { borrador = !borrador; edPieza = null; marcarPaleta(); };
function edHerr(f) { return () => { if (editando) { f(); cambioEditor(); } }; }
const vaciar = edHerr(() => { edCas = Array(64).fill("."); edDudas = []; });
const inicial = edHerr(() => { edCas = casillasDeFen(INICIAL); edDudas = []; ponerTurno("w"); ["K", "Q", "k", "q"].forEach((e) => delete $("e" + e).dataset.tocado); });
$("hVaciar").onclick = vaciar; $("mVaciar").onclick = vaciar;
$("hInicial").onclick = inicial; $("mInicial").onclick = inicial;
function ponerTurno(t) {
  edTurnoV = t;
  $("edTurno").querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.v === t));
  $("edFenTurno").src = `piezas/${t}K.svg`;
}
$("edTurno").querySelectorAll("button").forEach((b) => (b.onclick = () => { ponerTurno(b.dataset.v); detalles(); actualizarFenEditor(); }));

// enroques que tienen sentido: el rey y la torre en su casilla original
function enroquesPosibles(cas) {
  return { K: cas[60] === "K" && cas[63] === "R", Q: cas[60] === "K" && cas[56] === "R",
           k: cas[4] === "k" && cas[7] === "r", q: cas[4] === "k" && cas[0] === "r" };
}
// casillas de captura al paso posibles: el rival pudo haber avanzado un peón dos casillas
// y hay un peón propio al lado para comerlo
function alPasoPosibles(cas, turno) {
  const res = [];
  for (let c = 0; c < 8; c++) {
    const col = "abcdefgh"[c];
    const [rPeon, rDest, rOrig, peonRival, peonMio] = turno === "w" ? [5, 6, 7, "p", "P"] : [4, 3, 2, "P", "p"];
    if (cas[idx(col + rPeon)] !== peonRival || cas[idx(col + rDest)] !== "." || cas[idx(col + rOrig)] !== ".") continue;
    const comen = [c - 1, c + 1].filter((x) => x >= 0 && x < 8 && cas[idx("abcdefgh"[x] + rPeon)] === peonMio).map((x) => "abcdefgh"[x] + rPeon);
    if (comen.length) res.push({ sq: col + rDest, peon: col + rPeon, desde: col + rOrig, comen });
  }
  return res;
}
// pone las opciones según el tablero; "pref" trae lo que decía el FEN (si lo había)
function detalles(pref) {
  const cas = edCas; if (!cas) return;
  const turno = edTurnoV, posibles = enroquesPosibles(cas);
  const faltan = [];
  for (const e of ["K", "Q", "k", "q"]) {
    const box = $("e" + e);
    if (pref) box.checked = pref.enroques.includes(e);
    else if (!box.dataset.tocado) box.checked = posibles[e];
    if (!posibles[e]) { box.checked = false; faltan.push(e); }
    box.disabled = !posibles[e]; $("l" + e).classList.toggle("no", !posibles[e]);
  }
  $("notaEnr").textContent = faltan.length === 4 ? "Ningún enroque es posible: los reyes o las torres no están en su casilla original."
    : "Dejá marcados solo los enroques que de verdad se pueden hacer: si el rey o esa torre ya se movieron antes, desmarcalo.";
  const ap = alPasoPosibles(cas, turno), antes = pref ? pref.alPaso : $("posAlPaso").value;
  const rival = turno === "w" ? "las negras" : "las blancas";
  $("posAlPaso").innerHTML = `<option value="-">Captura al paso: ninguna</option>` + ap.map((a) =>
    `<option value="${a.sq}">Al paso en ${a.sq} (${rival} jugaron ${a.desde}-${a.peon})</option>`).join("");
  $("posAlPaso").value = ap.some((a) => a.sq === antes) ? antes : "-";
  $("posAlPaso").disabled = !ap.length;
  $("notaAlPaso").textContent = ap.length ? "Elegí una solo si la última jugada del rival fue justo ese avance de dos casillas." : "En esta posición ningún peón puede comer al paso.";
}
function fenDelEditor() {
  const pos = casillasAFenSimple(edCas).split(" ")[0];
  const enr = ["K", "Q", "k", "q"].filter((e) => $("e" + e).checked && !$("e" + e).disabled).join("") || "-";
  const ap = $("posAlPaso").disabled ? "-" : $("posAlPaso").value;
  return `${pos} ${edTurnoV} ${enr} ${ap} ${edMedio} ${edNum}`;
}
function actualizarFenEditor() { if (document.activeElement !== $("edFen")) { $("edFen").value = fenDelEditor(); $("edFen").classList.remove("mal"); } }
$("posAlPaso").addEventListener("change", actualizarFenEditor);
["K", "Q", "k", "q"].forEach((e) => $("e" + e).addEventListener("change", () => { $("e" + e).dataset.tocado = "1"; actualizarFenEditor(); }));
$("edFen").addEventListener("input", () => {
  const v = $("edFen").value.trim(), cas = casillasDeFen(v);
  $("edFen").classList.toggle("mal", !cas);
  if (!cas) return;
  const p = v.split(/\s+/);
  edCas = cas; edDudas = [];
  ponerTurno(p[1] === "b" ? "b" : "w");
  edMedio = /^\d+$/.test(p[4] || "") ? p[4] : "0"; edNum = /^\d+$/.test(p[5] || "") ? p[5] : "1";
  ["K", "Q", "k", "q"].forEach((e) => delete $("e" + e).dataset.tocado);
  detalles({ turno: edTurnoV, enroques: p[2] || "-", alPaso: p[3] || "-" });
  dibujarEditor();
});
$("edFen").addEventListener("blur", actualizarFenEditor);
$("edCopiar").onclick = () => copiar(fenDelEditor(), () => { $("fotoEstado").textContent = "FEN copiado."; });
// revisa la posición antes de mandarla al motor, para poder decir qué está mal
function problemaPosicion(cas) {
  const n = (p) => cas.filter((x) => x === p).length;
  if (n("K") !== 1 || n("k") !== 1) return "Tiene que haber exactamente un rey blanco y un rey negro.";
  if ([...cas.slice(0, 8), ...cas.slice(56)].some((x) => x === "P" || x === "p")) return "No puede haber peones en la primera ni en la última fila.";
  if (n("P") > 8 || n("p") > 8) return "Un color no puede tener más de 8 peones.";
  return null;
}
async function usarPosicion(accion) {
  const err = problemaPosicion(edCas);
  if (err) { $("edError").textContent = err; return; }
  const f = fenDelEditor();
  if (accion === "jugar") {
    // se prueba en el motor sin tocar la partida: si es inválida, se avisa
    fenEditor = f; abrirNueva("editor"); return;
  }
  $("edAnalizar").disabled = true;
  try {
    cerrarEditor(false);
    const ok = await empezarPartida(f, "a", tiempoMs);
    if (!ok) {
      editando = true; document.body.classList.add("editando"); dibujar();
      $("edError").textContent = "Esa posición no es válida: el rey del lado que no mueve está en jaque. Cambiá quién mueve o la posición."; return;
    }
    fenEditor = f;
  } catch (e) {} finally { $("edAnalizar").disabled = false; }
}
$("edAnalizar").onclick = () => usarPosicion("analizar");
$("edJugar").onclick = () => usarPosicion("jugar");

// ---------------- Foto a FEN: el resultado se abre en el editor para revisarlo
// La foto se achica (las de la cámara del iPhone tienen 12 millones de puntos y no hace
// falta tanto) y se reconoce en un Web Worker, así la página no se traba mientras tanto.
const FOTO_MAX = 1800;
let fotoGen = 0, fotoWorker = null, fotoPend = {};
function reconocerEnWorker(base) {
  if (typeof Worker === "undefined" || typeof OffscreenCanvas === "undefined") return null;
  try {
    if (!fotoWorker) {
      fotoWorker = new Worker("foto_worker.js?v=" + VERSION);
      fotoWorker.onmessage = (e) => { const p = fotoPend[e.data.id]; delete fotoPend[e.data.id]; if (p) e.data.error ? p.mal(new Error(e.data.error)) : p.ok(e.data.res); };
      fotoWorker.onerror = (e) => { e.preventDefault(); for (const k in fotoPend) fotoPend[k].mal(new Error("worker")); fotoPend = {}; fotoWorker.terminate(); fotoWorker = null; };
    }
    const d = base.getContext("2d").getImageData(0, 0, base.width, base.height), id = ++fotoGen;
    return new Promise((ok, mal) => {
      fotoPend[id] = { ok, mal };
      fotoWorker.postMessage({ id, ancho: d.width, alto: d.height, pix: d.data.buffer }, [d.data.buffer]);
    });
  } catch (e) { return null; }
}
let fotoTurno = 0;
async function procesarFoto(archivo) {
  if (!archivo) return;
  const yoTurno = ++fotoTurno, sigo = () => yoTurno === fotoTurno;
  const estado = (t) => { if (sigo()) $("fotoEstado").textContent = t; };
  if (!editando) abrirEditor();
  estado("Abriendo la foto…"); $("fotoCanvas").style.display = "none";
  $("edAnalizar").disabled = $("edJugar").disabled = true;
  try {
    const img = new Image(), url = URL.createObjectURL(archivo);
    img.src = url;
    try { await img.decode(); } catch (e) {
      estado("No pude abrir esa imagen. Probá con una captura de pantalla (PNG o JPG) o sacá la foto de nuevo."); return;
    } finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
    if (!sigo()) return;
    const k0 = Math.min(1, FOTO_MAX / Math.max(img.naturalWidth, img.naturalHeight));
    const base = document.createElement("canvas");
    base.width = Math.max(1, Math.round(img.naturalWidth * k0)); base.height = Math.max(1, Math.round(img.naturalHeight * k0));
    const gb = base.getContext("2d", { willReadFrequently: true });
    gb.imageSmoothingQuality = "high"; gb.drawImage(img, 0, 0, base.width, base.height);
    estado("Buscando el tablero y reconociendo las piezas… (puede tardar unos segundos)");
    await new Promise((r) => setTimeout(r, 30));
    const t0 = performance.now();
    let res = null;
    const enWorker = reconocerEnWorker(base);
    if (enWorker) { try { res = await enWorker; } catch (e) { res = null; } }
    if (!sigo()) return;
    if (!res) res = await reconocerFoto(base);  // si el navegador no tiene Worker con OffscreenCanvas
    if (!sigo()) return;
    // se muestra solo la zona del tablero (con un margen), no la captura entera
    const R = res.rect, rw = R.ladoX || R.lado, rh = R.ladoY || R.lado, mg = 0.08 * Math.max(rw, rh);
    const sx = Math.max(0, R.x - mg), sy = Math.max(0, R.y - mg);
    const sw = Math.min(base.width, R.x + rw + mg) - sx, sh = Math.min(base.height, R.y + rh + mg) - sy;
    const cv = $("fotoCanvas"), k = Math.min(1, 600 / sw); cv.width = Math.round(sw * k); cv.height = Math.round(sh * k);
    const g = cv.getContext("2d"); g.drawImage(base, sx, sy, sw, sh, 0, 0, cv.width, cv.height);
    g.strokeStyle = "#f3c34d"; g.lineWidth = 3; g.strokeRect((R.x - sx) * k, (R.y - sy) * k, rw * k, rh * k);
    cv.style.display = "block";
    abrirEditor(casillasAFenSimple(res.casillas).split(" ")[0] + " w - - 0 1", res.dudosas.slice());
    ["K", "Q", "k", "q"].forEach((e) => delete $("e" + e).dataset.tocado); detalles(); actualizarFenEditor();
    estado(`Tablero encontrado (recuadro amarillo) y piezas reconocidas en ${(Math.round(performance.now() - t0) / 1000).toFixed(1).replace(".", ",")} s.` +
      (res.girado ? " La foto estaba desde el lado de las negras: la giré." : "") +
      (res.dudosas.length ? ` ${res.dudosas.length} casilla(s) con dudas (borde rojo).` : "") + " Revisá el tablero y corregí lo que haga falta. Fijate también quién mueve.");
  } catch (e) {
    estado("Algo falló al leer la foto (" + (e && e.message || e) + "). Probá de nuevo o con otra captura.");
  } finally { if (sigo()) $("edAnalizar").disabled = $("edJugar").disabled = false; }
}
// "Foto": ventanita con dos opciones, pegar una imagen copiada o elegir un archivo
function abrirFoto() { $("fotoPegarError").textContent = ""; if (!$("dlgFoto").open) $("dlgFoto").showModal(); }
$("abrirFoto").onclick = abrirFoto; $("edFoto").onclick = abrirFoto;
$("fotoCerrar").onclick = () => $("dlgFoto").close();
$("dlgFoto").addEventListener("click", (e) => { if (e.target === $("dlgFoto")) $("dlgFoto").close(); });
$("fotoElegir").onclick = () => { $("dlgFoto").close(); $("fotoArchivo").click(); };
$("fotoPegar").onclick = async () => {
  const err = (t) => ($("fotoPegarError").textContent = t);
  err("");
  if (!navigator.clipboard || !navigator.clipboard.read) {
    err("Este navegador no deja leer imágenes copiadas con un botón. Probá con Ctrl+V (en la compu) o con \"Elegir foto\".");
    return;
  }
  try {
    const items = await navigator.clipboard.read();
    for (const it of items) {
      const tipo = it.types.find((t) => t.startsWith("image/"));
      if (tipo) {
        const blob = await it.getType(tipo);
        $("dlgFoto").close();
        procesarFoto(blob);
        return;
      }
    }
    err("Lo que tenés copiado no es una imagen. Copiá la foto o la captura del tablero y volvé a tocar \"Pegar foto copiada\".");
  } catch (e) {
    if (e && e.name === "NotAllowedError") err("El navegador no dio permiso para leer lo copiado. Volvé a tocar el botón y, si aparece \"Pegar\" o \"Permitir\", tocalo.");
    else err("No pude leer lo copiado (" + (e && e.message || e) + "). Probá con \"Elegir foto\".");
  }
};
$("fotoArchivo").onchange = (e) => { const f = e.target.files[0]; e.target.value = ""; procesarFoto(f); };
document.addEventListener("paste", (e) => {
  const it = [...(e.clipboardData?.items || [])].find((i) => i.type.startsWith("image/"));
  if (it) { e.preventDefault(); if ($("dlgFoto").open) $("dlgFoto").close(); procesarFoto(it.getAsFile()); return; }
  // pegar un FEN fuera de un campo de texto lo abre en el editor
  if (e.target.closest && e.target.closest("input, textarea")) return;
  const txt = (e.clipboardData?.getData("text") || "").trim();
  if (casillasDeFen(txt)) { e.preventDefault(); abrirEditor(txt); }
});

// ---------------- arranque
(async () => {
  girado = false; partidaId = nuevaId(); partidaFecha = new Date().toISOString();
  $("pausa").hidden = true;
  await actualizar();
  limpiarLineas();
  $("estado").textContent = "Tu turno. Jugás con blancas. Para elegir color tocá \"Nueva partida\"; para armar otra posición, \"Editar tablero\".";
  const q = new URLSearchParams(location.search);
  if (q.get("fen")) {
    const f = q.get("fen");
    history.replaceState(null, "", location.pathname);
    if (casillasDeFen(f)) {
      abrirEditor(f);
      fenEditor = fenDelEditor();
      elRival = "mk";  // desde un ejercicio o el Laboratorio se sigue contra MK Chess
      abrirNueva("editor");
      const modo = q.get("modo") === "simular" ? "m" : /^[wb]$/.test(q.get("color") || "") ? q.get("color") : (f.split(" ")[1] === "b" ? "b" : "w");
      // ELO pedido desde un ejercicio (el del rival de esa partida); se puede cambiar con la barra antes de empezar
      if (/^\d+$/.test(q.get("elo") || "")) { const e = +q.get("elo"); ponerElo(e, false); setTimeout(() => ponerElo(e, false), 1500); }
      $("segColor").querySelector(`button[data-v="${modo}"]`).click();
    }
  }
  cargarElo(); setInterval(cargarElo, 30000);
  estadoVivo(); setInterval(estadoVivo, 120000);
})();

// todas las ventanas: botón ✕ arriba a la derecha (tocar afuera también las cierra)
document.querySelectorAll("dialog").forEach((d) => {
  const x = document.createElement("button");
  x.type = "button"; x.className = "cerrarX"; x.textContent = "✕"; x.title = "Cerrar"; x.setAttribute("aria-label", "Cerrar");
  x.onclick = () => d.close();
  d.prepend(x);
});
