// MK Chess - Informe de tu juego: trae tus partidas de chess.com o Lichess (últimos 90 días),
// las analiza con MK Chess en este dispositivo y calcula todo con esos datos reales.
const $ = (id) => document.getElementById(id);
const esc = (t) => String(t).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const DIAS = 90, MS = +new URLSearchParams(location.search).get("ms") || 200, LOTE = 10;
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
  const r = await fetch(url, { headers: { Accept: "application/json" } });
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
async function partidasChesscom(u, desde) {
  const a = (await chesscom("player/" + u + "/games/archives")).archives || [];
  const out = [];
  for (let i = a.length - 1; i >= 0 && i >= a.length - 4; i--) {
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
async function partidasLichess(u, desde) {
  const r = await fetch(`https://lichess.org/api/games/user/${encodeURIComponent(u)}?since=${desde}&max=300&pgnInJson=true&clocks=true&opening=true&evals=false`,
    { headers: { Accept: "application/x-ndjson" } });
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
let parar = false, analizando = false;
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
async function analizar(cuantas) {
  if (analizando) return;
  const pend = juegosVista().filter((g) => !analisis(g)).slice(0, cuantas);
  if (!pend.length) return;
  analizando = true; parar = false;
  $("bAnalizar").disabled = $("bTodas").disabled = true; $("bParar").hidden = false; $("progreso").style.display = "block";
  const n = Math.max(1, Math.min(3, (navigator.hardwareConcurrency || 2) - 1));
  const motores = Array.from({ length: n }, crearMotor);
  let hechas = 0, total = pend.reduce((a, g) => a + (leida(g) ? leida(g).fens.length : 0), 0), pos = 0;
  const t0 = Date.now();
  const tick = () => {
    $("progreso").firstElementChild.style.width = (pos / total) * 100 + "%";
    const resta = pos ? ((Date.now() - t0) / pos) * (total - pos) / 1000 : (total * MS) / n / 1000;
    $("aviso").textContent = `Analizando con MK Chess: ${hechas} de ${pend.length} partidas · falta ${resta > 90 ? Math.round(resta / 60) + " min" : Math.round(resta) + " s"} aprox. Podés seguir mirando el informe.`;
  };
  tick();
  const cola = pend.slice();
  await Promise.all(motores.map(async (M) => {
    while (cola.length && !parar) {
      const g = cola.shift(), L = leida(g);
      const orig = M.m;
      M.m = async (cmd, ...a) => { const r = await orig(cmd, ...a); if (cmd === "analizar") { pos++; if (pos % 8 === 0) tick(); } return r; };
      await analizarPartida(M, g); M.m = orig;
      if (!parar) { hechas++; tick(); calcular(); }
    }
  }));
  motores.forEach((M) => M.w.terminate());
  analizando = false; $("bParar").hidden = true; $("progreso").style.display = "none";
  $("aviso").textContent = parar ? "Análisis parado. Lo ya analizado quedó guardado." : `Listo: se analizaron ${hechas} partidas.`;
  calcular();
}
$("bAnalizar").onclick = () => analizar(LOTE);
$("bTodas").onclick = () => analizar(1e9);
$("bParar").onclick = () => { parar = true; };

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

// ---------------- estado de la página
let juegos = [], ritmoSel = "", pestana = "resumen", cuenta = null;
const juegosVista = () => juegos.filter((g) => !ritmoSel || g.ritmo === ritmoSel);
for (const b of document.querySelectorAll("#pestanas button")) b.onclick = () => {
  pestana = b.dataset.p; for (const x of document.querySelectorAll("#pestanas button")) x.classList.toggle("on", x === b); calcular();
};
$("msTxt").textContent = `durante ${(MS / 1000).toLocaleString("es-AR")} s`;

async function buscar() {
  const sitio = $("sitio").value, u = $("usuario").value.trim();
  if (!/^[A-Za-z0-9_-]{2,40}$/.test(u)) { $("aviso").textContent = "Escribí tu usuario (solo letras, números, - y _)."; return; }
  try { localStorage.setItem(CUENTA, JSON.stringify({ sitio, usuario: u })); } catch (e) {}
  cuenta = { sitio, usuario: u };
  $("bBuscar").disabled = true; $("aviso").textContent = `Trayendo tus partidas de ${sitio === "lichess" ? "Lichess" : "chess.com"}…`;
  try {
    const desde = Date.now() - DIAS * 864e5;
    juegos = (sitio === "lichess" ? await partidasLichess(u, desde) : await partidasChesscom(u.toLowerCase(), desde)).sort((a, b) => b.fecha - a.fecha);
    if (!juegos.length) { $("aviso").textContent = `No encontré partidas de ${u} en los últimos ${DIAS} días.`; return; }
    const cuenta2 = {}; for (const g of juegos) cuenta2[g.ritmo] = (cuenta2[g.ritmo] || 0) + 1;
    const orden = Object.keys(cuenta2).sort((a, b) => cuenta2[b] - cuenta2[a]);
    $("ritmo").innerHTML = orden.map((r) => `<option value="${r}">${RITMOS[r] || r} (${cuenta2[r]})</option>`).join("") + `<option value="">Todas (${juegos.length})</option>`;
    const guardado = localStorage.getItem("mkchess_inf_ritmo");
    ritmoSel = guardado !== null && (guardado === "" || cuenta2[guardado]) ? guardado : orden[0];
    $("ritmo").value = ritmoSel;
    $("aviso").textContent = "";
    calcular();
    if (!juegosVista().some(analisis)) analizar(LOTE);
  } catch (e) {
    $("aviso").textContent = "No pude traer las partidas: " + (e.message === "Failed to fetch" ? "no hubo conexión con " + (sitio === "lichess" ? "Lichess" : "chess.com") : e.message) + ".";
  } finally { $("bBuscar").disabled = false; }
}
$("bBuscar").onclick = buscar;
$("usuario").onkeydown = (e) => { if (e.key === "Enter") buscar(); };
$("ritmo").onchange = () => { ritmoSel = $("ritmo").value; try { localStorage.setItem("mkchess_inf_ritmo", ritmoSel); } catch (e) {} calcular(); };

// ---------------- cálculos y dibujo
function calcular() {
  const G = juegosVista();
  if (!G.length) return;
  const E = G.map(estudiar).filter(Boolean);
  const pend = G.filter((g) => !analisis(g)).length;
  $("cuantas").textContent = `${G.length - pend} de ${G.length} partidas analizadas`;
  $("bAnalizar").disabled = $("bTodas").disabled = analizando || !pend;
  $("bAnalizar").textContent = `Analizar ${Math.min(LOTE, pend) || LOTE} partidas más`;
  const yo = G[0].yoNom;
  $("nombre").textContent = yo; $("inicial").textContent = yo[0].toUpperCase();
  $("sub").textContent = `${G.length} partidas · ${cuenta.sitio === "lichess" ? "Lichess" : "chess.com"} ${ritmoSel ? (RITMOS[ritmoSel] || ritmoSel).toLowerCase() : "(todos los ritmos)"} · últimos ${DIAS} días`;
  guardarPropios(E);
  const html = { resumen, errores, tactica, conversion, reloj, aperturas }[pestana](G, E);
  $("contenido").innerHTML = html;
}
const faltaAnalisis = (E) => (E.length ? "" : `<p class="vacio">Para esta parte hace falta analizar partidas. Tocá <b>Analizar 10 partidas más</b> arriba.</p>`);
const sobre = (E, G) => `<p class="nota">Calculado con ${E.length} partida${E.length === 1 ? "" : "s"} analizada${E.length === 1 ? "" : "s"}${E.length < G.length ? ` de ${G.length}` : ""}.</p>`;

// ELO por resultados (rendimiento): promedio de los rivales + 400·log10(p/(1−p)), con su margen de error (95%)
function rendimiento(G) {
  const c = G.filter((g) => g.rivElo);
  if (!c.length) return null;
  const n = c.length, ra = prom(c.map((g) => g.rivElo)), s = c.reduce((a, g) => a + g.res, 0);
  const p = Math.min(1 - 0.5 / n, Math.max(0.5 / n, s / n));
  const elo = ra + 400 * Math.log10(p / (1 - p));
  const err = 1.96 * 400 / Math.LN10 / Math.sqrt(n * p * (1 - p));
  return { elo: Math.round(elo), err: Math.round(err), n };
}
// ELO según la precisión: recta rating = a + b·precisión ajustada con TODOS los jugadores de tus partidas analizadas (vos y tus rivales)
function eloPorPrecision(E) {
  const pts = [];
  for (const e of E) { if (e.g.yoElo && e.precision != null) pts.push([e.precision, e.g.yoElo]); if (e.g.rivElo && e.precisionRival != null) pts.push([e.precisionRival, e.g.rivElo]); }
  const mia = prom(E.filter((e) => e.precision != null).map((e) => e.precision));
  if (E.length < 10 || pts.length < 20 || mia == null) return { falta: Math.max(0, 10 - E.length) };
  const mx = prom(pts.map((p) => p[0])), my = prom(pts.map((p) => p[1]));
  const sxx = pts.reduce((a, p) => a + (p[0] - mx) ** 2, 0), sxy = pts.reduce((a, p) => a + (p[0] - mx) * (p[1] - my), 0);
  if (sxx <= 0) return { falta: 0, motivo: "todas las precisiones son iguales" };
  const b = sxy / sxx, a = my - b * mx;
  const res = pts.reduce((s, p) => s + (p[1] - a - b * p[0]) ** 2, 0) / (pts.length - 2);
  const nMia = E.length;
  const se = Math.sqrt(res * (1 / pts.length + (mia - mx) ** 2 / sxx) + res / nMia);
  if (b <= 0) return { falta: 0, motivo: "en estas partidas la precisión todavía no se relaciona con el rating" };
  return { elo: Math.round(a + b * mia), err: Math.round(1.96 * se), n: pts.length };
}
function medidor(valor) {
  const ang = (v) => Math.PI * (1.25 - 1.5 * Math.min(1, Math.max(0, v / 3000)));
  const pt = (v, r) => [150 + r * Math.cos(ang(v)), 150 - r * Math.sin(ang(v))];
  const arco = (v1, v2, r) => { const [x1, y1] = pt(v1, r), [x2, y2] = pt(v2, r); return `M${x1},${y1} A${r},${r} 0 ${v2 - v1 > 2000 ? 1 : 0} 1 ${x2},${y2}`; };
  let h = `<svg viewBox="0 0 300 262" style="width:100%;max-width:300px;display:block;margin:0 auto"><path d="${arco(0, 3000, 100)}" stroke="#2b3062" stroke-width="18" fill="none" stroke-linecap="round"/>`;
  if (valor != null) h += `<path d="${arco(0, Math.max(30, valor), 100)}" stroke="var(--accent)" stroke-width="18" fill="none" stroke-linecap="round"/>`;
  for (const v of [0, 500, 1000, 1500, 2000, 2500, 3000]) { const [x, y] = pt(v, 128); h += `<text x="${x}" y="${y + 4}" fill="#a3a8d3" font-size="11" text-anchor="middle">${v}</text>`; }
  h += `<text x="150" y="165" fill="#eef0ff" font-size="42" font-weight="900" text-anchor="middle">${valor != null ? valor : "–"}</text></svg>`;
  return h;
}
function graficoRating(G) {
  const c = G.filter((g) => g.yoElo).slice().sort((a, b) => a.fecha - b.fecha);
  if (c.length < 2) return `<p class="vacio">Hace falta más de una partida con rating para el gráfico.</p>`;
  const v = c.map((g) => g.yoElo), lo = Math.min(...v), hi = Math.max(...v), t0 = c[0].fecha, t1 = c[c.length - 1].fecha;
  const W = 600, H = 200, pad = 36, rango = Math.max(10, hi - lo);
  const X = (t) => pad + ((t - t0) / Math.max(1, t1 - t0)) * (W - pad - 8), Y = (r) => 12 + (1 - (r - lo) / rango) * (H - 36);
  let h = `<svg viewBox="0 0 ${W} ${H}" style="width:100%;background:var(--panel);border-radius:12px">`;
  for (let k = 0; k <= 4; k++) { const r = Math.round(lo + (rango * k) / 4); h += `<line x1="${pad}" x2="${W - 6}" y1="${Y(r)}" y2="${Y(r)}" stroke="#353b74"/><text x="4" y="${Y(r) + 4}" fill="#a3a8d3" font-size="11">${r}</text>`; }
  h += `<polyline fill="none" stroke="var(--accent)" stroke-width="2.5" points="${c.map((g) => X(g.fecha) + "," + Y(g.yoElo)).join(" ")}"/>`;
  h += `<text x="${pad}" y="${H - 6}" fill="#a3a8d3" font-size="11">${fechaCorta(t0)}</text><text x="${W - 6}" y="${H - 6}" fill="#a3a8d3" font-size="11" text-anchor="end">${fechaCorta(t1)}</text></svg>`;
  return h + `<p class="m" style="margin:6px 0 0">Ahora <b style="color:var(--accent)">${v[v.length - 1]}</b> · Máximo <b>${hi}</b> · Mínimo <b>${lo}</b></p>`;
}
function rachas(G) {
  const orden = G.slice().sort((a, b) => a.fecha - b.fecha);
  let mejor = 0, act = 0; for (const g of orden) { act = g.res === 1 ? act + 1 : 0; mejor = Math.max(mejor, act); }
  let actual = 0; for (const g of G) { if (g.res === 1) actual++; else break; }
  return { mejor, actual };
}
function actividad(G) {
  const porDia = {}; for (const g of juegos) { const d = new Date(g.fecha); const k = d.toDateString(); porDia[k] = (porDia[k] || 0) + 1; }
  const hoy = new Date(); hoy.setHours(12, 0, 0, 0);
  const inicio = new Date(hoy - (DIAS - 1) * 864e5); inicio.setDate(inicio.getDate() - inicio.getDay());
  const max = Math.max(1, ...Object.values(porDia));
  let h = '<div class="actividad">', dias = 0, jugados = 0;
  for (let d = new Date(inicio); d <= hoy; d.setDate(d.getDate() + 1)) {
    const n = porDia[d.toDateString()] || 0; if (n) jugados++; dias++;
    h += `<i title="${d.toLocaleDateString("es-AR")}: ${n} partida${n === 1 ? "" : "s"}" style="${n ? `background:rgba(243,195,77,${0.25 + 0.75 * n / max})` : ""}"></i>`;
  }
  return h + `</div><p class="m" style="margin:6px 0 0">Jugaste ${jugados} de los últimos ${dias} días (todas las partidas, de cualquier ritmo).</p>`;
}
function resumen(G, E) {
  const gan = G.filter((g) => g.res === 1).length, tab = G.filter((g) => g.res === 0.5).length, per = G.length - gan - tab;
  const R = rendimiento(G), P = eloPorPrecision(E), ra = rachas(G);
  const prec = prom(E.filter((e) => e.precision != null).map((e) => e.precision)), precR = prom(E.filter((e) => e.precisionRival != null).map((e) => e.precisionRival));
  const conElo = G.filter((g) => g.yoElo).sort((a, b) => a.fecha - b.fecha);
  const cambio = conElo.length > 1 ? conElo[conElo.length - 1].yoElo - conElo[0].yoElo : null;
  let h = `<div class="grilla"><div><h2>Cómo estás jugando</h2>${medidor(R ? R.elo : null)}
    <p style="text-align:center;margin:0"><b>ELO estimado por resultados</b><br><span class="m">${R ? `±${R.err} (95%) · ${R.n} partidas contra rivales con rating` : "sin rivales con rating"}</span></p>
    <p class="nota">Es tu rendimiento: el rating promedio de tus rivales (${R ? Math.round(prom(G.filter((g) => g.rivElo).map((g) => g.rivElo))) : "–"}) ajustado por cuántos puntos sacaste, con la fórmula de la FIDE. Con pocas partidas el margen es grande.</p>
    <div class="dato"><div class="k">ELO estimado por cómo jugás (precisión medida por MK Chess)</div><div class="v">${P.elo != null ? `${P.elo} <small>±${P.err}</small>` : "–"}</div>
    <div class="m" style="font-size:12.5px">${P.elo != null ? `Compara tu precisión con la de ${P.n} jugadores (vos y tus rivales en cada partida) y sus ratings.` : P.motivo ? "Todavía no: " + P.motivo + "." : `Faltan ${P.falta} partidas analizadas (hacen falta 10).`}</div></div></div>
    <div><div class="dato"><div class="k">Partidas ganadas</div><div class="v">${pct(gan / G.length)}</div>
      <div class="barra3"><i class="bg" style="width:${(gan / G.length) * 100}%"></i><i class="bt" style="width:${(tab / G.length) * 100}%"></i><i class="bp" style="width:${(per / G.length) * 100}%"></i></div>
      <div class="m" style="font-size:13px;margin-top:4px"><span class="g">${gan} ganadas</span> · <span class="t">${tab} tablas</span> · <span class="p">${per} perdidas</span></div></div>
    <div class="dato"><div class="k">Precisión promedio</div><div class="v">${prec != null ? prec.toFixed(1) : "–"}</div><div class="m" style="font-size:12.5px">${precR != null ? `Tus rivales: ${precR.toFixed(1)}` : "Analizá partidas para verla"}</div></div>
    <div class="dato"><div class="k">Rating</div><div class="v">${conElo.length ? conElo[conElo.length - 1].yoElo : "–"} ${cambio != null ? `<small class="${cambio >= 0 ? "g" : "p"}">${cambio >= 0 ? "↑ +" : "↓ "}${cambio}</small>` : ""}</div><div class="m" style="font-size:12.5px">Cambio en estos ${DIAS} días</div></div></div>
    <div class="ancho"><h2>Tu rating</h2>${graficoRating(G)}</div></div>`;
  const ult = G.slice(0, 30);
  h += `<h2 style="margin-top:20px">Tus últimas ${ult.length} partidas</h2><div class="fila"><span class="g">${ult.filter((g) => g.res === 1).length} ganadas</span><span class="t">${ult.filter((g) => g.res === 0.5).length} tablas</span><span class="p">${ult.filter((g) => g.res === 0).length} perdidas</span>
    <span>🔥 Racha actual: <b>${ra.actual}</b> ganada${ra.actual === 1 ? "" : "s"} seguida${ra.actual === 1 ? "" : "s"}</span><span class="m">Mejor racha: <b>${ra.mejor}</b></span></div>
    <div class="cuadros">${ult.map((g) => `<a class="${g.res === 1 ? "rg" : g.res === 0.5 ? "rt" : "rp"}" href="${leida(g) ? linkPartida(g) : g.url}" title="${esc(fechaCorta(g.fecha))} contra ${esc(g.rivNom)}${g.rivElo ? " (" + g.rivElo + ")" : ""}">${g.res === 1 ? "G" : g.res === 0.5 ? "T" : "P"}</a>`).join("")}</div>
    <h2 style="margin-top:20px">Actividad</h2>${actividad(G)}`;
  return h;
}

function errores(G, E) {
  if (!E.length) return faltaAnalisis(E);
  const lista = [];
  for (const e of E) for (const j of e.jug) if (j.mia && j.c === "grave") lista.push({ e, j });
  lista.sort((a, b) => b.e.g.fecha - a.e.g.fecha || a.j.i - b.j.i);
  const jugadasMias = E.reduce((a, e) => a + e.jug.filter((j) => j.mia).length, 0);
  const porFase = { opening: 0, middlegame: 0, endgame: 0 };
  for (const { e, j } of lista) porFase[Ajedrez.fase(e.L.fens[j.i], j.i)]++;
  const decidieron = lista.filter(({ e, j }) => j.pMejor >= 0.4 && e.g.res === 0).length;
  let h = `<h2>Errores graves</h2><div class="tarjetas">
    <div class="tarjeta"><div class="k">Errores graves</div><div class="v">${lista.length}</div><div class="s">${(lista.length / E.length).toFixed(1)} por partida · 1 cada ${lista.length ? Math.round(jugadasMias / lista.length) : "–"} jugadas</div></div>
    <div class="tarjeta"><div class="k">En la apertura</div><div class="v">${porFase.opening}</div><div class="s">primeras 10 jugadas</div></div>
    <div class="tarjeta"><div class="k">En el medio juego</div><div class="v">${porFase.middlegame}</div></div>
    <div class="tarjeta"><div class="k">En el final</div><div class="v">${porFase.endgame}</div><div class="s">6 piezas o menos (sin contar peones ni reyes)</div></div>
    <div class="tarjeta"><div class="k">En partidas que perdiste</div><div class="v">${decidieron}</div><div class="s">errores graves desde una posición que no estaba perdida</div></div></div>
    <p class="nota">Error grave = una jugada que bajó tu probabilidad de ganar 20 puntos o más (según MK Chess). Tocá <b>Practicar</b> para repetir la posición como ejercicio.</p>`;
  if (!lista.length) return h + `<p class="vacio">No hay errores graves en las partidas analizadas. 👏</p>` + sobre(E, G);
  h += `<div class="errores">` + lista.slice(0, 40).map(({ e, j }) => {
    const L = e.L, mejorSan = j.pv[0] ? Ajedrez.san(Ajedrez.leerFen(L.fens[j.i]), j.pv[0]) : "–";
    const reloj = e.g.base && L.relojes[j.i] != null ? ` · te quedaban ${fmtSeg(L.relojes[j.i - 2] != null ? L.relojes[j.i - 2] : e.g.base)}` : "";
    return `<div class="error">${tableroChico(L.fens[j.i], e.g.color === "b", j.i > 0 ? L.jugadas[j.i - 1] : null)}
      <div class="txt"><b>${esc(textoJugada(L, j.i))}??</b> contra ${esc(e.g.rivNom)} · ${fechaCorta(e.g.fecha)}<br>
      Tu chance de ganar pasó de ${pct(j.pMejor)} a ${pct(j.pJug)}. La mejor era <b>${esc(mejorSan)}</b>.<span class="m">${reloj}</span></div>
      <div class="fila"><a class="btn" href="${linkPartida(e.g, j.i)}">Ver en la partida</a><a class="btn am" href="ejercicios.html?tema=propios">Practicar</a></div></div>`;
  }).join("") + `</div>` + (lista.length > 40 ? `<p class="nota">Se muestran los 40 más recientes de ${lista.length}.</p>` : "");
  return h + sobre(E, G);
}

function tactica(G, E) {
  if (!E.length) return faltaAnalisis(E);
  // oportunidad: el rival se equivocó (perdió 10 puntos o más) y te tocaba castigarlo
  const T = {}; const t = (k) => (T[k] = T[k] || { encontradas: 0, escapadas: 0, caiste: 0, ejemplo: null });
  let oport = 0, encontradas = 0;
  for (const e of E) {
    for (let k = 1; k < e.jug.length; k++) {
      const j = e.jug[k], prev = e.jug[k - 1];
      if (j.mia && !prev.mia && prev.perdida >= 0.1 && j.pv.length) {
        const ts = Ajedrez.temas(e.L.fens[j.i], j.pv, j.puntos).filter((x) => NOMBRE_TEMA[x]);
        const lista = ts.length ? ts : ["otra"];
        const ok = j.perdida < 0.05, mal = j.perdida >= 0.1;
        if (!ok && !mal) continue;
        oport++; if (ok) encontradas++;
        for (const x of lista) { const r = t(x); ok ? r.encontradas++ : r.escapadas++; if (mal && !r.ejemplo) r.ejemplo = { e, j }; }
      }
      // caíste: te equivocaste y el rival tenía una táctica
      if (!j.mia && prev.mia && prev.perdida >= 0.1 && j.pv.length) {
        const ts = Ajedrez.temas(e.L.fens[j.i], j.pv, j.puntos).filter((x) => NOMBRE_TEMA[x]);
        for (const x of ts.length ? ts : ["otra"]) t(x).caiste++;
      }
    }
  }
  const filas = Object.entries(T).sort((a, b) => (b[1].escapadas + b[1].encontradas + b[1].caiste) - (a[1].escapadas + a[1].encontradas + a[1].caiste));
  let h = `<h2>Táctica</h2><div class="tarjetas"><div class="tarjeta"><div class="k">Errores del rival que castigaste</div><div class="v">${oport ? pct(encontradas / oport) : "–"}</div><div class="s">${encontradas} de ${oport} oportunidades</div></div></div>
    <p class="nota">Oportunidad = tu rival se equivocó y había una jugada clara para castigarlo. "Encontradas" = jugaste la mejor o casi (perdiste menos de 5 puntos de probabilidad); "Se te escaparon" = perdiste 10 o más. "Caíste" = después de tu error el rival tenía esa táctica. El tema lo detecta MK Chess mirando la línea que encontró el motor.</p>`;
  if (!filas.length) return h + `<p class="vacio">Todavía no hubo oportunidades tácticas en las partidas analizadas.</p>` + sobre(E, G);
  const max = Math.max(...filas.map(([, r]) => r.encontradas + r.escapadas), 1);
  h += `<table class="tabla"><tr><th>Tema</th><th class="n">Encontradas</th><th class="n">Se te escaparon</th><th></th><th class="n">Caíste</th><th></th></tr>` +
    filas.map(([k, r]) => `<tr><td>${esc(NOMBRE_TEMA[k])}</td><td class="n g">${r.encontradas}</td><td class="n p">${r.escapadas}</td>
      <td><div class="barrita" style="width:${30 + 70 * (r.encontradas + r.escapadas) / max}%"><i style="width:${(r.encontradas + r.escapadas) ? (r.encontradas / (r.encontradas + r.escapadas)) * 100 : 0}%;background:var(--good)"></i></div></td>
      <td class="n">${r.caiste}</td><td>${r.ejemplo ? `<a class="lnk" href="${linkPartida(r.ejemplo.e.g, r.ejemplo.j.i)}">ver una</a>` : ""}</td></tr>`).join("") + `</table>`;
  return h + `<p class="nota"><a class="lnk" href="ejercicios.html">Practicá estos temas en Ejercicios</a> (ordenados igual que en Lichess).</p>` + sobre(E, G);
}

function conversion(G, E) {
  if (!E.length) return faltaAnalisis(E);
  const ganadas = [], perdidas = [];
  for (const e of E) {
    const desde = Math.min(10, e.wp.length - 1);
    const max = Math.max(...e.wp.slice(desde)), min = Math.min(...e.wp.slice(desde));
    if (max >= 0.8) { const k = e.wp.findIndex((w, i) => i >= desde && w >= 0.8); const caida = e.wp.findIndex((w, i) => i > k && w < 0.5); ganadas.push({ e, k, caida }); }
    if (min <= 0.2) perdidas.push(e);
  }
  const conv = ganadas.filter((x) => x.e.g.res === 1).length, salvadas = perdidas.filter((e) => e.g.res >= 0.5).length;
  const tiradas = ganadas.filter((x) => x.e.g.res < 1);
  let h = `<h2>Conversión</h2><div class="tarjetas">
    <div class="tarjeta"><div class="k">Posiciones ganadas que ganaste</div><div class="v">${ganadas.length ? pct(conv / ganadas.length) : "–"}</div><div class="s">${conv} de ${ganadas.length} partidas donde llegaste a 80% o más de chance de ganar</div></div>
    <div class="tarjeta"><div class="k">Partidas perdidas que salvaste</div><div class="v">${perdidas.length ? pct(salvadas / perdidas.length) : "–"}</div><div class="s">${salvadas} de ${perdidas.length} partidas donde bajaste a 20% o menos (ganaste o empataste)</div></div></div>
    <p class="nota">Las chances de ganar salen de la evaluación de MK Chess en cada posición (desde la jugada 6), con la misma fórmula que usa Lichess.</p>`;
  if (tiradas.length) {
    h += `<h3>Partidas ganadas que se te escaparon</h3><table class="tabla"><tr><th>Partida</th><th>Resultado</th><th>Dónde se escapó</th></tr>` + tiradas.map(({ e, caida }) =>
      `<tr><td>contra ${esc(e.g.rivNom)} · ${fechaCorta(e.g.fecha)}</td><td class="${e.g.res === 0.5 ? "t" : "p"}">${e.g.res === 0.5 ? "Tablas" : "Perdida"}${e.g.porTiempo ? " por tiempo" : ""}</td>
      <td>${caida > 0 ? `<a class="lnk" href="${linkPartida(e.g, caida)}">${esc(textoJugada(e.L, caida - 1))}</a>` : `<a class="lnk" href="${linkPartida(e.g)}">ver partida</a> (nunca bajó de 50%)`}</td></tr>`).join("") + `</table>`;
  }
  return h + sobre(E, G);
}

const fmtSeg = (s) => (s == null ? "–" : s >= 3600 ? `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min` : s >= 60 ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}` : `${s.toFixed(s < 10 ? 1 : 0)} s`);
function reloj(G, E) {
  const conReloj = G.filter((g) => g.base && leida(g) && leida(g).relojes.some((x) => x != null));
  if (!conReloj.length) return `<h2>Reloj</h2><p class="vacio">Estas partidas no tienen reloj guardado (por ejemplo, las diarias).</p>`;
  const usos = { mio: [], rival: [] }, fases = { opening: [], middlegame: [], endgame: [] };
  let apuros = 0;
  const cubetas = [[">50% del tiempo", 0.5, 2], ["25 a 50%", 0.25, 0.5], ["10 a 25%", 0.1, 0.25], ["menos de 10%", -1, 0.1]].map(([n, a, b]) => ({ n, a, b, jug: 0, err: 0 }));
  const rapidez = [["menos de 2 s", 0, 2], ["2 a 10 s", 2, 10], ["más de 10 s", 10, 1e9]].map(([n, a, b]) => ({ n, a, b, jug: 0, err: 0 }));
  const est = new Map(E.map((e) => [e.g.key, e]));
  for (const g of conReloj) {
    const L = leida(g), e = est.get(g.key);
    let enApuro = false;
    for (let i = 0; i < L.jugadas.length; i++) {
      if (L.relojes[i] == null) continue;
      const antes = i >= 2 && L.relojes[i - 2] != null ? L.relojes[i - 2] : g.base;
      const gasto = Math.max(0, antes - L.relojes[i] + (i >= 2 ? g.inc : 0));
      const mia = L.fens[i].split(" ")[1] === g.color;
      (mia ? usos.mio : usos.rival).push(gasto);
      if (!mia) continue;
      fases[Ajedrez.fase(L.fens[i], i)].push(gasto);
      if (L.relojes[i] < 0.1 * g.base) enApuro = true;
      if (e) {
        const j = e.jug[i], malo = j.perdida >= 0.1, frac = antes / g.base;
        for (const c of cubetas) if (frac > c.a && frac <= c.b) { c.jug++; if (malo) c.err++; }
        for (const c of rapidez) if (gasto >= c.a && gasto < c.b) { c.jug++; if (malo) c.err++; }
      }
    }
    if (enApuro) apuros++;
  }
  const perd = G.filter((g) => g.res === 0), porTiempo = perd.filter((g) => g.porTiempo).length;
  let h = `<h2>Reloj</h2><div class="tarjetas">
    <div class="tarjeta"><div class="k">Tiempo promedio por jugada</div><div class="v">${fmtSeg(prom(usos.mio))}</div><div class="s">Tus rivales: ${fmtSeg(prom(usos.rival))}</div></div>
    <div class="tarjeta"><div class="k">Perdidas por tiempo</div><div class="v">${porTiempo}</div><div class="s">${perd.length ? pct(porTiempo / perd.length) : "–"} de tus ${perd.length} derrotas</div></div>
    <div class="tarjeta"><div class="k">Partidas con apuro de tiempo</div><div class="v">${pct(apuros / conReloj.length)}</div><div class="s">${apuros} de ${conReloj.length}: te quedó menos del 10% del tiempo</div></div></div>
    <h3>Cuánto pensás en cada parte de la partida</h3><table class="tabla"><tr><th>Parte</th><th class="n">Jugadas</th><th class="n">Tiempo promedio</th></tr>
    ${[["Apertura (primeras 10 jugadas)", "opening"], ["Medio juego", "middlegame"], ["Final", "endgame"]].map(([n, k]) => `<tr><td>${n}</td><td class="n">${fases[k].length}</td><td class="n">${fmtSeg(prom(fases[k]))}</td></tr>`).join("")}</table>`;
  if (E.length) {
    const fila = (c) => `<tr><td>${c.n}</td><td class="n">${c.jug}</td><td class="n">${c.jug ? pct(c.err / c.jug, 1) : "–"}</td><td><div class="barrita"><i style="width:${c.jug ? Math.min(100, (c.err / c.jug) * 400) : 0}%;background:var(--bad)"></i></div></td></tr>`;
    h += `<h3>¿Te equivocás más con poco tiempo?</h3><table class="tabla"><tr><th>Tiempo que te quedaba</th><th class="n">Jugadas</th><th class="n">Errores</th><th></th></tr>${cubetas.map(fila).join("")}</table>
      <h3>¿Y cuando jugás rápido?</h3><table class="tabla"><tr><th>Tiempo que usaste en la jugada</th><th class="n">Jugadas</th><th class="n">Errores</th><th></th></tr>${rapidez.map(fila).join("")}</table>
      <p class="nota">Errores = jugadas que bajaron tu chance de ganar 10 puntos o más (errores y errores graves), solo en las ${E.length} partidas analizadas.</p>`;
  } else h += `<p class="nota">Analizá partidas para ver si te equivocás más con poco tiempo.</p>`;
  return h + `<p class="nota">Relojes de ${conReloj.length} partidas.</p>`;
}

function aperturas(G, E) {
  const est = new Map(E.map((e) => [e.g.key, e]));
  let h = `<h2>Aperturas</h2>`;
  for (const [col, tit] of [["w", "Con blancas"], ["b", "Con negras"]]) {
    const grupos = {};
    for (const g of G.filter((x) => x.color === col)) (grupos[g.familia] = grupos[g.familia] || []).push(g);
    const filas = Object.entries(grupos).sort((a, b) => b[1].length - a[1].length);
    h += `<h3>${tit}</h3>`;
    if (!filas.length) { h += `<p class="vacio">Sin partidas.</p>`; continue; }
    h += `<table class="tabla"><tr><th>Apertura</th><th class="n">Partidas</th><th class="n">G / T / P</th><th class="n">Puntos</th><th class="n">Precisión</th><th class="n">Chance tras la jugada 10</th></tr>` +
      filas.map(([f, l]) => {
        const g = l.filter((x) => x.res === 1).length, t = l.filter((x) => x.res === 0.5).length, p = l.length - g - t, pts = (g + t / 2) / l.length;
        const an = l.map((x) => est.get(x.key)).filter(Boolean);
        const pr = prom(an.filter((e) => e.precision != null).map((e) => e.precision)), w10 = prom(an.filter((e) => e.wp.length > 20).map((e) => e.wp[20]));
        return `<tr><td>${esc(f)}</td><td class="n">${l.length}</td><td class="n"><span class="g">${g}</span> / <span class="t">${t}</span> / <span class="p">${p}</span></td>
          <td class="n ${l.length >= 3 ? (pts >= 0.6 ? "g" : pts <= 0.4 ? "p" : "") : ""}">${pct(pts)}</td><td class="n">${pr != null ? pr.toFixed(1) : "–"}</td><td class="n">${w10 != null ? pct(w10) : "–"}</td></tr>`;
      }).join("") + `</table>`;
  }
  return h + `<p class="nota">Nombres de apertura de ${cuenta && cuenta.sitio === "lichess" ? "Lichess" : "chess.com"}, agrupados por familia. En verde las que te dan 60% de los puntos o más y en rojo 40% o menos (con 3 partidas o más). "Chance tras la jugada 10" = tu probabilidad de ganar según MK Chess al salir de la apertura (partidas analizadas).</p>`;
}

// ---------------- ejercicios con tus errores (los usa ejercicios.html)
function guardarPropios(E) {
  const l = [];
  for (const e of E) for (const j of e.jug) {
    if (!j.mia || j.perdida < 0.1 || !j.pv.length || j.pMejor < 0.3) continue;
    const L = e.L, P = Ajedrez.leerFen(L.fens[j.i]);
    l.push({ id: e.g.key + "_" + j.i, fen: L.fens[j.i], mejor: j.pv[0], mejorSan: Ajedrez.san(P, j.pv[0]), puntos: j.puntos, jugadaSan: L.sans[j.i], clase: j.c,
      temas: Ajedrez.temas(L.fens[j.i], j.pv, j.puntos), partida: `contra ${e.g.rivNom} · ${fechaCorta(e.g.fecha)}`, nro: nroJugada(L, j.i), previa: j.i > 0 ? L.jugadas[j.i - 1] : null, fecha: e.g.fecha });
  }
  l.sort((a, b) => b.fecha - a.fecha);
  let viejos = []; try { viejos = JSON.parse(localStorage.getItem("mkchess_propios") || "[]"); } catch (e) {}
  const ids = new Set(l.map((x) => x.id));
  const todo = l.concat(viejos.filter((x) => !ids.has(x.id))).slice(0, 300);
  try { localStorage.setItem("mkchess_propios", JSON.stringify(todo)); } catch (e) {}
}

// ---------------- al abrir
(() => {
  try { cuenta = JSON.parse(localStorage.getItem(CUENTA)); } catch (e) {}
  if (cuenta && cuenta.usuario) { $("sitio").value = cuenta.sitio === "lichess" ? "lichess" : "chesscom"; $("usuario").value = cuenta.usuario; buscar(); }
})();
