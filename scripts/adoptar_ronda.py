#!/usr/bin/env python3
"""Adopta la red de una ronda que el match a nodos fijos había descartado, si con reloj le ganó a main.

uso: adoptar_ronda.py <resumen.txt> <ronda> <banco_base.txt> <banco_prueba.txt> <total.json> <tandas_previas.json>
Lee la línea RESULTADO del banco de pruebas: si la prueba MEJORA y el banco de errores graves no empeora,
agrega la versión nueva a data/elo.json (con el ELO medido con reloj) y escribe "adoptar" en la salida.
Si quedó sin decidir pero cerca de ganar, escribe "seguir" y deja en tandas_previas.json lo jugado hasta ahora: el banco
de pruebas juega otra tanda y suma todo (una prueba SPRT sigue hasta decidir), hasta TANDAS tandas. Los errores graves
también se suman entre tandas, porque la misma red resuelve unos 3 más o menos de una corrida a otra.
Si gana las partidas pero en el banco de errores graves queda abajo por poco (hasta 5), escribe "desempatar": se repite solo el
banco 6 veces más y se decide con la suma: entra si no resuelve más de un 2% del total por debajo de la actual (en 8 corridas de
la misma red, la suma puede moverse más que eso por azar; exigir igual o más descartaba al azar la mitad de las mejoras).
Toda red que termina de medirse, entre o no, queda anotada en data/redes_probadas.json (la página las muestra).
"""
import json, os, re, sys
from datetime import datetime, timezone

TANDAS, CERCA = 3, 1.0      # tandas como mucho, y LLR desde el que vale la pena seguir (gana con 2,94)
resumen, ronda, bb, bp, total, previas = sys.argv[1:7]
t = open(resumen).read()
m = re.search(r"RESULTADO prueba contra base: ([-+\d.]+) ± ([\d.]+) ELO en (\d+) partidas.*→ (.+)", t)
if not m:
    print("sin resultado"); sys.exit(0)
e, err, n, dec = float(m[1]), float(m[2]), int(m[3]), m[4].strip()
def resueltas(f):
    try: return int(open(f).readline().split()[1].split("/")[0])
    except Exception: return None
b, p = resueltas(bb), resueltas(bp)
ant = json.load(open(previas)) if os.path.exists(previas) else {"tandas": 0, "banco": [0, 0]}
if b is not None and p is not None:
    b, p = b + ant["banco"][0], p + ant["banco"][1]
    llr = float(re.search(r"LLR ([-\d.]+)", t)[1])
    if dec == "sin decidir" and llr >= CERCA and ant["tandas"] + 1 < TANDAS:
        json.dump({**json.load(open(total)), "tandas": ant["tandas"] + 1, "banco": [b, p]}, open(previas, "w"))
        print(f"sin decidir pero cerca: {e:+.1f} ± {err:.1f}, LLR {llr:.2f}, banco base {b}, prueba {p}")
        print("seguir"); sys.exit(0)
    if dec == "MEJORA" and 0 < b - p <= 5 and not ant.get("desempate"):
        json.dump({**json.load(open(total)), "tandas": ant["tandas"] + 1, "banco": [b, p], "desempate": True}, open(previas, "w"))
        print(f"gana ({e:+.1f} ± {err:.1f}) pero el banco queda abajo por poco: base {b}, prueba {p}")
        print("desempatar"); sys.exit(0)
def anotar(adoptada):
    ruta = "data/redes_probadas.json"
    l = json.load(open(ruta)) if os.path.exists(ruta) else []
    l.append({"fecha": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "red": ronda, "elo": e, "error": err,
              "partidas": n, "adoptada": adoptada})
    open(ruta, "w").write("[\n" + ",\n".join(json.dumps(r) for r in l[-500:]) + "\n]\n")
def total_banco(f):
    try: return int(open(f).readline().split()[1].split("/")[1])
    except Exception: return 0
# la tolerancia vale recién después del desempate; el total de las tandas previas no se guarda, así que se cuenta solo el último
margen = 0.02 * total_banco(bb) if ant.get("desempate") else 0
if dec != "MEJORA" or b is None or p is None or b - p > margen:
    print(f"no se adopta: {e:+.1f} ± {err:.1f} ({dec}), banco base {b}, prueba {p}"); anotar(False); sys.exit(0)
anotar(True)
ruta = "data/elo.json"
d = json.load(open(ruta, encoding="utf-8"))
ahora = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
ultima = d["versiones"][-1]
d["versiones"].append({"version": ultima["version"] + 1, "fecha": ahora, "elo": round(ultima["elo"] + e, 1),
                       "delta": round(e, 1), "error": round(err, 1),
                       "nota": f"ronda {ronda}: aprobada con reloj 8s+0.08 ({n} partidas)"})
json.dump(d, open(ruta, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
print(f"ADOPTADA: v{ultima['version'] + 1} {e:+.1f} ± {err:.1f}")
print("adoptar")
