#!/usr/bin/env python3
"""Ajuste automático de los números de la búsqueda (SPSA, como fishtest de Stockfish).

En cada paso se mueven TODOS los números a la vez un poquito, al azar para arriba o para abajo: una
versión "+" y una "−". Se juegan dos partidas entre ellas (misma apertura, colores cambiados) y cada
número se corre hacia el lado que ganó. Después de miles de pares, los números quedan donde el motor
juega mejor. Cada máquina hace su propia cadena y al final se promedian (menos ruido).

  jugar:   spsa.py jugar <motor> <aperturas.txt> <minutos> <salida.json> [paralelas]
  sumar:   spsa.py sumar <carpeta> <salida.json>

El resultado NO entra solo al motor: los valores nuevos se prueban en el banco de pruebas (SPRT)
contra los actuales, y solo se adoptan si ganan.
"""
import glob, json, math, os, random, sys, threading, time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import sprt   # mismo manejo de motores y partidas que el banco de pruebas

def opcion(nombre, si_no):
    """Lee nombre=valor de scripts/spsa_tanda.txt."""
    ruta = os.path.join(os.path.dirname(os.path.abspath(__file__)), "spsa_tanda.txt")
    for l in open(ruta):
        if l.startswith(nombre + "="):
            return l.split("=", 1)[1].strip()
    return si_no


BASE, INC = map(float, opcion("tc", "4+0.04").split("+"))   # las cortas eligen podas demasiado agresivas: mejor 8+0.08
# Tasa de aprendizaje al final. La de fishtest (0,002) es para una sola cadena larga: con cadenas de ~1.500 pares
# por máquina los números casi no se movían. Al promediar las cadenas se va buena parte del ruido.
R_FINAL = float(opcion("tasa", "0.002"))
PASO = float(opcion("paso", "1"))                           # agranda el paso de prueba de todos los números
SOLO = opcion("solo", "").split()                           # qué números ajustar (vacío: todos)
A_FRAC = 0.1               # estabilidad al principio


def leer_ajustes(motor):
    """Lee de la salida 'uci' los números ajustables (los que no son opciones de siempre)."""
    m = sprt.Motor(motor)
    m.mandar("uci")
    ops = []
    while True:
        l = m.p.stdout.readline().strip()
        if l == "uciok":
            break
        p = l.split()
        if len(p) >= 10 and p[0] == "option" and p[3] == "type" and p[4] == "spin" and p[2] not in ("Hash", "Nivel", "Threads"):
            ops.append({"nombre": p[2], "valor": int(p[6]), "min": int(p[8]), "max": int(p[10])})
    m.cerrar()
    faltan = set(SOLO) - {o["nombre"] for o in ops}
    assert not faltan, f"números que el motor no tiene: {faltan}"
    return [o for o in ops if not SOLO or o["nombre"] in SOLO]


def pasos_desde_codigo():
    """Paso de prueba de cada número (está en src/search.cpp, en las líneas AJUSTE)."""
    import re
    src = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "src", "search.cpp")).read()
    return {n: float(p) * PASO for n, p in re.findall(r"AJUSTE\((\w+),\s*-?\d+,\s*-?\d+,\s*-?\d+,\s*([\d.]+)\)", src)}


def jugar(motor, ruta_ap, minutos, salida, paralelas):
    sprt.BASE, sprt.INC = BASE, INC
    aperturas = [l.strip() for l in open(ruta_ap) if l.strip()]
    ops = leer_ajustes(motor)
    pasos = pasos_desde_codigo()
    theta = {o["nombre"]: float(o["valor"]) for o in ops}
    lim = {o["nombre"]: (o["min"], o["max"]) for o in ops}
    # cuántos pares se esperan (para la velocidad de aprendizaje): ~2 partidas de ~2*BASE s por par
    N = max(100, int(minutos * 60 * paralelas / (4 * BASE + 2)))
    A = A_FRAC * N
    k = [0]
    lock = threading.Lock()
    fin = time.monotonic() + minutos * 60
    rnd = random.Random(int(time.time() * 1000) ^ os.getpid())
    hist = []

    def trabajo():
        mp, mm = sprt.Motor(motor), sprt.Motor(motor)
        try:
            while time.monotonic() < fin - 30:
                with lock:
                    k[0] += 1; kk = k[0]
                    delta = {n: rnd.choice((-1, 1)) for n in theta}
                    c = {n: pasos.get(n, 1.0) * (N / kk) ** 0.101 for n in theta}
                    a = {n: R_FINAL * pasos.get(n, 1.0) ** 2 * (A + N) ** 0.602 for n in theta}
                    mas = {n: min(lim[n][1], max(lim[n][0], round(theta[n] + c[n] * delta[n]))) for n in theta}
                    menos = {n: min(lim[n][1], max(lim[n][0], round(theta[n] - c[n] * delta[n]))) for n in theta}
                for m, val in ((mp, mas), (mm, menos)):
                    for n, v in val.items():
                        m.mandar(f"setoption name {n} value {v}")
                fen = rnd.choice(aperturas)
                s1 = sprt.partida(mp, mm, fen)          # "+" con blancas
                s2 = 1 - sprt.partida(mm, mp, fen)      # "+" con negras
                r = (s1 + s2) - 1                       # entre -1 y 1: cuánto mejor fue "+"
                with lock:
                    for n in theta:
                        ak = a[n] / (A + kk) ** 0.602
                        theta[n] += ak / c[n] * (2 * r) * delta[n]   # fishtest: a_k / c_k * (ganadas - perdidas) * delta
                        theta[n] = min(lim[n][1], max(lim[n][0], theta[n]))
                    if kk % 50 == 0:
                        hist.append({"par": kk, **{n: round(v, 2) for n, v in theta.items()}})
                        print(f"par {kk}: " + " ".join(f"{n}={v:.1f}" for n, v in theta.items()), flush=True)
        finally:
            mp.cerrar(); mm.cerrar()

    hilos = [threading.Thread(target=trabajo) for _ in range(paralelas)]
    for h in hilos: h.start()
    for h in hilos: h.join()
    json.dump({"pares": k[0], "theta": theta, "inicio": {o["nombre"]: o["valor"] for o in ops}, "historia": hist},
              open(salida, "w"), indent=1)
    print(f"pares jugados: {k[0]}")


def sumar(carpeta, salida):
    corridas = [json.load(open(f)) for f in glob.glob(os.path.join(carpeta, "**", "*.json"), recursive=True)]
    corridas = [c for c in corridas if c.get("pares")]
    if not corridas:
        print("sin resultados"); return
    nombres = corridas[0]["theta"].keys()
    total = sum(c["pares"] for c in corridas)
    prom = {n: sum(c["theta"][n] * c["pares"] for c in corridas) / total for n in nombres}
    out = {"maquinas": len(corridas), "pares": total, "inicio": corridas[0]["inicio"],
           "resultado": {n: round(v) for n, v in prom.items()},
           "resultado_decimal": {n: round(v, 2) for n, v in prom.items()}}
    json.dump(out, open(salida, "w"), indent=1, ensure_ascii=False)
    print(f"{len(corridas)} máquinas, {total} pares")
    for n in nombres:
        print(f"  {n}: {out['inicio'][n]} -> {prom[n]:.2f}")


if __name__ == "__main__":
    if sys.argv[1] == "jugar":
        jugar(sys.argv[2], sys.argv[3], float(sys.argv[4]), sys.argv[5], int(sys.argv[6]) if len(sys.argv) > 6 else 4)
    elif sys.argv[1] == "sumar":
        sumar(sys.argv[2], sys.argv[3])
