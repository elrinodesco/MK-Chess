// MK Chess - lo común del Informe y del Laboratorio: traer partidas de chess.com o Lichess,
// analizarlas con MK Chess (guardado en este navegador) y estudiar cada jugada.
const MS = +new URLSearchParams(location.search).get("ms") || 200;  // tiempo de análisis por posición
const MATE = 32000;
const prob = (cp) => (Math.abs(cp) > 31000 ? (cp > 0 ? 1 : 0) : 1 / (1 + Math.exp(-0.00368208 * Math.max(-1500, Math.min(1500, cp)))));
const precisionJugada = (perdida) => Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * perdida * 100) - 3.1669));
const prom = (l) => (l.length ? l.reduce((a, b) => a + b, 0) / l.length : null);
const pct = (x, d = 0) => (x == null ? "–" : (x * 100).toFixed(d) + "%");
const RITMOS = { bullet: "Bala", blitz: "Blitz", rapid: "Rápidas", daily: "Diarias", classical: "Clásicas", correspondence: "Por correspondencia", ultraBullet: "Ultrabala" };
const NOMBRE_TEMA = { fork: "Ataque doble (horquilla)", pin: "Clavada", skewer: "Pincho", discoveredAttack: "Ataque a la descubierta", discoveredCheck: "Jaque a la descubierta",
  doubleCheck: "Jaque doble", hangingPiece: "Pieza colgada", sacrifice: "Sacrificio", promotion: "Promoción", underPromotion: "Subpromoción", enPassant: "Captura al paso",
  mate: "Jaque mate", mateIn1: "Mate en 1", mateIn2: "Mate en 2", mateIn3: "Mate en 3", mateIn4: "Mate en 4", mateIn5: "Mate en 5 o más", backRankMate: "Mate del pasillo",
  smotheredMate: "Mate de la coz", attackingF2F7: "Atacando f2 o f7", otra: "Otra jugada (sin tema claro)" };
const fechaCorta = (ms) => new Date(ms).toLocaleDateString("es-AR", { day: "numeric", month: "short" });

// ---------------- traer partidas
const CUENTA = "mkchess_cuenta";
async function jsonDe(url) {
  const r = await fetch(url, { headers: { Accept: "application/json" }, cache: "no-store" });  // sin copia guardada del navegador
  if (r.status === 404) throw new Error("no existe ese usuario");
  if (!r.ok) throw new Error("la página contestó con error " + r.status);
  return r.json();
}
async function chesscom(ruta) {
  try { return await jsonDe("https://api.chess.com/pub/" + ruta); }
  catch (e) {
    if (e.message === "no existe ese usuario") throw e;
    const c = await (await fetch("voluntarios.json", { cache: "no-store" })).json();
    if (!c.servidor) throw e;
    return jsonDe(c.servidor + "/chesscom?ruta=" + encodeURIComponent(ruta));
  }
}
function familia(nombre) {
  if (!nombre) return "Sin nombre";
  const base = nombre.split(":")[0].replace(/\s+\d.*$/, "").trim();
  const w = base.split(" "), k = w.findIndex((x) => /^(Defense|Defence|Game|Opening|Gambit|Attack|System|Countergambit)$/.test(x));
  return (k >= 0 ? w.slice(0, k + 1) : w.slice(0, 3)).join(" ");
}
async function partidasChesscom(u, desde, max = Infinity) {
  const a = (await chesscom("player/" + u + "/games/archives")).archives || [];
  const out = [];
  for (let i = a.length - 1; i >= 0 && i >= a.length - 4 && out.length < max; i--) {
    const mes = a[i].split("/games/")[1];
    const g = (await chesscom("player/" + u + "/games/" + mes)).games || [];
    for (const x of g) {
      if (!x.pgn || (x.rules || "chess") !== "chess" || x.end_time * 1000 < desde) continue;
      const yoB = x.white.username.toLowerCase() === u, yo = yoB ? x.white : x.black, riv = yoB ? x.black : x.white;
      const eco = (x.pgn.match(/\[ECOUrl "[^"]*\/openings\/([^"]+)"\]/) || [])[1];
      const nombre = eco ? decodeURIComponent(eco).replace(/-/g, " ").replace(/\s+\d.*$/, "") : "";
      const [base, inc] = (x.time_control || "").includes("/") ? [null, null] : (x.time_control || "").split("+").map(Number);
      const res = yo.result === "win" ? 1 : ["agreed", "repetition", "stalemate", "insufficient", "50move", "timevsinsufficient"].includes(yo.result) ? 0.5 : 0;
      out.push({ key: "c:" + (x.uuid || x.url), url: x.url, ritmo: x.time_class, fecha: x.end_time * 1000, color: yoB ? "w" : "b",
        yoNom: yo.username, yoElo: yo.rating, rivNom: riv.username, rivElo: riv.rating, res, porTiempo: res === 0 && yo.result === "timeout",
        apertura: nombre, familia: familia(nombre), base: base || null, inc: inc || 0, pgn: x.pgn });
    }
  }
  return out;
}
async function partidasLichess(u, desde, max = 300) {
  const r = await fetch(`https://lichess.org/api/games/user/${encodeURIComponent(u)}?since=${desde}&max=${max}&pgnInJson=true&clocks=true&opening=true&evals=false`,
    { headers: { Accept: "application/x-ndjson" }, cache: "no-store" });
  if (r.status === 404) throw new Error("no existe ese usuario");
  if (!r.ok) throw new Error("la página contestó con error " + r.status);
  const nom = (p) => (p.user && p.user.name) || (p.aiLevel ? "Stockfish nivel " + p.aiLevel : "Anónimo");
  return (await r.text()).split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((x) => x.pgn && x.variant === "standard").map((x) => {
    const yoB = nom(x.players.white).toLowerCase() === u.toLowerCase(), yo = yoB ? x.players.white : x.players.black, riv = yoB ? x.players.black : x.players.white;
    const res = !x.winner ? 0.5 : (x.winner === "white") === yoB ? 1 : 0;
    const nombre = x.opening ? x.opening.name : "";
    return { key: "l:" + x.id, url: "https://lichess.org/" + x.id, ritmo: x.speed, fecha: x.lastMoveAt || x.createdAt, color: yoB ? "w" : "b",
      yoNom: nom(yo), yoElo: yo.rating, rivNom: nom(riv), rivElo: riv.aiLevel ? null : riv.rating, res, porTiempo: res === 0 && x.status === "outoftime",
      apertura: nombre, familia: familia(nombre), base: x.clock ? x.clock.initial : null, inc: x.clock ? x.clock.increment : 0, pgn: x.pgn };
  });
}

// ---------------- análisis con MK Chess (varios motores en paralelo)
const clave = (g) => "mkchess_inf:" + g.key + ":" + MS;
function analisisGuardado(g) { try { return JSON.parse(localStorage.getItem(clave(g))); } catch (e) { return null; } }
const leidas = new Map();
function leida(g) {
  if (!leidas.has(g.key)) { try { leidas.set(g.key, Ajedrez.leerPgn(g.pgn)); } catch (e) { leidas.set(g.key, null); } }
  return leidas.get(g.key);
}
function crearMotor() {
  const w = new Worker("worker.js?v=" + VERSION); let k = 0; const cola = {};
  w.onmessage = (e) => { const cb = cola[e.data.id]; delete cola[e.data.id]; cb && cb(e.data.res); };
  return { w, m: (cmd, ...args) => new Promise((ok) => { const id = ++k; cola[id] = ok; w.postMessage({ id, cmd, args }); }) };
}
let parar = false;
async function analizarPartida(M, g) {
  const L = leida(g); if (!L) return null;
  const p = [], v = [];
  for (const f of L.fens) {
    if (parar) return null;
    const P = Ajedrez.leerFen(f), st = Ajedrez.estado(P);
    if (st === 1) { p.push(-MATE); v.push(""); continue; }
    if (st === 2) { p.push(0); v.push(""); continue; }
    await M.m("ponerFen", f);
    const r = (await M.m("analizar", MS, 1))[0];
    p.push(r ? r.puntos : 0); v.push(r ? r.uci.slice(0, 6).join(",") : "");
  }
  const an = { p, v };
  try { localStorage.setItem(clave(g), JSON.stringify(an)); } catch (e) { /* sin lugar: igual se usa en esta visita */ }
  memoria.set(g.key, an);
  return an;
}
const memoria = new Map();
const analisis = (g) => memoria.get(g.key) || analisisGuardado(g);

// ---------------- estudio de una partida analizada
function estudiar(g) {
  const an = analisis(g), L = leida(g); if (!an || !L) return null;
  const n = L.jugadas.length, yo = g.color, jug = [];
  const turno = (i) => L.fens[i].split(" ")[1];
  for (let i = 0; i < n; i++) {
    const antes = an.p[i], despues = -an.p[i + 1];
    const pMejor = prob(antes), pJug = prob(despues), perdida = Math.max(0, pMejor - pJug);
    const c = perdida >= 0.2 ? "grave" : perdida >= 0.1 ? "error" : perdida >= 0.05 ? "imprecision" : "buena";
    const quien = turno(i);
    // probabilidad de ganar MÍA en la posición i
    jug.push({ i, quien, mia: quien === yo, perdida, c, pMejor, pJug, pv: an.v[i] ? an.v[i].split(",") : [], puntos: antes });
  }
  const wp = an.p.map((x, i) => (turno(i) === yo ? prob(x) : 1 - prob(x)));
  const mias = jug.filter((x) => x.mia), suyas = jug.filter((x) => !x.mia);
  return { g, L, jug, wp, precision: prom(mias.map((x) => precisionJugada(x.perdida))), precisionRival: prom(suyas.map((x) => precisionJugada(x.perdida))) };
}
const nroJugada = (L, i) => +(L.fens[0].split(" ")[5] || 1) + Math.floor((i + (L.fens[0].split(" ")[1] === "b" ? 1 : 0)) / 2);
const textoJugada = (L, i) => `${nroJugada(L, i)}${L.fens[i].split(" ")[1] === "w" ? "." : "..."} ${L.sans[i]}`;
function linkPartida(g, ply) {
  const L = leida(g);
  const p = { nombre: g.yoNom, rival: g.rivNom, color: g.color, jugadas: L.jugadas, fecha: new Date(g.fecha).toISOString(), fenInicial: L.fens[0],
    resultado: g.res === 0.5 ? "1/2-1/2" : (g.res === 1) === (g.color === "w") ? "1-0" : "0-1" };
  return Partidas.linkCompartir(p) + (ply != null ? "&j=" + ply : "");
}

