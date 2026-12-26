// Registro de partidas de cada persona (en su navegador) y links para compartirlas.
//   recientes: las últimas 10 partidas (las más viejas se borran solas)
//   guardadas: hasta 5 partidas que la persona eligió guardar; la página nunca las borra
const Partidas = (() => {
  const CLAVE = "mkchess_partidas_v1", CLAVE_NOMBRE = "mkchess_nombre", CLAVE_NUBE = "mkchess_clave";
  const MAX_RECIENTES = 10, MAX_GUARDADAS = 5;
  const INICIAL = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

  function leer() {
    try {
      const d = JSON.parse(localStorage.getItem(CLAVE) || "{}");
      return { recientes: d.recientes || [], guardadas: d.guardadas || [] };
    } catch (e) { return { recientes: [], guardadas: [] }; }
  }
  function escribir(d) { try { localStorage.setItem(CLAVE, JSON.stringify(d)); return true; } catch (e) { return false; } }

  // Crea o actualiza una partida en "recientes" (por id)
  function registrar(p) {
    const d = leer();
    const i = d.recientes.findIndex((x) => x.id === p.id);
    if (i >= 0) d.recientes[i] = { ...d.recientes[i], ...p };
    else d.recientes.unshift(p);
    d.recientes = d.recientes.slice(0, MAX_RECIENTES);
    // si ya estaba guardada, la copia guardada también se actualiza (por ejemplo, con el análisis)
    const g = d.guardadas.findIndex((x) => x.id === p.id);
    if (g >= 0) d.guardadas[g] = { ...d.guardadas[g], ...p };
    escribir(d);
  }
  function guardar(id) {
    const d = leer();
    if (d.guardadas.some((x) => x.id === id)) return "ya";
    if (d.guardadas.length >= MAX_GUARDADAS) return "lleno";
    const p = d.recientes.find((x) => x.id === id);
    if (!p) return "no";
    d.guardadas.push({ ...p, guardada: new Date().toISOString() });
    return escribir(d) ? "ok" : "no";
  }
  function buscar(id) { const d = leer(); return d.guardadas.find((x) => x.id === id) || d.recientes.find((x) => x.id === id) || null; }
  function guardarAnalisis(id, analisis, campo = "analisis") {
    const d = leer();
    for (const lista of [d.recientes, d.guardadas]) { const p = lista.find((x) => x.id === id); if (p) p[campo] = analisis; }
    escribir(d);
  }

  function nombre() { try { return localStorage.getItem(CLAVE_NOMBRE) || ""; } catch (e) { return ""; } }
  function ponerNombre(n) { try { localStorage.setItem(CLAVE_NOMBRE, n); } catch (e) {} }

  // ---- links para compartir: la partida entera viaja dentro del link (no hace falta servidor)
  function aBase64(txt) {
    const b = new TextEncoder().encode(txt); let s = "";
    b.forEach((x) => (s += String.fromCharCode(x)));
    return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }
  function deBase64(s) {
    s = s.replace(/-/g, "+").replace(/_/g, "/"); while (s.length % 4) s += "=";
    const bin = atob(s); return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
  }
  function codificar(p) {
    const c = { n: p.nombre, c: p.color, m: p.jugadas.join(" "), r: p.resultado, t: p.motivo, v: p.version, d: p.fecha, s: p.tiempo };
    if (p.fenInicial && p.fenInicial !== INICIAL) c.f = p.fenInicial;
    return aBase64(JSON.stringify(c));
  }
  function decodificar(s) {
    const c = JSON.parse(deBase64(s));
    return { id: "compartida", nombre: c.n || "Jugador", color: c.c === "b" ? "b" : "w", jugadas: c.m ? c.m.split(" ") : [],
      resultado: c.r || "*", motivo: c.t || "", version: c.v, fecha: c.d, tiempo: c.s, fenInicial: c.f || INICIAL, compartida: true };
  }
  // Link corto para compartir: la partida va empaquetada en bytes y escrita solo con letras y números,
  // porque WhatsApp y otras apps toman "_", "-", "~" o "*" como formato y cortan el link.
  const B62 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
  const PROMO = "nbrq";
  function aB62(bytes) {
    let n = 1n;  // el 1 inicial conserva los ceros del principio
    for (const x of bytes) n = n * 256n + BigInt(x);
    let s = "";
    while (n > 0n) { s = B62[Number(n % 62n)] + s; n /= 62n; }
    return s;
  }
  function deB62(s) {
    let n = 0n;
    for (const ch of s) { const v = B62.indexOf(ch); if (v < 0) throw new Error("link inválido"); n = n * 62n + BigInt(v); }
    const b = [];
    while (n >= 256n) { b.unshift(Number(n % 256n)); n /= 256n; }
    if (n !== 1n) throw new Error("link inválido");
    return Uint8Array.from(b);
  }
  function compactar(p) {
    const b = [p.rival ? 2 : 1];
    const txt = (t) => { const u = new TextEncoder().encode(String(t == null ? "" : t)).slice(0, 255); b.push(u.length, ...u); };
    const sq = (t) => (t.charCodeAt(1) - 49) * 8 + (t.charCodeAt(0) - 97);
    txt(p.nombre); b.push(p.color === "b" ? 1 : 0); txt(p.resultado); txt(p.motivo); txt(p.version);
    const seg = Math.max(0, Math.floor((Date.parse(p.fecha) || 0) / 1000));
    b.push((seg >>> 24) & 255, (seg >>> 16) & 255, (seg >>> 8) & 255, seg & 255);
    txt(p.tiempo); txt(p.fenInicial && p.fenInicial !== INICIAL ? p.fenInicial : "");
    if (p.rival) txt(p.rival);
    for (const j of p.jugadas) {
      const v = sq(j.slice(0, 2)) | (sq(j.slice(2, 4)) << 6) | ((PROMO.indexOf(j[4]) + 1) << 12);
      b.push(v >> 8, v & 255);
    }
    return aB62(b);
  }
  function descompactar(code) {
    const b = deB62(code);
    let i = 0;
    const formato = b[i++];
    if (formato !== 1 && formato !== 2) throw new Error("formato desconocido");
    const txt = () => { const n = b[i++]; const t = new TextDecoder().decode(b.slice(i, i + n)); i += n; return t; };
    const num = (t) => (/^\d+$/.test(t) ? Number(t) : t || undefined);
    const casilla = (x) => String.fromCharCode(97 + (x & 7)) + String.fromCharCode(49 + (x >> 3));
    const nombre = txt(), color = b[i++] ? "b" : "w", resultado = txt(), motivo = txt(), version = num(txt());
    const seg = ((b[i] << 24) >>> 0) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3]; i += 4;
    const tiempo = num(txt()), fen = txt();
    const rival = formato === 2 ? txt() : undefined;
    const jugadas = [];
    while (i + 1 < b.length) {
      const v = (b[i] << 8) | b[i + 1]; i += 2;
      const pr = v >> 12;
      jugadas.push(casilla(v & 63) + casilla((v >> 6) & 63) + (pr ? PROMO[pr - 1] : ""));
    }
    return { id: "compartida", nombre: nombre || "Jugador", color, jugadas, resultado: resultado || "*", motivo, version,
      fecha: seg ? new Date(seg * 1000).toISOString() : undefined, tiempo, fenInicial: fen || INICIAL, rival, compartida: true };
  }
  function linkCompartir(p) { return new URL("revisar.html?p=" + compactar(p), location.href).href; }

  // ---- copia en la nube de las guardadas (receptor de Cloudflare, ver cloudflare/worker.js)
  // Cada navegador tiene un código propio; con ese código se recuperan las guardadas en otro lado.
  let servidor = null;
  const listoServidor = fetch("voluntarios.json?t=" + Date.now(), { cache: "no-store" })
    .then((r) => r.json()).then((c) => { servidor = c.servidor || null; }).catch(() => {});
  function clave() {
    try {
      let c = localStorage.getItem(CLAVE_NUBE);
      if (!c) {
        const a = new Uint8Array(12); crypto.getRandomValues(a);
        c = Array.from(a, (x) => "abcdefghijkmnpqrstuvwxyz23456789"[x % 32]).join("") + "mk00";
        localStorage.setItem(CLAVE_NUBE, c);
      }
      return c;
    } catch (e) { return null; }
  }
  function codigo() { const c = clave(); return c ? c.slice(0, 12).match(/.{4}/g).join("-") : null; }
  function ponerCodigo(txt) {
    const c = String(txt).toLowerCase().replace(/[^a-z0-9]/g, "");
    if (c.length !== 12) return false;
    try { localStorage.setItem(CLAVE_NUBE, c + "mk00"); return true; } catch (e) { return false; }
  }
  // sube a la nube las guardadas que falten y baja las que estén allá pero no acá
  async function sincronizar() {
    await listoServidor;
    if (!servidor) return { nube: false };
    const c = clave(); if (!c) return { nube: false };
    const d = leer();
    for (const p of d.guardadas) {
      if (p.enNube) continue;
      try {
        const r = await fetch(servidor + "/guardada", { method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ clave: c, id: p.id, partida: codificar(p) }) });
        if (r.ok) p.enNube = true;
      } catch (e) {}
    }
    let bajadas = 0;
    try {
      const r = await (await fetch(servidor + "/guardadas?clave=" + c, { cache: "no-store" })).json();
      for (const g of r.guardadas || []) {
        if (d.guardadas.some((x) => x.id === g.id)) continue;
        const p = decodificar(g.partida);
        d.guardadas.push({ ...p, id: g.id, compartida: false, enNube: true, guardada: new Date(g.fecha).toISOString() }); bajadas++;
      }
    } catch (e) {}
    d.guardadas = d.guardadas.slice(0, MAX_GUARDADAS);
    escribir(d);
    return { nube: true, enNube: d.guardadas.filter((x) => x.enNube).length, total: d.guardadas.length, bajadas };
  }

  return { leer, registrar, guardar, buscar, guardarAnalisis, nombre, ponerNombre, codificar, decodificar, compactar, descompactar, linkCompartir,
    sincronizar, codigo, ponerCodigo, MAX_RECIENTES, MAX_GUARDADAS, INICIAL };
})();
