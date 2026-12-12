// MK Chess - nombres de aperturas (en español, con los nombres en inglés que usan chess.com y Lichess)
// [nombre, jugadas en notación inglesa, etiqueta de Lichess (familia), otros nombres para reconocerla]
const APERTURAS = [
  ["Apertura de peón de rey", "e4", "Kings_Pawn_Game", "peon rey|kings pawn|1.e4"],
  ["Apertura de peón de dama", "d4", "Queens_Pawn_Game", "peon dama|queens pawn|1.d4"],
  ["Apertura española (Ruy López)", "e4 e5 Nf3 Nc6 Bb5", "Ruy_Lopez", "espanola|ruy lopez|ruy-lopez"],
  ["Apertura italiana", "e4 e5 Nf3 Nc6 Bc4", "Italian_Game", "italiana|italian"],
  ["Giuoco piano", "e4 e5 Nf3 Nc6 Bc4 Bc5", "Italian_Game", "giuoco|giuco|piano"],
  ["Defensa de los dos caballos", "e4 e5 Nf3 Nc6 Bc4 Nf6", "Italian_Game", "dos caballos|two knights"],
  ["Ataque Fegatello (Fried Liver)", "e4 e5 Nf3 Nc6 Bc4 Nf6 Ng5 d5 exd5 Nxd5 Nxf7", "Italian_Game", "fegatello|fried liver|higado frito"],
  ["Gambito Evans", "e4 e5 Nf3 Nc6 Bc4 Bc5 b4", "Italian_Game", "evans"],
  ["Apertura escocesa", "e4 e5 Nf3 Nc6 d4", "Scotch_Game", "escocesa|scotch"],
  ["Gambito escocés", "e4 e5 Nf3 Nc6 d4 exd4 Bc4", "Scotch_Game", "gambito escoces|scotch gambit"],
  ["Apertura de los cuatro caballos", "e4 e5 Nf3 Nc6 Nc3 Nf6", "Four_Knights_Game", "cuatro caballos|four knights"],
  ["Apertura Ponziani", "e4 e5 Nf3 Nc6 c3", "Ponziani_Opening", "ponziani"],
  ["Defensa Petrov (rusa)", "e4 e5 Nf3 Nf6", "Russian_Game", "petrov|petroff|rusa|russian"],
  ["Gambito Stafford", "e4 e5 Nf3 Nf6 Nxe5 Nc6", "Russian_Game", "stafford"],
  ["Defensa Philidor", "e4 e5 Nf3 d6", "Philidor_Defense", "philidor|filidor"],
  ["Gambito letón", "e4 e5 Nf3 f5", "Latvian_Gambit", "leton|latvian"],
  ["Gambito de rey", "e4 e5 f4", "Kings_Gambit", "gambito de rey|kings gambit"],
  ["Apertura vienesa", "e4 e5 Nc3", "Vienna_Game", "vienesa|viena|vienna"],
  ["Apertura del centro", "e4 e5 d4 exd4", "Center_Game", "apertura del centro|center game|centre game"],
  ["Gambito danés", "e4 e5 d4 exd4 c3", "Danish_Gambit", "danes|danish"],
  ["Ataque de la dama temprana (mate del pastor)", "e4 e5 Qh5", "Kings_Pawn_Game", "mate del pastor|pastor|wayward queen|dama temprana|scholar"],
  ["Defensa siciliana", "e4 c5", "Sicilian_Defense", "siciliana|sicilian"],
  ["Siciliana Najdorf", "e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6", "Sicilian_Defense", "najdorf"],
  ["Siciliana dragón", "e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 g6", "Sicilian_Defense", "dragon"],
  ["Siciliana Rossolimo", "e4 c5 Nf3 Nc6 Bb5", "Sicilian_Defense", "rossolimo"],
  ["Ataque Alapin (siciliana)", "e4 c5 c3", "Sicilian_Defense", "alapin"],
  ["Gambito Smith-Morra", "e4 c5 d4 cxd4 c3", "Sicilian_Defense", "smith morra|morra"],
  ["Siciliana cerrada", "e4 c5 Nc3", "Sicilian_Defense", "siciliana cerrada|closed sicilian"],
  ["Ataque Grand Prix", "e4 c5 Nc3 Nc6 f4", "Sicilian_Defense", "grand prix"],
  ["Defensa francesa", "e4 e6", "French_Defense", "francesa|french"],
  ["Francesa, variante del avance", "e4 e6 d4 d5 e5", "French_Defense", "francesa avance|french advance"],
  ["Francesa Winawer", "e4 e6 d4 d5 Nc3 Bb4", "French_Defense", "winawer"],
  ["Defensa Caro-Kann", "e4 c6", "Caro-Kann_Defense", "caro kann|carokann|caro can|carocan|caro-kann|caro"],
  ["Caro-Kann, variante del avance", "e4 c6 d4 d5 e5", "Caro-Kann_Defense", "caro kann avance|caro-kann advance"],
  ["Defensa escandinava", "e4 d5", "Scandinavian_Defense", "escandinava|scandinavian|centro contragambito"],
  ["Defensa Alekhine", "e4 Nf6", "Alekhine_Defense", "alekhine|alekine|alechin"],
  ["Defensa Pirc", "e4 d6 d4 Nf6 Nc3 g6", "Pirc_Defense", "pirc"],
  ["Defensa moderna", "e4 g6", "Modern_Defense", "moderna|modern"],
  ["Defensa Nimzowitsch", "e4 Nc6", "Nimzowitsch_Defense", "nimzowitsch"],
  ["Defensa Owen", "e4 b6", "Owen_Defense", "owen"],
  ["Gambito de dama", "d4 d5 c4", "Queens_Gambit", "gambito de dama|queens gambit"],
  ["Gambito de dama aceptado", "d4 d5 c4 dxc4", "Queens_Gambit_Accepted", "gambito de dama aceptado|queens gambit accepted"],
  ["Gambito de dama rehusado", "d4 d5 c4 e6", "Queens_Gambit_Declined", "gambito de dama rehusado|queens gambit declined|rehusado"],
  ["Defensa eslava", "d4 d5 c4 c6", "Slav_Defense", "eslava|slav"],
  ["Defensa semieslava", "d4 d5 c4 c6 Nf3 Nf6 Nc3 e6", "Semi-Slav_Defense", "semieslava|semi eslava|semi-slav"],
  ["Contragambito Albin", "d4 d5 c4 e5", "Queens_Gambit_Declined", "albin"],
  ["Sistema Londres", "d4 d5 Bf4", "Queens_Pawn_Game", "londres|london"],
  ["Sistema Colle", "d4 d5 Nf3 Nf6 e3", "Queens_Pawn_Game", "colle"],
  ["Gambito Blackmar-Diemer", "d4 d5 e4", "Blackmar-Diemer_Gambit", "blackmar|diemer"],
  ["Defensa india de rey", "d4 Nf6 c4 g6 Nc3 Bg7 e4 d6", "Kings_Indian_Defense", "india de rey|kings indian|india del rey"],
  ["Defensa Grünfeld", "d4 Nf6 c4 g6 Nc3 d5", "Grunfeld_Defense", "grunfeld|gruenfeld"],
  ["Defensa Nimzo-india", "d4 Nf6 c4 e6 Nc3 Bb4", "Nimzo-Indian_Defense", "nimzo india|nimzoindia|nimzo-indian|nimzo"],
  ["Defensa india de dama", "d4 Nf6 c4 e6 Nf3 b6", "Queens_Indian_Defense", "india de dama|queens indian"],
  ["Defensa Bogo-india", "d4 Nf6 c4 e6 Nf3 Bb4+", "Bogo-Indian_Defense", "bogo india|bogoindia|bogo-indian"],
  ["Apertura catalana", "d4 Nf6 c4 e6 g3", "Catalan_Opening", "catalana|catalan"],
  ["Defensa Benoni", "d4 Nf6 c4 c5 d5", "Benoni_Defense", "benoni"],
  ["Gambito Benko", "d4 Nf6 c4 c5 d5 b5", "Benko_Gambit", "benko|volga"],
  ["Defensa holandesa", "d4 f5", "Dutch_Defense", "holandesa|dutch"],
  ["Ataque Trompowsky", "d4 Nf6 Bg5", "Trompowsky_Attack", "trompowsky|trompovsky"],
  ["Defensa india (1.d4 Cf6)", "d4 Nf6", "Indian_Defense", "defensa india|indian defense"],
  ["Apertura inglesa", "c4", "English_Opening", "inglesa|english"],
  ["Apertura Réti", "Nf3 d5 c4", "Reti_Opening", "reti"],
  ["Apertura Bird", "f4", "Bird_Opening", "bird"],
  ["Apertura Larsen", "b3", "Nimzo-Larsen_Attack", "larsen"],
];
const sinAcentos = (t) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
// la apertura nombrada en un texto (la de nombre más largo que aparezca), o null
function aperturaEnTexto(texto) {
  const t = " " + sinAcentos(texto).replace(/[^a-z0-9.\- ]/g, " ").replace(/\s+/g, " ") + " ";
  let mejor = null, largo = 0;
  for (const a of APERTURAS) for (const alias of [sinAcentos(a[0]), ...a[3].split("|")]) {
    const al = alias.replace(/[()]/g, "").trim();
    if (al.length > largo && (t.includes(" " + al + " ") || t.includes(" " + al.replace(/-/g, " ") + " "))) { mejor = a; largo = al.length; }
  }
  return mejor ? { nombre: mejor[0], jugadas: mejor[1].split(" "), etiqueta: mejor[2] } : null;
}
// el nombre de la apertura más larga que coincide con estas jugadas (en notación inglesa)
const nombrarJugadas = (sans) => { const a = aperturaDeJugadas(sans); return a ? a.nombre : null; };
function aperturaDeJugadas(sans) {
  let mejor = null;
  for (const a of APERTURAS) {
    const j = a[1].split(" ");
    if (j.length <= sans.length && j.every((x, i) => x.replace(/[+#]/g, "") === sans[i].replace(/[+#]/g, "")) && (!mejor || j.length > mejor[1].split(" ").length)) mejor = a;
  }
  return mejor ? { nombre: mejor[0], jugadas: mejor[1].split(" "), etiqueta: mejor[2] } : null;
}
