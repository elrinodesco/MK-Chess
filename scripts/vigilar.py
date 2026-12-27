"""Revisa que el entrenamiento siga andando y mejorando; si no, abre un aviso (issue) en GitHub.

Cada aviso se abre una sola vez y se cierra solo cuando el problema se resuelve:
  - "Entrenamiento frenado": no arrancó ninguna ronda en HORAS_SIN_RONDA horas, o las últimas 3 fallaron.
  - "El motor no mejora": RONDAS_SIN_MEJORA rondas seguidas descartadas.
  - "La página no anda": no abre, le falta algún archivo o quedó HORAS_PAGINA_VIEJA horas atrás de main.
  - "El receptor no responde": no contesta el servidor de los voluntarios (Cloudflare).
Necesita las variables REPO y GH_TOKEN (usa el comando gh).
"""
import json, os, subprocess, time, urllib.request
from datetime import datetime, timezone

REPO = os.environ["REPO"]
HORAS = float(os.environ.get("HORAS_SIN_RONDA", 4))
RONDAS = int(os.environ.get("RONDAS_SIN_MEJORA", 36))
HORAS_PAGINA = float(os.environ.get("HORAS_PAGINA_VIEJA", 4))
DUENO = REPO.split("/")[0]
PAGINA = f"https://{DUENO.lower()}.github.io/{REPO.split('/')[1]}/"
ACCIONES = f"https://github.com/{REPO}/actions/workflows/entrenar.yml"

T_FRENADO = "Aviso: el entrenamiento 24/7 está frenado"
T_SIN_MEJORA = "Aviso: el motor no mejora hace muchas rondas"
T_PAGINA = "Aviso: la página no anda bien"
T_RECEPTOR = "Aviso: el receptor de voluntarios no responde"
# lo mínimo para jugar: si falta uno, la página abre pero el motor no anda
ARCHIVOS = ["", "revisar.html", "ayudar.html", "app.js", "worker.js", "mkchess.wasm", "red.nnue", "elo.json"]


def gh(*args, entrada=None):
    r = subprocess.run(["gh", "api", *args], input=entrada, capture_output=True, text=True, check=True)
    return json.loads(r.stdout) if r.stdout.strip() else None


def fecha(s):
    return datetime.fromisoformat(s.replace("Z", "+00:00"))


def avisos_abiertos():
    # de a 100 por página: los avisos de Lichess se acumulan y taparían a los de acá
    abiertos, pagina = {}, 1
    while True:
        tanda = gh(f"repos/{REPO}/issues?state=open&per_page=100&page={pagina}")
        for i in tanda:
            if "pull_request" not in i:
                abiertos[i["title"]] = i["number"]
        if len(tanda) < 100:
            return abiertos
        pagina += 1


def bajar(url):
    """Baja una dirección; prueba 3 veces para no avisar por un corte de un momento."""
    for intento in range(3):
        try:
            pedido = urllib.request.Request(url, headers={"User-Agent": "vigilar", "Cache-Control": "no-cache"})
            with urllib.request.urlopen(pedido, timeout=30) as r:
                return r.read()
        except OSError as e:
            error = e
            if intento < 2:
                time.sleep(10)
    raise error


def revisar_pagina(elo_main):
    """Devuelve qué anda mal en la página publicada, o None."""
    for a in ARCHIVOS:
        try:
            datos = bajar(PAGINA + a)
        except OSError as e:
            return f"No se pudo abrir {PAGINA + a} ({e})."
        if not datos:
            return f"{PAGINA + a} está vacío."
    publicada = json.loads(datos)["ultima_actualizacion"]   # elo.json es el último de la lista
    atraso = (fecha(elo_main["ultima_actualizacion"]) - fecha(publicada)).total_seconds() / 3600
    print(f"página: abre bien, datos del {publicada} ({atraso:.1f} h atrás de main)")
    if atraso > HORAS_PAGINA:
        return f"La página publicada quedó {atraso:.1f} horas atrás de la última versión: está fallando la publicación."
    return None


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
    elo = d = json.load(open("data/elo.json"))
    v = d["versiones"][-1]
    seguidas = 0
    for r in reversed(d.get("rondas", [])):
        # una red descartada a nodos fijos puede entrar después, medida con reloj (adoptar_ronda.py): queda
        # como versión nueva pero su ronda sigue sin "aceptada", así que también se corta por fecha
        if r.get("aceptada") or fecha(r["fecha"]) <= fecha(v["fecha"]):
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

    # 3) ¿Anda la página?
    problema = revisar_pagina(elo)
    if problema:
        abrir(T_PAGINA, f"{problema}\n\nPublicaciones: https://github.com/{REPO}/actions/workflows/pagina.yml\n\n"
                        f"Este aviso se cierra solo cuando la página vuelva a andar.", abiertos)
    else:
        cerrar(T_PAGINA, "La página volvió a andar y está al día. Cierro el aviso.", abiertos)

    # 4) ¿Contesta el receptor de voluntarios?
    receptor = json.load(open("site/voluntarios.json")).get("servidor")
    if receptor:
        try:
            print("receptor:", bajar(receptor + "/estado")[:300].decode("utf-8", "replace"))
            cerrar(T_RECEPTOR, "El receptor volvió a responder. Cierro el aviso.", abiertos)
        except OSError as e:
            abrir(T_RECEPTOR, f"{receptor}/estado no respondió después de 3 intentos ({e}). Mientras tanto no llegan "
                              f"las partidas de los voluntarios ni la copia en la nube de las partidas guardadas.\n\n"
                              f"Este aviso se cierra solo cuando vuelva a responder.", abiertos)


if __name__ == "__main__":
    main()
