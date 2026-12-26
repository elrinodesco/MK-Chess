#!/usr/bin/env python3
"""Cierra una ronda de entrenamiento: junta los resultados, decide si la version nueva
se aprueba y actualiza data/elo.json (y weights.txt si se aprueba).

Para que el ELO publicado sea honesto, el match se divide en dos mitades independientes:
  - mitad "decision": decide si el candidato es mejor (95% de confianza)
  - mitad "medicion": mide cuanto mejor es; ese es el numero que se suma al ELO.
Asi la medicion no queda inflada por haber elegido justo la version que tuvo suerte.

uso: ronda.py <dir_selfplay> <dir_decision> <dir_medicion> <candidato.txt|candidato.nnue>
"""
import glob, json, math, os, re, shutil, sys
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

def elo(s):
    s = min(max(s, 1e-6), 1 - 1e-6)
    return -400 * math.log10(1 / s - 1)

def estadistica(r):
    n = r.get("partidas", 0)
    if n == 0:
        return 0.0, 999.0, 0
    w, d, l = r.get("ganadas", 0), r.get("tablas", 0), r.get("perdidas", 0)
    s = (w + 0.5 * d) / n
    var = (w * (1 - s) ** 2 + d * (0.5 - s) ** 2 + l * s ** 2) / n
    se = math.sqrt(var / n)
    e = elo(s)
    err = (elo(min(s + 1.96 * se, 0.999)) - elo(max(s - 1.96 * se, 0.001))) / 2
    return e, err, n

def main():
    dir_sp, dir_dec, dir_med, candidato = sys.argv[1:5]
    ahora = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    sp = sumar(dir_sp, "SELFPLAY")
    vol = sumar(dir_sp, "VOLUNTARIOS")  # partidas de voluntarios que pasaron la verificacion
    hum = sumar(dir_sp, "HUMANAS")      # partidas de personas contra el motor (posiciones re-evaluadas)
    e_dec, err_dec, n_dec = estadistica(sumar(dir_dec, "RESULTADO"))
    e_med, err_med, n_med = estadistica(sumar(dir_med, "RESULTADO"))
    aceptada = n_dec > 0 and n_med > 0 and e_dec - err_dec > 0
    # el match de la ronda es a nodos fijos (rápido pero poco profundo). Dos redes descartadas así (24 y 25-dic)
    # le ganaban a la actual jugando con reloj (+31,6 y +9,9). Si no gana acá pero tampoco pierde por mucho,
    # se vuelve a medir con reloj en el banco de pruebas (rama prueba/ronda-N), que la adopta si gana.
    revisar = (not aceptada and n_dec > 0 and n_med > 0
               and (e_dec + e_med) / 2 > -float(os.environ.get("UMBRAL_REVISAR", "20")))

    ruta = "data/elo.json"
    d = json.load(open(ruta, encoding="utf-8"))
    d["partidas_selfplay_total"] = d.get("partidas_selfplay_total", 0) + sp.get("partidas", 0) + vol.get("partidas", 0)
    d["partidas_voluntarios_total"] = d.get("partidas_voluntarios_total", 0) + vol.get("partidas", 0)
    d["partidas_humanas_total"] = d.get("partidas_humanas_total", 0) + hum.get("partidas", 0)
    d["posiciones_total"] = d.get("posiciones_total", 0) + sp.get("posiciones", 0) + vol.get("posiciones", 0)
    d["ultima_actualizacion"] = ahora
    ultima = d["versiones"][-1]
    d.setdefault("rondas", []).append({
        "fecha": ahora,
        "partidas_selfplay": sp.get("partidas", 0) + vol.get("partidas", 0),
        "partidas_voluntarios": vol.get("partidas", 0),
        "partidas_humanas": hum.get("partidas", 0),
        "partidas": n_dec + n_med,
        "elo": round(e_med, 1),
        "error": round(err_med, 1),
        "elo_decision": round(e_dec, 1),
        "aceptada": aceptada,
        "revisar_con_reloj": revisar,
    })
    d["rondas"] = d["rondas"][-500:]
    if aceptada:
        nueva = ultima["version"] + 1
        d["versiones"].append({"version": nueva, "fecha": ahora, "elo": round(ultima["elo"] + e_med, 1),
                               "delta": round(e_med, 1), "error": round(err_med, 1)})
        if candidato.endswith(".nnue"):
            shutil.copy(candidato, "red.nnue")  # red neuronal nueva
        else:
            shutil.copy(candidato, "weights.txt")
            os.makedirs("data/versiones", exist_ok=True)
            shutil.copy(candidato, f"data/versiones/v{nueva}.txt")
    json.dump(d, open(ruta, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print(f"selfplay: {sp}  voluntarios: {vol}  humanas: {hum}")
    print(f"decision: {e_dec:+.1f} ± {err_dec:.1f} ({n_dec} partidas)")
    print(f"medicion: {e_med:+.1f} ± {err_med:.1f} ({n_med} partidas)")
    print("APROBADA" if aceptada else "DESCARTADA, se vuelve a medir con reloj" if revisar else "DESCARTADA")
    with open(os.environ.get("GITHUB_OUTPUT", os.devnull), "a") as f:
        f.write(f"aceptada={'si' if aceptada else 'no'}\n")
        f.write(f"revisar={'si' if revisar else 'no'}\n")

if __name__ == "__main__":
    main()
