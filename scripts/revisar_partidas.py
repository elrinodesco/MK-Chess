#!/usr/bin/env python3
"""Revisa las partidas del bot en Lichess y escribe un informe con lo que anduvo mal.

uso: revisar_partidas.py <partidas.pgn> <usuario_bot> <motor> [nodos] [criticas.txt] [banco.txt]

Busca: derrotas por tiempo, abandonos/desconexiones, partidas cortadas, cambio de rating de la tanda y
errores graves (jugadas del bot que, según una búsqueda más larga de nuestro motor, empeoran la posición
250 centipeones o más). Los errores se agrupan por fase (apertura, medio juego, final) para ver si se
repiten. Si no hay nada para avisar, el informe queda vacío.

Con [criticas.txt] además guarda las posiciones críticas (justo antes de un error grave, sea del bot o del
rival) con la evaluación de la mejor jugada, en el formato de "mkchess redbin" (fen;puntos_blancas;resultado),
para que la red las estudie con más peso.
"""
import math
import sys
import chess
import chess.engine
import chess.pgn

pgn, bot, motor = sys.argv[1], sys.argv[2].lower(), sys.argv[3]
nodos = int(sys.argv[4]) if len(sys.argv) > 4 else 300000
salida_criticas = open(sys.argv[5], "w") if len(sys.argv) > 5 else None
# banco de errores: cada error grave del bot queda como posición fija que ningún cambio puede empeorar
salida_banco = open(sys.argv[6], "w") if len(sys.argv) > 6 else None
criticas = 0
UMBRAL = 250

def fase(b):
    piezas = len(b.piece_map())
    if b.fullmove_number <= 12: return "apertura"
    return "final" if piezas <= 10 else "medio juego"

def puntos(info, color):
    return info["score"].pov(color).score(mate_score=10000)

avisos, errores = [], []
partidas = ganadas = perdidas = tablas = 0
rating_ini = rating_fin = None
ratings = []        # (fecha, rating antes, rating después) de las partidas blitz con puntos
gratis = []         # triunfos con puntos que sumaron 0 (rival demasiado débil)
eng = chess.engine.SimpleEngine.popen_uci(motor)
with open(pgn) as f:
    while (g := chess.pgn.read_game(f)) is not None:
        h = g.headers
        if h.get("Variant", "Standard") != "Standard": continue
        blancas = h.get("White", "").lower() == bot
        if not blancas and h.get("Black", "").lower() != bot: continue
        yo = chess.WHITE if blancas else chess.BLACK
        partidas += 1
        sitio = h.get("Site", "")
        res, term = h.get("Result", "*"), h.get("Termination", "")
        gane = res == ("1-0" if blancas else "0-1")
        perdi = res == ("0-1" if blancas else "1-0")
        ganadas += gane; perdidas += perdi; tablas += res == "1/2-1/2"
        try:
            elo = int(h.get("WhiteElo" if blancas else "BlackElo"))
            dif = int(h.get("WhiteRatingDiff" if blancas else "BlackRatingDiff", "0"))
            rival = int(h.get("BlackElo" if blancas else "WhiteElo"))
            con_puntos = "rated" in h.get("Event", "").lower()
            if con_puntos and "blitz" in h.get("Event", "").lower():
                ratings.append((h.get("UTCDate", "") + " " + h.get("UTCTime", ""), elo, elo + dif))
            if con_puntos and gane and dif <= 0:
                gratis.append(f"{sitio} (rival {rival}, yo {elo})")
        except ValueError:
            pass
        if perdi and term == "Time forfeit":
            avisos.append(f"Perdió por tiempo: {sitio}")
        if term == "Abandoned" or res == "*":
            avisos.append(f"Partida abandonada o cortada ({term or 'sin terminar'}): {sitio}")
        if term == "Rules infraction":
            avisos.append(f"Lichess marcó una infracción: {sitio}")
        # errores graves del bot
        # se analizan las jugadas de los dos: los errores del bot (cómo pierde) y los del rival (cómo gana)
        b = g.board()
        ant = None
        for ply, mv in enumerate(g.mainline_moves()):
            quien = b.turn
            if not b.is_check() and len(list(b.legal_moves)) > 1:
                antes = ant if ant is not None else eng.analyse(b, chess.engine.Limit(nodes=nodos))
                pa = puntos(antes, quien)
                b2 = b.copy(); b2.push(mv)
                ant = None
                if not b2.is_game_over():
                    despues = eng.analyse(b2, chess.engine.Limit(nodes=nodos))
                    ant = despues
                    pd = -puntos(despues, not quien)
                    if pa > -300 and pd < 5000 and pa - pd >= UMBRAL:
                        mejor = antes.get("pv", [None])[0]
                        if quien == yo:
                            errores.append((fase(b), f"{sitio}#{ply + 1}: jugó {b.san(mv)}"
                                            f"{' (mejor ' + b.san(mejor) + ')' if mejor else ''}, "
                                            f"de {pa:+d} a {pd:+d} cp ({fase(b)})"))
                            if salida_banco:
                                salida_banco.write(f"{b.fen()};evitar={mv.uci()};{sitio} jugada {b.fullmove_number}\n")
                        # posición crítica para entrenar (solo si es tranquila: la mejor jugada no captura)
                        if salida_criticas and mejor and not b.is_capture(mejor) and not mejor.promotion \
                                and abs(pa) < 3000:
                            pb = pa if quien == chess.WHITE else -pa
                            salida_criticas.write(f"{b.fen()};{pb};{1 / (1 + math.exp(-pb * math.log(10) / 400)):.6f}\n")
                            criticas += 1
            else:
                ant = None
            b.push(mv)
eng.quit()
if salida_banco: salida_banco.close()
# medida: errores graves del bot por partida (meta: cero, también en partidas rápidas)
if partidas:
    print(f"MEDIDA errores graves del bot: {len(errores)} en {partidas} partidas "
          f"({len(errores) / partidas:.2f} por partida)", file=sys.stderr)
if salida_criticas:
    salida_criticas.close()
    print(f"posiciones críticas guardadas: {criticas}", file=sys.stderr)

# Lichess manda las partidas de la más nueva a la más vieja: se ordenan por fecha
if ratings:
    ratings.sort()
    rating_ini, rating_fin = ratings[0][1], ratings[-1][2]
if len(gratis) >= 3:
    avisos.append(f"{len(gratis)} triunfos con puntos sumaron 0 de rating (rivales demasiado débiles): "
                  + ", ".join(gratis[:10]))
if rating_ini is not None and rating_fin is not None and rating_fin - rating_ini <= -50:
    avisos.append(f"El rating bajó {rating_ini - rating_fin} puntos en esta tanda ({rating_ini} → {rating_fin}).")
por_fase = {}
for fa, _ in errores: por_fase[fa] = por_fase.get(fa, 0) + 1
for fa, n in por_fase.items():
    if n >= 3:
        avisos.append(f"Errores graves repetidos en {fa}: {n} en esta tanda.")
if avisos or errores:
    print(f"Partidas: {partidas} (+{ganadas} ={tablas} -{perdidas})"
          + (f", rating blitz {rating_ini} → {rating_fin}" if rating_ini is not None else "") + "\n")
    if avisos:
        print("### Avisos\n")
        for a in avisos: print(f"- {a}")
        print()
    if errores:
        print(f"### Errores graves (la posición empeoró {UMBRAL} cp o más según una búsqueda de {nodos} nodos)\n")
        for _, e in errores[:40]: print(f"- {e}")
