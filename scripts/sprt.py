#!/usr/bin/env python3
"""Banco de pruebas: enfrenta el motor con un cambio ("prueba") contra el motor actual ("base").

Cada apertura se juega dos veces cambiando colores, a 8 s + 0,08 s por partida (ritmo corto, como
fishtest). Se juntan los resultados de todas las máquinas y se calcula la diferencia de ELO con su
margen de error y una prueba SPRT con hipótesis elo0=0, elo1=5: si LLR >= 2,94 el cambio es una
mejora con 95% de confianza; si LLR <= -2,94, no lo es.

  jugar:  sprt.py jugar <base> <prueba> <aperturas.txt> <minutos> <salida.json> [paralelas]
  sumar:  sprt.py sumar <carpeta>
"""
import glob, json, math, os, random, subprocess, sys, threading, time

BASE, INC = 8.0, 0.08
# para probar contra un rival más débil: la base juega con esta fracción del tiempo (1 = igual que la prueba)
FACTOR_BASE = float(os.environ.get("FACTOR_BASE", "1"))


class Motor:
    def __init__(self, ruta, factor=1.0):
        self.factor = factor
        ruta = os.path.abspath(ruta)
        self.p = subprocess.Popen([ruta], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, bufsize=1,
                                  cwd=os.path.dirname(os.path.abspath(ruta)))
        self.mandar("uci"); self.esperar("uciok")
        self.mandar("setoption name Hash value 16")
        self.mandar("isready"); self.esperar("readyok")

    def mandar(self, s):
        self.p.stdin.write(s + "\n"); self.p.stdin.flush()

    def esperar(self, pref):
        while True:
            l = self.p.stdout.readline()
            if not l:
                raise RuntimeError("el motor se cerró")
            if l.startswith(pref):
                return l.strip()

    def jugada(self, fen, movs, wt, bt, wi=INC, bi=INC):
        self.mandar(f"position fen {fen}" + (" moves " + " ".join(movs) if movs else ""))
        self.mandar(f"go wtime {int(wt*1000)} btime {int(bt*1000)} winc {int(wi*1000)} binc {int(bi*1000)}")
        return self.esperar("bestmove").split()[1]

    def nueva(self):
        self.mandar("ucinewgame"); self.mandar("isready"); self.esperar("readyok")

    def cerrar(self):
        try:
            self.mandar("quit"); self.p.wait(timeout=2)
        except Exception:
            self.p.kill()


def partida(blancas, negras, fen):
    """Devuelve 1, 0.5 o 0 desde el punto de vista de las blancas."""
    import chess
    b = chess.Board(fen)
    inc = {chess.WHITE: INC * blancas.factor, chess.BLACK: INC * negras.factor}
    movs, reloj = [], {chess.WHITE: BASE * blancas.factor, chess.BLACK: BASE * negras.factor}
    for m in (blancas, negras):
        m.nueva()
    while not b.is_game_over(claim_draw=True) and len(movs) < 400:
        turno = b.turn
        m = blancas if turno == chess.WHITE else negras
        t0 = time.monotonic()
        uci = m.jugada(fen, movs, reloj[chess.WHITE], reloj[chess.BLACK], inc[chess.WHITE], inc[chess.BLACK])
        reloj[turno] -= time.monotonic() - t0
        if reloj[turno] < -0.2:
            return 0.0 if turno == chess.WHITE else 1.0  # perdió por tiempo
        reloj[turno] += inc[turno]
        mv = chess.Move.from_uci(uci)
        if mv not in b.legal_moves:
            return 0.0 if turno == chess.WHITE else 1.0  # jugada ilegal
        b.push(mv); movs.append(uci)
    r = b.result(claim_draw=True)
    return 1.0 if r == "1-0" else 0.0 if r == "0-1" else 0.5


def jugar(base, prueba, ruta_ap, minutos, salida, paralelas):
    aperturas = [l.strip() for l in open(ruta_ap) if l.strip()]
    fin = time.monotonic() + minutos * 60
    # pentanomial: resultado de cada par (misma apertura, colores cambiados) desde el lado de la prueba
    pares = [0, 0, 0, 0, 0]
    wdl = [0, 0, 0]
    lock = threading.Lock()
    rnd = random.Random(int(time.time() * 1000) ^ os.getpid())

    def trabajo():
        mb, mp = Motor(base, FACTOR_BASE), Motor(prueba)
        try:
            while time.monotonic() < fin - 60:
                fen = rnd.choice(aperturas)
                s1 = partida(mp, mb, fen)        # prueba con blancas
                s2 = 1 - partida(mb, mp, fen)    # prueba con negras
                with lock:
                    pares[int(round((s1 + s2) * 2))] += 1
                    for s in (s1, s2):
                        wdl[0 if s == 1 else 1 if s == 0.5 else 2] += 1
        finally:
            mb.cerrar(); mp.cerrar()

    hilos = [threading.Thread(target=trabajo) for _ in range(paralelas)]
    for h in hilos: h.start()
    for h in hilos: h.join()
    json.dump({"pares": pares, "wdl": wdl}, open(salida, "w"))
    print(f"pares {pares} ganadas/tablas/perdidas {wdl}")


def elo(s):
    s = min(max(s, 1e-6), 1 - 1e-6)
    return -400 * math.log10(1 / s - 1)


def estadistica(pares, elo0=0.0, elo1=5.0):
    n = sum(pares)
    if n == 0:
        return None
    puntos = [0, 0.25, 0.5, 0.75, 1]
    m = sum(p * c for p, c in zip(puntos, pares)) / n
    var = sum(c * (p - m) ** 2 for p, c in zip(puntos, pares)) / n
    se = math.sqrt(var / n) if var > 0 else 1e-9
    e = elo(m)
    err = (elo(min(m + 1.96 * se, 0.9999)) - elo(max(m - 1.96 * se, 0.0001))) / 2
    # LLR con aproximación normal (como fishtest para pentanomial)
    s0, s1 = 1 / (1 + 10 ** (-elo0 / 400)), 1 / (1 + 10 ** (-elo1 / 400))
    llr = n * (s1 - s0) * (2 * m - s0 - s1) / (2 * var) if var > 0 else 0.0
    return {"pares": n, "partidas": 2 * n, "elo": e, "error": err, "llr": llr,
            "decision": "MEJORA" if llr >= 2.94 else "NO MEJORA" if llr <= -2.94 else "sin decidir"}


def sumar(carpeta):
    pares, wdl = [0] * 5, [0] * 3
    for f in glob.glob(os.path.join(carpeta, "**", "*.json"), recursive=True):
        d = json.load(open(f))
        pares = [a + b for a, b in zip(pares, d["pares"])]
        wdl = [a + b for a, b in zip(wdl, d["wdl"])]
    r = estadistica(pares)
    if not r:
        print("sin partidas"); return
    texto = (f"RESULTADO prueba contra base: {r['elo']:+.1f} ± {r['error']:.1f} ELO en {r['partidas']} partidas "
             f"(ganadas {wdl[0]}, tablas {wdl[1]}, perdidas {wdl[2]}; pares {pares}). LLR {r['llr']:.2f} → {r['decision']}")
    print(texto)
    if os.environ.get("GITHUB_STEP_SUMMARY"):
        open(os.environ["GITHUB_STEP_SUMMARY"], "a").write(texto + "\n")


if __name__ == "__main__":
    if sys.argv[1] == "jugar":
        jugar(sys.argv[2], sys.argv[3], sys.argv[4], float(sys.argv[5]), sys.argv[6],
              int(sys.argv[7]) if len(sys.argv) > 7 else 2)
    elif sys.argv[1] == "sumar":
        sumar(sys.argv[2])
