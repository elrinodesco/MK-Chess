#!/usr/bin/env python3
"""Mide el ELO de cada nivel de fuerza de MK Chess (src/nivel.h), para poder elegir el ELO del rival en la página.

Cómo se mide (todo con partidas de verdad):
- Los niveles altos juegan contra Stockfish con UCI_LimitStrength (UCI_Elo de 1320 a 3190, calibrado por sus
  autores a 60 s + 0,6 s, la misma escala que usa la medición del ELO de MK Chess). Esas son las anclas.
- Los niveles bajos (más débiles que Stockfish 1320) juegan contra los niveles vecinos (n contra n+1 y n+2).
  Como el ELO mide diferencias, la cadena de resultados lleva la escala hacia abajo desde las anclas.
- Con todos los resultados se calcula el ELO de cada nivel por máxima verosimilitud (modelo logístico de Elo),
  con su margen de error del 95%.

  tareas: niveles.py tareas data/niveles.json <cantidad>         -> lista JSON de tareas para el workflow
  jugar:  niveles.py jugar <motor> <stockfish> <tarea> <minutos> <salida.json> [paralelas]
  sumar:  niveles.py sumar <carpeta_resultados> data/niveles.json <huella de src/nivel.cpp>
"""
import glob, json, math, os, random, sys, time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone

NIVELES = 20                      # niveles 0..19 (el 20 es la fuerza completa, medida aparte en elo_externo.json)
ANCLAS = [1320, 1500, 1700, 1900, 2100, 2300, 2500]
BASE, INC = 60.0, 0.6
APERTURAS = [
    "e4 e5 Nf3 Nc6 Bb5 a6", "e4 e5 Nf3 Nc6 Bc4 Bc5", "e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3", "e4 e6 d4 d5 Nc3",
    "e4 c6 d4 d5 e5", "d4 d5 c4 e6 Nc3 Nf6", "d4 Nf6 c4 g6 Nc3 Bg7 e4 d6", "c4 e5 Nc3 Nf6", "Nf3 d5 g3 Nf6 Bg2",
    "e4 d5 exd5 Qxd5", "d4 d5 Bf4 Nf6 e3", "e4 e5 Nf3 Nf6", "d4 Nf6 c4 e6 Nc3 Bb4", "e4 c5 Nc3", "", "e4", "d4",
]


def leer(ruta):
    try:
        with open(ruta) as f:
            return json.load(f)
    except (OSError, ValueError):
        return {"resultados": {}, "niveles": [], "fecha": None}


# ------------------------------------------------------------ partidas
def abrir_motor(ruta, nivel=None, elo_sf=None):
    import chess.engine
    e = chess.engine.SimpleEngine.popen_uci(ruta)
    if elo_sf:
        e.configure({"Hash": 16, "Threads": 1, "UCI_LimitStrength": True, "UCI_Elo": elo_sf})
    else:
        e.configure({"Hash": 16, "Nivel": nivel, "Semilla": str(random.getrandbits(62) | 1)})
    return e


def partida(motor, stockfish, tarea, apertura, a_blancas):
    """tarea: 'sf:<nivel>:<elo>' o 'par:<nivelA>:<nivelB>'. Devuelve el puntaje del lado A (el nivel)."""
    import chess, chess.engine
    tipo, x, y = tarea.split(":")
    board = chess.Board()
    for san in apertura.split():
        board.push_san(san)
    A = abrir_motor(motor, nivel=int(x))
    B = abrir_motor(stockfish, elo_sf=int(y)) if tipo == "sf" else abrir_motor(motor, nivel=int(y))
    try:
        reloj = {chess.WHITE: BASE, chess.BLACK: BASE}
        while not board.is_game_over(claim_draw=True) and board.fullmove_number <= 200:
            turno = board.turn
            eng = A if (turno == chess.WHITE) == a_blancas else B
            lim = chess.engine.Limit(white_clock=reloj[chess.WHITE], black_clock=reloj[chess.BLACK], white_inc=INC, black_inc=INC)
            t0 = time.monotonic()
            r = eng.play(board, lim)
            if eng is B and tipo == "sf":  # solo Stockfish depende del reloj; los niveles juegan con nodos fijos
                reloj[turno] -= time.monotonic() - t0
                if reloj[turno] < -0.3:
                    return 1.0
                reloj[turno] += INC
            if r.move is None:
                return 0.0 if eng is A else 1.0
            board.push(r.move)
        res = board.result(claim_draw=True)
        if res == "1/2-1/2" or res == "*":
            return 0.5
        return 1.0 if (res == "1-0") == a_blancas else 0.0
    finally:
        A.quit()
        B.quit()


def jugar(motor, stockfish, tarea, minutos, salida, paralelas=2):
    fin = time.monotonic() + minutos * 60
    res = {"tarea": tarea, "ganadas": 0, "tablas": 0, "perdidas": 0}

    def una(k):
        ap = APERTURAS[k // 2 % len(APERTURAS)]
        return partida(motor, stockfish, tarea, ap, k % 2 == 0)

    k = random.randrange(1000) * 2
    with ThreadPoolExecutor(paralelas) as ex:
        while time.monotonic() < fin:
            for p in ex.map(una, range(k, k + paralelas * 2)):
                res["ganadas" if p == 1 else "tablas" if p == 0.5 else "perdidas"] += 1
            k += paralelas * 2
            print(tarea, res, flush=True)
    with open(salida, "w") as f:
        json.dump(res, f)


# ------------------------------------------------------------ cálculo del ELO de cada nivel
def resolver(resultados):
    """resultados: {"sf:n:elo": [g,t,p], "par:a:b": [g,t,p]} -> {nivel: (elo, error95, partidas)}"""
    juegos = []  # (i, j o None, elo_ancla, puntos, partidas)
    cuenta = [0] * NIVELES
    for k, (g, t, p) in resultados.items():
        tipo, x, y = k.split(":")
        n = g + t + p
        if not n:
            continue
        x = int(x)
        cuenta[x] += n
        if tipo == "sf":
            juegos.append((x, None, float(y), g + t / 2, n))
        else:
            cuenta[int(y)] += n
            juegos.append((x, int(y), 0.0, g + t / 2, n))
    # solo niveles conectados con alguna ancla
    conectado = set(i for i, j, _, _, _ in juegos if j is None)
    cambio = True
    while cambio:
        cambio = False
        for i, j, _, _, _ in juegos:
            if j is not None and (i in conectado) != (j in conectado):
                conectado |= {i, j}
                cambio = True
    idx = sorted(conectado)
    if not idx:
        return {}
    pos = {n: k for k, n in enumerate(idx)}
    r = [1000.0 + 80 * n for n in idx]
    c = math.log(10) / 400
    prior = 1e-6  # casi nada: solo para que la matriz sea invertible
    for _ in range(100):
        grad = [0.0] * len(idx)
        hes = [[0.0] * len(idx) for _ in idx]
        for i, j, ancla, s, n in juegos:
            if i not in pos or (j is not None and j not in pos):
                continue
            a = pos[i]
            rb = ancla if j is None else r[pos[j]]
            e = 1 / (1 + 10 ** ((rb - r[a]) / 400))
            w = n * e * (1 - e) * c * c
            grad[a] += c * (s - n * e)
            hes[a][a] += w
            if j is not None:
                b = pos[j]
                grad[b] -= c * (s - n * e)
                hes[b][b] += w
                hes[a][b] -= w
                hes[b][a] -= w
        for a in range(len(idx)):
            hes[a][a] += prior
        paso = resolver_lineal(hes, grad)
        r = [x + min(400, max(-400, d)) for x, d in zip(r, paso)]
        if max(abs(d) for d in paso) < 0.01:
            break
    inv = invertir(hes)
    return {n: (r[pos[n]], 1.96 * math.sqrt(max(0.0, inv[pos[n]][pos[n]])), cuenta[n]) for n in idx}


def resolver_lineal(A, b):
    n = len(b)
    M = [row[:] + [b[i]] for i, row in enumerate(A)]
    for col in range(n):
        piv = max(range(col, n), key=lambda k: abs(M[k][col]))
        M[col], M[piv] = M[piv], M[col]
        for k in range(n):
            if k != col and M[col][col]:
                f = M[k][col] / M[col][col]
                M[k] = [x - f * y for x, y in zip(M[k], M[col])]
    return [M[i][n] / M[i][i] if M[i][i] else 0.0 for i in range(n)]


def invertir(A):
    n = len(A)
    return list(map(list, zip(*[resolver_lineal(A, [1.0 if i == k else 0.0 for i in range(n)]) for k in range(n)])))


DIAS_VALIDOS = 21  # el motor sigue aprendiendo: solo cuentan las partidas de las últimas 3 semanas


def vigentes(d):
    """Suma los lotes de partidas recientes y de esta versión de los niveles -> {tarea: [g, t, p]}"""
    R = {}
    limite = time.time() - DIAS_VALIDOS * 86400
    for x in d.get("lotes", []):
        if x.get("clave") != d.get("clave") or x["t"] < limite:
            continue
        v = R.setdefault(x["tarea"], [0, 0, 0])
        v[0] += x["g"]; v[1] += x["d"]; v[2] += x["p"]
    return R


def sumar(carpeta, ruta, clave):
    d = leer(ruta)
    d["clave"] = clave  # huella de src/nivel.cpp: si cambian los niveles, se mide todo de nuevo
    lotes = d.setdefault("lotes", [])
    ahora = int(time.time())
    for f in glob.glob(os.path.join(carpeta, "**", "*.json"), recursive=True):
        with open(f) as fh:
            x = json.load(fh)
        lotes.append({"t": ahora, "clave": clave, "tarea": x["tarea"], "g": x["ganadas"], "d": x["tablas"], "p": x["perdidas"]})
    d["lotes"] = [x for x in lotes if x.get("clave") == clave and x["t"] >= ahora - DIAS_VALIDOS * 86400]
    R = vigentes(d)
    d["resultados"] = R
    sol = resolver(R)
    d["niveles"] = [{"nivel": n, "elo": round(e), "error": round(err), "partidas": p} for n, (e, err, p) in sorted(sol.items())]
    d["fecha"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%MZ")
    with open(ruta, "w") as f:
        json.dump(d, f, indent=1)
    for x in d["niveles"]:
        print(f"nivel {x['nivel']:2d}: {x['elo']:5d} ±{x['error']:4d}  ({x['partidas']} partidas)")


def tareas(ruta, cantidad):
    d = leer(ruta)
    R = vigentes(d)
    est = {x["nivel"]: x for x in d.get("niveles", [])}
    n_de = lambda k: sum(R.get(k, [0, 0, 0]))
    cand = []
    for n in range(NIVELES):
        # vecinos: la cadena que baja desde las anclas
        for m in (n + 1, n + 2):
            if m < NIVELES:
                cand.append((n_de(f"par:{n}:{m}"), f"par:{n}:{m}"))
        # anclas de Stockfish: la más cercana al ELO estimado (al principio, los niveles altos contra 1320)
        e = est.get(n, {}).get("elo")
        if e is None:
            if n >= 12:
                cand.append((n_de(f"sf:{n}:1320"), f"sf:{n}:1320"))
        elif e >= 1150:
            a = min(ANCLAS, key=lambda x: abs(x - e))
            cand.append((n_de(f"sf:{n}:{a}") * 0.7, f"sf:{n}:{a}"))
    cand.sort()
    listo = len(est) == NIVELES and all(x["error"] <= 70 and x["partidas"] >= 150 for x in est.values())
    print(json.dumps([] if listo else [t for _, t in cand[:cantidad]]))


if __name__ == "__main__":
    c = sys.argv[1]
    if c == "jugar":
        jugar(sys.argv[2], sys.argv[3], sys.argv[4], float(sys.argv[5]), sys.argv[6], int(sys.argv[7]) if len(sys.argv) > 7 else 2)
    elif c == "sumar":
        sumar(sys.argv[2], sys.argv[3], sys.argv[4] if len(sys.argv) > 4 else "")
    elif c == "tareas":
        tareas(sys.argv[2], int(sys.argv[3]))
    else:
        sys.exit(__doc__)
