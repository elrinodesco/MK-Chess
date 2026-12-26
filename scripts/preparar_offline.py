#!/usr/bin/env python3
"""Arma la lista de archivos que se guardan para jugar sin conexión (site/sw.js).

Uso: preparar_offline.py <carpeta del sitio> <version>
Corre al publicar, después de copiar la red y los datos y de poner la versión en los .html:
cada archivo se anota con su huella (sha256) y tiene que ser exactamente el que se publica.
"""
import hashlib
import json
import pathlib
import sys

sitio, version = pathlib.Path(sys.argv[1]), sys.argv[2]
SIRVEN = {".html", ".js", ".css", ".json", ".wasm", ".svg", ".png", ".nnue", ".webmanifest"}
TEXTOS = {"weights.txt", "aperturas_libro.txt"}  # los demás .txt son licencias
NO = {"sw.js", "bots/frozenight/manifest.json", "bots/frozenight/engine-manifest.json"}

archivos, ejercicios, peso = {}, {}, 0
for f in sorted(sitio.rglob("*")):
    ruta = f.relative_to(sitio).as_posix()
    if not f.is_file() or ruta in NO or not (f.suffix in SIRVEN or ruta in TEXTOS):
        continue
    huella = hashlib.sha256(f.read_bytes()).hexdigest()
    if ruta.startswith("ejercicios/") and ruta not in ("ejercicios/indice.json", "ejercicios/mix.json"):
        ejercicios[ruta] = huella
    else:
        archivos[ruta] = huella
        peso += f.stat().st_size

for hace_falta in ("index.html", "worker.js", "mkchess.wasm", "red.nnue", "weights.txt"):
    if hace_falta not in archivos:
        sys.exit(f"falta {hace_falta} en {sitio}: sin eso no se puede jugar sin conexión")

sw = sitio / "sw.js"
txt = sw.read_text()
for marca, valor in (('"__VERSION__"', json.dumps(version)),
                     ("{}; /*ARCHIVOS*/", json.dumps(archivos) + ";"),
                     ("{}; /*EJERCICIOS*/", json.dumps(ejercicios) + ";")):
    if txt.count(marca) != 1:
        sys.exit(f"sw.js: no está la marca {marca}")
    txt = txt.replace(marca, valor)
sw.write_text(txt)
print(f"sin conexión: {len(archivos)} archivos ({peso / 1e6:.1f} MB) y {len(ejercicios)} temas de ejercicios")
