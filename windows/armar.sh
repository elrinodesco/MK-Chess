#!/usr/bin/env bash
# Arma windows/MK-Chess.exe con la misma página que se publica (ver .github/workflows/pagina.yml).
# Necesita: make wasm (ya hecho), Go y go-winres (github.com/tc-hib/go-winres).
set -euo pipefail
cd "$(dirname "$0")/.."
version=$(git rev-parse --short=10 HEAD)
S=windows/sitio
rm -rf $S && cp -r site $S
cp weights.txt red.nnue data/elo.json data/elo_externo.json data/niveles.json $S/
sed -i "s/__VERSION__/$version/g" $S/*.html
# los links para compartir partidas tienen que servir en otro aparato: van a la página pública
python3 - $S <<'P'
import pathlib, sys
for archivo, p in (("app.js", "p"), ("revisar.html", "P")):
    f = pathlib.Path(sys.argv[1], archivo); t = f.read_text()
    viejo = f"const url = Partidas.linkCompartir({p});\n  try {{"
    if t.count(viejo) != 1: sys.exit(f"{archivo}: cambió la función de compartir")
    f.write_text(t.replace(viejo, viejo.replace(";", '.replace(location.origin, "https://elrinodesco.github.io/MK-Chess");', 1)))
P
python3 scripts/preparar_offline.py $S "$version"
cd windows
mkdir -p winres
cp ../site/iconos/icono-512.png winres/icon.png
go-winres simply --icon winres/icon.png --manifest gui --product-name "MK Chess" --file-description "MK Chess" --product-version 1.0.0.0 --file-version 1.0.0.0
GOOS=windows GOARCH=amd64 CGO_ENABLED=0 go build -trimpath -ldflags "-s -w -H windowsgui" -o MK-Chess.exe .
ls -l MK-Chess.exe; sha256sum MK-Chess.exe
