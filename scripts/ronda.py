#!/usr/bin/env python3
"""Cierra una ronda de partidas contra sí mismo: suma lo jugado a data/elo.json y recuerda en data/voluntarios.json
hasta qué lote de voluntarios y qué partida de personas ya se usó.

uso: ronda.py <dir_selfplay> <dir_voluntarios>
"""
import glob, json, os, re, sys
from datetime import datetime, timezone

def sumar(directorio, etiqueta):
    tot = {}
    for f in glob.glob(os.path.join(directorio, "**", "*.log"), recursive=True):
        for linea in open(f, encoding="utf-8", errors="ignore"):
            if linea.startswith(etiqueta):
                for k, v in re.findall(r"(\w+)=([-\d.]+)", linea):
                    if k in ("partidas", "ganadas", "tablas", "perdidas", "posiciones"):
                        tot[k] = tot.get(k, 0) + int(float(v))
    return tot

def main():
    dir_sp, dir_vol = sys.argv[1:3]
    ahora = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    sp = sumar(dir_sp, "SELFPLAY")
    vol = sumar(dir_vol, "VOLUNTARIOS")  # partidas de voluntarios que pasaron la verificacion
    hum = sumar(dir_vol, "HUMANAS")      # partidas de personas contra el motor (posiciones re-evaluadas)

    ruta = "data/elo.json"
    d = json.load(open(ruta, encoding="utf-8"))
    d["partidas_selfplay_total"] = d.get("partidas_selfplay_total", 0) + sp.get("partidas", 0) + vol.get("partidas", 0)
    d["partidas_voluntarios_total"] = d.get("partidas_voluntarios_total", 0) + vol.get("partidas", 0)
    d["partidas_humanas_total"] = d.get("partidas_humanas_total", 0) + hum.get("partidas", 0)
    d["posiciones_total"] = d.get("posiciones_total", 0) + sp.get("posiciones", 0) + vol.get("posiciones", 0)
    d["ultima_actualizacion"] = ahora
    d.setdefault("rondas", []).append({
        "fecha": ahora,
        "partidas_selfplay": sp.get("partidas", 0) + vol.get("partidas", 0),
        "partidas_voluntarios": vol.get("partidas", 0),
        "partidas_humanas": hum.get("partidas", 0),
        "posiciones": sp.get("posiciones", 0) + vol.get("posiciones", 0),
    })
    d["rondas"] = d["rondas"][-500:]
    json.dump(d, open(ruta, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print(f"selfplay: {sp}  voluntarios: {vol}  humanas: {hum}")

    v = {}
    try: v = json.load(open("data/voluntarios.json"))
    except (OSError, ValueError): pass
    for clave, f in (("ultimo_lote", "ultimo.txt"), ("ultima_humana", "ultima_humana.txt")):
        f = os.path.join(dir_vol, f)
        if os.path.exists(f) and open(f).read().strip():
            v[clave] = int(open(f).read().strip())
    json.dump(v, open("data/voluntarios.json", "w"))

if __name__ == "__main__":
    main()
