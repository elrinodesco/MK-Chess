#!/usr/bin/env python3
"""Regla de medir nueva: rivales más fuertes que Stockfish limitado (que llega como máximo a 3190).

Stockfish con UCI_Elo solo llega a 3190. Para medir arriba de eso usamos Stockfish a fuerza completa
pero con un límite de nodos por jugada ("n20000" = 20.000 nodos por jugada). El ELO de cada uno de esos
rivales NO se inventa: se calcula jugando partidas entre ellos y contra los niveles de UCI_Elo
("e3190", "e2900"...), cuyo ELO está fijo por sus autores (escala CCRL 40/4, a 60 s + 0,6 s). Con todos
esos resultados se busca el ELO de cada rival que mejor explica las partidas (modelo de Bradley-Terry),
con su margen de error. El resultado queda en data/regla.json y lo usa scripts/elo_externo.py.

  pares:  regla.py pares                      -> lista de enfrentamientos para calibrar (JSON)
  jugar:  regla.py jugar <stockfish> <A> <B> <minutos> <salida.json> [paralelas]
  sumar:  regla.py sumar <carpeta> data/regla.json
"""
import glob, json, math, os, random, subprocess, sys, time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone

BASE, INC = 60.0, 0.6
NODOS = [10000, 20000, 40000, 80000, 160000, 320000]
ANCLAS = [2900, 3190]   # niveles de UCI_Elo con ELO conocido que sirven de ancla

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from elo_externo import APERTURAS  # mismas aperturas que la medición


def pares():
    p = []
    for i, n in enumerate(NODOS):
        for a in ANCLAS:
            p.append(f"n{n}:e{a}")
        if i + 1 < len(NODOS):
            p.append(f"n{n}:n{NODOS[i + 1]}")
    return p


def configurar(eng, rival):
    """rival: 'e3190' (UCI_Elo) o 'n20000' (fuerza completa con límite de nodos)."""
    if rival.startswith("e"):
        eng.configure({"Hash": 16, "Threads": 1, "UCI_LimitStrength": True, "UCI_Elo": int(rival[1:])})
    else:
        eng.configure({"Hash": 16, "Threads": 1})


def limite(rival, reloj, chess):
    if rival.startswith("n"):
        return chess.engine.Limit(nodes=int(rival[1:]))
    return chess.engine.Limit(white_clock=reloj[chess.WHITE], black_clock=reloj[chess.BLACK],
                              white_inc=INC, black_inc=INC)


def jugar_partida(stockfish, a, b, apertura, a_blancas):
    import chess, chess.engine
    board = chess.Board()
    for san in apertura.split():
        board.push_san(san)
    ea = chess.engine.SimpleEngine.popen_uci(stockfish)
    eb = chess.engine.SimpleEngine.popen_uci(stockfish)
    try:
        configurar(ea, a); configurar(eb, b)
        reloj = {chess.WHITE: BASE, chess.BLACK: BASE}
        while not board.is_game_over(claim_draw=True) and board.fullmove_number <= 250:
            turno = board.turn
            mueve_a = (turno == chess.WHITE) == a_blancas
            eng, rival = (ea, a) if mueve_a else (eb, b)
            t0 = time.monotonic()
            r = eng.play(board, limite(rival, reloj, chess))
            if rival.startswith("e"):
                reloj[turno] -= time.monotonic() - t0
                if reloj[turno] < -0.3 or r.move is None:
                    return 0.0 if mueve_a else 1.0
                reloj[turno] += INC
            board.push(r.move)
        res = board.result(claim_draw=True)
        if res == "1-0":
            return 1.0 if a_blancas else 0.0
        if res == "0-1":
            return 0.0 if a_blancas else 1.0
        return 0.5
    finally:
        ea.quit(); eb.quit()


def jugar(stockfish, a, b, minutos, salida, paralelas=2):
    fin = time.monotonic() + minutos * 60
    res = {"a": a, "b": b, "ganadas": 0, "tablas": 0, "perdidas": 0}
    rnd = random.Random(int(time.time()) ^ hash(a + b))

    def trabajo(_):
        while time.monotonic() < fin - 200:
            ap = rnd.choice(APERTURAS)
            for blancas in (True, False):
                p = jugar_partida(stockfish, a, b, ap, blancas)
                res["ganadas" if p == 1 else "perdidas" if p == 0 else "tablas"] += 1
                print(f"{a} contra {b}: {res}", flush=True)

    with ThreadPoolExecutor(paralelas) as ex:
        list(ex.map(trabajo, range(paralelas)))
    json.dump(res, open(salida, "w"))


def ajustar(partidas, fijos):
    """Bradley-Terry con anclas fijas: ELO de cada rival libre que hace más probables los resultados.
    partidas: lista de (a, b, puntos_de_a, total). Devuelve {rival: (elo, error)}."""
    libres = sorted({x for a, b, _, _ in partidas for x in (a, b)} - set(fijos))
    elo = {**{k: float(v) for k, v in fijos.items()}, **{k: 3200.0 for k in libres}}
    c = math.log(10) / 400
    for _ in range(500):   # Newton por coordenadas
        for k in libres:
            g = h = 0.0
            for a, b, s, n in partidas:
                if k not in (a, b):
                    continue
                o = b if k == a else a
                sk = s if k == a else n - s
                p = 1 / (1 + 10 ** ((elo[o] - elo[k]) / 400))
                g += c * (sk - n * p)
                h += c * c * n * p * (1 - p)
            if h > 0:
                elo[k] += max(-200, min(200, g / h))
    out = {}
    for k in libres:
        info = 0.0
        for a, b, s, n in partidas:
            if k in (a, b):
                o = b if k == a else a
                p = 1 / (1 + 10 ** ((elo[o] - elo[k]) / 400))
                info += c * c * n * p * (1 - p)
        # error aproximado (95%): ignora la incertidumbre que arrastran los rivales encadenados,
        # por eso se suma la de los vecinos más abajo
        out[k] = (elo[k], 1.96 / math.sqrt(max(info, 1e-9)))
    return out


def version_stockfish(stockfish):
    try:
        p = subprocess.run([stockfish], input="uci\nquit\n", capture_output=True, text=True, timeout=10)
        for l in p.stdout.splitlines():
            if l.startswith("id name"):
                return l[8:].strip()
    except Exception:
        pass
    return None


def sumar(carpeta, ruta, stockfish=None):
    try:
        d = json.load(open(ruta, encoding="utf-8"))
    except FileNotFoundError:
        d = {}
    acum = d.get("partidas", {})
    for f in glob.glob(os.path.join(carpeta, "**", "*.json"), recursive=True):
        r = json.load(open(f))
        clave = f"{r['a']}:{r['b']}"
        x = acum.setdefault(clave, {"ganadas": 0, "tablas": 0, "perdidas": 0})
        for k in x:
            x[k] += r.get(k, 0)
    partidas = []
    for clave, x in acum.items():
        a, b = clave.split(":")
        n = x["ganadas"] + x["tablas"] + x["perdidas"]
        if n:
            partidas.append((a, b, x["ganadas"] + 0.5 * x["tablas"], n))
    fijos = {f"e{v}": v for v in ANCLAS}
    res = ajustar(partidas, fijos)
    # el error de un rival encadenado incluye el de los que tiene abajo en la cadena
    niveles, acumulado = {}, 0.0
    for n in NODOS:
        k = f"n{n}"
        if k not in res:
            continue
        e, err = res[k]
        acumulado = math.sqrt(acumulado ** 2 + err ** 2) if niveles else err
        niveles[k] = {"elo": round(e), "error": round(acumulado),
                      "partidas": sum(t for a, b, _, t in partidas if k in (a, b))}
    d["partidas"] = acum
    d["niveles"] = niveles
    if stockfish:
        d["stockfish"] = version_stockfish(stockfish) or d.get("stockfish")
    d["actualizado"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    d["nota"] = ("Rivales para medir por encima de 3190: Stockfish a fuerza completa con N nodos por jugada. "
                 "Su ELO sale de partidas contra Stockfish limitado (UCI_Elo 2900 y 3190, escala CCRL 40/4) "
                 "y entre ellos. Error al 95%.")
    json.dump(d, open(ruta, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print(json.dumps(niveles, indent=1))


if __name__ == "__main__":
    cmd = sys.argv[1]
    if cmd == "pares":
        print(json.dumps(pares()))
    elif cmd == "jugar":
        jugar(sys.argv[2], sys.argv[3], sys.argv[4], float(sys.argv[5]), sys.argv[6],
              int(sys.argv[7]) if len(sys.argv) > 7 else 2)
    elif cmd == "sumar":
        sumar(sys.argv[2], sys.argv[3], sys.argv[4] if len(sys.argv) > 4 else None)
