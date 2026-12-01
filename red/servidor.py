#!/usr/bin/env python3
"""Servidor central de MK Chess (para Oracle Cloud o cualquier servidor).

Recibe las partidas que juegan los voluntarios y se las entrega al entrenamiento
de GitHub Actions en cada ronda. Solo usa la biblioteca estandar de Python.

  POST /datos            sube posiciones (texto comprimido con gzip). Cabeceras:
                         X-Voluntario: nombre   X-Partidas: cantidad de partidas
  GET  /lote?clave=...   entrega todo lo pendiente (gzip) y lo marca como usado
  GET  /estado           estadisticas publicas (JSON)

Variables de entorno: PUERTO (8080), CARPETA (./recibidos), CLAVE_LOTE (obligatoria)
"""
import gzip, io, json, os, re, threading, time, uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

PUERTO = int(os.environ.get("PUERTO", "8080"))
CARPETA = os.environ.get("CARPETA", "recibidos")
CLAVE = os.environ.get("CLAVE_LOTE", "")
MAX_SUBIDA = 64 * 1024 * 1024          # 64 MB comprimidos por envio
MAX_PENDIENTE = 4 * 1024 ** 3          # no acumular mas de 4 GB sin procesar
LINEA = re.compile(r"^[pnbrqkPNBRQK1-8/]+ [wb] [KQkq-]+ [a-h1-8-]+ \d+ \d+;-?\d{1,5};(1\.0|0\.5|0\.0)$")

os.makedirs(os.path.join(CARPETA, "pendiente"), exist_ok=True)
candado = threading.Lock()
RUTA_STATS = os.path.join(CARPETA, "estadisticas.json")
try:
    stats = json.load(open(RUTA_STATS))
except Exception:
    stats = {"partidas": 0, "posiciones": 0, "envios": 0, "voluntarios": {}, "lotes_entregados": 0}

def guardar_stats():
    tmp = RUTA_STATS + ".tmp"
    json.dump(stats, open(tmp, "w"), indent=1)
    os.replace(tmp, RUTA_STATS)

def tam_pendiente():
    d = os.path.join(CARPETA, "pendiente")
    return sum(os.path.getsize(os.path.join(d, f)) for f in os.listdir(d))

class Manejador(BaseHTTPRequestHandler):
    def responder(self, codigo, cuerpo, tipo="application/json", extra=None):
        if isinstance(cuerpo, str):
            cuerpo = cuerpo.encode()
        self.send_response(codigo)
        self.send_header("Content-Type", tipo)
        self.send_header("Content-Length", str(len(cuerpo)))
        self.send_header("Access-Control-Allow-Origin", "*")
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(cuerpo)

    def do_GET(self):
        url = urlparse(self.path)
        if url.path == "/estado":
            with candado:
                publico = {k: stats[k] for k in ("partidas", "posiciones", "envios")}
                publico["voluntarios"] = sorted(
                    ({"nombre": n, "partidas": v["partidas"]} for n, v in stats["voluntarios"].items()),
                    key=lambda x: -x["partidas"])[:100]
            return self.responder(200, json.dumps(publico, ensure_ascii=False))
        if url.path == "/lote":
            clave = parse_qs(url.query).get("clave", [""])[0]
            if not CLAVE or clave != CLAVE:
                return self.responder(403, '{"error":"clave incorrecta"}')
            with candado:
                d = os.path.join(CARPETA, "pendiente")
                archivos = sorted(os.listdir(d))
                partidas = 0
                salida = io.BytesIO()
                with gzip.GzipFile(fileobj=salida, mode="wb") as gz:
                    for f in archivos:
                        ruta = os.path.join(d, f)
                        m = re.search(r"_p(\d+)\.txt$", f)
                        partidas += int(m.group(1)) if m else 0
                        with open(ruta, "rb") as fh:
                            gz.write(fh.read())
                        os.remove(ruta)
                    gz.write(f"#PARTIDAS {partidas}\n".encode())
                stats["lotes_entregados"] += 1
                guardar_stats()
            return self.responder(200, salida.getvalue(), "application/gzip", {"X-Partidas": str(partidas)})
        self.responder(404, '{"error":"no existe"}')

    def do_POST(self):
        if urlparse(self.path).path != "/datos":
            return self.responder(404, '{"error":"no existe"}')
        largo = int(self.headers.get("Content-Length", "0"))
        if largo <= 0 or largo > MAX_SUBIDA:
            return self.responder(413, '{"error":"envio demasiado grande"}')
        if tam_pendiente() > MAX_PENDIENTE:
            return self.responder(503, '{"error":"servidor lleno, proba mas tarde"}')
        nombre = re.sub(r"[^\w .-]", "", self.headers.get("X-Voluntario", "anonimo"))[:40] or "anonimo"
        try:
            partidas = max(0, min(int(self.headers.get("X-Partidas", "0")), 10_000_000))
            texto = gzip.decompress(self.rfile.read(largo)).decode("ascii", "ignore")
        except Exception:
            return self.responder(400, '{"error":"datos ilegibles"}')
        # solo se guardan lineas con el formato exacto: el resto se descarta
        buenas = [l for l in texto.splitlines() if LINEA.match(l)]
        if not buenas:
            return self.responder(400, '{"error":"no hay posiciones validas"}')
        partidas = min(partidas, len(buenas))  # cada partida aporta al menos una posicion
        nombre_archivo = f"{int(time.time())}_{uuid.uuid4().hex[:8]}_p{partidas}.txt"
        with open(os.path.join(CARPETA, "pendiente", nombre_archivo), "w") as f:
            f.write("\n".join(buenas) + "\n")
        with candado:
            stats["partidas"] += partidas
            stats["posiciones"] += len(buenas)
            stats["envios"] += 1
            v = stats["voluntarios"].setdefault(nombre, {"partidas": 0, "posiciones": 0})
            v["partidas"] += partidas
            v["posiciones"] += len(buenas)
            guardar_stats()
        self.responder(200, json.dumps({"aceptadas": len(buenas), "descartadas": len(texto.splitlines()) - len(buenas)}))

    def log_message(self, fmt, *args):
        print(time.strftime("%Y-%m-%d %H:%M:%S"), self.address_string(), fmt % args, flush=True)

if __name__ == "__main__":
    if not CLAVE:
        print("Falta la variable CLAVE_LOTE"); raise SystemExit(1)
    print(f"Servidor MK Chess escuchando en el puerto {PUERTO}", flush=True)
    ThreadingHTTPServer(("0.0.0.0", PUERTO), Manejador).serve_forever()
