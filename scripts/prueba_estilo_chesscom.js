// Prueba la calificación al estilo chess.com (site/estilo_chesscom.js) con casos armados a mano, sin navegador.
const fs = require("fs"), path = require("path"), vm = require("vm");
const leer = (f) => fs.readFileSync(path.join(__dirname, "..", "site", f), "utf8");
const [Aj, E] = vm.runInThisContext(leer("ajedrez.js") + leer("estilo_chesscom.js") + ";[Ajedrez, EstiloChesscom]");
let fallas = 0;
function igual(a, b, que) { if (a !== b) { fallas++; console.error(`FALLA ${que}: se esperaba ${b} y dio ${a}`); } else console.log("OK", que); }

// una jugada: evaluaciones (para el que mueve) antes, después y de la segunda mejor
function una(fen, san, x) {
  const P = Aj.leerFen(fen), uci = Aj.desdeSan(P, san);
  const A = { fens: [fen, Aj.fen(Aj.jugar(P, uci))], jugadas: [uci], sans: [san], puntos: [x.antes, x.despues], segunda: [x.segunda ?? null, null],
    mejor: [x.mejor ? Aj.desdeSan(P, x.mejor) : uci, null], pv: [[], x.pv || []], clases: [], info: [], libro: 0 };
  return E.clasificar(A, 0).c;
}
const I = Aj.INICIAL;
igual(una(I, "e4", { antes: 30, despues: -30, segunda: 28 }), "mejor", "la mejor del motor");
igual(una(I, "d4", { antes: 30, despues: -25, mejor: "e4" }), "excelente", "pierde menos de 0,02");
igual(una(I, "a3", { antes: 30, despues: 5, mejor: "e4" }), "buena", "pierde entre 0,02 y 0,05");
igual(una(I, "f3", { antes: 30, despues: 50, mejor: "e4" }), "imprecision", "pierde entre 0,05 y 0,10");
igual(una(I, "g4", { antes: 30, despues: 130, mejor: "e4" }), "error", "pierde entre 0,10 y 0,20");
igual(una(I, "g4", { antes: 30, despues: 320, mejor: "e4" }), "error", "pierde mucho pero sin perder material ni la partida");
igual(una(I, "g4", { antes: 30, despues: 31990, mejor: "e4" }), "grave", "permite un mate");
// la dama va a una casilla defendida por un peón y la pierde
const D = "4k3/3p4/8/8/8/8/3PQ3/4K3 w - - 0 1";
igual(una(D, "Qe6+", { antes: 600, despues: 100, mejor: "Qe4", pv: ["d7e6"] }), "grave", "pierde la dama");
// sacrificio griego: Axh7+ entrega el alfil
const G = "rnbq1rk1/pppnbppp/4p3/3pP3/3P4/3B1N2/PPP2PPP/RNBQK2R w KQ - 0 1";
igual(una(G, "Bxh7+", { antes: 250, despues: -250, segunda: 60 }), "brillante", "sacrificio de alfil bueno");
igual(una(G, "Bxh7+", { antes: 250, despues: 250, mejor: "O-O" }) === "brillante", false, "sacrificio malo no es brillante");
igual(una(G, "Bxh7+", { antes: 1200, despues: -1200, segunda: 1100 }), "mejor", "sacrificio con la partida ya ganada no es brillante");
igual(una(I, "e4", { antes: 30, despues: -30, segunda: -150 }), "genial", "única buena");
igual(E.esSacrificio(D, Aj.desdeSan(Aj.leerFen(D), "Qe4+")), false, "dama a casilla segura no es sacrificio");

// omisión: el rival pasa de igual a perdido y no se aprovecha
{
  const s = ["e4", "f6", "a3"]; let P = Aj.leerFen(I); const fens = [I], jug = [];
  for (const x of s) { const u = Aj.desdeSan(P, x); jug.push(u); P = Aj.jugar(P, u); fens.push(Aj.fen(P)); }
  const A = { fens, jugadas: jug, sans: s, puntos: [30, -30, 350, -30], segunda: [], mejor: ["e2e4", "e7e5", "d2d4", null], pv: [[], [], [], []], clases: ["mejor", "error"], info: [], libro: 0 };
  igual(E.clasificar(A, 2).c, "omision", "no aprovechar el error del rival");
  A.puntos[3] = 700; igual(E.clasificar(A, 2).c === "omision", false, "quedar peor que antes del error del rival no es omisión");
}
// libro
const libro = E.leerLibro(leer("aperturas_libro.txt"));
const fens = [I]; { let P = Aj.leerFen(I); for (const x of ["e4", "c5", "Nf3", "d6", "Rg1"]) { P = Aj.jugar(P, Aj.desdeSan(P, x)); fens.push(Aj.fen(P)); } }
igual(E.jugadasDeLibro(fens, libro), 4, "siciliana de libro hasta que se sale");
igual(E.jugadasDeLibro([D], libro), 0, "posición armada: sin libro");
// lectura del motor
const L = []; E.leerInfo("info depth 9 multipv 1 score mate -2 nodes 5 pv e2e4 e7e5", L); E.leerInfo("info depth 9 multipv 2 score cp 14 lowerbound nodes 5 pv d2d4", L);
igual(L[0].puntos, -31996, "mate en 2 en contra"); igual(L.length, 1, "ignora evaluaciones a medias");
// precisión
const A = { fens: [I, I.replace(" w ", " b ")], info: [{ perdida: 0 }] };
igual(E.precisiones(A, 1).w.valor, 100, "sin pérdidas, 100"); igual(E.precisiones(A, 1).b, null, "sin jugadas, sin precisión");
const B = { fens: [I], info: [{ perdida: 0.1 }] };
igual(E.precisiones(B, 1).w.valor.toFixed(1), "24.6", "una jugada que pierde 0,10, con el ajuste");
B.info[0].perdida = 1; igual(E.precisiones(B, 1).w.valor, 0, "la precisión no baja de 0");
if (fallas) process.exit(1);
