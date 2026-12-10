"""Revisa que el entrenamiento siga andando y mejorando; si no, abre un aviso (issue) en GitHub.

Dos avisos posibles, cada uno se abre una sola vez y se cierra solo cuando el problema se resuelve:
  - "Entrenamiento frenado": no arrancó ninguna ronda en HORAS_SIN_RONDA horas, o las últimas 3 fallaron.
  - "El motor no mejora": RONDAS_SIN_MEJORA rondas seguidas descartadas.
Necesita las variables REPO y GH_TOKEN (usa el comando gh).
"""
import json, os, subprocess
from datetime import datetime, timezone

REPO = os.environ["REPO"]
HORAS = float(os.environ.get("HORAS_SIN_RONDA", 4))
RONDAS = int(os.environ.get("RONDAS_SIN_MEJORA", 36))
DUENO = REPO.split("/")[0]
PAGINA = f"https://{DUENO.lower()}.github.io/{REPO.split('/')[1]}/"
ACCIONES = f"https://github.com/{REPO}/actions/workflows/entrenar.yml"

T_FRENADO = "Aviso: el entrenamiento 24/7 está frenado"
T_SIN_MEJORA = "Aviso: el motor no mejora hace muchas rondas"


def gh(*args, entrada=None):
    r = subprocess.run(["gh", "api", *args], input=entrada, capture_output=True, text=True, check=True)
    return json.loads(r.stdout) if r.stdout.strip() else None


def fecha(s):
    return datetime.fromisoformat(s.replace("Z", "+00:00"))


def avisos_abiertos():
    abiertos = {}
    for i in gh(f"repos/{REPO}/issues?state=open&per_page=100"):
        if "pull_request" not in i:
            abiertos[i["title"]] = i["number"]
    return abiertos


def abrir(titulo, cuerpo, abiertos):
    if titulo in abiertos:
        # ya está abierto: se actualiza el texto sin mandar otra notificación
        gh("-X", "PATCH", f"repos/{REPO}/issues/{abiertos[titulo]}", "--input", "-",
           entrada=json.dumps({"body": cuerpo}))
        print("sigue abierto:", titulo)
    else:
        gh("-X", "POST", f"repos/{REPO}/issues", "--input", "-",
           entrada=json.dumps({"title": titulo, "body": cuerpo + f"\n\n@{DUENO}"}))
        print("abierto:", titulo)


def cerrar(titulo, comentario, abiertos):
    if titulo not in abiertos:
        return
    n = abiertos[titulo]
    gh("-X", "POST", f"repos/{REPO}/issues/{n}/comments", "--input", "-", entrada=json.dumps({"body": comentario}))
    gh("-X", "PATCH", f"repos/{REPO}/issues/{n}", "--input", "-", entrada=json.dumps({"state": "closed"}))
    print("cerrado:", titulo)


def main():
    ahora = datetime.now(timezone.utc)
    abiertos = avisos_abiertos()

    # 1) ¿Sigue habiendo rondas?
    corridas = gh(f"repos/{REPO}/actions/workflows/entrenar.yml/runs?per_page=10")["workflow_runs"]
    problema = None
    if not corridas:
        problema = "No hay ninguna ronda de entrenamiento registrada."
    else:
        horas = (ahora - fecha(corridas[0]["created_at"])).total_seconds() / 3600
        terminadas = [c for c in corridas if c["status"] == "completed" and c["conclusion"] != "cancelled"][:3]
        if horas > HORAS:
            problema = f"La última ronda arrancó hace {horas:.1f} horas (lo normal es una cada 80 minutos)."
        elif len(terminadas) == 3 and all(c["conclusion"] == "failure" for c in terminadas):
            problema = "Las últimas 3 rondas terminaron con error: " + ", ".join(c["html_url"] for c in terminadas)
    if problema:
        abrir(T_FRENADO, f"{problema}\n\nRondas: {ACCIONES}\n\nEste aviso se cierra solo cuando el entrenamiento vuelve a andar.", abiertos)
    else:
        cerrar(T_FRENADO, "El entrenamiento volvió a andar: hay rondas nuevas sin errores. Cierro el aviso.", abiertos)

    # 2) ¿Sigue mejorando?
    d = json.load(open("data/elo.json"))
    v = d["versiones"][-1]
    seguidas = 0
    for r in reversed(d.get("rondas", [])):
        if r.get("aceptada"):
            break
        seguidas += 1
    if seguidas >= RONDAS:
        dias = (ahora - fecha(v["fecha"])).total_seconds() / 86400
        ultimas = d["rondas"][-10:]
        prom = sum(r["elo"] for r in ultimas) / len(ultimas)
        cuerpo = (f"Van **{seguidas} rondas seguidas descartadas**: ninguna versión nueva le ganó a la actual "
                  f"(v{v['version']}, aprobada hace {dias:.1f} días).\n\n"
                  f"Promedio de las últimas 10 rondas: {prom:+.1f} ELO contra la versión actual.\n\n"
                  f"El entrenamiento sigue andando, pero no está logrando mejorar: hace falta cambiar algo "
                  f"(más datos, otra red, otra búsqueda). Detalle: {PAGINA}\n\n"
                  f"Este aviso se cierra solo cuando se apruebe una versión nueva.")
        abrir(T_SIN_MEJORA, cuerpo, abiertos)
    else:
        cerrar(T_SIN_MEJORA, f"Se aprobó una versión nueva (v{v['version']}, {v['elo']:.0f} de ELO interno). Cierro el aviso.", abiertos)


if __name__ == "__main__":
    main()
