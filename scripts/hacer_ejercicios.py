#!/usr/bin/env python3
"""Arma los ejercicios de la página a partir de la base pública de ejercicios de Lichess (licencia CC0).

Lee el CSV (descomprimido) por la entrada estándar:
  PuzzleId,FEN,Moves,Rating,RatingDeviation,Popularity,NbPlays,Themes,GameUrl,OpeningTags
y escribe site/ejercicios/<tema>.json ([id, fen, jugadas, dificultad, temas, apertura]; un archivo por tema, igual que los temas de lichess.org/training/themes)
y site/ejercicios/indice.json (cuántos ejercicios hay de cada tema).

Por tema se guardan hasta POR_FRANJA ejercicios en cada franja de 100 puntos de dificultad (de 400 a 3000),
elegidos al azar (semilla fija) entre los ejercicios bien probados: así hay ejercicios para cualquier nivel.
"""
import csv, json, os, random, sys, time

SALIDA = sys.argv[1] if len(sys.argv) > 1 else "site/ejercicios"
POR_FRANJA = 80
MIN_JUGADO, MIN_POPULAR, MAX_DESVIO = 300, 80, 90

TEMAS = """opening middlegame endgame rookEndgame bishopEndgame pawnEndgame knightEndgame queenEndgame queenRookEndgame
advancedPawn attackingF2F7 capturingDefender discoveredAttack doubleCheck exposedKing fork hangingPiece kingsideAttack pin
queensideAttack sacrifice skewer trappedPiece attraction clearance collinearMove discoveredCheck defensiveMove deflection
interference intermezzo quietMove xRayAttack zugzwang mate mateIn1 mateIn2 mateIn3 mateIn4 mateIn5 anastasiaMate arabianMate
backRankMate balestraMate blindSwineMate bodenMate cornerMate doubleBishopMate dovetailMate epauletteMate hookMate killBoxMate
pillsburysMate morphysMate operaMate swallowstailMate triangleMate vukovicMate smotheredMate castling enPassant promotion
underPromotion equality advantage crushing oneMove short long veryLong master masterVsMaster superGM""".split()
APERTURAS = """Sicilian_Defense French_Defense Queens_Pawn_Game Italian_Game Caro-Kann_Defense Scandinavian_Defense
Queens_Gambit_Declined English_Opening Ruy_Lopez Scotch_Game Indian_Defense Philidor_Defense""".split()
TODOS = ["mix"] + TEMAS + APERTURAS
FRANJAS = list(range(400, 3000, 100))


def franja(r):
    return min(len(FRANJAS) - 1, max(0, (r - 400) // 100))


def main():
    rnd = random.Random(20261212)
    total = {t: 0 for t in TODOS}           # cuántos hay en la base de Lichess (todos, sin filtrar)
    vistos = {t: [0] * len(FRANJAS) for t in TODOS}
    elegidos = {t: [[] for _ in FRANJAS] for t in TODOS}
    filas = 0
    lector = csv.reader(sys.stdin)
    for fila in lector:
        if not fila or fila[0] == "PuzzleId":
            continue
        filas += 1
        try:
            pid, fen, jugadas, rating, desvio, popular, jugado, temas = fila[:8]
            aperturas = fila[9] if len(fila) > 9 else ""
            rating, desvio, popular, jugado = int(rating), int(desvio), int(popular), int(jugado)
        except ValueError:
            continue
        ts = temas.split()
        mios = ["mix"] + [t for t in ts if t in total] + [a for a in aperturas.split() if a in total]
        for t in mios:
            total[t] += 1
        if jugado < MIN_JUGADO or popular < MIN_POPULAR or desvio > MAX_DESVIO:
            continue
        f = franja(rating)
        ej = [pid, fen, jugadas, rating, " ".join(t for t in ts if t in total), aperturas.split()[0] if aperturas else ""]
        for t in mios:
            vistos[t][f] += 1
            caja = elegidos[t][f]
            if len(caja) < POR_FRANJA:
                caja.append(ej)
            else:  # muestreo uniforme (reservoir)
                k = rnd.randrange(vistos[t][f])
                if k < POR_FRANJA:
                    caja[k] = ej
    if filas < 100000:
        sys.exit(f"La base tiene muy pocas filas ({filas}): algo salió mal al bajarla.")
    os.makedirs(SALIDA, exist_ok=True)
    indice = {"fecha": time.strftime("%Y-%m-%d"), "base": filas, "temas": {}}
    for t in TODOS:
        lista = sorted((e for caja in elegidos[t] for e in caja), key=lambda e: e[3])
        indice["temas"][t] = {"base": total[t], "aca": len(lista)}
        with open(os.path.join(SALIDA, t + ".json"), "w") as fh:
            json.dump(lista, fh, separators=(",", ":"))
    with open(os.path.join(SALIDA, "indice.json"), "w") as fh:
        json.dump(indice, fh, separators=(",", ":"))
    print(f"{filas} ejercicios leídos; {sum(v['aca'] for v in indice['temas'].values())} guardados en {len(TODOS)} temas")


if __name__ == "__main__":
    main()
