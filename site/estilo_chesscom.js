// MK Chess - calificar una partida con los criterios que publica chess.com (segunda opción de Revisar).
// Necesita ajedrez.js. NO es el resultado oficial de chess.com: es lo más parecido que se puede hacer con lo que
// ellos cuentan. Qué sale de chess.com y qué decidimos nosotros:
//  - De chess.com (support.chess.com, "How are moves classified?"): cada jugada se mide por los puntos esperados que
//    pierde (0 = perdido, 1 = ganado): mejor 0; excelente hasta 0,02; buena hasta 0,05; imprecisión hasta 0,10; error
//    hasta 0,20; error grave más de 0,20. Brillante: sacrificio de pieza bueno, sin quedar mal y sin estar ya ganado de
//    todos modos. Genial: jugada decisiva, la única buena. Omisión: no aprovechar el error del rival.
//    ("New classification system"): el error grave además pierde material o la partida.
//    ("How do the chess engines on Chess.com work"): Game Review usa Stockfish con la red completa, en sus servidores.
//  - Nuestro, porque chess.com no lo publica: la curva de evaluación a puntos esperados (se usa la de Lichess; la de
//    chess.com cambia según el rating), los límites exactos de brillante, genial y omisión, y la fórmula de la precisión.
//  - "Tricky" (engañosa) no se marca: depende de qué jugarían personas de tu rating, y eso no lo podemos medir.
const EstiloChesscom = (() => {
  const MATE = 32000, NODOS = 400000, VERSION_CC = 1;
  const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
  const LIMITES = { excelente: 0.02, buena: 0.05, imprecision: 0.10, error: 0.20 };

  // evaluación en centipeones -> puntos esperados (0 a 1)
  function prob(cp) {
    if (Math.abs(cp) > 31000) return cp > 0 ? 1 : 0;
    return 1 / (1 + Math.exp(-0.00368208 * Math.max(-1500, Math.min(1500, cp))));
  }

  // ---------- libro de aperturas (aperturas_libro.txt, ver scripts/hacer_libro.js)
  const clave = (fen) => fen.split(" ").slice(0, 2).join(" ");
  function leerLibro(texto) {
    const S = new Set([clave(Ajedrez.INICIAL)]);
    let previa = [], pos = [Ajedrez.leerFen(Ajedrez.INICIAL)];  // se aprovecha el comienzo en común con la línea anterior
    for (const l of texto.split("\n")) {
      if (!l) continue;
      const js = l.trim().split(" "); let k = 0;
      while (k < js.length && js[k] === previa[k]) k++;
      pos.length = k + 1;
      for (; k < js.length; k++) { pos.push(Ajedrez.jugar(pos[k], js[k])); S.add(clave(Ajedrez.fen(pos[k + 1]))); }
      previa = js;
    }
    return S;
  }
  // cuántas jugadas del principio son de libro
  function jugadasDeLibro(fens, libro) {
    if (!libro || !libro.has(clave(fens[0]))) return 0;
    let n = 0; while (n + 1 < fens.length && libro.has(clave(fens[n + 1]))) n++;
    return n;
  }

  // ---------- Stockfish 19 Lite (el mismo rival de "Nueva partida"), con las dos mejores jugadas de cada posición
  function leerInfo(l, lineas) {
    if (!l.startsWith("info ") || / (lower|upper)bound /.test(l)) return;
    const s = l.match(/ score (cp|mate) (-?\d+)/), pv = l.match(/ pv (.+)$/); if (!s || !pv) return;
    const v = +s[2], n = +((l.match(/ multipv (\d+)/) || [])[1] || 1);
    lineas[n - 1] = { puntos: s[1] === "cp" ? v : v > 0 ? MATE - (2 * v - 1) : -(MATE + 2 * v), pv: pv[1].trim().split(/\s+/).slice(0, 12) };
  }
  function crearMotor(url) {
    let w = null, arranque = null, pend = null;
    function cortar(err) { if (w) w.terminate(); w = null; arranque = null; if (pend) { const p = pend; pend = null; p.mal(err); } }
    function crear() {
      w = new Worker(url);
      arranque = new Promise((ok, mal) => {
        const t = setTimeout(() => { mal(new Error("Stockfish no cargó a tiempo")); cortar(); }, 60000);
        w.onmessage = (e) => {
          const l = String(e.data || "");
          if (l === "uciok") { w.postMessage("setoption name MultiPV value 2"); w.postMessage("setoption name Hash value 32"); w.postMessage("isready"); }
          else if (l === "readyok") { clearTimeout(t); ok(); }
          else if (pend && l.startsWith("info ")) leerInfo(l, pend.lineas);
          else if (pend && l.startsWith("bestmove")) { const p = pend; pend = null; clearTimeout(p.t); p.ok(p.lineas); }
        };
        w.onerror = (e) => { if (e.preventDefault) e.preventDefault(); clearTimeout(t); const err = new Error("Stockfish se cerró"); mal(err); cortar(err); };
      });
      w.postMessage("uci");
    }
    return {
      cerrar: () => cortar(new Error("cortado")),
      // se mandan las jugadas desde el principio para que Stockfish vea las repeticiones
      async pensar(fenInicial, jugadas) {
        if (!w) crear();
        await arranque;
        const lineas = await new Promise((ok, mal) => {
          pend = { ok, mal, lineas: [], t: setTimeout(() => cortar(new Error("Stockfish no respondió a tiempo")), 90000) };
          w.postMessage("position fen " + fenInicial + (jugadas.length ? " moves " + jugadas.join(" ") : ""));
          w.postMessage("go nodes " + NODOS);  // por nodos y no por tiempo: da lo mismo en cualquier aparato
        });
        if (!lineas[0]) throw new Error("Stockfish no dio una evaluación");
        return lineas;
      },
    };
  }

  // ---------- material
  const tipo = (p) => p.toLowerCase();
  function balance(P, color) { return P.b.reduce((s, p) => (p ? s + (Ajedrez.colorDe(p) === color ? 1 : -1) * VAL[tipo(p)] : s), 0); }
  // cuánto gana el que mueve capturando en esa casilla (capturas y recapturas, empezando por la pieza más barata)
  function ganaEn(P, sq) {
    const nom = Ajedrez.nombre(sq), victima = P.b[sq]; if (!victima) return 0;
    const caps = Ajedrez.legales(P).filter((u) => u.slice(2, 4) === nom); if (!caps.length) return 0;
    const peso = (u) => Ajedrez.VAL[tipo(P.b[Ajedrez.casilla(u.slice(0, 2))])];
    const u = caps.reduce((a, b) => (peso(b) < peso(a) ? b : a));
    return Math.max(0, VAL[tipo(victima)] - ganaEn(Ajedrez.jugar(P, u), sq));
  }
  // ¿la jugada entrega una pieza (no un peón)? Vale la pieza que se movió, u otra que recién ahora queda para capturar
  function esSacrificio(fen, uci) {
    const P = Ajedrez.leerFen(fen), yo = P.turno, a = Ajedrez.casilla(uci.slice(2, 4));
    if (uci.length === 5) return false;
    const capturado = P.b[a] ? VAL[tipo(P.b[a])] : 0, N = Ajedrez.jugar(P, uci);
    const antes = { ...P, turno: N.turno, ap: -1 };  // misma posición, pero le toca al rival
    for (let sq = 0; sq < 64; sq++) {
      const p = N.b[sq]; if (!p || Ajedrez.colorDe(p) !== yo || VAL[tipo(p)] < 3) continue;
      if (ganaEn(N, sq) - capturado < 2) continue;
      if (sq === a || ganaEn(antes, sq) < 2) return true;
    }
    return false;
  }
  // ¿después de la jugada, siguiendo la mejor respuesta del rival, el que jugó queda con menos material que antes?
  function pierdeMaterial(fenAntes, fenDespues, pv) {
    let P = Ajedrez.leerFen(fenDespues); const yo = P.turno === "w" ? "b" : "w", base = balance(Ajedrez.leerFen(fenAntes), yo);
    for (let k = 0; k < pv.length; k++) {
      if (k >= 6 && !P.b[Ajedrez.casilla(pv[k].slice(2, 4))]) break;  // no se corta en la mitad de un cambio
      if (!Ajedrez.legales(P).includes(pv[k])) break;
      P = Ajedrez.jugar(P, pv[k]);
    }
    return balance(P, yo) < base;
  }

  // ---------- calificación de la jugada i
  // A.puntos[i]: evaluación de la posición i para el que mueve; A.segunda[i]: la de la segunda mejor jugada (null si hay una sola)
  function clasificar(A, i) {
    const jug = A.jugadas[i], esMejor = jug === A.mejor[i];
    const pMejor = prob(A.puntos[i]), directa = prob(-A.puntos[i + 1]);
    // la mejor jugada no pierde nada, aunque la posición siguiente se haya evaluado un poco distinto
    const perdida = esMejor ? 0 : Math.max(0, pMejor - directa), pJugada = directa;
    const res = (c) => ({ c, perdida: c === "libro" ? 0 : perdida, pAntes: pMejor, pDespues: pJugada });
    if (i < A.libro) return res("libro");
    const previa = i > 0 ? A.clases[i - 1] : null, falloRival = ["error", "grave", "omision"].includes(previa);
    const segunda = A.segunda[i] == null ? null : prob(A.segunda[i]);
    if (perdida <= LIMITES.excelente) {
      if (segunda != null) {
        const alternativa = esMejor ? segunda : pMejor;
        if (pJugada >= 0.45 && alternativa < 0.93 && esSacrificio(A.fens[i], jug)) return res("brillante");
        const recaptura = i > 0 && A.jugadas[i - 1].slice(2, 4) === jug.slice(2, 4) && /x/.test(A.sans[i - 1]);
        if (esMejor && !recaptura && pMejor - segunda >= LIMITES.imprecision && pJugada >= 0.45) return res("genial");
      }
      return res(esMejor ? "mejor" : "excelente");
    }
    if (perdida <= LIMITES.buena) return res("buena");
    if (perdida <= LIMITES.imprecision) return res("imprecision");
    // omisión: el rival se había equivocado y, al no aprovecharlo, se vuelve más o menos a lo que había antes de su error
    if (falloRival && pJugada >= 1 - prob(A.puntos[i - 1]) - 0.05) return res("omision");
    if (perdida > LIMITES.error && (pJugada < 0.2 || pierdeMaterial(A.fens[i], A.fens[i + 1], A.pv[i + 1] || []))) return res("grave");
    return res("error");
  }

  // ---------- precisión estimada: promedio de las jugadas de cada uno (chess.com cuenta que "más que nada promedia
  // todo" y que las de libro valen como la mejor). La nota de cada jugada usa la curva pública de Lichess, y lo que
  // le falta al promedio para llegar a 100 se multiplica por AJUSTE. Ese número sale de comparar 159 partidas públicas
  // de chess.com (318 precisiones, jugadores de todos los niveles, 25-dic-2026) con la precisión que les dio chess.com.
  // Diferencia medida en partidas no usadas para ajustar: 3,4 puntos en promedio; 9 de cada 10 veces, menos de 7,1.
  // Sin el ajuste daba 17 de más. Tener en cuenta el rating del jugador no mejoró el resultado.
  const AJUSTE = 2.13;
  function precisionJugada(x) { return x.perdida <= 0 ? 100 : Math.max(0, Math.min(100, 103.1668 * Math.exp(-4.354 * x.perdida) - 3.1669 + 1)); }
  function precisiones(A, hasta) {
    const res = { w: null, b: null };
    for (const col of ["w", "b"]) {
      const v = []; for (let i = 0; i < hasta; i++) if (A.info[i] && A.fens[i].split(" ")[1] === col) v.push(precisionJugada(A.info[i]));
      if (v.length) res[col] = { valor: Math.max(0, 100 - AJUSTE * (100 - v.reduce((a, b) => a + b, 0) / v.length)), jugadas: v.length };
    }
    return res;
  }

  return { NODOS, VERSION: VERSION_CC, prob, leerLibro, jugadasDeLibro, leerInfo, crearMotor, esSacrificio, pierdeMaterial, clasificar, precisionJugada, precisiones };
})();
