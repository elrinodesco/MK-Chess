// Genera site/aperturas_libro.txt: las líneas de apertura con nombre, en jugadas UCI (una línea por renglón).
// La página las usa para marcar las jugadas "de libro" cuando se califica al estilo chess.com.
// Uso: node scripts/hacer_libro.js <archivo con las aperturas>
// Origen: tablas de aperturas de Lichess (lichess-org/chess-openings, dominio público CC0), tomadas del paquete
// npm chess-openings-graph 0.1.0 (dist/index.mjs, licencia MIT). El archivo se lee como texto: no se ejecuta.
const fs = require("fs"), path = require("path"), vm = require("vm");
const SITIO = path.join(__dirname, "..", "site");
const Ajedrez = vm.runInThisContext(fs.readFileSync(path.join(SITIO, "ajedrez.js"), "utf8") + ";Ajedrez");

const texto = fs.readFileSync(process.argv[2], "utf8");
const pgns = new Set([...texto.matchAll(/\bpgn: "([^"\\]+)"/g)].map((m) => m[1]));
const lineas = [];
for (const pgn of pgns) {
  const fichas = pgn.replace(/\d+\./g, " ").trim().split(/\s+/);
  let P = Ajedrez.leerFen(Ajedrez.INICIAL); const uci = [];
  for (const f of fichas) {
    const j = Ajedrez.desdeSan(P, f);
    if (!j) throw new Error(`no entiendo ${f} en ${pgn}`);
    uci.push(j); P = Ajedrez.jugar(P, j);
  }
  lineas.push(uci.join(" "));
}
if (lineas.length < 3000) throw new Error("se leyeron muy pocas aperturas: " + lineas.length);
lineas.sort();
// una línea que es el comienzo de la siguiente no hace falta
const finales = lineas.filter((x, i) => !(lineas[i + 1] || "").startsWith(x));
fs.writeFileSync(path.join(SITIO, "aperturas_libro.txt"), finales.join("\n") + "\n");
console.log(`${lineas.length} aperturas, ${finales.length} líneas`);
