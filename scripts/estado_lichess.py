#!/usr/bin/env python3
"""Control del bot de Lichess mientras juega: ¿tiene rivales?

uso: estado_lichess.py <token> <bot.log> [minutos]

Mira los últimos [minutos] (30 por defecto): partidas jugadas (rival, rating del rival, resultado y
puntos que sumó o restó), desafíos enviados, rechazados por el rival y recibidos aceptados según el registro de lichess-bot, y
cuántos bots de su nivel había para elegir. Escribe el informe en la salida. Si en ese tiempo no jugó
ninguna partida, la primera línea empieza con "ALERTA"
(o con "LIMITE" si fue porque Lichess frenó los desafíos por el límite diario de partidas contra bots).
"""
import datetime, json, re, sys, urllib.request

token, log = sys.argv[1], sys.argv[2]
minutos = int(sys.argv[3]) if len(sys.argv) > 3 else 30
ahora = datetime.datetime.now(datetime.timezone.utc)
desde = ahora - datetime.timedelta(minutes=minutos)


def api(url, ndjson=False):
    h = {"Authorization": "Bearer " + token}
    if ndjson:
        h["Accept"] = "application/x-ndjson"
    with urllib.request.urlopen(urllib.request.Request(url, headers=h), timeout=60) as r:
        datos = r.read().decode()
    return [json.loads(x) for x in datos.splitlines() if x.strip()] if ndjson else json.loads(datos)


cuenta = api("https://lichess.org/api/account")
yo = cuenta["username"]
blitz = cuenta.get("perfs", {}).get("blitz", {})
# partidas que tuvieron jugadas en la ventana: se piden las empezadas hasta 1 hora antes (una partida larga
# empieza antes y termina adentro) y las que se están jugando ahora; se filtran por la última jugada
antes = int((desde - datetime.timedelta(minutes=60)).timestamp() * 1000)
partidas = api(f"https://lichess.org/api/games/user/{yo}?since={antes}&moves=false&ongoing=true", True)
partidas = [g for g in partidas if g.get("lastMoveAt", g.get("createdAt", 0)) >= desde.timestamp() * 1000]

lineas, puntos = [], 0
for g in partidas:
    blancas = g["players"]["white"].get("user", {}).get("name", "").lower() == yo.lower()
    mio = g["players"]["white" if blancas else "black"]
    suyo = g["players"]["black" if blancas else "white"]
    rival = suyo.get("user", {}).get("name", "?")
    gan = g.get("winner")
    res = "tablas" if gan is None and g.get("status") in ("draw", "stalemate") else \
        "en juego" if g.get("status") in ("started", "created") else \
        ("ganó" if gan == ("white" if blancas else "black") else "perdió")
    dif = mio.get("ratingDiff")
    if dif is not None:
        puntos += dif
    lineas.append(f"- {res} contra {rival} ({suyo.get('rating', '?')}), "
                  f"{'con' if g.get('rated') else 'SIN'} puntos, {g.get('speed', '?')}"
                  + (f", {dif:+d}" if dif is not None else "") + f": https://lichess.org/{g['id']}")

# registro de lichess-bot: "2026-12-16 21:05:03,123 nombre (archivo.py:12) INFO mensaje"
cuenta_log = {"desafios": 0, "rechazaron": 0, "aceptados": 0, "sin_rival": 0, "limite": 0}
elegibles = []
try:
    for l in open(log, encoding="utf-8", errors="replace"):
        m = re.match(r"(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d)", l)
        if not m:
            continue
        t = datetime.datetime.strptime(m.group(1), "%Y-%m-%d %H:%M:%S").replace(tzinfo=datetime.timezone.utc)
        if t < desde:
            continue
        if "Will challenge" in l: cuenta_log["desafios"] += 1
        elif " declined " in l: cuenta_log["rechazaron"] += 1
        elif " INFO Accept " in l: cuenta_log["aceptados"] += 1
        elif "No challenge will be created" in l: cuenta_log["sin_rival"] += 1
        if "'bot_is_rate_limited': True" in l: cuenta_log["limite"] += 1
        if (e := re.search(r"Choosing from (\d+) suitable opponents", l)):
            elegibles.append(int(e.group(1)))
except FileNotFoundError:
    pass

jugadas = [x for x in lineas if not x.startswith("- en juego")]
hora = ahora.strftime("%Y-%m-%d %H:%M UTC")
if not partidas and cuenta_log["limite"]:
    print(f"LIMITE: ninguna partida en los últimos {minutos} minutos ({hora}) porque Lichess dice que el bot llegó "
          f"a su límite diario de partidas contra bots ({cuenta_log['limite']} desafíos frenados). Contra humanos sigue.")
elif not partidas:
    print(f"ALERTA: ninguna partida en los últimos {minutos} minutos ({hora}).")
else:
    print(f"OK: {len(partidas)} partidas en los últimos {minutos} minutos ({hora}), rating {puntos:+d}.")
print(f"\nRating blitz: {blitz.get('rating', '?')}{'?' if blitz.get('prov') else ''}")
print(f"Desafíos enviados: {cuenta_log['desafios']}, rechazados por el rival: {cuenta_log['rechazaron']}, "
      f"sin rival para desafiar: {cuenta_log['sin_rival']} veces")
print(f"Desafíos recibidos y aceptados: {cuenta_log['aceptados']}")
if elegibles:
    print(f"Bots de su nivel conectados para elegir: entre {min(elegibles)} y {max(elegibles)}")
print()
for x in lineas:
    print(x)
