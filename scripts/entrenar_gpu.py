#!/usr/bin/env python3
"""Entrena la red con cubos de rey de MK Chess en una placa de video (PyTorch + CUDA).

Hace lo mismo que scripts/entrenar_red_cubos.py (mismo formato 4, mismas entradas, mismo peso compartido
entre cubos), pero en la placa de video: decenas de veces más rápido, así puede ver muchas más posiciones
y usar redes más grandes.

Uso (desde la carpeta del repositorio):
  python scripts/entrenar_gpu.py --horas 6
Opciones:
  --horas N        cuánto tiempo entrenar (por defecto 6)
  --datos X        profundos (por defecto) | todos (profundos + partidas a 5.000 nodos)
  --rondas N       cuántos archivos de partidas a 5.000 nodos sumar con --datos todos (por defecto 40)
  --neuronas N     neuronas por lado (por defecto 512; el motor acepta hasta 512)
  --salida F       archivo de la red (por defecto red_gpu.nnue)
  --max N          posiciones en memoria como máximo (cada millón ocupa ~72 MB; con 4 GB de RAM usar 10000000)

Los datos se bajan solos de los releases públicos del repositorio (no hace falta cuenta de GitHub).
Al terminar queda red_gpu.nnue: subila al chat del proyecto y la pruebo contra el motor actual.
"""
import argparse, gzip, json, math, os, struct, sys, time, urllib.request
import numpy as np

try:
    import torch
except ImportError:
    sys.exit("Falta PyTorch. Instalalo con el comando del paso a paso (pip install torch ...).")

REPO = "elrinodesco/MK-Chess"
QA, QB, SCALE, NB = 255, 64, 400, 8
LAMBDA = 0.75
MAPA = np.array([0, 0, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3] + [3] * 20, np.int64)
KB = int(MAPA.max()) + 1
REG = np.dtype([("n", "u1"), ("stm", "u1"), ("score", "<i2"), ("res", "u1"), ("pad", "u1", 3),
                ("sq", "u1", 32), ("pc", "u1", 32)])


def bajar_lista(release):
    url = f"https://api.github.com/repos/{REPO}/releases/tags/{release}"
    with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "mkchess-entrenador"})) as r:
        return [(a["name"], a["browser_download_url"]) for a in json.load(r)["assets"] if a["name"].endswith(".bin.gz")]


def bajar(nombre, url, carpeta="datos_gpu"):
    os.makedirs(carpeta, exist_ok=True)
    ruta = os.path.join(carpeta, nombre[:-3])
    if not os.path.exists(ruta):
        print(f"  bajando {nombre} ...", flush=True)
        tmp = ruta + ".gz.parcial"
        urllib.request.urlretrieve(url, tmp)
        with gzip.open(tmp, "rb") as f, open(ruta, "wb") as g:
            while True:
                b = f.read(1 << 24)
                if not b:
                    break
                g.write(b)
        os.remove(tmp)
    return ruta


def cargar(args):
    archivos = [bajar(n, u) for n, u in bajar_lista("datos-profundos")]
    if args.datos == "todos":
        lista = sorted(bajar_lista("datos-red"), key=lambda x: int(x[0].split("_")[1].split(".")[0]))
        archivos += [bajar(n, u) for n, u in lista[-args.rondas:]]
    # se arma de una sola vez (sin copiar dos veces en memoria). Con --max se toma de cada archivo su parte
    # al azar, para PCs con poca memoria RAM
    tam = [os.path.getsize(a) // REG.itemsize for a in archivos]
    frac = min(1.0, args.max / sum(tam)) if args.max else 1.0
    rng = np.random.default_rng(7)
    d = np.empty(sum(int(t * frac) for t in tam), REG)
    o = 0
    for a, t in zip(archivos, tam):
        k = int(t * frac)
        m = np.memmap(a, dtype=REG, mode="r")
        d[o:o + k] = m[np.sort(rng.choice(t, k, replace=False))] if k < t else m[:]
        o += k
        del m
    print(f"{len(d):,} posiciones de {len(archivos)} archivos", flush=True)
    return d


def a_tensores(d, dev):
    """Índices de entrada (vista del bando que mueve y del rival), cubo de salida y objetivo, en la placa."""
    n = torch.from_numpy(d["n"].astype(np.int64)).to(dev)
    stm = torch.from_numpy(d["stm"].astype(np.int64)).to(dev)[:, None]
    sq = torch.from_numpy(d["sq"].astype(np.int64)).to(dev)
    pc = torch.from_numpy(d["pc"].astype(np.int64)).to(dev)
    k = torch.arange(32, device=dev)[None, :] < n[:, None]
    c, pt = pc // 6, pc % 6
    mapa = torch.from_numpy(MAPA).to(dev)
    vistas = []
    for persp in (stm, 1 - stm):
        rey_pz = torch.where(persp == 1, 11, 5)
        rey = torch.where(k & (pc == rey_pz), sq, torch.full_like(sq, -1)).max(1).values[:, None]
        rey_v = torch.where(persp == 1, rey ^ 56, rey)
        mir = (rey_v & 7) >= 4
        col = torch.where(mir, 7 - (rey_v & 7), rey_v & 7)
        cubo_r = mapa[(rey_v >> 3) * 4 + col]
        s = torch.where(persp == 1, sq ^ 56, sq)
        s = torch.where(mir, s ^ 7, s)
        base = ((c != persp).long() * 6 + pt) * 64 + s
        f = torch.where(k, cubo_r * 768 + base, torch.full_like(base, KB * 768))   # relleno = fila de ceros
        g = torch.where(k, base, torch.full_like(base, 768))
        vistas.append((f, g))
    cub = torch.clamp((n - 2) // 4, 0, NB - 1)
    sc = torch.from_numpy(d["score"].astype(np.float32)).to(dev)
    res = torch.from_numpy(d["res"].astype(np.float32)).to(dev) / 2
    y = LAMBDA * torch.sigmoid(sc / 400) + (1 - LAMBDA) * res
    return vistas, cub, y


class Red(torch.nn.Module):
    def __init__(self, h):
        super().__init__()
        self.h = h
        self.w1 = torch.nn.Embedding(KB * 768 + 1, h, padding_idx=KB * 768)
        self.f1 = torch.nn.Embedding(768 + 1, h, padding_idx=768)       # peso común a todos los cubos
        self.b1 = torch.nn.Parameter(torch.full((h,), 0.1))
        self.w2 = torch.nn.Parameter(torch.empty(NB, 2 * h).uniform_(-0.05, 0.05))
        self.b2 = torch.nn.Parameter(torch.zeros(NB))
        torch.nn.init.uniform_(self.w1.weight, -0.04, 0.04)
        torch.nn.init.uniform_(self.f1.weight, -0.04, 0.04)
        with torch.no_grad():
            self.w1.weight[KB * 768].zero_(); self.f1.weight[768].zero_()

    def forward(self, vistas, cub):
        hs = []
        for f, g in vistas:
            hs.append(torch.clamp(self.w1(f).sum(1) + self.f1(g).sum(1) + self.b1, 0, 1))
        h = torch.cat(hs, 1)
        return (h * self.w2[cub]).sum(1) + self.b2[cub]

    def recortar(self):
        with torch.no_grad():
            self.w1.weight.clamp_(-0.99, 0.99); self.f1.weight.clamp_(-0.99, 0.99); self.w2.clamp_(-500, 500)


def exportar(red, ruta):
    h = red.h
    q = lambda x, s: np.clip(np.round(x * s), -32767, 32767).astype("<i2")
    w1 = red.w1.weight.detach().cpu().numpy()[:KB * 768].reshape(KB, 768, h)
    f1 = red.f1.weight.detach().cpu().numpy()[:768]
    w1 = (w1 + f1[None]).reshape(KB * 768, h)
    with open(ruta, "wb") as f:
        f.write(b"MKNN" + struct.pack("<IIII", 4, h, KB, 0))
        f.write(MAPA[:32].astype(np.uint8).tobytes())
        f.write(q(w1, QA).tobytes()); f.write(q(red.b1.detach().cpu().numpy(), QA).tobytes())
        f.write(q(red.w2.detach().cpu().numpy(), QB).tobytes())
        for b in red.b2.detach().cpu().numpy():
            f.write(struct.pack("<i", int(round(float(b) * QA * QB))))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--horas", type=float, default=6)
    ap.add_argument("--datos", default="profundos", choices=["profundos", "todos"])
    ap.add_argument("--rondas", type=int, default=40)
    ap.add_argument("--neuronas", type=int, default=512)
    ap.add_argument("--salida", default="red_gpu.nnue")
    ap.add_argument("--max", type=int, default=0, help="posiciones como máximo en memoria (4 GB de RAM: 10000000)")
    ap.add_argument("--lote", type=int, default=16384)
    ap.add_argument("--lr", type=float, default=1e-3)
    a = ap.parse_args()
    assert a.neuronas % 16 == 0 and a.neuronas <= 512, "neuronas: múltiplo de 16, como mucho 512"
    dev = "cuda" if torch.cuda.is_available() else "cpu"
    print(f"usando: {torch.cuda.get_device_name(0) if dev == 'cuda' else 'PROCESADOR (no se encontró placa de video: va a ser lento)'}", flush=True)
    d = cargar(a)
    rng = np.random.default_rng(1)
    rng.shuffle(d)
    nval = min(200000, len(d) // 50)
    val, d = d[:nval], d[nval:]
    vval = a_tensores(val, dev)
    red = Red(a.neuronas).to(dev)
    opt = torch.optim.Adam(red.parameters(), lr=a.lr)
    t0 = time.time(); fin = t0 + a.horas * 3600
    vistas_tot, vuelta = 0, 0
    while time.time() < fin:
        vuelta += 1
        rng.shuffle(d)
        tot, nl = 0.0, 0
        for i in range(0, len(d) - a.lote + 1, a.lote):
            frac = min(1.0, (time.time() - t0) / (fin - t0))
            for g in opt.param_groups:
                g["lr"] = a.lr * (0.02 + 0.98 * 0.5 * (1 + math.cos(math.pi * frac)))
            v, cub, y = a_tensores(d[i:i + a.lote], dev)
            loss = torch.mean((torch.sigmoid(red(v, cub)) - y) ** 2)
            opt.zero_grad(); loss.backward(); opt.step(); red.recortar()
            tot += loss.item(); nl += 1; vistas_tot += a.lote
            if time.time() >= fin:
                break
        with torch.no_grad():
            lv = torch.mean((torch.sigmoid(red(*vval[:2])) - vval[2]) ** 2).item()
        print(f"vuelta {vuelta}: error entrenamiento {tot / max(1, nl):.5f}  error medición {lv:.5f}  "
              f"({vistas_tot:,} posiciones, {(time.time() - t0) / 60:.0f} min)", flush=True)
        exportar(red, a.salida)
    exportar(red, a.salida)
    print(f"LISTO: {a.salida}. Subí ese archivo al chat del proyecto.")


if __name__ == "__main__":
    main()
