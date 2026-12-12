// MK Chess - reglas del ajedrez en JavaScript (para la página): jugadas legales, SAN, PGN con relojes
// y detección de temas tácticos (horquilla, clavada, etc.) en la línea que encuentra el motor.
// Casillas: 0 = a1, 7 = h1, 63 = h8. Piezas: "PNBRQK" blancas, "pnbrqk" negras.
const Ajedrez = (() => {
  const INICIAL = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
  const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };
  const nombre = (i) => "abcdefgh"[i & 7] + ((i >> 3) + 1);
  const casilla = (s) => (s.charCodeAt(1) - 49) * 8 + (s.charCodeAt(0) - 97);
  const colorDe = (p) => (p ? (p === p.toUpperCase() ? "w" : "b") : null);
  const tipo = (p) => p.toLowerCase();
  const otro = (c) => (c === "w" ? "b" : "w");

  function leerFen(fen) {
    const [pos, turno = "w", enr = "-", ap = "-", m50 = "0", n = "1"] = fen.trim().split(/\s+/);
    const b = new Array(64).fill(null);
    pos.split("/").forEach((fila, i) => { let c = 0; for (const ch of fila) { if (/\d/.test(ch)) c += +ch; else { b[(7 - i) * 8 + c] = ch; c++; } } });
    return { b, turno, enroque: enr === "-" ? "" : enr, ap: ap === "-" ? -1 : casilla(ap), m50: +m50, n: +n };
  }
  function fen(P) {
    let s = "";
    for (let r = 7; r >= 0; r--) {
      let v = 0;
      for (let f = 0; f < 8; f++) { const p = P.b[r * 8 + f]; if (!p) v++; else { if (v) s += v; v = 0; s += p; } }
      if (v) s += v; if (r) s += "/";
    }
    return `${s} ${P.turno} ${P.enroque || "-"} ${P.ap >= 0 ? nombre(P.ap) : "-"} ${P.m50} ${P.n}`;
  }
  const DIR = { n: [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]], b: [[1, 1], [1, -1], [-1, 1], [-1, -1]],
    r: [[1, 0], [-1, 0], [0, 1], [0, -1]], k: [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]] };
  DIR.q = DIR.k;
  const dentro = (f, r) => f >= 0 && f < 8 && r >= 0 && r < 8;
  // casillas que ataca la pieza de la casilla i
  function ataques(b, i) {
    const p = b[i]; if (!p) return [];
    const t = tipo(p), f = i & 7, r = i >> 3, res = [];
    if (t === "p") { const d = p === "P" ? 1 : -1; for (const df of [-1, 1]) if (dentro(f + df, r + d)) res.push((r + d) * 8 + f + df); return res; }
    const desliza = t === "b" || t === "r" || t === "q";
    for (const [a, c] of DIR[t]) {
      let ff = f + a, rr = r + c;
      while (dentro(ff, rr)) { const j = rr * 8 + ff; res.push(j); if (!desliza || b[j]) break; ff += a; rr += c; }
    }
    return res;
  }
  function atacantes(b, sq, color) {
    const res = [];
    for (let i = 0; i < 64; i++) if (b[i] && colorDe(b[i]) === color && ataques(b, i).includes(sq)) res.push(i);
    return res;
  }
  const atacada = (b, sq, color) => atacantes(b, sq, color).length > 0;
  const rey = (b, color) => b.indexOf(color === "w" ? "K" : "k");
  const enJaque = (P, color = P.turno) => { const k = rey(P.b, color); return k >= 0 && atacada(P.b, k, otro(color)); };

  function pseudo(P) {
    const b = P.b, yo = P.turno, res = [];
    for (let i = 0; i < 64; i++) {
      const p = b[i]; if (!p || colorDe(p) !== yo) continue;
      const t = tipo(p), f = i & 7, r = i >> 3;
      if (t === "p") {
        const d = yo === "w" ? 1 : -1, ini = yo === "w" ? 1 : 6, ult = yo === "w" ? 7 : 0;
        const add = (j) => { if ((j >> 3) === ult) for (const q of "qrbn") res.push(nombre(i) + nombre(j) + q); else res.push(nombre(i) + nombre(j)); };
        const j1 = i + 8 * d;
        if (dentro(f, r + d) && !b[j1]) { add(j1); if (r === ini && !b[i + 16 * d]) res.push(nombre(i) + nombre(i + 16 * d)); }
        for (const df of [-1, 1]) {
          if (!dentro(f + df, r + d)) continue;
          const j = (r + d) * 8 + f + df;
          if ((b[j] && colorDe(b[j]) !== yo) || j === P.ap) add(j);
        }
        continue;
      }
      for (const j of ataques(b, i)) if (!b[j] || colorDe(b[j]) !== yo) res.push(nombre(i) + nombre(j));
      if (t === "k") {
        const fila = yo === "w" ? 0 : 56, ene = otro(yo);
        if (i === fila + 4 && !atacada(b, i, ene)) {
          const K = yo === "w" ? "K" : "k", Q = yo === "w" ? "Q" : "q", R = yo === "w" ? "R" : "r";
          if (P.enroque.includes(K) && b[fila + 7] === R && !b[fila + 5] && !b[fila + 6] && !atacada(b, fila + 5, ene) && !atacada(b, fila + 6, ene)) res.push(nombre(i) + nombre(fila + 6));
          if (P.enroque.includes(Q) && b[fila] === R && !b[fila + 1] && !b[fila + 2] && !b[fila + 3] && !atacada(b, fila + 3, ene) && !atacada(b, fila + 2, ene)) res.push(nombre(i) + nombre(fila + 2));
        }
      }
    }
    return res;
  }
  function jugar(P, uci) {
    const de = casilla(uci.slice(0, 2)), a = casilla(uci.slice(2, 4)), b = P.b.slice(), p = b[de], t = tipo(p), yo = P.turno;
    const N = { b, turno: otro(yo), enroque: P.enroque, ap: -1, m50: P.m50 + 1, n: P.n + (yo === "b" ? 1 : 0) };
    if (t === "p" || b[a]) N.m50 = 0;
    if (t === "p" && a === P.ap && !b[a]) b[a + (yo === "w" ? -8 : 8)] = null;
    if (t === "p" && Math.abs(a - de) === 16) N.ap = (a + de) / 2;
    b[a] = uci[4] ? (yo === "w" ? uci[4].toUpperCase() : uci[4]) : p; b[de] = null;
    if (t === "k" && Math.abs(a - de) === 2) { const fila = a & 56; if ((a & 7) === 6) { b[fila + 5] = b[fila + 7]; b[fila + 7] = null; } else { b[fila + 3] = b[fila]; b[fila] = null; } }
    let e = N.enroque;
    const quita = (sq, letras) => { if (de === sq || a === sq) e = e.replace(new RegExp("[" + letras + "]", "g"), ""); };
    quita(4, "KQ"); quita(60, "kq"); quita(0, "Q"); quita(7, "K"); quita(56, "q"); quita(63, "k");
    N.enroque = e;
    return N;
  }
  function legales(P) { return pseudo(P).filter((u) => !enJaque(jugar(P, u), P.turno)); }
  // 0 = sigue, 1 = jaque mate (pierde el que mueve), 2 = ahogado
  function estado(P) { if (legales(P).length) return 0; return enJaque(P) ? 1 : 2; }

  function san(P, uci) {
    const de = casilla(uci.slice(0, 2)), a = casilla(uci.slice(2, 4)), p = P.b[de], t = tipo(p);
    let s;
    if (t === "k" && Math.abs(a - de) === 2) s = (a & 7) === 6 ? "O-O" : "O-O-O";
    else if (t === "p") {
      s = (P.b[a] || a === P.ap) && (de & 7) !== (a & 7) ? uci[0] + "x" + uci.slice(2, 4) : uci.slice(2, 4);
      if (uci[4]) s += "=" + uci[4].toUpperCase();
    } else {
      const otros = legales(P).filter((u) => u !== uci && u.slice(2, 4) === uci.slice(2, 4) && P.b[casilla(u.slice(0, 2))] === p);
      let dis = "";
      if (otros.length) {
        const mismaCol = otros.some((u) => u[0] === uci[0]), mismaFila = otros.some((u) => u[1] === uci[1]);
        dis = !mismaCol ? uci[0] : !mismaFila ? uci[1] : uci.slice(0, 2);
      }
      s = t.toUpperCase() + dis + (P.b[a] ? "x" : "") + uci.slice(2, 4);
    }
    const N = jugar(P, uci);
    if (enJaque(N)) s += estado(N) === 1 ? "#" : "+";
    return s;
  }
  const normSan = (s) => s.replace(/[+#!?]/g, "").replace(/0/g, "O").replace(/=/g, "").replace(/^([NBRQK])x?/, "$1").replace(/e\.?p\.?$/, "");
  function desdeSan(P, txt) {
    const todas = legales(P), buscado = normSan(txt);
    if (todas.includes(txt.toLowerCase())) return txt.toLowerCase();
    // solo se prueban las jugadas que van a la casilla escrita (mucho más rápido)
    const dest = (buscado.match(/[a-h][1-8](?=[NBRQ]?$)/) || [])[0];
    const ls = dest && !/^O-O/.test(buscado) ? todas.filter((u) => u.slice(2, 4) === dest) : todas;
    for (const u of ls) if (normSan(san(P, u)) === buscado) return u;
    for (const u of ls) if (normSan(san(P, u)).replace("x", "") === buscado.replace("x", "")) return u;
    return null;
  }

  // PGN -> { tags, jugadas (uci), sans, fens, relojes (segundos que quedaban después de cada jugada, o null) }
  function leerPgn(texto) {
    const tags = {};
    let t = texto.replace(/\[(\w+)\s+"((?:[^"\\]|\\.)*)"\]/g, (_, k, v) => { tags[k] = v; return " "; });
    const relojes = [];
    // los comentarios se reemplazan por una marca con el reloj (si lo tienen)
    t = t.replace(/\{([^}]*)\}/g, (_, c) => { const m = c.match(/\[%clk\s+(\d+):(\d+):(\d+(?:\.\d+)?)\]/); return m ? ` §${+m[1] * 3600 + +m[2] * 60 + +m[3]} ` : " "; });
    t = t.replace(/;[^\n]*/g, " ");
    let prev; do { prev = t; t = t.replace(/\([^()]*\)/g, " "); } while (t !== prev);
    const fichas = t.replace(/\$\d+/g, " ").split(/\s+/).map((x) => (x[0] === "§" ? x : x.replace(/^\d+\.+/, ""))).filter(Boolean).filter((x) => !/^(1-0|0-1|1\/2-1\/2|\*)$/.test(x));
    let P = leerFen(tags.FEN || INICIAL);
    const jugadas = [], sans = [], fens = [fen(P)];
    for (const f of fichas) {
      if (f[0] === "§") { if (jugadas.length) relojes[jugadas.length - 1] = +f.slice(1); continue; }
      const u = desdeSan(P, f);
      if (!u) throw new Error(`no entiendo la jugada "${f}"`);
      sans.push(san(P, u)); P = jugar(P, u); jugadas.push(u); fens.push(fen(P));
    }
    for (let i = 0; i < jugadas.length; i++) if (relojes[i] == null) relojes[i] = null;
    return { tags, jugadas, sans, fens, relojes };
  }

  // ---------- temas tácticos: se mira la línea del motor (pv) desde la posición fen.
  // Devuelve una lista de temas con los mismos nombres que usa Lichess (fork, pin, ...).
  function defendida(b, sq) { const c = colorDe(b[sq]); return atacada(b, sq, c); }
  function temas(fenInicio, pv, puntos) {
    const res = new Set();
    if (!pv || !pv.length) return [];
    let P = leerFen(fenInicio);
    const yo = P.turno, rival = otro(yo);
    if (puntos != null && puntos > 31000) {
      const n = Math.ceil((32000 - puntos) / 2);
      res.add("mate"); res.add(n >= 5 ? "mateIn5" : "mateIn" + Math.max(1, n));
    }
    const posiciones = [P];
    for (const u of pv) { const de = casilla(u.slice(0, 2)); if (!P.b[de]) break; P = jugar(P, u); posiciones.push(P); }
    const capturasLuego = (k) => { const s = new Set(); for (let j = k + 2; j < pv.length && j < posiciones.length - 1; j += 2) { const a = casilla(pv[j].slice(2, 4)); if (posiciones[j].b[a]) s.add(a); } return s; };
    for (let k = 0; k < Math.min(pv.length, posiciones.length - 1, 5); k += 2) {
      const A = posiciones[k], D = posiciones[k + 1], u = pv[k];
      const de = casilla(u.slice(0, 2)), a = casilla(u.slice(2, 4)), pieza = A.b[de], t = tipo(pieza), v = VAL[t];
      const luego = capturasLuego(k);
      if (u[4]) res.add("promotion");
      if (u[4] && u[4] !== "q") res.add("underPromotion");
      if (t === "p" && (a & 7) !== (de & 7) && !A.b[a]) res.add("enPassant");
      // pieza colgada: se captura algo que no estaba defendido (solo la primera jugada)
      if (k === 0 && A.b[a] && tipo(A.b[a]) !== "p" && !defendida(A.b, a)) res.add("hangingPiece");
      // sacrificio: se deja una pieza (o se cambia por menos) donde el rival la puede tomar ganando material
      if (k === 0 && v >= 3 && v < 100 && !u[4]) {
        const capt = A.b[a] ? VAL[tipo(A.b[a])] : 0;
        const ats = atacantes(D.b, a, rival).map((i) => VAL[tipo(D.b[i])]);
        if (v - capt >= 2 && ats.length && (!defendida(D.b, a) || Math.min(...ats) < v)) res.add("sacrifice");
      }
      const reyR = rey(D.b, rival);
      const jaqueadores = reyR >= 0 ? atacantes(D.b, reyR, yo) : [];
      if (jaqueadores.length >= 2) res.add("doubleCheck");
      // ataque doble (horquilla): la pieza que movió ataca dos piezas o más, y después se gana una
      const blancos = ataques(D.b, a).filter((j) => D.b[j] && colorDe(D.b[j]) === rival && tipo(D.b[j]) !== "p" &&
        (tipo(D.b[j]) === "k" || VAL[tipo(D.b[j])] > v || !defendida(D.b, j)));
      if (blancos.length >= 2 && blancos.some((j) => luego.has(j))) res.add("fork");
      // clavada y pincho: la pieza que movió es de largo alcance y apunta a dos piezas rivales en línea
      if ("brq".includes(t)) {
        const f = a & 7, r = a >> 3;
        for (const [dx, dy] of DIR[t]) {
          let ff = f + dx, rr = r + dy, prim = -1, seg = -1;
          while (dentro(ff, rr)) {
            const j = rr * 8 + ff;
            if (D.b[j]) { if (colorDe(D.b[j]) !== rival) break; if (prim < 0) prim = j; else { seg = j; break; } }
            ff += dx; rr += dy;
          }
          if (prim < 0 || seg < 0) continue;
          const v1 = VAL[tipo(D.b[prim])], v2 = VAL[tipo(D.b[seg])];
          if ((v2 > v1 && v1 < v) || (v2 === 100 && v1 !== 100)) { if (luego.has(prim) || v2 === 100) res.add("pin"); }
          else if (v1 > v2 && v2 >= 3 && luego.has(seg)) res.add("skewer");
        }
      }
      // ataque a la descubierta: otra pieza propia, al correrse esta, ataca algo nuevo
      for (let i = 0; i < 64; i++) {
        if (i === a || !D.b[i] || colorDe(D.b[i]) !== yo || !"brq".includes(tipo(D.b[i]))) continue;
        const antes = new Set(ataques(A.b, i)), nuevos = ataques(D.b, i).filter((j) => !antes.has(j) && D.b[j] && colorDe(D.b[j]) === rival);
        for (const j of nuevos) {
          if (tipo(D.b[j]) === "k") { res.add("discoveredCheck"); res.add("discoveredAttack"); }
          else if (VAL[tipo(D.b[j])] >= 3 && luego.has(j)) res.add("discoveredAttack");
        }
      }
      if (k === 0 && (a === 13 || a === 53) && (tipo(A.b[a] || "x") === "p" || jaqueadores.length)) {
        if ((a === 13 && rival === "w") || (a === 53 && rival === "b")) res.add("attackingF2F7");
      }
    }
    // mate de pasillo / mate de la coz, si la línea termina en mate
    const fin = posiciones[posiciones.length - 1];
    if (res.has("mate") && estado(fin) === 1) {
      const k = rey(fin.b, fin.turno), fila = k >> 3, ult = pv[pv.length - 1], quien = fin.b[casilla(ult.slice(2, 4))];
      if ((fila === 0 || fila === 7) && quien && "rq".includes(tipo(quien)) && (casilla(ult.slice(2, 4)) >> 3) === fila) res.add("backRankMate");
      if (quien && tipo(quien) === "n" && DIR.k.every(([dx, dy]) => { const f = (k & 7) + dx, r = (k >> 3) + dy; return !dentro(f, r) || (fin.b[r * 8 + f] && colorDe(fin.b[r * 8 + f]) === fin.turno); })) res.add("smotheredMate");
    }
    return [...res];
  }
  // fase de la partida, con el mismo criterio aproximado que Lichess (cantidad de piezas)
  function fase(fenTxt, ply) {
    const { b } = leerFen(fenTxt);
    const mayores = b.filter((p) => p && "nbrqNBRQ".includes(p)).length;
    if (mayores <= 6) return "endgame";
    if (ply < 20) return "opening";
    return "middlegame";
  }
  return { INICIAL, VAL, leerFen, fen, jugar, legales, estado, san, desdeSan, leerPgn, temas, fase, enJaque, casilla, nombre, colorDe };
})();
if (typeof module !== "undefined") module.exports = Ajedrez;
