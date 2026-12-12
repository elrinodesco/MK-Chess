#!/usr/bin/env python3
"""Mide el ELO de MK Chess jugando contra Stockfish con fuerza limitada.

Stockfish tiene la opcion UCI_LimitStrength/UCI_Elo: juega a un ELO pedido (1320 a 3190),
calibrado por sus autores con partidas a 60 s + 0,6 s en la escala de la lista CCRL 40/4.
Por eso las partidas de esta medicion usan ese mismo ritmo.

  jugar:  elo_externo.py jugar <motor> <stockfish> <elo_rival> <minutos> <salida.json> [paralelas]
  sumar:  elo_externo.py sumar <carpeta_resultados> data/elo_externo.json
"""
import glob, json, math, os, random, sys, time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone

BASE, INC = 60.0, 0.6

APERTURAS = [
    "e4 e5 Nf3 Nc6 Bb5 a6", "e4 e5 Nf3 Nc6 Bc4 Bc5", "e4 e5 Nf3 Nf6", "e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3",
    "e4 c5 Nf3 Nc6", "e4 c5 Nc3", "e4 c5 c3", "e4 e6 d4 d5 Nc3", "e4 e6 d4 d5 e5", "e4 c6 d4 d5 e5",
    "e4 c6 d4 d5 Nc3 dxe4 Nxe4", "e4 d6 d4 Nf6 Nc3 g6", "e4 d5 exd5 Qxd5", "e4 Nf6 e5 Nd5",
    "d4 d5 c4 e6 Nc3 Nf6", "d4 d5 c4 c6 Nf3 Nf6", "d4 d5 c4 dxc4", "d4 Nf6 c4 g6 Nc3 Bg7 e4 d6",
    "d4 Nf6 c4 e6 Nc3 Bb4", "d4 Nf6 c4 e6 Nf3 b6", "d4 Nf6 c4 c5 d5 e6", "d4 f5 g3 Nf6 Bg2",
    "d4 d5 Bf4 Nf6 e3", "d4 Nf6 Nf3 g6 Bf4", "c4 e5 Nc3 Nf6", "c4 c5 Nc3 Nc6 g3", "c4 Nf6 Nc3 e6",
    "Nf3 d5 g3 Nf6 Bg2", "Nf3 Nf6 c4 g6", "g3 d5 Bg2 Nf6", "e4 e5 Nc3 Nf6", "e4 g6 d4 Bg7",
    "d4 e6 c4 b6", "e4 e5 f4 exf4 Nf3", "d4 d5 e3 Nf6 Bd3", "e4 b6 d4 Bb7",
]


def jugar_partida(motor, stockfish, elo_rival, apertura, motor_blancas):
    import chess, chess.engine
    board = chess.Board()
    for san in apertura.split():
        board.push_san(san)
    mk = chess.engine.SimpleEngine.popen_uci(motor)
    sf = chess.engine.SimpleEngine.popen_uci(stockfish)
    try:
        mk.configure({"Hash": 16})
        por_nodos = str(elo_rival).startswith("n")   # rival de la regla nueva: fuerza completa, N nodos
        if por_nodos:
            sf.configure({"Hash": 16, "Threads": 1})
        else:
            sf.configure({"Hash": 16, "Threads": 1, "UCI_LimitStrength": True, "UCI_Elo": int(elo_rival)})
        reloj = {chess.WHITE: BASE, chess.BLACK: BASE}
        while not board.is_game_over(claim_draw=True) and board.fullmove_number <= 250:
            turno = board.turn
            eng = mk if (turno == chess.WHITE) == motor_blancas else sf
            lim = chess.engine.Limit(white_clock=reloj[chess.WHITE], black_clock=reloj[chess.BLACK],
                                     white_inc=INC, black_inc=INC)
            if eng is sf and por_nodos:
                lim = chess.engine.Limit(nodes=int(str(elo_rival)[1:]))
            t0 = time.monotonic()
            r = eng.play(board, lim)
            gastado = time.monotonic() - t0
            if eng is sf and por_nodos:
                gastado = 0.0   # el rival por nodos no usa reloj
            reloj[turno] -= gastado
            if reloj[turno] < -0.3 or r.move is None:  # perdio por tiempo (0,3 s de tolerancia)
                ganador = not turno
                return 1.0 if (ganador == chess.WHITE) == motor_blancas else 0.0, "tiempo"
            reloj[turno] += INC
            board.push(r.move)
        res = board.result(claim_draw=True)
        if res == "1-0":
            return (1.0 if motor_blancas else 0.0), "mate"
        if res == "0-1":
            return (0.0 if motor_blancas else 1.0), "mate"
        return 0.5, "tablas"
    finally:
        mk.quit()
        sf.quit()


def jugar(motor, stockfish, elo_rival, minutos, salida, paralelas=2):
    fin = time.monotonic() + minutos * 60
    res = {"rival": elo_rival, "ganadas": 0, "tablas": 0, "perdidas": 0, "por_tiempo_motor": 0}
    rnd = random.Random(int(time.time()) ^ hash(str(elo_rival)))

    def trabajo(_):
        n = 0
        while time.monotonic() < fin - 200:  # no empezar un par que no llegue a terminar
            ap = rnd.choice(APERTURAS)
            for blancas in (True, False):
                p, motivo = jugar_partida(motor, stockfish, elo_rival, ap, blancas)
                clave = "ganadas" if p == 1 else "perdidas" if p == 0 else "tablas"
                res[clave] += 1
                if p == 0 and motivo == "tiempo":
                    res["por_tiempo_motor"] += 1
                n += 1
                print(f"rival {elo_rival}: {res}", flush=True)
        return n

    with ThreadPoolExecutor(paralelas) as ex:
        list(ex.map(trabajo, range(paralelas)))
    json.dump(res, open(salida, "w"))


def elo_rival(rival, regla):
    """ELO de un rival: el nivel de UCI_Elo (número) o, para 'n20000', el calibrado en data/regla.json."""
    s = str(rival)
    if s.startswith("n"):
        nivel = regla.get("niveles", {}).get(s)
        return nivel["elo"] if nivel else None
    return int(s)


def leer_regla(ruta_elo):
    try:
        return json.load(open(os.path.join(os.path.dirname(ruta_elo) or ".", "regla.json"), encoding="utf-8"))
    except Exception:
        return {}


def elo_de_rendimiento(tabla):
    """ELO que hace mas probables los resultados obtenidos contra rivales de ELO conocido."""
    def esperado(r):
        return sum(n * 1 / (1 + 10 ** ((ri - r) / 400)) for ri, n, _ in tabla)
    puntos = sum(s for _, _, s in tabla)
    total = sum(n for _, n, _ in tabla)
    if total == 0:
        return None, None
    puntos = min(max(puntos, 0.5), total - 0.5)  # evita infinito si gano o perdio todo
    lo, hi = 0.0, 4000.0
    for _ in range(60):
        mid = (lo + hi) / 2
        if esperado(mid) < puntos:
            lo = mid
        else:
            hi = mid
    r = (lo + hi) / 2
    info = sum(n * p * (1 - p) for ri, n, _ in tabla for p in [1 / (1 + 10 ** ((ri - r) / 400))])
    error = 1.96 * 400 / math.log(10) / math.sqrt(max(info, 1e-9))
    return r, error


def sumar(carpeta, ruta_elo):
    por_rival = {}
    for f in glob.glob(os.path.join(carpeta, "**", "*.json"), recursive=True):
        r = json.load(open(f))
        d = por_rival.setdefault(r["rival"], {"ganadas": 0, "tablas": 0, "perdidas": 0, "por_tiempo_motor": 0})
        for k in d:
            d[k] += r.get(k, 0)
    regla = leer_regla(ruta_elo)
    tabla = [(elo_rival(ri, regla), d["ganadas"] + d["tablas"] + d["perdidas"], d["ganadas"] + 0.5 * d["tablas"])
             for ri, d in por_rival.items() if elo_rival(ri, regla) is not None]
    elo, err = elo_de_rendimiento(tabla)
    partidas = sum(n for _, n, _ in tabla)
    for ri, dd in por_rival.items():
        if str(ri).startswith("n"):
            dd["elo"] = elo_rival(ri, regla)   # queda guardado el ELO calibrado que se usó
    print(json.dumps(por_rival, indent=1))
    if elo is None:
        print("sin partidas"); return
    print(f"ELO estimado: {elo:.0f} ± {err:.0f} ({partidas} partidas)")
    try:
        d = json.load(open(ruta_elo, encoding="utf-8"))
    except FileNotFoundError:
        d = {}
    try:
        version = json.load(open(os.path.join(os.path.dirname(ruta_elo), "elo.json")))["versiones"][-1]["version"]
    except Exception:
        version = None
    ahora = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    d.setdefault("externo", []).append({
        "fecha": ahora, "version": version, "elo": round(elo), "error": round(err),
        "partidas": partidas, "rivales": {str(k): v for k, v in sorted(por_rival.items(), key=lambda x: elo_rival(x[0], regla) or 0)},
    })
    d["nota"] = ("ELO estimado jugando a 60 s + 0,6 s contra Stockfish con fuerza limitada (UCI_Elo), "
                         "cuya escala está calibrada contra la lista CCRL 40/4. Por encima de 3190 se usa Stockfish "
                         "completo con N nodos por jugada, con su ELO calibrado contra esos mismos niveles "
                         "(data/regla.json). Es una estimación: no es un ELO FIDE.")
    json.dump(d, open(ruta_elo, "w", encoding="utf-8"), ensure_ascii=False, indent=1)


def rivales(ruta_elo, n):
    """Niveles de Stockfish alrededor de la ultima estimacion (o una escalera amplia la primera vez)."""
    try:
        ult = json.load(open(ruta_elo))["externo"][-1]["elo"]
        base = [ult + d for d in (-350, -250, -150, -50, 50, 150, 250, 350)]
    except Exception:
        base = [1400, 1700, 2000, 2200, 2400, 2600, 2900, 3150]
    # arriba de 3190 se usan los rivales de la regla nueva (Stockfish completo con N nodos), si ya están
    # calibrados y su margen de error es razonable
    regla = leer_regla(ruta_elo)
    altos = sorted((v["elo"], k) for k, v in regla.get("niveles", {}).items() if v.get("error", 999) <= 80)
    out = []
    for b in base[:n]:
        if b > 3190 and altos:
            elegido = min((x for x in altos if x[1] not in out), key=lambda x: abs(x[0] - b), default=None)
            if elegido and elegido[0] > 3190:
                out.append(elegido[1]); continue
        r = min(3190, max(1320, int(b)))
        out.append(r)
    return out


if __name__ == "__main__":
    cmd = sys.argv[1]
    if cmd == "jugar":
        jugar(sys.argv[2], sys.argv[3], sys.argv[4] if sys.argv[4].startswith("n") else int(sys.argv[4]), float(sys.argv[5]), sys.argv[6],
              int(sys.argv[7]) if len(sys.argv) > 7 else 2)
    elif cmd == "sumar":
        sumar(sys.argv[2], sys.argv[3])
    elif cmd == "rivales":
        print(json.dumps(rivales(sys.argv[2], int(sys.argv[3]))))
