// MK Chess - Laboratorio: un asistente de ajedrez propio, sin inteligencia artificial de afuera.
// Entiende preguntas escritas en español con reglas (palabras clave, números, nombres de aperturas y jugadas)
// y contesta con datos reales: tus partidas de chess.com y Lichess analizadas por MK Chess, la base de ejercicios
// de Lichess (CC0) y el motor MK Chess. Todo corre en el navegador: es gratis y sin límite.
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const SITIO = { chesscom: "chess.com", lichess: "Lichess" };

// ---------------- cuentas (una por sitio)
const CUENTAS = "mkchess_cuentas";
function cuentas() {
  let c = {}; try { c = JSON.parse(localStorage.getItem(CUENTAS)) || {}; } catch (e) {}
  try { const v = JSON.parse(localStorage.getItem(CUENTA)); if (v && v.usuario && !c[v.sitio]) c[v.sitio] = v.usuario; } catch (e) {}
  return c;
}
function guardarCuenta(sitio, u) { const c = cuentas(); c[sitio] = u; try { localStorage.setItem(CUENTAS, JSON.stringify(c)); } catch (e) {} }

// ---------------- chat
function decir(html, quien = "mk") {
  const d = document.createElement("div");
  d.className = "msj " + quien;
  d.innerHTML = (quien === "mk" ? '<div class="quien">MK Chess</div>' : "") + html;
  $("mensajes").appendChild(d);
  d.scrollIntoView({ behavior: "smooth", block: "nearest" });
  return d;
}
function cambiar(d, html) { d.innerHTML = '<div class="quien">MK Chess</div>' + html; d.scrollIntoView({ behavior: "smooth", block: "nearest" }); }
const EJEMPLOS = [
  "Mis últimos 3 errores en las últimas 5 partidas de chess.com y la última de Lichess",
  "Analizá mis últimas 3 partidas",
  "Quiero un ejercicio de medio juego en la Caro-Kann",
  "Un ejercicio de horquilla difícil",
  "¿Qué defensa uso contra el gambito de dama?",
  "¿Qué juego si me hacen 1.e4 e5 2.Cf3 Cc6 3.Ac4?",
  "Mi usuario de Lichess es tuUsuario",
];
$("ejemplos").innerHTML = EJEMPLOS.map((e) => `<button type="button">${esc(e)}</button>`).join("");
$("ejemplos").onclick = (e) => { const b = e.target.closest("button"); if (!b) return; $("texto").value = b.textContent; $("texto").focus(); };
$("texto").addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); $("escribir").requestSubmit(); } });
let ocupado = false, pendiente = null;
$("escribir").onsubmit = async (e) => {
  e.preventDefault();
  const t = $("texto").value.trim(); if (!t || ocupado) return;
  $("texto").value = ""; decir(esc(t), "yo"); $("ejemplos").hidden = true;
  ocupado = true; $("bEnviar").disabled = true;
  try { await responder(t); } catch (err) { decir(`<p>Algo falló: ${esc(err.message || err)}. Probá de nuevo.</p>`); console.error(err); }
  ocupado = false; $("bEnviar").disabled = false;
};

// ---------------- hablar en vez de escribir (reconocimiento de voz del navegador; en el iPhone, el de Apple)
(() => {
  const Rec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Rec) return;   // navegador sin reconocimiento de voz: queda solo el teclado
  const b = $("bVoz"); b.hidden = false;
  let rec = null, texto = "";
  b.onclick = () => {
    if (rec) { rec.stop(); return; }
    rec = new Rec(); rec.lang = "es-AR"; rec.interimResults = true; rec.continuous = false;
    texto = ""; b.classList.add("oye"); $("texto").placeholder = "Te escucho… hablá";
    rec.onresult = (e) => { texto = [...e.results].map((r) => r[0].transcript).join(" "); $("texto").value = texto; };
    rec.onerror = (e) => { if (e.error === "not-allowed" || e.error === "service-not-allowed") decir("<p>No tengo permiso para usar el micrófono. En el iPhone: <b>Ajustes → Safari → Micrófono → Preguntar</b> (o Permitir) y volvé a tocar 🎤.</p>"); };
    rec.onend = () => {
      rec = null; b.classList.remove("oye"); $("texto").placeholder = "Escribí tu pregunta…";
      if (texto.trim() && !ocupado) $("escribir").requestSubmit();
    };
    try { rec.start(); } catch (e) { rec = null; b.classList.remove("oye"); }
  };
})();

// ---------------- entender el texto
const NUMEROS = { un: 1, una: 1, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10, once: 11, doce: 12, quince: 15, veinte: 20 };
const NUM = "(\\d+|" + Object.keys(NUMEROS).join("|") + ")";
const aNum = (x) => (/^\d+$/.test(x) ? +x : NUMEROS[x]);
const normal = (t) => sinAcentos(t).replace(/[¿?¡!,;]/g, " ").replace(/\s+/g, " ").trim();
const RE_SITIO = /\b(chess\s?\.?\s?com|chesscom|chess|lichess|liches|lichees|lichess\.org)\b/g;
const sitioDe = (x) => (/^li/.test(x) ? "lichess" : "chesscom");

// pedidos de partidas: "las últimas 5 partidas de chess.com y la última de Lichess"
function pedidosDePartidas(t) {
  const out = [], marcas = [...t.matchAll(RE_SITIO)];
  let desde = 0;
  for (const m of marcas) {
    const tramo = t.slice(desde, m.index);
    out.push({ sitio: sitioDe(m[1]), n: cuantasPartidas(tramo) });
    desde = m.index + m[0].length;
  }
  if (!marcas.length) out.push({ sitio: null, n: cuantasPartidas(t) });
  // "en chess.com y lichess" sin número en el segundo: usa el mismo número
  for (let i = 1; i < out.length; i++) if (out[i].n == null) out[i].n = out[i - 1].n;
  const vistos = new Set();
  return out.filter((p) => { const k = p.sitio || "-"; if (vistos.has(k)) return false; vistos.add(k); return true; });
}
function cuantasPartidas(tramo) {
  let m = tramo.match(new RegExp(NUM + "\\s+(?:ultim[ao]s\\s+)?partidas?\\b")); if (m) return aNum(m[1]);
  m = tramo.match(new RegExp("ultim[ao]s\\s+" + NUM + "\\b")); if (m) return aNum(m[1]);
  if (/\bultim[ao]\b/.test(tramo)) return 1;
  return null;
}
function cuantosErrores(t) {
  let m = t.match(new RegExp(NUM + "\\s+(?:ultimos\\s+|peores\\s+|primeros\\s+)?(?:errores|error|equivocaciones|fallas)\\b"));
  if (m) return { n: aNum(m[1]), resto: t.replace(m[0], " ") };
  m = t.match(new RegExp("(?:errores|error)\\s+" + NUM + "\\b")); if (m && !/partida/.test(t.slice(m.index + m[0].length, m.index + m[0].length + 12))) return { n: aNum(m[1]), resto: t.replace(m[0], " ") };
  if (/\b(mi|el)\s+(ultimo|peor)\s+error\b/.test(t)) return { n: 1, resto: t.replace(/\b(mi|el)\s+(ultimo|peor)\s+error\b/, " ") };
  return { n: null, resto: t };
}

// jugadas escritas en el texto: "1.e4 e5 2.Cf3", "peón d4", "caballo f3", "enroque corto" (notación española o inglesa)
const PIEZA_ES = { C: "N", A: "B", T: "R", D: "Q", R: "K" };
function jugadaDeToken(P, tok) {
  let t = tok.replace(/[!?]+$/, "").replace(/^0-0-0$/, "O-O-O").replace(/^0-0$/, "O-O");
  if (/^[A-H][1-8]$/.test(t)) t = t.toLowerCase();                       // "D4" = peón d4
  if (!/^(O-O(-O)?|[KQRBNCATD]?[a-h]?[1-8]?x?[a-h][1-8](=?[QRBNCATD])?[+#]?)$/.test(t)) return null;
  const ingles = t.replace(/^[CATDR](?=[a-h1-8x])/, (c) => PIEZA_ES[c]).replace(/=?([CATD])$/, (x, c) => "=" + PIEZA_ES[c]);
  return Ajedrez.desdeSan(P, ingles) || Ajedrez.desdeSan(P, t);
}
function jugadasEnTexto(texto) {
  const t = " " + sinAcentos(texto) + " ";
  const conPalabras = t.replace(/\benroque largo\b/g, " O-O-O ").replace(/\benroque( corto)?\b/g, " O-O ")
    .replace(/\b(peon|caballo|alfil|torre|dama|reina|rey)\s+(?:a\s+|en\s+|de\s+)?(?:x\s*)?([a-h])\s?([1-8])\b/g, (m, p, f, r) => " " + ({ peon: "", caballo: "N", alfil: "B", torre: "R", dama: "Q", reina: "Q", rey: "K" }[p]) + f + r + " ");
  // los tokens originales conservan las mayúsculas (C, A, T, D, R)
  const orig = (" " + texto + " ").replace(/\d+\.(\.\.)?/g, " ");
  const toks = (conPalabras === t ? orig : conPalabras.replace(/\d+\.(\.\.)?/g, " ")).split(/[\s,;()]+/).filter(Boolean);
  let P = Ajedrez.leerFen(Ajedrez.INICIAL), mejor = [], actual = [];
  for (const tok of toks) {
    const u = jugadaDeToken(P, tok);
    if (u) { actual.push({ u, san: Ajedrez.san(P, u) }); P = Ajedrez.jugar(P, u); if (actual.length > mejor.length) mejor = actual.slice(); }
    else if (actual.length && /^[a-z]{3,}$/i.test(tok) && !/^(y|e|luego|despues|blancas?|negras?|juega|juegan|jugo|con|el|la)$/i.test(tok)) { /* palabra cualquiera: corta la secuencia */ actual = []; P = Ajedrez.leerFen(Ajedrez.INICIAL); }
  }
  return mejor;
}
function jugadasDeApertura(ap) {
  let P = Ajedrez.leerFen(Ajedrez.INICIAL); const out = [];
  for (const s of ap.jugadas) { const u = Ajedrez.desdeSan(P, s); if (!u) break; out.push({ u, san: Ajedrez.san(P, u) }); P = Ajedrez.jugar(P, u); }
  return out;
}
const RE_FEN = /([rnbqkpRNBQKP1-8]+\/){7}[rnbqkpRNBQKP1-8]+\s+[wb]\s+(-|[KQkq]+)\s+(-|[a-h][36])(\s+\d+\s+\d+)?/;

const TEMAS_ES = [
  [/horquilla|ataque doble|tenedor/, "fork"], [/clavada|clavar/, "pin"], [/pincho|enfilada|rayos? x/, "skewer"],
  [/jaque doble/, "doubleCheck"], [/jaque (a la )?descubiert/, "discoveredCheck"], [/descubiert/, "discoveredAttack"],
  [/mate en (1|uno)\b/, "mateIn1"], [/mate en (2|dos)\b/, "mateIn2"], [/mate en (3|tres)\b/, "mateIn3"], [/mate en (4|cuatro)\b/, "mateIn4"],
  [/mate del pasillo|pasillo/, "backRankMate"], [/mate de la coz|ahogado de caballo|coz/, "smotheredMate"], [/\bmate\b|jaque mate/, "mate"],
  [/sacrificio|sacrificar/, "sacrifice"], [/pieza colgada|colgad|indefens|regalad/, "hangingPiece"], [/subpromo|coronar (un )?caballo/, "underPromotion"],
  [/corona|promoci/, "promotion"], [/desviaci|desviar/, "deflection"], [/atracci|atraer/, "attraction"], [/interferencia/, "interference"],
  [/intermedia|zwischenzug/, "intermezzo"], [/zugzwang/, "zugzwang"], [/pieza atrapada|atrapad/, "trappedPiece"], [/despeje|despejar/, "clearance"],
  [/peon pasado|peon avanzado/, "advancedPawn"], [/ataque al rey|ataque en el flanco de rey/, "kingsideAttack"], [/flanco de dama/, "queensideAttack"],
  [/al paso/, "enPassant"], [/movimiento tranquilo|jugada tranquila|silenciosa/, "quietMove"], [/defensiv|defender|salvar/, "defensiveMove"],
  [/igualdad|tablas/, "equality"], [/captura|cambio de piezas/, "capturingDefender"],
];
const FINALES = [[/final(es)? de torre/, "rookEndgame"], [/final(es)? de alfil/, "bishopEndgame"], [/final(es)? de peon/, "pawnEndgame"],
  [/final(es)? de caballo/, "knightEndgame"], [/final(es)? de dama/, "queenEndgame"], [/final(es)? de dama y torre/, "queenRookEndgame"]];
function faseDe(t) {
  for (const [re, s] of FINALES) if (re.test(t)) return s;
  if (/medio ?juego|mediojuego|medio de la partida|juego medio/.test(t)) return "middlegame";
  if (/\bfinal(es)?\b/.test(t)) return "endgame";
  if (/\bapertura\b/.test(t) && !/\bapertura (de|del|italiana|espanola|escocesa|inglesa|vienesa|reti|bird|larsen|ponziani)\b/.test(t)) return "opening";
  return null;
}
function temaDe(t) { for (const [re, s] of TEMAS_ES) if (re.test(t)) return s; return null; }
function dificultadDe(t) {
  let m = t.match(/(?:nivel|dificultad)\s+(\d+)/); if (m) return Math.max(1, Math.min(10, +m[1]));
  if (/muy dificil|dificilisim/.test(t)) return 9; if (/dificil|complicad|avanzad/.test(t)) return 7;
  if (/muy facil|facilit/.test(t)) return 2; if (/facil|sencill|principiante/.test(t)) return 3;
  return null;
}

async function responder(texto) {
  const t = normal(texto);
  // ¿contesta una pregunta mía (el usuario de un sitio)?
  if (pendiente && pendiente.tipo === "usuario" && /^@?[A-Za-z0-9_-]{2,30}$/.test(texto.trim())) {
    guardarCuenta(pendiente.sitio, texto.trim().replace(/^@/, ""));
    decir(`<p>Listo, guardé <b>${esc(texto.trim())}</b> como tu usuario de ${SITIO[pendiente.sitio]}.</p>`);
    const p = pendiente; pendiente = null;
    return p.seguir ? responder(p.seguir) : null;
  }
  // "mi usuario de lichess es X"
  const mu = texto.match(/(?:usuario|cuenta|nick|perfil|nombre|soy)[^\n]*?\b(chess\s?\.?\s?com|chesscom|lichess|liches)\b\s*(?:es|:|=)?\s*@?([A-Za-z0-9_-]{2,30})\s*\.?$/i)
    || texto.match(/\b(chess\s?\.?\s?com|chesscom|lichess|liches)\b[^\n]*?(?:usuario|cuenta|soy)\s*(?:es|:|=)?\s*@?([A-Za-z0-9_-]{2,30})\s*\.?$/i);
  if (mu && !/^(es|de|en)$/i.test(mu[2])) {
    const sitio = sitioDe(sinAcentos(mu[1])); guardarCuenta(sitio, mu[2]);
    decir(`<p>Listo, guardé <b>${esc(mu[2])}</b> como tu usuario de ${SITIO[sitio]}. Ahora podés preguntarme por tus partidas.</p>`);
    pendiente = null; return;
  }
  const fen = texto.match(RE_FEN);
  if (fen) return analizarPosicion(fen[0].trim());
  const quiereEj = /ejercicio|puzzle|problema|practicar|entrenar|tactica para|ponme|dame uno/.test(t);
  const quiereDef = /defensa|defender|defiendo|respondo|responder|contesto|contestar|que (juego|hago|muevo|conviene)|contra (el|la|los|las|1|un|una)|me (juegan|hacen|abren|salen)|como (juego|respondo|enfrento)|mejor jugada/.test(t);
  const quiereErr = /error|errores|equivoc|blunder|falle|metidas? de pata|mal jugad|regal/.test(t);
  const quiereAn = /analiz|revis|como jugue|mis partidas|mi partida|ultima partida|ultimas partidas|resumen|precision/.test(t);
  if (quiereEj) return ejercicio(texto, t);
  if (quiereErr) return errores(t, texto);
  if (quiereDef) return defensa(texto, t);
  if (quiereAn) return analizarPartidas(t, texto);
  const jug = jugadasEnTexto(texto), ap = aperturaEnTexto(texto);
  if (jug.length || ap) return defensa(texto, t);
  ayuda();
}
function ayuda() {
  $("ejemplos").hidden = false;
  decir(`<p>Soy el asistente de MK Chess. Solo sé de ajedrez, y entiendo preguntas como estas:</p><ul>
    <li><b>Tus errores:</b> "mis últimos 3 errores en las últimas 5 partidas de chess.com y la última de Lichess".</li>
    <li><b>Tus partidas:</b> "analizá mis últimas 3 partidas de Lichess".</li>
    <li><b>Ejercicios a pedido:</b> "un ejercicio de medio juego en la Caro-Kann", "horquilla difícil", "final de torres". Si no hay ninguno en la base, lo diseño yo.</li>
    <li><b>Aperturas:</b> "¿qué defensa uso contra el gambito de dama?", "¿qué juego si me hacen 1.e4 e5 2.Cf3?".</li>
    <li><b>Una posición:</b> pegá un FEN y te digo las mejores jugadas.</li></ul>
    <p class="nota">No uso inteligencia artificial de afuera: entiendo palabras clave, números, nombres de aperturas y jugadas, y todo lo calcula MK Chess en tu teléfono.</p>`);
}

// ---------------- motor (varios en paralelo para analizar partidas)
let motores = [];
function motoresListos(n) { while (motores.length < n) motores.push(crearMotor()); return motores.slice(0, n); }
const M = () => motoresListos(1)[0];
const cantMotores = () => Math.max(1, Math.min(3, (navigator.hardwareConcurrency || 2) - 1));

// ---------------- tablero
const T = Tablero($("tablero"), { alMover, coronacion: (cand) => EJ && EJ.sol[EJ.i] && cand.find((u) => u === EJ.sol[EJ.i]) });
let girado = false, VISTA = null;  // VISTA: { fens, ucis, sans, i, flechas(i), texto }
let EJ = null;                     // ejercicio en curso
function mostrarLinea(v, mover = true) {
  EJ = null; $("bPista").hidden = $("bSolucion").hidden = true; $("estadoEj").textContent = ""; $("estadoEj").className = "";
  VISTA = v; girado = v.girado != null ? v.girado : girado;
  $("cap").innerHTML = v.texto || ""; pintarVista();
  if (mover) $("zonaTablero").scrollIntoView({ behavior: "smooth", block: "start" });
}
function pintarVista() {
  const v = VISTA; if (!v) return;
  T.poner(v.fens[v.i], { girado, ultima: v.i > 0 ? v.ucis[v.i - 1] : v.ultima || null, flechas: v.flechas ? v.flechas(v.i) : [] });
  $("linea").innerHTML = v.sans.length ? (v.titulo ? esc(v.titulo) + " " : "") + v.sans.map((s, k) => `<b data-k="${k + 1}" class="${k + 1 === v.i ? "on" : ""}">${esc(s)}</b>`).join(" ") : "";
}
$("linea").onclick = (e) => { const b = e.target.closest("b[data-k]"); if (!b || !VISTA) return; VISTA.i = +b.dataset.k; pintarVista(); };
$("bAtras").onclick = () => { if (VISTA && VISTA.i > 0) { VISTA.i--; pintarVista(); } };
$("bAdelante").onclick = () => { if (VISTA && VISTA.i < VISTA.fens.length - 1) { VISTA.i++; pintarVista(); } };
$("bChat").onclick = () => $("escribir").scrollIntoView({ behavior: "smooth", block: "end" });
$("bGirar").onclick = () => { girado = !girado; if (EJ) T.poner(T.fen, { girado, ultima: EJ.ultima }); else pintarVista(); };
function lineaDesde(fen, ucis) {
  let P = Ajedrez.leerFen(fen); const fens = [fen], sans = [], buenas = [];
  for (const u of ucis) { if (!Ajedrez.legales(P).includes(u)) break; sans.push(Ajedrez.san(P, u)); P = Ajedrez.jugar(P, u); fens.push(Ajedrez.fen(P)); buenas.push(u); }
  return { fens, sans, ucis: buenas };
}
const VERDE = "rgba(87,199,133,.9)", ROJO = "rgba(229,103,93,.9)", AZUL = "rgba(76,130,240,.9)", AMARILLO = "rgba(243,195,77,.9)";
mostrarLinea({ fens: [Ajedrez.INICIAL], ucis: [], sans: [], i: 0, texto: "Acá MK Chess te muestra las posiciones, los errores y las jugadas que te explica." }, false);

// ---------------- traer y analizar partidas
const DIAS = 120;
async function traer(sitio, n) {
  const u = cuentas()[sitio];
  const desde = Date.now() - DIAS * 864e5;
  const g = sitio === "lichess" ? await partidasLichess(u, desde, Math.max(n, 1)) : await partidasChesscom(u.toLowerCase(), desde, n);
  return g.sort((a, b) => b.fecha - a.fecha).slice(0, n).map((x) => ({ ...x, sitio }));
}
// pide los usuarios que falten; devuelve false si hay que esperar la respuesta
function faltanCuentas(pedidos, textoOriginal) {
  const c = cuentas();
  for (const p of pedidos) {
    if (!p.sitio) {
      const hay = ["chesscom", "lichess"].filter((s) => c[s]);
      if (!hay.length) { pendiente = { tipo: "usuario", sitio: "chesscom", seguir: textoOriginal }; decir(`<p>¿Cuál es tu usuario de <b>chess.com</b>? Escribilo y sigo. (Si jugás en Lichess, escribí "mi usuario de Lichess es …").</p>`); return true; }
      continue;
    }
    if (!c[p.sitio]) { pendiente = { tipo: "usuario", sitio: p.sitio, seguir: textoOriginal }; decir(`<p>¿Cuál es tu usuario de <b>${SITIO[p.sitio]}</b>? Escribilo y sigo.</p>`); return true; }
  }
  return false;
}
function expandir(pedidos, porDefecto) {
  const c = cuentas(), out = [];
  for (const p of pedidos) {
    if (p.sitio) out.push({ sitio: p.sitio, n: Math.min(30, p.n || porDefecto) });
    else for (const s of ["chesscom", "lichess"]) if (c[s]) out.push({ sitio: s, n: Math.min(30, p.n || porDefecto) });
  }
  return out;
}
async function juntarPartidas(pedidos, aviso) {
  const todas = [], problemas = [];
  for (const p of pedidos) {
    cambiar(aviso, `<p>Buscando tus últimas ${p.n} partida${p.n === 1 ? "" : "s"} de ${SITIO[p.sitio]}…</p>`);
    try { const g = await traer(p.sitio, p.n); todas.push(...g); if (g.length < p.n) problemas.push(`En ${SITIO[p.sitio]} encontré ${g.length} partida${g.length === 1 ? "" : "s"} de los últimos ${DIAS} días (pediste ${p.n}).`); }
    catch (e) { problemas.push(`No pude traer las partidas de ${SITIO[p.sitio]} (${esc(cuentas()[p.sitio])}): ${esc(e.message)}.`); }
  }
  return { todas, problemas };
}
async function analizarTodas(G, aviso) {
  const falta = G.filter((g) => !analisis(g) && leida(g));
  if (!falta.length) return;
  let hechas = 0;
  const pintar = () => cambiar(aviso, `<p>MK Chess está analizando ${falta.length} partida${falta.length === 1 ? "" : "s"} (${hechas} de ${falta.length} listas). Las que ya analizó quedan guardadas.</p><div class="barra"><i style="width:${(100 * hechas) / falta.length}%"></i></div>`);
  pintar();
  const cola = falta.slice();
  await Promise.all(motoresListos(Math.min(cantMotores(), falta.length)).map(async (Mo) => {
    while (cola.length) { const g = cola.shift(); await analizarPartida(Mo, g); hechas++; pintar(); }
  }));
}
const fechaLarga = (ms) => new Date(ms).toLocaleDateString("es-AR", { day: "numeric", month: "short" }) + " " + new Date(ms).toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit" });
const coma = (x, d = 1) => x.toLocaleString("es-AR", { minimumFractionDigits: d, maximumFractionDigits: d });
const resTxt = (g) => (g.res === 1 ? "ganaste" : g.res === 0.5 ? "tablas" : "perdiste");

// ---------------- 1) tus errores
async function errores(t, texto) {
  const { n: nErr, resto } = cuantosErrores(t);
  const pedidos = pedidosDePartidas(resto);
  if (faltanCuentas(pedidos, texto)) return;
  const soloGraves = /grave|blunder|peor/.test(t);
  const aviso = decir("<p>Un momento…</p>");
  const { todas, problemas } = await juntarPartidas(expandir(pedidos, 5), aviso);
  if (!todas.length) { cambiar(aviso, `<p>${problemas.join(" ") || "No encontré partidas."}</p>`); return; }
  await analizarTodas(todas, aviso);
  const lista = [];
  for (const g of todas) {
    const E = estudiar(g); if (!E) continue;
    for (const j of E.jug) if (j.mia && j.perdida >= (soloGraves ? 0.2 : 0.1) && j.pv.length) lista.push({ g, E, j });
  }
  lista.sort((a, b) => b.g.fecha - a.g.fecha || b.j.i - a.j.i);   // los más recientes primero
  const cuantas = pedidosTexto(todas);
  if (!lista.length) { cambiar(aviso, `<p>En ${cuantas} no cometiste ${soloGraves ? "errores graves" : "errores"} (jugadas que bajen 10% o más tu probabilidad de ganar, según MK Chess). ¡Muy bien!</p>${problemas.length ? `<p class="nota">${problemas.join(" ")}</p>` : ""}`); return; }
  const elegidos = lista.slice(0, nErr || 10);
  ERRORES = elegidos;
  cambiar(aviso, `<p>En ${cuantas} encontré <b>${lista.length}</b> ${soloGraves ? "errores graves" : "errores"}. ${nErr ? `Estos son los ${elegidos.length === 1 ? "más reciente" : elegidos.length + " más recientes"}:` : elegidos.length < lista.length ? `Te muestro los ${elegidos.length} más recientes:` : "Son estos:"}</p>
    <div class="tarjetas">${elegidos.map((x, k) => tarjetaError(x, k)).join("")}</div>
    ${problemas.length ? `<p class="nota">${problemas.join(" ")}</p>` : ""}
    <p class="nota">Error = jugada que bajó tu probabilidad de ganar 10% o más; grave = 20% o más (análisis de MK Chess, ${(MS / 1000).toLocaleString("es-AR")} s por posición).</p>`);
  verError(0);
}
let ERRORES = [];
function pedidosTexto(G) {
  const por = {}; for (const g of G) por[g.sitio] = (por[g.sitio] || 0) + 1;
  return Object.entries(por).map(([s, n]) => `tu${n === 1 ? " última partida" : "s últimas " + n + " partidas"} de ${SITIO[s]}`).join(" y ");
}
function tarjetaError({ g, E, j }, k) {
  const L = E.L, P = Ajedrez.leerFen(L.fens[j.i]);
  return `<div class="tarj">${tableroChico(L.fens[j.i], g.color === "b", j.i > 0 ? L.jugadas[j.i - 1] : null)}
    <div><b class="${j.c === "grave" ? "p" : ""}">${esc(textoJugada(L, j.i))}${j.c === "grave" ? "??" : "?"}</b> · contra ${esc(g.rivNom)}<br>
    <span class="m">${SITIO[g.sitio]} · ${fechaLarga(g.fecha)} · ${resTxt(g)}</span><br>
    Perdiste ${Math.round(j.perdida * 100)}% de probabilidad de ganar. Mejor: <b class="g">${esc(Ajedrez.san(P, j.pv[0]))}</b></div>
    <div class="fila"><button class="btn" data-ver="${k}">Ver en tablero</button><button class="btn" data-prac="${k}">Practicar</button>
    <a class="btn" href="${esc(linkPartida(g, j.i))}" target="_blank" rel="noopener">Partida</a></div></div>`;
}
$("mensajes").addEventListener("click", (e) => {
  const v = e.target.closest("[data-ver]"), p = e.target.closest("[data-prac]"), o = e.target.closest("[data-op]"), q = e.target.closest("[data-ej]");
  if (v) verError(+v.dataset.ver);
  if (p) practicarError(+p.dataset.prac);
  if (o) verOpcion(+o.dataset.op);
  if (q) { const x = SUGERIDOS[+q.dataset.ej]; if (x) empezarEjercicio(x); }
});
function verError(k) {
  const { g, E, j } = ERRORES[k], L = E.L;
  const lin = lineaDesde(L.fens[j.i], j.pv);
  const jugada = L.jugadas[j.i];
  mostrarLinea({ ...lin, i: 0, girado: g.color === "b", ultima: j.i > 0 ? L.jugadas[j.i - 1] : null, titulo: "Lo mejor era:",
    flechas: (i) => (i === 0 ? [[jugada, ROJO], [j.pv[0], VERDE]] : []),
    texto: `<b>${esc(textoJugada(L, j.i))}</b> contra ${esc(g.rivNom)} (${SITIO[g.sitio]}). En rojo lo que jugaste, en verde lo mejor según MK Chess. Tocá ▶ para ver cómo sigue.` });
}
function practicarError(k) {
  const { g, E, j } = ERRORES[k], L = E.L, P = Ajedrez.leerFen(L.fens[j.i]);
  empezarEjercicio({ fen: L.fens[j.i], sol: [j.pv[0]], previa: null, ultima: j.i > 0 ? L.jugadas[j.i - 1] : null, flexible: true, mejorPuntos: j.puntos,
    texto: `Tu partida contra ${esc(g.rivNom)}: jugaste <b>${esc(L.sans[j.i])}</b>. Encontrá algo mejor.`, yo: P.turno, seguir: { rivElo: g.rivElo, rival: g.rivNom } });
}

// ---------------- 2) analizar tus partidas
async function analizarPartidas(t, texto) {
  const pedidos = pedidosDePartidas(t);
  if (faltanCuentas(pedidos, texto)) return;
  const aviso = decir("<p>Un momento…</p>");
  const { todas, problemas } = await juntarPartidas(expandir(pedidos, 3), aviso);
  if (!todas.length) { cambiar(aviso, `<p>${problemas.join(" ") || "No encontré partidas."}</p>`); return; }
  await analizarTodas(todas, aviso);
  const filas = [], errs = [];
  for (const g of todas.sort((a, b) => b.fecha - a.fecha)) {
    const E = estudiar(g); if (!E) continue;
    const mias = E.jug.filter((x) => x.mia), graves = mias.filter((x) => x.c === "grave"), malos = mias.filter((x) => x.c === "error");
    const peor = mias.slice().sort((a, b) => b.perdida - a.perdida)[0];
    if (peor && peor.perdida >= 0.1 && peor.pv.length) errs.push({ g, E, j: peor });
    filas.push(`<li><b>${resTxt(g)[0].toUpperCase() + resTxt(g).slice(1)}</b> contra ${esc(g.rivNom)}${g.rivElo ? ` (${g.rivElo})` : ""} · ${SITIO[g.sitio]} · ${fechaLarga(g.fecha)}<br>
      Precisión: tuya <b>${E.precision == null ? "–" : coma(E.precision)}%</b>, del rival ${E.precisionRival == null ? "–" : coma(E.precisionRival) + "%"} · ${graves.length} error${graves.length === 1 ? "" : "es"} grave${graves.length === 1 ? "" : "s"}, ${malos.length} error${malos.length === 1 ? "" : "es"}${g.apertura ? ` · ${esc(g.apertura)}` : ""}</li>`);
  }
  ERRORES = errs;
  cambiar(aviso, `<p>Así te fue en ${pedidosTexto(todas)}:</p><ul>${filas.join("")}</ul>
    ${errs.length ? `<p>El peor momento de cada partida:</p><div class="tarjetas">${errs.map((x, k) => tarjetaError(x, k)).join("")}</div>` : ""}
    ${problemas.length ? `<p class="nota">${problemas.join(" ")}</p>` : ""}<p class="nota">Precisión calculada como en Lichess con el análisis de MK Chess.</p>`);
  if (errs.length) verError(0);
}

// ---------------- 3) "¿qué defensa uso contra…?" / "¿qué juego si me hacen…?"
let OPCIONES = null;
async function defensa(texto, t) {
  const ap = aperturaEnTexto(texto), jug = jugadasEnTexto(texto);
  let seq, nombre;
  if (jug.length && (!ap || jug.length >= ap.jugadas.length)) { seq = jug; nombre = nombrarJugadas(jug.map((x) => x.san)); }
  else if (ap) { seq = jugadasDeApertura(ap); nombre = ap.nombre; }
  else { decir(`<p>No reconocí la apertura. Escribila con su nombre (por ejemplo "gambito de dama", "siciliana", "Fried Liver") o con las jugadas, por ejemplo: <b>1.e4 e5 2.Cf3 Cc6 3.Ac4</b>.</p>`); return; }
  let P = Ajedrez.leerFen(Ajedrez.INICIAL); for (const x of seq) P = Ajedrez.jugar(P, x.u);
  const fen = Ajedrez.fen(P), turno = P.turno, lado = turno === "w" ? "blancas" : "negras";
  const nums = seq.map((x, i) => (i % 2 === 0 ? `${i / 2 + 1}.` : "") + x.san).join(" ");
  const aviso = decir(`<p>Pensando la posición después de <b>${esc(nums)}</b>${nombre ? ` (${esc(nombre)})` : ""}…</p>`);
  if (Ajedrez.estado(P)) { cambiar(aviso, "<p>En esa posición la partida ya terminó.</p>"); return; }
  await M().m("ponerFen", fen);
  const ls = await M().m("analizar", 2500, 3);
  OPCIONES = { fen, ls, turno, seq };
  const colores = [VERDE, AZUL, AMARILLO];
  const ops = ls.map((l, k) => {
    const sansTodo = seq.map((x) => x.san).concat(l.san.slice(0, 1).map((s) => s));
    const nom = nombrarJugadas(sansTodo), nomAntes = nombre;
    const pr = prob(l.puntos);
    return `<div class="opcion" data-op="${k}"><div><span class="punto" style="background:${colores[k]}"></span><b>${esc(l.san[0])}</b>${nom && nom !== nomAntes ? ` · ${esc(nom)}` : ""}<br><span class="m">${esc(l.san.slice(1, 6).join(" "))}…</span></div>
      <div class="pt">${evalTxt(l.puntos, turno)}<br><span class="m" style="font-weight:600;font-size:12px">${Math.round(pr * 100)}% para ${lado}</span></div></div>`;
  });
  const propias = await enTusPartidas(seq, turno);
  cambiar(aviso, `<p>Después de <b>${esc(nums)}</b>${nombre ? ` (${esc(nombre)})` : ""} juegan las <b>${lado}</b>. Las mejores respuestas según MK Chess (2,5 s de análisis):</p>
    <div class="opciones">${ops.join("")}</div>${propias}
    <p class="nota">Tocá una opción para verla en el tablero. El número es la ventaja en peones desde el lado de las blancas (+ = mejor para blancas) y el porcentaje, la probabilidad de ganar de las ${lado} según esa ventaja.</p>`);
  verOpcion(0);
}
function evalTxt(puntos, turno) {
  const b = turno === "w" ? puntos : -puntos;
  if (Math.abs(b) > 31000) return (b > 0 ? "+M" : "−M") + Math.ceil((MATE - Math.abs(b)) / 2);
  return (b >= 0 ? "+" : "−") + coma(Math.abs(b) / 100, 2);
}
function verOpcion(k) {
  if (!OPCIONES) return;
  const l = OPCIONES.ls[k]; if (!l) return;
  const lin = lineaDesde(OPCIONES.fen, l.uci.slice(0, 10));
  const colores = [VERDE, AZUL, AMARILLO];
  mostrarLinea({ ...lin, i: 0, girado: OPCIONES.turno === "b", ultima: OPCIONES.seq.length ? OPCIONES.seq[OPCIONES.seq.length - 1].u : null, titulo: "Línea:",
    flechas: (i) => (i === 0 ? OPCIONES.ls.map((x, j) => [x.uci[0], colores[j]]).reverse() : []),
    texto: `Opción ${k + 1}: <b>${esc(l.san[0])}</b> (${evalTxt(l.puntos, OPCIONES.turno)}, profundidad ${l.profundidad}). Tocá ▶ para ver cómo sigue.` });
}
// lo que jugaste vos en esa posición, en las partidas que ya trajo el Informe o el Laboratorio
async function enTusPartidas(seq, turno) {
  const c = cuentas(); if (!c.chesscom && !c.lichess) return "";
  let G = [];
  try {
    for (const s of ["chesscom", "lichess"]) if (c[s]) G.push(...(await traer(s, 60)));
  } catch (e) { return ""; }
  const objetivo = seq.map((x) => x.u).join(" ");
  const por = {};
  for (const g of G) {
    if (g.color !== turno) continue;
    const L = leida(g); if (!L || L.fens[0] !== Ajedrez.INICIAL) continue;
    if (L.jugadas.slice(0, seq.length).join(" ") !== objetivo || L.jugadas.length <= seq.length) continue;
    const san = L.sans[seq.length], r = (por[san] = por[san] || { n: 0, g: 0, t: 0 });
    r.n++; if (g.res === 1) r.g++; else if (g.res === 0.5) r.t++;
  }
  const filas = Object.entries(por).sort((a, b) => b[1].n - a[1].n);
  if (!filas.length) return `<p class="nota">En tus últimas partidas de ${["chesscom", "lichess"].filter((s) => c[s]).map((s) => SITIO[s]).join(" y ")} no llegaste a esta posición con ${turno === "w" ? "blancas" : "negras"}.</p>`;
  return `<p>En tus últimas partidas llegaste a esta posición ${filas.reduce((a, [, r]) => a + r.n, 0)} veces:</p><ul>${filas.map(([s, r]) => `<li><b>${esc(s)}</b>: ${r.n} partida${r.n === 1 ? "" : "s"}, ${r.g} ganada${r.g === 1 ? "" : "s"}, ${r.t} tablas, ${r.n - r.g - r.t} perdida${r.n - r.g - r.t === 1 ? "" : "s"}</li>`).join("")}</ul>`;
}
async function analizarPosicion(fen) {
  let P; try { P = Ajedrez.leerFen(fen); } catch (e) { decir("<p>Ese FEN no es válido.</p>"); return; }
  const aviso = decir("<p>Analizando la posición…</p>");
  if (Ajedrez.estado(P)) { cambiar(aviso, `<p>En esa posición ${Ajedrez.estado(P) === 1 ? "hay jaque mate" : "hay ahogado"}.</p>`); return; }
  await M().m("ponerFen", Ajedrez.fen(P));
  const ls = await M().m("analizar", 2500, 3);
  OPCIONES = { fen: Ajedrez.fen(P), ls, turno: P.turno, seq: [] };
  const colores = [VERDE, AZUL, AMARILLO];
  cambiar(aviso, `<p>Juegan las <b>${P.turno === "w" ? "blancas" : "negras"}</b>. Las mejores jugadas según MK Chess:</p><div class="opciones">${ls.map((l, k) =>
    `<div class="opcion" data-op="${k}"><div><span class="punto" style="background:${colores[k]}"></span><b>${esc(l.san[0])}</b><br><span class="m">${esc(l.san.slice(1, 6).join(" "))}…</span></div><div class="pt">${evalTxt(l.puntos, P.turno)}</div></div>`).join("")}</div>`);
  verOpcion(0);
}

// ---------------- 4) ejercicios a pedido
const DATOS_EJ = "mkchess_ejercicios";
const miRating = () => { try { return JSON.parse(localStorage.getItem(DATOS_EJ)).rating || 1500; } catch (e) { return 1500; } };
const cacheEj = {};
async function listaEj(tema) {
  if (cacheEj[tema]) return cacheEj[tema];
  const r = await fetch(`ejercicios/${tema}.json?v=${VERSION}`);
  if (!r.ok) return (cacheEj[tema] = []);
  return (cacheEj[tema] = await r.json());
}
const ARCHIVOS_AP = new Set(["Sicilian_Defense", "French_Defense", "Queens_Pawn_Game", "Italian_Game", "Caro-Kann_Defense", "Scandinavian_Defense", "Queens_Gambit_Declined", "English_Opening", "Ruy_Lopez", "Scotch_Game", "Indian_Defense", "Philidor_Defense"]);
const NOMBRE_FASE = { opening: "apertura", middlegame: "medio juego", endgame: "final", rookEndgame: "final de torres", bishopEndgame: "final de alfiles", pawnEndgame: "final de peones", knightEndgame: "final de caballos", queenEndgame: "final de damas", queenRookEndgame: "final de dama y torre" };
let SUGERIDOS = [];
async function ejercicio(texto, t) {
  const fase = faseDe(t), tema = temaDe(t), dif = dificultadDe(t);
  const ap = aperturaEnTexto(texto) || (() => { const j = jugadasEnTexto(texto); return j.length ? aperturaDeJugadas(j.map((x) => x.san)) && { ...aperturaDeJugadas(j.map((x) => x.san)), propias: j } : null; })();
  const objetivo = dif ? 400 + (dif - 0.5) * 260 : miRating();
  const pedido = [tema && (NOMBRE_TEMA[tema] || tema).toLowerCase(), fase && NOMBRE_FASE[fase], ap && "en la " + ap.nombre].filter(Boolean).join(", ") || "a tu nivel";
  const aviso = decir(`<p>Buscando un ejercicio (${esc(pedido)})${dif ? `, dificultad ${dif} de 10` : `, cerca de tu puntuación ${Math.round(objetivo)}`}…</p>`);
  // de dónde buscar: el archivo más específico que haya
  const archivos = [tema, ap && ARCHIVOS_AP.has(ap.etiqueta) ? ap.etiqueta : null, fase, "mix"].filter(Boolean);
  const hechos = (() => { try { return JSON.parse(localStorage.getItem(DATOS_EJ)).hechos || {}; } catch (e) { return {}; } })();
  let cand = [];
  for (const a of archivos) {
    const l = await listaEj(a);
    cand = l.filter((x) => {
      const ts = x[4].split(" ");
      if (tema && !ts.includes(tema)) return false;
      if (fase && !ts.includes(fase)) return false;
      if (ap && !(x[5] || "").startsWith(ap.etiqueta)) return false;
      return true;
    });
    if (cand.length) break;
  }
  if (cand.length) {
    const sinHacer = cand.filter((x) => !(x[0] in hechos)), pool = sinHacer.length ? sinHacer : cand;
    pool.sort((a, b) => Math.abs(a[3] - objetivo) - Math.abs(b[3] - objetivo));
    const elegidos = pool.slice(0, 12);
    const x = elegidos[Math.floor(Math.random() * Math.min(elegidos.length, 5))];
    const P = Ajedrez.leerFen(x[1]), mov = x[2].split(" ");
    SUGERIDOS = elegidos.slice(0, 6).map((y) => deLichess(y));
    cambiar(aviso, `<p>Encontré <b>${cand.length.toLocaleString("es-AR")}</b> ejercicio${cand.length === 1 ? "" : "s"} así en la base de Lichess. Te puse uno de puntuación <b>${x[3]}</b> en el tablero: juegan las <b>${P.turno === "w" ? "negras" : "blancas"}</b>.</p>
      <p class="m" style="font-size:13px">Otros parecidos: ${SUGERIDOS.map((y, k) => `<a href="#" class="lnk" data-ej="${k}">${y.rating}</a>`).join(" · ")}</p>`);
    empezarEjercicio(deLichess(x));
    return;
  }
  cambiar(aviso, `<p>No hay ningún ejercicio así en la base (${esc(pedido)}). <b>Lo diseño yo</b> con MK Chess: juego partidas desde esa posición hasta que aparezca una táctica y la verifico. Puede tardar hasta un minuto…</p><div class="barra"><i></i></div>`);
  const r = await disenar({ ap, fase, tema, aviso });
  if (!r) {
    // sin la apertura (en los finales casi nunca importa de qué apertura vino la partida)
    if (ap && (tema || fase)) {
      let l2 = [];
      for (const a of [tema, fase, "mix"].filter(Boolean)) { l2 = (await listaEj(a)).filter((x) => { const ts = x[4].split(" "); return (!tema || ts.includes(tema)) && (!fase || ts.includes(fase)); }); if (l2.length) break; }
      if (l2.length) {
        l2.sort((a, b) => Math.abs(a[3] - objetivo) - Math.abs(b[3] - objetivo));
        const x = l2[Math.floor(Math.random() * Math.min(l2.length, 5))];
        cambiar(aviso, `<p>Jugué ${probadas} partida${probadas === 1 ? "" : "s"} desde la ${esc(ap.nombre)} y en ninguna salió un ejercicio que cumpla todo. Te puse uno de la base de Lichess sin la condición de la apertura (${esc([tema && (NOMBRE_TEMA[tema] || tema).toLowerCase(), fase && NOMBRE_FASE[fase]].filter(Boolean).join(", "))}), puntuación <b>${x[3]}</b>.</p>`);
        empezarEjercicio(deLichess(x)); return;
      }
    }
    cambiar(aviso, `<p>Jugué ${probadas} partida${probadas === 1 ? "" : "s"} y en ninguna salió un ejercicio que cumpla todo (${esc(pedido)}). Probá de nuevo o pedilo con menos condiciones.</p>`); return;
  }
  cambiar(aviso, `<p><b>Ejercicio diseñado por MK Chess</b> (${esc(pedido)}): salió de una partida que jugó solo${ap ? ` desde la ${esc(ap.nombre)}` : ""}. El rival acaba de jugar <b>${esc(r.previaSan)}</b> y eso tiene castigo: juegan las <b>${r.yo === "w" ? "blancas" : "negras"}</b>.</p>
    <p class="nota">Lo verifiqué con 1,5 s de análisis: la mejor jugada ${r.puntos > 31000 ? "da mate en " + Math.ceil((MATE - r.puntos) / 2) : "deja a las " + (r.yo === "w" ? "blancas" : "negras") + " " + coma(r.puntos / 100) + " peones arriba"} y la segunda mejor deja bastante menos. Si encontrás otra jugada igual de buena, también vale.${r.temas.length ? " Temas: " + r.temas.map((x) => NOMBRE_TEMA[x] || x).join(", ") + "." : ""}</p>`);
  empezarEjercicio(r);
}
function deLichess(x) {
  const P = Ajedrez.leerFen(x[1]), mov = x[2].split(" ");
  return { fen: x[1], previa: mov[0], sol: mov.slice(1), yo: P.turno === "w" ? "b" : "w", rating: x[3], id: x[0], flexible: false,
    texto: `Ejercicio de Lichess <a class="lnk" href="https://lichess.org/training/${encodeURIComponent(x[0])}" target="_blank" rel="noopener">${esc(x[0])}</a> · puntuación ${x[3]}` };
}
const INTENTOS = 14;
let probadas = 0;   // partidas que jugó el último diseño
async function disenar({ ap, fase, tema, aviso }) {
  const inicio = ap ? (ap.propias || jugadasDeApertura(ap)).map((x) => x.u) : [];
  const finFase = (f) => (f === "opening" ? [inicio.length + 2, 24] : f === "middlegame" || f == null ? [Math.max(20, inicio.length + 4), 70] : [30, 160]);
  const [desdePly, hastaPly] = finFase(fase);
  const Mo = M(), t0 = Date.now();
  probadas = 0;
  for (let intento = 0; intento < INTENTOS && Date.now() - t0 < 90000; intento++) {
    probadas++;
    const barra = aviso.querySelector(".barra i"); if (barra) barra.style.width = Math.min(100, (100 * (intento + 1)) / INTENTOS) + "%";
    let P = Ajedrez.leerFen(Ajedrez.INICIAL); const hist = [Ajedrez.fen(P)], ucis = [];
    for (const u of inicio) { P = Ajedrez.jugar(P, u); hist.push(Ajedrez.fen(P)); ucis.push(u); }
    let prevPuntos = null;   // evaluación de la posición anterior, desde el que movía (solo dentro de la fase pedida)
    const nivelA = 5 + Math.floor(Math.random() * 7), nivelB = 5 + Math.floor(Math.random() * 7);
    for (let ply = ucis.length; ply < hastaPly; ply++) {
      if (Ajedrez.estado(P)) break;
      const fen = Ajedrez.fen(P);
      const enRango = ply >= desdePly && (!fase || fase === "opening" || faseOk(fen, ply, fase));
      await Mo.m("ponerFen", fen);
      if (enRango) {
        const ls = await Mo.m("analizar", 300, 2), b = ls[0], s = ls[1];
        if (b && prevPuntos != null) {
          const rivalBien = -prevPuntos > -150;   // antes de su jugada el rival no estaba perdido
          const gana = b.puntos >= 250 && b.puntos < 31000 && (!s || s.puntos <= b.puntos - 250);
          const mate = b.puntos > 31000 && prevPuntos < 31000 && (!s || s.puntos < 31000);
          if (rivalBien && (gana || mate)) {
            const ok = await verificar(Mo, fen, tema);
            if (ok) {
              const prev = hist[hist.length - 2], previa = ucis[ucis.length - 1], Pp = Ajedrez.leerFen(prev);
              return { fen: prev, previa, previaSan: Ajedrez.san(Pp, previa), sol: ok.sol, yo: P.turno, flexible: true, mejorPuntos: ok.puntos, puntos: ok.puntos, temas: ok.temas,
                texto: "Ejercicio diseñado por MK Chess" };
            }
          }
        }
        prevPuntos = b ? b.puntos : null;
        await Mo.m("ponerFen", fen);
      } else prevPuntos = null;
      const j = await Mo.m("pensarNivel", P.turno === "w" ? nivelA : nivelB);
      if (!j || !j.jugada || !Ajedrez.legales(P).includes(j.jugada)) break;
      P = Ajedrez.jugar(P, j.jugada); hist.push(Ajedrez.fen(P)); ucis.push(j.jugada);
    }
  }
  return null;
}
function faseOk(fen, ply, fase) {
  const f = Ajedrez.fase(fen, ply);
  if (fase === "middlegame") return f === "middlegame";
  if (fase === "opening") return f === "opening";
  if (f !== "endgame") return false;
  if (fase === "endgame") return true;
  const piezas = Ajedrez.leerFen(fen).b.filter((p) => p && !/[kKpP]/.test(p)).map((p) => p.toLowerCase());
  const tipos = new Set(piezas);
  return { rookEndgame: tipos.size === 1 && tipos.has("r"), bishopEndgame: tipos.size === 1 && tipos.has("b"), knightEndgame: tipos.size === 1 && tipos.has("n"),
    queenEndgame: tipos.size === 1 && tipos.has("q"), pawnEndgame: tipos.size === 0, queenRookEndgame: tipos.size === 2 && tipos.has("q") && tipos.has("r") }[fase] || false;
}
async function verificar(Mo, fen, tema) {
  await Mo.m("ponerFen", fen);
  const ls = await Mo.m("analizar", 1500, 2), b = ls[0], s = ls[1];
  if (!b) return null;
  const mate = b.puntos > 31000;
  if (!mate && (b.puntos < 250 || (s && s.puntos > b.puntos - 250))) return null;
  if (mate && s && s.puntos > 31000) return null;   // dos mates distintos: no es único
  const temas = Ajedrez.temas(fen, b.uci, b.puntos);
  if (tema && !temas.includes(tema)) return null;
  // solución: hasta el mate (máx. 7 jugadas) o 3 jugadas (tuya, del rival, tuya) si no es mate
  let sol = b.uci.slice(0, mate ? Math.min(b.uci.length, 2 * Math.ceil((MATE - b.puntos) / 2) - 1, 7) : Math.min(3, b.uci.length));
  if (sol.length % 2 === 0) sol = sol.slice(0, sol.length - 1);
  return { sol, puntos: b.puntos, temas };
}

// ---------------- jugar un ejercicio en el tablero
function empezarEjercicio(x) {
  VISTA = null; $("linea").innerHTML = "";
  EJ = { ...x, i: 0, fallado: false, fin: false, ultima: x.ultima || null };
  girado = x.yo === "b";
  T.poner(x.fen, { girado, ultima: EJ.ultima });
  $("cap").innerHTML = x.texto || "";
  $("bPista").hidden = $("bSolucion").hidden = false;
  estadoEj(x.previa ? "Mirá la jugada del rival…" : `Juegan las ${x.yo === "w" ? "blancas" : "negras"}. Encontrá la mejor jugada.`);
  $("zonaTablero").scrollIntoView({ behavior: "smooth", block: "start" });
  if (x.previa) setTimeout(() => { if (EJ !== null && EJ.fen === x.fen) { mover(x.previa); EJ.ultima = x.previa; T.activo(true); estadoEj(`Juegan las ${x.yo === "w" ? "blancas" : "negras"}. Encontrá la mejor jugada.`); } }, 700);
  else T.activo(true);
}
function estadoEj(t, c = "") { $("estadoEj").innerHTML = t; $("estadoEj").className = c; }
function mover(u, marca) {
  const N = Ajedrez.jugar(Ajedrez.leerFen(T.fen), u);
  T.poner(Ajedrez.fen(N), { girado, ultima: u, marcas: marca ? { [u.slice(2, 4)]: marca } : {} });
  return N;
}
async function alMover(u) {
  if (!EJ || EJ.fin) return;
  const P = Ajedrez.leerFen(T.fen), N = Ajedrez.jugar(P, u), esperado = EJ.sol[EJ.i];
  let ok = u === esperado || (EJ.i === EJ.sol.length - 1 && Ajedrez.estado(N) === 1), otra = false;
  if (!ok && EJ.flexible) {
    T.activo(false); estadoEj("MK Chess está revisando tu jugada…");
    const st = Ajedrez.estado(N);
    let cp;
    if (st === 1) cp = MATE; else if (st === 2) cp = 0; else { await M().m("ponerFen", Ajedrez.fen(N)); cp = -(await M().m("pensar", 700)).puntos; }
    const base = EJ.i === 0 && EJ.mejorPuntos != null ? EJ.mejorPuntos : null;
    otra = base != null ? prob(cp) >= prob(base) - 0.03 : false; ok = otra;
    T.activo(true);
  }
  if (!ok) {
    mover(u, { c: "mal", t: "✕" }); T.activo(false); EJ.fallado = true;
    estadoEj("No es esa. Probá otra vez, o tocá Ver solución.", "mal");
    setTimeout(() => { if (!EJ) return; T.poner(Ajedrez.fen(P), { girado, ultima: EJ.ultima }); T.activo(true); }, 900);
    return;
  }
  mover(u, { c: "ok", t: "✓" }); EJ.ultima = u; EJ.i++;
  if (otra || EJ.i >= EJ.sol.length) return terminado(otra);
  T.activo(false); estadoEj("¡Bien! Seguí…", "ok");
  setTimeout(() => { const r = EJ.sol[EJ.i]; mover(r); EJ.ultima = r; EJ.i++; T.activo(true); estadoEj("¡Bien! Encontrá la próxima jugada.", "ok"); }, 450);
}
// después de practicar un error tuyo: seguir esa partida contra MK Chess, con el ELO de tu rival o eligiéndolo
function seguirHtml() {
  if (!EJ || !EJ.seguir) return "";
  const base = `./?fen=${encodeURIComponent(T.fen)}&color=${EJ.yo}`, r = EJ.seguir.rivElo;
  return `<div class="fila" style="margin-top:8px">${r ? `<a class="btn am" href="${base}&elo=${r}">Seguir esta partida contra ELO ${r} (el de ${esc(EJ.seguir.rival)})</a>` : ""}<a class="btn${r ? "" : " am"}" href="${base}">Seguir y elegir el ELO</a></div>`;
}
function terminado(otra) {
  EJ.fin = true; T.activo(false);
  if (EJ.id) registrarLichess(!EJ.fallado);
  estadoEj((EJ.fallado ? "Resuelto, pero con un error antes." : otra ? "¡Correcto! Tu jugada también sirve." : "¡Correcto!") + seguirHtml(), "ok");
}
// los ejercicios de la base cuentan para tu puntuación de Ejercicios (la misma cuenta que en esa página)
function registrarLichess(gano) {
  let D; try { D = { rating: 1500, jugados: 0, hechos: {}, porTema: {}, ...JSON.parse(localStorage.getItem(DATOS_EJ) || "{}") }; } catch (e) { return; }
  if (EJ.id in D.hechos) return;
  const K = D.jugados < 20 ? 48 : D.jugados < 60 ? 32 : 20;
  const esperado = 1 / (1 + Math.pow(10, (EJ.rating - D.rating) / 400));
  D.rating = Math.max(100, D.rating + K * ((gano ? 1 : 0) - esperado)); D.jugados++; D.hechos[EJ.id] = gano ? 1 : 0;
  try { localStorage.setItem(DATOS_EJ, JSON.stringify(D)); } catch (e) {}
}
$("bPista").onclick = () => {
  if (!EJ || EJ.fin || !EJ.sol[EJ.i]) return;
  EJ.fallado = true;
  const u = EJ.sol[EJ.i];
  T.poner(T.fen, { girado, ultima: EJ.ultima, marcas: { [u.slice(0, 2)]: { c: "ok", t: "?" } } }); T.activo(true);
  estadoEj("Pista: la pieza marcada es la que hay que mover.");
};
$("bSolucion").onclick = async () => {
  if (!EJ || EJ.fin) return;
  EJ.fin = true; EJ.fallado = true; T.activo(false);
  if (EJ.id) registrarLichess(false);
  const yo = EJ;
  while (yo.i < yo.sol.length && EJ === yo) { const u = yo.sol[yo.i]; mover(u, yo.i % 2 === 0 ? { c: "ok", t: "✓" } : null); yo.ultima = u; yo.i++; await espera(750); }
  if (EJ === yo) estadoEj("Esta era la solución." + seguirHtml());
};

// ---------------- inicio
(() => {
  const c = cuentas();
  const quien = [c.chesscom && `chess.com: <b>${esc(c.chesscom)}</b>`, c.lichess && `Lichess: <b>${esc(c.lichess)}</b>`].filter(Boolean).join(" · ");
  decir(`<p>¡Hola! Soy el asistente de MK Chess. Preguntame por tus errores o tus partidas, pedime ejercicios para lo que te cuesta, o preguntame qué jugar contra una apertura.</p>
    <p class="m" style="font-size:13px">${quien ? "Tus usuarios: " + quien + '. Para cambiarlos escribí, por ejemplo, "mi usuario de Lichess es …".' : 'Para ver tus partidas decime tu usuario, por ejemplo: "mi usuario de chess.com es …".'}</p>`);
  const q = new URLSearchParams(location.search).get("q");
  if (q) { $("texto").value = q; $("escribir").requestSubmit(); }
})();
