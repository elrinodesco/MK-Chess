#!/usr/bin/env python3
"""Mide muchas ideas de búsqueda a la vez, con las mismas partidas.

En cada par de partidas (misma apertura, una con cada color) los dos lados son el mismo motor, y cada uno prende un
subconjunto al azar de las ideas. Después, una regresión separa cuánto ELO aporta cada una: todas aprovechan todas las
partidas. Sirve para elegir; lo elegido se confirma aparte contra main en el banco de pruebas (probar.yml).

uso: factorial.py jugar <motor> <aperturas.txt> <ideas.txt> <minutos> <salida.json> [partidas a la vez]
     factorial.py sumar <carpeta con json> <ideas.txt>
ideas.txt: una idea por línea, "nombre: opcion=valor opcion=valor ..." (lo que va después de # se ignora)
"""
import glob, json, math, os, random, sys, threading, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import sprt


def leer(ruta):
    ideas = []
    for l in open(ruta, encoding="utf-8"):
        l = l.split("#")[0].strip()
        if ":" in l:
            n, o = l.split(":", 1)
            ideas.append((n.strip(), [x.split("=") for x in o.split()]))
    return ideas


def jugar(motor, aperturas, ruta, minutos, salida, paralelas):
    ideas = leer(ruta)
    ap = [l.strip() for l in open(aperturas) if l.strip()]
    rnd = random.Random(int.from_bytes(os.urandom(8), "big"))
    fin = time.monotonic() + minutos * 60
    datos, lock = [], threading.Lock()

    def poner(m, base, usa):
        op = dict(base)                         # primero los valores de siempre, y encima los de las ideas prendidas
        for (_, o), u in zip(ideas, usa):
            if u: op.update(o)
        for k, v in op.items(): m.mandar(f"setoption name {k} value {v}")

    def trabajo():
        a, b = sprt.Motor(motor), sprt.Motor(motor)
        a.mandar("uci")                         # valor de fábrica de cada número de la búsqueda
        base = {}
        while True:
            l = a.p.stdout.readline().split()
            if l == ["uciok"]: break
            if len(l) > 6 and l[4] == "spin": base[l[2]] = l[6]
        base = {k: base[k] for _, o in ideas for k, _ in o}
        try:
            while time.monotonic() < fin - 60:
                ua, ub = ([rnd.randint(0, 1) for _ in ideas] for _ in range(2))
                poner(a, base, ua); poner(b, base, ub)
                fen = rnd.choice(ap)
                s = sprt.partida(a, b, fen) + 1 - sprt.partida(b, a, fen)
                with lock: datos.append([ua, ub, s])
        finally:
            a.cerrar(); b.cerrar()

    hilos = [threading.Thread(target=trabajo) for _ in range(paralelas)]
    for h in hilos: h.start()
    for h in hilos: h.join()
    json.dump(datos, open(salida, "w"))
    print(len(datos), "pares")


def sumar(carpeta, ruta):
    import numpy as np
    ideas = leer(ruta)
    d = [x for f in glob.glob(os.path.join(carpeta, "**", "*.json"), recursive=True) for x in json.load(open(f))]
    X = np.array([np.array(a) - np.array(b) for a, b, _ in d], float)
    y = np.array([s / 2 - 0.5 for _, _, s in d])
    M = np.linalg.inv(X.T @ X)
    c = M @ X.T @ y
    e = np.sqrt(np.diag(M) * np.sum((y - X @ c) ** 2) / (len(y) - len(c)))
    k = 1600 / math.log(10)                     # puntos a ELO cerca del 50%
    print(f"{2 * len(d)} partidas. ELO de cada idea (con las demás prendidas la mitad de las veces):")
    for i in np.argsort(-c):
        print(f"  {ideas[i][0]:14s} {c[i] * k:+6.1f} ± {1.96 * e[i] * k:.1f}   {' '.join('='.join(o) for o in ideas[i][1])}")


if __name__ == "__main__":
    if sys.argv[1] == "jugar":
        jugar(sys.argv[2], sys.argv[3], sys.argv[4], float(sys.argv[5]), sys.argv[6], int(sys.argv[7]) if len(sys.argv) > 7 else 4)
    else:
        sumar(sys.argv[2], sys.argv[3])
