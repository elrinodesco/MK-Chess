#!/usr/bin/env python3
"""Mide si conviene predecir la jugada del rival a partir de sus partidas anteriores (no cambia nada del juego).

uso: medir_rival.py <partidas.pgn> <usuario_bot> <motor> <token> [nodos] [max_rivales]

Para cada jugada del rival en las partidas del bot compara dos predicciones:
  - motor: la mejor jugada según nuestra búsqueda (lo que hoy se piensa en el tiempo del rival)
  - historial: la jugada que ese rival hizo en la misma posición en sus últimas partidas (si la vio antes)
y cuenta cuántas veces acierta cada una y cuántas veces el historial acierta donde el motor falla.
"""
import io
import sys
import urllib.request
import chess
import chess.engine
import chess.pgn

pgn, bot, motor, token = sys.argv[1], sys.argv[2].lower(), sys.argv[3], sys.argv[4]
nodos = int(sys.argv[5]) if len(sys.argv) > 5 else 100000
max_rivales = int(sys.argv[6]) if len(sys.argv) > 6 else 15

def clave(b):
    return " ".join(b.fen().split()[:4])

def historial(rival, excluir):
    """posición -> {jugada: veces} de las últimas partidas del rival (sin las de esta tanda)"""
    url = f"https://lichess.org/api/games/user/{rival}?max=100&moves=true&tags=true&clocks=false&evals=false"
    req = urllib.request.Request(url, headers={"Authorization": f"Bearer {token}", "Accept": "application/x-chess-pgn"})
    try:
        texto = urllib.request.urlopen(req, timeout=60).read().decode()
    except Exception as e:
        print(f"no pude bajar partidas de {rival}: {e}", file=sys.stderr)
        return {}
    h = {}
    f = io.StringIO(texto)
    while (g := chess.pgn.read_game(f)) is not None:
        if g.headers.get("Site", "") in excluir or g.headers.get("Variant", "Standard") != "Standard": continue
        color = chess.WHITE if g.headers.get("White", "").lower() == rival.lower() else chess.BLACK
        b = g.board()
        for mv in g.mainline_moves():
            if b.turn == color:
                d = h.setdefault(clave(b), {})
                d[mv] = d.get(mv, 0) + 1
            b.push(mv)
    return h

partidas = []
with open(pgn) as f:
    while (g := chess.pgn.read_game(f)) is not None:
        if g.headers.get("Variant", "Standard") == "Standard": partidas.append(g)
sitios = {g.headers.get("Site", "") for g in partidas}
rivales = []
for g in partidas:
    r = g.headers["Black"] if g.headers.get("White", "").lower() == bot else g.headers["White"]
    if r not in rivales: rivales.append(r)
hist = {r: historial(r, sitios) for r in rivales[:max_rivales]}

eng = chess.engine.SimpleEngine.popen_uci(motor)
total = ac_motor = con_hist = ac_hist = solo_hist = solo_motor = 0
for g in partidas:
    blancas = g.headers.get("White", "").lower() == bot
    rival = g.headers["Black"] if blancas else g.headers["White"]
    if rival not in hist: continue
    yo = chess.WHITE if blancas else chess.BLACK
    b = g.board()
    for mv in g.mainline_moves():
        if b.turn != yo and len(list(b.legal_moves)) > 1:
            total += 1
            pv = eng.analyse(b, chess.engine.Limit(nodes=nodos)).get("pv", [])
            pm = pv[0] if pv else None
            ok_m = pm == mv
            ac_motor += ok_m
            d = hist[rival].get(clave(b))
            if d:
                con_hist += 1
                ph = max(d, key=d.get)
                ok_h = ph == mv
                ac_hist += ok_h
                solo_hist += ok_h and not ok_m
                solo_motor += ok_m and not ok_h
        b.push(mv)
eng.quit()

def pc(a, b): return f"{100 * a / b:.1f}%" if b else "-"
print("### Predicción de la jugada del rival (medición, no cambia el juego)\n")
print(f"- Jugadas del rival analizadas: {total} (de {len(hist)} rivales)")
print(f"- Acierta el motor (lo que hoy se piensa en el tiempo del rival): {ac_motor} ({pc(ac_motor, total)})")
print(f"- Posiciones que el rival ya había jugado antes: {con_hist} ({pc(con_hist, total)} de sus jugadas)")
print(f"- En esas, acierta el historial: {ac_hist} ({pc(ac_hist, con_hist)})")
print(f"- El historial acierta y el motor no: {solo_hist} · el motor acierta y el historial no: {solo_motor}")
print(f"- Si se usara el historial cuando existe y el motor si no: {ac_motor + solo_hist - solo_motor} aciertos "
      f"({pc(ac_motor + solo_hist - solo_motor, total)}) contra {ac_motor} ({pc(ac_motor, total)}) de hoy")
