#!/usr/bin/env python3
"""Adopta la red de una ronda que el match a nodos fijos había descartado, si con reloj le ganó a main.

uso: adoptar_ronda.py <resumen.txt> <ronda> <banco_base.txt> <banco_prueba.txt>
Lee la línea RESULTADO del banco de pruebas: si la prueba MEJORA y el banco de errores graves no empeora,
agrega la versión nueva a data/elo.json (con el ELO medido con reloj) y escribe "adoptar" en la salida.
"""
import json, re, sys
from datetime import datetime, timezone

resumen, ronda, bb, bp = sys.argv[1:5]
t = open(resumen).read()
m = re.search(r"RESULTADO prueba contra base: ([-+\d.]+) ± ([\d.]+) ELO en (\d+) partidas.*→ (.+)", t)
if not m:
    print("sin resultado"); sys.exit(0)
e, err, n, dec = float(m[1]), float(m[2]), int(m[3]), m[4].strip()
def resueltas(f):
    try: return int(open(f).readline().split()[1].split("/")[0])
    except Exception: return None
b, p = resueltas(bb), resueltas(bp)
if dec != "MEJORA" or b is None or p is None or p < b:
    print(f"no se adopta: {e:+.1f} ± {err:.1f} ({dec}), banco {b} contra {p}"); sys.exit(0)
ruta = "data/elo.json"
d = json.load(open(ruta, encoding="utf-8"))
ahora = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
ultima = d["versiones"][-1]
d["versiones"].append({"version": ultima["version"] + 1, "fecha": ahora, "elo": round(ultima["elo"] + e, 1),
                       "delta": round(e, 1), "error": round(err, 1),
                       "nota": f"ronda {ronda}: descartada a nodos fijos, aprobada con reloj 8s+0.08 ({n} partidas)"})
json.dump(d, open(ruta, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
print(f"ADOPTADA: v{ultima['version'] + 1} {e:+.1f} ± {err:.1f}")
print("adoptar")
