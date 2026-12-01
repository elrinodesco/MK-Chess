#!/usr/bin/env python3
"""Programa para voluntarios de MK Chess.

Tu computadora juega partidas del motor contra si mismo y las manda al servidor;
en la siguiente ronda de entrenamiento el motor aprende de ellas.

Uso:
    python3 voluntario.py --servidor http://IP:8080 --nombre TuNombre [--nucleos 4]

Solo necesita Python 3. El motor se descarga ya compilado (Windows, Linux, Mac)
o, si no hay version para tu sistema, se compila solo si tenes g++ o clang++.
Para frenarlo: Ctrl+C.
"""
import argparse, glob, gzip, io, json, os, platform, re, shutil, subprocess, sys, tarfile, time, urllib.request

REPO = "elrinodesco/MK-Chess"
RAW = f"https://raw.githubusercontent.com/{REPO}/main"
RELEASE = f"https://github.com/{REPO}/releases/download/motor-ultimo"
CARPETA = os.path.join(os.path.expanduser("~"), ".mkchess-voluntario")
NODOS = 5000
MINUTOS_POR_TANDA = 10

def descargar(url, destino=None):
    req = urllib.request.Request(url, headers={"User-Agent": "mkchess-voluntario"})
    with urllib.request.urlopen(req, timeout=120) as r:
        datos = r.read()
    if destino:
        with open(destino, "wb") as f:
            f.write(datos)
    return datos

def nombre_binario():
    sistema, maquina = platform.system(), platform.machine().lower()
    if sistema == "Windows":
        return "mkchess-windows.exe"
    if sistema == "Linux" and maquina in ("x86_64", "amd64"):
        return "mkchess-linux"
    if sistema == "Darwin":
        return "mkchess-mac"
    return None

def compilar_desde_fuente(destino):
    cxx = shutil.which("g++") or shutil.which("clang++")
    if not cxx:
        sys.exit("No hay motor compilado para tu sistema y no encontre g++ ni clang++ para compilarlo.")
    print("Compilando el motor desde el codigo fuente...")
    datos = descargar(f"https://codeload.github.com/{REPO}/tar.gz/refs/heads/main")
    fuente = os.path.join(CARPETA, "fuente")
    shutil.rmtree(fuente, ignore_errors=True)
    with tarfile.open(fileobj=io.BytesIO(datos)) as t:
        t.extractall(fuente, filter="data") if hasattr(tarfile, "data_filter") else t.extractall(fuente)
    src = glob.glob(os.path.join(fuente, "*", "src"))[0]
    archivos = [os.path.join(src, f) for f in ("bitboard.cpp", "position.cpp", "eval.cpp", "search.cpp", "learn.cpp", "main.cpp")]
    subprocess.check_call([cxx, "-O3", "-march=native", "-std=c++17", "-DNDEBUG", "-o", destino, *archivos, "-pthread"])

def preparar_motor(forzar=False):
    os.makedirs(CARPETA, exist_ok=True)
    destino = os.path.join(CARPETA, "mkchess.exe" if platform.system() == "Windows" else "mkchess")
    nombre = nombre_binario()
    # se vuelve a descargar una vez por dia por si el motor cambio
    if os.path.exists(destino) and not forzar and (not nombre or time.time() - os.path.getmtime(destino) < 86400):
        return destino
    try:
        if not nombre:
            raise RuntimeError("sin binario")
        print(f"Descargando el motor ({nombre})...")
        descargar(f"{RELEASE}/{nombre}", destino)
        os.chmod(destino, 0o755)
        subprocess.run([destino, "pesos", os.path.join(CARPETA, "prueba.txt")], check=True, timeout=30)
    except Exception:
        compilar_desde_fuente(destino)
    return destino

def tanda(motor, nucleos, semilla_base):
    pesos = os.path.join(CARPETA, "weights.txt")
    descargar(f"{RAW}/weights.txt?t={int(time.time())}", pesos)  # siempre la version mas nueva
    procesos = []
    for i in range(nucleos):
        datos = os.path.join(CARPETA, f"datos_{i}.txt")
        if os.path.exists(datos):
            os.remove(datos)
        semilla = str(semilla_base + i)
        procesos.append((datos, subprocess.Popen(
            [motor, "selfplay", datos, "100000000", str(NODOS), semilla, pesos, str(MINUTOS_POR_TANDA * 60)],
            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True)))
    partidas, lineas = 0, []
    for datos, p in procesos:
        salida, _ = p.communicate()
        m = re.search(r"partidas=(\d+)", salida or "")
        partidas += int(m.group(1)) if m else 0
        if os.path.exists(datos):
            lineas.append(open(datos).read())
    return partidas, "".join(lineas)

def enviar(servidor, nombre, partidas, texto):
    cuerpo = gzip.compress(texto.encode())
    req = urllib.request.Request(servidor.rstrip("/") + "/datos", data=cuerpo, method="POST", headers={
        "Content-Type": "application/gzip", "X-Voluntario": nombre, "X-Partidas": str(partidas),
        "User-Agent": "mkchess-voluntario"})
    with urllib.request.urlopen(req, timeout=300) as r:
        return json.loads(r.read())

def main():
    ap = argparse.ArgumentParser(description="Voluntario de MK Chess")
    ap.add_argument("--servidor", required=True, help="direccion del servidor, ej. http://1.2.3.4:8080")
    ap.add_argument("--nombre", default="anonimo", help="tu nombre para la tabla de voluntarios")
    ap.add_argument("--nucleos", type=int, default=max(1, (os.cpu_count() or 2) - 1),
                    help="cuantos nucleos usar (por defecto todos menos uno)")
    args = ap.parse_args()
    motor = preparar_motor()
    print(f"Listo. Usando {args.nucleos} nucleos, tandas de {MINUTOS_POR_TANDA} minutos. Ctrl+C para salir.")
    total, n = 0, 0
    while True:
        n += 1
        motor = preparar_motor()
        semilla = int(time.time()) % 1_000_000 * 100
        try:
            partidas, texto = tanda(motor, args.nucleos, semilla)
            if not texto:
                print("La tanda no produjo datos; reintento en 1 minuto."); time.sleep(60); continue
            for intento in range(5):
                try:
                    r = enviar(args.servidor, args.nombre, partidas, texto)
                    total += partidas
                    print(f"Tanda {n}: {partidas} partidas enviadas ({r.get('aceptadas')} posiciones). Total: {total}")
                    break
                except Exception as e:
                    print(f"No pude enviar ({e}); reintento en {30 * (intento + 1)} s")
                    time.sleep(30 * (intento + 1))
        except KeyboardInterrupt:
            print("\nGracias por ayudar a MK Chess."); return
        except Exception as e:
            print(f"Error: {e}; reintento en 1 minuto."); time.sleep(60)

if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        print("\nGracias por ayudar a MK Chess.")
