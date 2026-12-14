#!/usr/bin/env python3
"""Revisa las partidas del bot en Lichess y escribe un informe con lo que anduvo mal.

uso: revisar_partidas.py <partidas.pgn> <usuario_bot> <motor> [nodos]

Busca: derrotas por tiempo, abandonos/desconexiones, partidas cortadas, cambio de rating de la tanda y
errores graves (jugadas del bot que, según una búsqueda más larga de nuestro motor, empeoran la posición
250 centipeones o más). Los errores se agrupan por fase (apertura, medio juego, final) para ver si se
repiten. Si no hay nada para avisar, el informe queda vacío.
"""
import sys
import chess
import chess.engine
import chess.pgn

pgn, bot, motor = sys.argv[1], sys.argv[2].lower(), sys.argv[3]
nodos = int(sys.argv[4]) if len(sys.argv) > 4 else 300000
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
            if rating_ini is None: rating_ini = elo
            rating_fin = elo + dif
        except ValueError:
            pass
        if perdi and term == "Time forfeit":
            avisos.append(f"Perdió por tiempo: {sitio}")
        if term == "Abandoned" or res == "*":
            avisos.append(f"Partida abandonada o cortada ({term or 'sin terminar'}): {sitio}")
        if term == "Rules infraction":
            avisos.append(f"Lichess marcó una infracción: {sitio}")
        # errores graves del bot
        b = g.board()
        for ply, mv in enumerate(g.mainline_moves()):
            if b.turn == yo and not b.is_check() and len(list(b.legal_moves)) > 1:
                antes = eng.analyse(b, chess.engine.Limit(nodes=nodos))
                pa = puntos(antes, yo)
                b2 = b.copy(); b2.push(mv)
                if not b2.is_game_over():
                    despues = eng.analyse(b2, chess.engine.Limit(nodes=nodos))
                    pd = puntos(despues, yo)
                    if pa > -300 and pd < 5000 and pa - pd >= UMBRAL:
                        mejor = antes.get("pv", [None])[0]
                        errores.append((fase(b), f"{sitio}#{ply + 1}: jugó {b.san(mv)}"
                                        f"{' (mejor ' + b.san(mejor) + ')' if mejor else ''}, "
                                        f"de {pa:+d} a {pd:+d} cp ({fase(b)})"))
            b.push(mv)
eng.quit()

if rating_ini is not None and rating_fin is not None and rating_fin - rating_ini <= -50:
    avisos.append(f"El rating bajó {rating_ini - rating_fin} puntos en esta tanda ({rating_ini} → {rating_fin}).")
por_fase = {}
for fa, _ in errores: por_fase[fa] = por_fase.get(fa, 0) + 1
for fa, n in por_fase.items():
    if n >= 3:
        avisos.append(f"Errores graves repetidos en {fa}: {n} en esta tanda.")
if avisos or errores:
    print(f"Partidas: {partidas} (+{ganadas} ={tablas} -{perdidas})"
          + (f", rating {rating_ini} → {rating_fin}" if rating_ini is not None else "") + "\n")
    if avisos:
        print("### Avisos\n")
        for a in avisos: print(f"- {a}")
        print()
    if errores:
        print(f"### Errores graves (la posición empeoró {UMBRAL} cp o más según una búsqueda de {nodos} nodos)\n")
        for _, e in errores[:40]: print(f"- {e}")
