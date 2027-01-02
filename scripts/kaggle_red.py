#!/usr/bin/env python3
"""Entrena redes en las placas gratis de Kaggle, manejado desde GitHub (.github/workflows/kaggle.yml).

  kaggle_red.py lanzar <commit> <horas> <opciones de entrenar_gpu.py...>
  kaggle_red.py estado            imprime: nada | corriendo | lista | fallo
  kaggle_red.py bajar <carpeta>   deja ahí red_gpu.nnue, red_gpu.pt y el registro del entrenamiento
                                  (y red_gpu_b.* si se entrenaron dos redes a la vez)

Necesita la variable KAGGLE_API_TOKEN y los programas `kaggle` (pip install kaggle) y `gh`.
"""
import json, os, re, subprocess, sys, tempfile

SLUG = "mk-chess-entrenar-red"
REPO = "elrinodesco/MK-Chess"

# Lo que corre dentro de Kaggle: baja el entrenador del commit exacto y lo ejecuta en la placa.
DENTRO = '''import os, subprocess, sys, urllib.request
import torch
if not torch.cuda.is_available():
    sys.exit("Kaggle no dio placa de video: falta verificar el telefono o no quedan horas esta semana")
with open("/tmp/listas.json", "w") as f:
    f.write({listas!r})
os.environ["MKCHESS_LISTAS"] = "/tmp/listas.json"
urllib.request.urlretrieve("https://raw.githubusercontent.com/{repo}/{sha}/scripts/entrenar_gpu.py", "/tmp/entrenar_gpu.py")
# Kaggle da dos placas: con "--y" en las opciones se entrenan dos redes a la vez, una en cada una
recetas = {recetas!r}
ps = [subprocess.Popen([sys.executable, "-u", "/tmp/entrenar_gpu.py", *o, "--salida", "/kaggle/working/" + n],
                       env=dict(os.environ, CUDA_VISIBLE_DEVICES=str(i)))
      for i, (o, n) in enumerate(zip(recetas, ("red_gpu.nnue", "red_gpu_b.nnue")))]
if max([p.wait() for p in ps]):
    sys.exit("un entrenamiento no termino bien")
'''


def separar(opciones, horas):
    """Una o dos recetas (separadas por "--y"), todas con las mismas horas."""
    recetas = [[]]
    for o in opciones:
        recetas.append([]) if o == "--y" else recetas[-1].append(o)
    assert len(recetas) <= 2, "Kaggle da dos placas: como mucho dos recetas"
    return [["--horas", str(horas), *r] for r in recetas]


def kaggle(*a, check=True):
    r = subprocess.run(["kaggle", *a], capture_output=True, text=True)
    if check and r.returncode:
        sys.exit(f"kaggle {' '.join(a[:2])} falló:\n{r.stdout}{r.stderr}")
    return r


def programa():
    m = re.search(r"username:\s*(\S+)", kaggle("config", "view").stdout)
    if not m or m.group(1) == "None":
        sys.exit("La clave KAGGLE_API_TOKEN no sirve: revisar que esté copiada entera (empieza con KGAT_)")
    return f"{m.group(1)}/{SLUG}"


def listas():
    """Qué archivos hay para bajar. Se pregunta desde GitHub porque Kaggle comparte dirección con mucha
    gente y GitHub limita las consultas sin cuenta por dirección."""
    res = {}
    for rel in ("datos-profundos", "datos-red"):
        r = subprocess.run(["gh", "api", f"repos/{REPO}/releases/tags/{rel}"], capture_output=True, text=True, check=True)
        res[rel] = [{k: a[k] for k in ("name", "browser_download_url", "created_at")} for a in json.loads(r.stdout)["assets"]]
    return json.dumps(res)


def preparar(carpeta, ident, sha, opciones, lista):
    with open(os.path.join(carpeta, "entrenar.py"), "w") as f:
        f.write(DENTRO.format(repo=REPO, sha=sha, recetas=opciones, listas=lista))
    with open(os.path.join(carpeta, "kernel-metadata.json"), "w") as f:
        json.dump({"id": ident, "title": "MK Chess entrenar red", "code_file": "entrenar.py",
                   "language": "python", "kernel_type": "script", "is_private": True, "enable_gpu": True,
                   "enable_internet": True, "machine_shape": "NvidiaTeslaT4"}, f)


def interpretar(codigo, salida):
    if codigo:
        # sin ningún entrenamiento todavía, Kaggle contesta que no existe o que no hay acceso
        if re.search(r"40[34]|not found|denied|permission", salida, re.I):
            return "nada"
        sys.exit("No se pudo preguntar el estado a Kaggle:\n" + salida)
    m = re.search(r'has status "(?:\w+\.)?(\w+)"', salida)
    e = m.group(1).lower() if m else ""
    if e == "complete":
        return "lista"
    if e in ("error", "cancel_acknowledged", "cancel_requested"):
        return "fallo"
    if e in ("queued", "running", "new_script"):
        return "corriendo"
    sys.exit("Estado de Kaggle desconocido:\n" + salida)


def estado():
    r = kaggle("kernels", "status", programa(), check=False)
    print((r.stdout + r.stderr).strip(), file=sys.stderr)     # al registro: distingue "en cola" de "corriendo"
    return interpretar(r.returncode, r.stdout + r.stderr)


def main():
    orden = sys.argv[1]
    if orden == "lanzar":
        sha, horas, opciones = sys.argv[2], float(sys.argv[3]), sys.argv[4:]
        if estado() == "corriendo":
            sys.exit("Ya hay un entrenamiento corriendo en Kaggle")
        with tempfile.TemporaryDirectory() as c:
            preparar(c, programa(), sha, separar(opciones, horas), listas())
            # dos horas de margen para bajar los datos; Kaggle corta a las 12
            tope = int(min(12, horas + 2) * 3600)
            print(kaggle("kernels", "push", "-p", c, "-t", str(tope), "--accelerator", "NvidiaTeslaT4").stdout)
    elif orden == "estado":
        print(estado())
    elif orden == "bajar":
        print(kaggle("kernels", "output", programa(), "-p", sys.argv[2], "-o").stdout)
    else:
        sys.exit(__doc__)


if __name__ == "__main__":
    main()
