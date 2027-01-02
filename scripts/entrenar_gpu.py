#!/usr/bin/env python3
"""Entrena la red con cubos de rey de MK Chess en una placa de video (PyTorch + CUDA).

Hace lo mismo que scripts/entrenar_red_cubos.py (mismo formato 4, mismas entradas, mismo peso compartido
entre cubos), pero en la placa de video: decenas de veces más rápido, así puede ver muchas más posiciones
y usar redes más grandes.

Uso (desde la carpeta del repositorio):
  python scripts/entrenar_gpu.py --horas 6
Opciones:
  --horas N        cuánto tiempo entrenar (por defecto 6)
  --datos X        profundos (por defecto) | todos (profundos + partidas a 5.000 nodos) | rondas (solo esas partidas)
  --rondas N       cuántos archivos de partidas a 5.000 nodos sumar con --datos todos (por defecto 40)
  --medir N        aparta enteras las N rondas más nuevas para medir el error. Es la medida que acompaña a la fuerza
                   real: con partidas viejas mezcladas, una red puede bajar el error y jugar peor
  --profundas N    con --datos rondas, suma las N rondas más nuevas vueltas a evaluar con búsquedas largas
                   (datos-profundos.yml), que tienen menos ruido. La más nueva de todas se aparta para medir
  --peso-profundas K  cuántas veces se repite cada una (por defecto 3)
  --lichess K      suma las posiciones de las partidas del bot en Lichess, repetidas K veces (0: no se usan)
  --neuronas N     neuronas por lado (por defecto 512; el motor acepta hasta 512)
  --salida F       archivo de la red (por defecto red_gpu.nnue)
  --max N          posiciones en memoria como máximo (cada millón ocupa ~72 MB; con 4 GB de RAM usar 10000000)
  --hasta FECHA    no usar rondas de partidas subidas desde esa fecha (ej. 2026-12-16T08:25:00Z)
  --saltar A B     no usar rondas de partidas subidas entre esas dos fechas (mismo formato que --hasta)
  --desde F        seguir mejorando una red ya empezada: el .pt de otra tanda, o la red del motor (.nnue, formato 4),
                   como archivo o dirección web. Las neuronas salen de ese archivo
  --sin-guardar    no dejar los datos en el disco: cada archivo va directo a la memoria hasta llenar --max,
                   primero los profundos y después las rondas de la más nueva a la más vieja (para Kaggle)

  --capas          le suma a la red dos capas chicas (formato 5). Con --desde empiezan en cero: arranca siendo la
                   misma red y mejora desde ahí. Si la red de --desde ya las tiene, siguen solas
  --maestra X      primero entrena una red mucho más grande (X neuronas por lado y capas de más) que el motor no usa
                   porque sería lenta, y después la red del motor aprende de lo que ella opina de cada posición.
                   También acepta el maestra.pt de otra tanda (archivo o dirección web): se usa sin volver a entrenarla
  --horas-maestra N  cuánto de --horas se usa para entrenar a la maestra (por defecto la mitad)
  --peso-maestra P   cuánto pesa su opinión contra el objetivo de siempre, de 0 a 1 (por defecto 0,7)

Los datos se bajan solos de los releases públicos del repositorio (no hace falta cuenta de GitHub).
Al terminar queda red_gpu.nnue: subila al chat del proyecto y la pruebo contra el motor actual.
También queda red_gpu.pt, que guarda todo lo necesario para seguir la misma red con --desde.
"""
import argparse, gzip, http.client, json, math, os, struct, sys, time, urllib.request
import numpy as np

try:
    import torch
except ImportError:
    sys.exit("Falta PyTorch. Instalalo con el comando del paso a paso (pip install torch ...).")

REPO = "elrinodesco/MK-Chess"
QA, QB, SCALE, NB = 255, 64, 400, 8
LAMBDA = 0.75
# cubo de cada casilla del rey (columnas a-d, fila por fila). Cada mapa parte en más pedazos al anterior, así una red
# con menos cubos se puede seguir con más (--cubos-rey)
MAPAS = {4: [0, 0, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3] + [3] * 20,
         10: [0, 1, 2, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 8, 8] + [9] * 16}
MAPA = np.array(MAPAS[4], np.int64)
KB = int(MAPA.max()) + 1


def usar_cubos(n):
    global MAPA, KB
    MAPA = np.array(MAPAS[n], np.int64); KB = n


N1, N2, QC, QO = 8, 16, 1024, 4080       # capas de más del formato 5, iguales que en src/nnue.h
QC1 = QC * 256 / 255                      # el motor divide los productos por 256 y no por 255
TOPE_C1, TOPE_C = 7.9, 7.9              # tope de sus pesos, para que las cuentas enteras del motor no desborden
REG = np.dtype([("n", "u1"), ("stm", "u1"), ("score", "<i2"), ("res", "u1"), ("pad", "u1", 3),
                ("sq", "u1", 32), ("pc", "u1", 32)])


def bajar_lista(release, hasta="", saltar=("", "")):
    listas = os.environ.get("MKCHESS_LISTAS")     # listas ya bajadas (las manda scripts/kaggle_red.py)
    if listas:
        with open(listas) as f:
            assets = json.load(f)[release]
    else:
        url = f"https://api.github.com/repos/{REPO}/releases/tags/{release}"
        cabeceras = {"User-Agent": "mkchess-entrenador"}
        # sin cuenta, GitHub limita las consultas por dirección, y sus máquinas gratis la comparten entre muchos
        if os.environ.get("GH_TOKEN"):
            cabeceras["Authorization"] = "Bearer " + os.environ["GH_TOKEN"]
        with urllib.request.urlopen(urllib.request.Request(url, headers=cabeceras)) as r:
            assets = json.load(r)["assets"]
    return [(a["name"], a["browser_download_url"]) for a in assets
            if a["name"].endswith(".bin.gz") and (not hasta or a["created_at"] < hasta)
            and not saltar[0] <= a["created_at"] < saltar[1]]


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


def cargar_directo(lista, maximo):
    """Baja cada archivo directo a la memoria, sin pasar por el disco, hasta llenar `maximo` posiciones."""
    d = np.empty(maximo, REG)      # el sistema recién ocupa la memoria a medida que se llena
    o = usados = 0
    for nombre, url in lista:
        if o >= maximo:
            break
        for intento in range(5):
            try:
                with urllib.request.urlopen(url, timeout=120) as r:
                    b = gzip.decompress(r.read())
                break
            except (OSError, EOFError, http.client.HTTPException) as e:
                if intento == 4:
                    raise
                print(f"  {nombre}: {e}; reintento", flush=True)
                time.sleep(10 * (intento + 1))
        x = np.frombuffer(b, REG)[:maximo - o]
        d[o:o + len(x)] = x
        o += len(x); usados += 1
        print(f"  {nombre}: {len(x):,} posiciones (van {o:,})", flush=True)
    print(f"{o:,} posiciones de {usados} archivos", flush=True)
    return d[:o]


def cargar(args):
    """Devuelve (posiciones para entrenar, apartadas para medir o None, profundas apartadas para medir o None)."""
    lista = bajar_lista("datos-profundos") if args.datos != "rondas" else []
    numero = lambda x: int(x[0].split("_")[1].split(".")[0])
    if args.lichess:
        lista += bajar_lista("partidas-lichess") * args.lichess
    val_prof, apartada = None, None
    if args.profundas is not None:
        prof = sorted(bajar_lista("datos-profundos"), key=numero)[-args.profundas - 1:]
        apartada = numero(prof[-1])        # esa ronda tampoco se usa para entrenar en su versión corta
        val_prof = cargar_directo(prof[-1:], 10_000_000)[::3].copy()
        lista += prof[:-1] * args.peso_profundas
    val = None
    if args.datos != "profundos":
        rondas = sorted(bajar_lista("datos-red", args.hasta, args.saltar), key=numero)
        rondas = [x for x in rondas if numero(x) != apartada]
        if args.medir:
            print(f"para medir: las {args.medir} rondas más nuevas", flush=True)
            val = cargar_directo(rondas[-args.medir:], 20_000_000)[::10].copy()
            rondas = rondas[:-args.medir]
        lista += rondas[-args.rondas:][::-1]
    if args.sin_guardar:
        return cargar_directo(lista, args.max), val, val_prof
    archivos = [bajar(n, u) for n, u in lista]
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
    return d, val, val_prof


def a_tensores(d, dev):
    """Índices de entrada (vista del bando que mueve y del rival), cubo de salida y objetivo, en la placa."""
    # los bytes viajan como bytes y se agrandan en la placa: 8 veces menos para copiar
    a_dev = lambda c: torch.from_numpy(np.array(d[c])).to(dev).long()
    n, stm, sq, pc = a_dev("n"), a_dev("stm")[:, None], a_dev("sq"), a_dev("pc")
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
    def __init__(self, h, capas=False, cuadrado=False):
        super().__init__()
        self.h = h
        self.capas = capas
        self.cuadrado = cuadrado      # las neuronas salen al cuadrado (activación 1 del motor)
        self.w1 = torch.nn.Embedding(KB * 768 + 1, h, padding_idx=KB * 768)
        self.f1 = torch.nn.Embedding(768 + 1, h, padding_idx=768)       # peso común a todos los cubos
        self.b1 = torch.nn.Parameter(torch.full((h,), 0.1))
        self.w2 = torch.nn.Parameter(torch.empty(NB, 2 * h).uniform_(-0.05, 0.05))
        self.b2 = torch.nn.Parameter(torch.zeros(NB))
        torch.nn.init.uniform_(self.w1.weight, -0.04, 0.04)
        torch.nn.init.uniform_(self.f1.weight, -0.04, 0.04)
        with torch.no_grad():
            self.w1.weight[KB * 768].zero_(); self.f1.weight[768].zero_()
        if capas:         # la última empieza en cero: al principio no cambian nada
            p = lambda *forma: torch.nn.Parameter(torch.zeros(*forma))
            self.c1, self.d1 = p(NB, N1, h), p(NB, N1)
            self.c2, self.d2 = p(NB, N2, 2 * N1), p(NB, N2)
            self.c3, self.d3 = p(NB, N2), p(NB)
            with torch.no_grad():       # todos los cubos de salida empiezan iguales
                self.c1.copy_(torch.empty(N1, h).normal_(0, 0.1))
                self.c2.copy_(torch.empty(N2, 2 * N1).normal_(0, 0.25))
                self.d2.fill_(0.2)

    def forward(self, vistas, cub):
        # se suman una sola vez el peso común y el de cada cubo, y de ahí salen las dos vistas
        w = self.w1.weight[:KB * 768] + self.f1.weight[:768].repeat(KB, 1)
        w = torch.cat([w, w.new_zeros(1, self.h)])       # fila de relleno
        hs = [torch.clamp(torch.nn.functional.embedding_bag(f, w, mode="sum") + self.b1, 0, 1) for f, _ in vistas]
        h = torch.cat(hs, 1)
        if self.cuadrado:
            h = h * h
        s = (h * self.w2[cub]).sum(1) + self.b2[cub]
        if self.capas:
            n = torch.arange(len(cub), device=cub.device)
            m = self.h // 2
            h = torch.cat([v[:, :m] * v[:, m:] for v in hs], 1)
            x = torch.clamp((h @ self.c1.reshape(NB * N1, -1).T).view(-1, NB, N1)[n, cub] + self.d1[cub], -1, 1)
            y = torch.cat([torch.clamp(x, min=0), x * x], 1)
            z = torch.clamp((y @ self.c2.reshape(NB * N2, -1).T).view(-1, NB, N2)[n, cub] + self.d2[cub], 0, 1)
            s = s + (z * self.c3[cub]).sum(1) + self.d3[cub]
        return s

    def recortar(self):
        with torch.no_grad():
            self.w1.weight.clamp_(-0.99, 0.99); self.f1.weight.clamp_(-0.99, 0.99); self.w2.clamp_(*((-1.98, 1.98) if self.cuadrado else (-500, 500)))   # al cuadrado, 127/64 es lo que entra en 16 bits
            if self.capas:
                self.c1.clamp_(-TOPE_C1, TOPE_C1); self.c2.clamp_(-TOPE_C, TOPE_C); self.c3.clamp_(-TOPE_C, TOPE_C)


class Maestra(torch.nn.Module):
    """Red grande que solo enseña: mismas entradas que la del motor, más neuronas y dos capas más."""
    def __init__(self, h):
        super().__init__()
        self.h = h
        self.w1 = torch.nn.Embedding(KB * 768 + 1, h, padding_idx=KB * 768)
        self.f1 = torch.nn.Embedding(768 + 1, h, padding_idx=768)
        self.b1 = torch.nn.Parameter(torch.full((h,), 0.1))
        self.capas = torch.nn.Sequential(torch.nn.Linear(2 * h, 64), torch.nn.ReLU(),
                                         torch.nn.Linear(64, 64), torch.nn.ReLU(), torch.nn.Linear(64, NB))
        with torch.no_grad():
            for e in (self.w1, self.f1):
                e.weight.uniform_(-0.04, 0.04)
                e.weight[-1].zero_()

    def forward(self, vistas, cub):
        h = torch.cat([torch.clamp(self.w1(f).sum(1) + self.f1(g).sum(1) + self.b1, 0, 1) for f, g in vistas], 1)
        return self.capas(h).gather(1, cub[:, None])[:, 0]

    def recortar(self):
        pass


def exportar(red, ruta):
    h = red.h
    q = lambda x, s: np.clip(np.round(x * s), -32767, 32767).astype("<i2")
    w1 = red.w1.weight.detach().cpu().numpy()[:KB * 768].reshape(KB, 768, h)
    f1 = red.f1.weight.detach().cpu().numpy()[:768]
    w1 = (w1 + f1[None]).reshape(KB * 768, h)
    with open(ruta, "wb") as f:
        f.write(b"MKNN" + struct.pack("<IIII", 5 if red.capas else 4, h, KB, int(red.cuadrado)))
        f.write(MAPA[:32].astype(np.uint8).tobytes())
        f.write(q(w1, QA).tobytes()); f.write(q(red.b1.detach().cpu().numpy(), QA).tobytes())
        f.write(q(red.w2.detach().cpu().numpy(), QB).tobytes())
        for b in red.b2.detach().cpu().numpy():
            f.write(struct.pack("<i", int(round(float(b) * QA * QB))))
        if red.capas:
            f.write(struct.pack("<II", N1, N2))
            q32 = lambda x, s: np.round(x.astype(np.float64) * s).astype("<i4")
            for w, b, s in ((red.c1, red.d1, QA * QC), (red.c2, red.d2, QO * QC), (red.c3, red.d3, QO * QC)):
                f.write(q(w.detach().cpu().numpy(), QC1 if w is red.c1 else QC).tobytes()); f.write(q32(b.detach().cpu().numpy(), s).tobytes())


def apartar_medicion(d, uno_en=1000):
    """Aparta 1 de cada `uno_en` posiciones para medir el error, elegidas por la posición misma y no al azar:
    así son las mismas en todas las tandas y servicios, y la red nunca entrena con ellas."""
    mult = np.random.default_rng(3).integers(1, 1 << 63, 8, dtype=np.uint64) | np.uint64(1)
    elegidas = []
    for i in range(0, len(d), 1 << 20):
        x = d[i:i + (1 << 20)]
        t = np.concatenate([x["sq"], x["pc"]], 1).view("<u8")
        h = (t * mult).sum(1, dtype=np.uint64) >> np.uint64(32)
        elegidas.append(i + np.flatnonzero(h % np.uint64(uno_en) == 0))
    idx = np.concatenate(elegidas)
    val = d[idx]
    # los huecos se tapan con posiciones del final, sin copiar todo
    n = len(d) - len(idx)
    es_val = np.zeros(len(idx), bool)
    es_val[idx[idx >= n] - n] = True
    d[idx[idx < n]] = d[n:][~es_val]
    return val, d[:n]


def error_medicion(red, val, dev, lote=65536):
    with torch.no_grad():
        tot = 0.0
        for i in range(0, len(val), lote):
            v, cub, y = a_tensores(val[i:i + lote], dev)
            tot += torch.sum((torch.sigmoid(red(v, cub)) - y) ** 2).item()
    return tot / max(1, len(val))


def guardar(red, opt, tandas, ruta):
    exportar(red, ruta)
    torch.save({"neuronas": red.h, "tandas": tandas, "cubos": KB, "cuadrado": red.cuadrado, "red": red.state_dict(), "opt": opt.state_dict()},
               os.path.splitext(ruta)[0] + ".pt")


def leer_nnue(ruta):
    """Pesos de una red del motor. El archivo trae la suma (peso común + cubo), que llega a ±1,98: se parte con
    el punto medio entre cubos como peso común, así cada parte queda dentro de ±0,99 y el recorte no rompe nada."""
    raw = open(ruta, "rb").read()
    ver, h, kb, act = struct.unpack("<IIII", raw[4:20])
    assert raw[:4] == b"MKNN" and ver in (4, 5) and kb in MAPAS and kb <= KB, "red con formato distinto"
    viejo = np.frombuffer(raw, np.uint8, 32, 20)
    assert np.array_equal(viejo, MAPAS[kb]), "red con otros cubos de rey"
    o = 52
    partes = []
    bloques = [("<i2", (kb, 768, h), QA), ("<i2", (h,), QA), ("<i2", (NB, 2 * h), QB), ("<i4", (NB,), QA * QB)]
    if ver == 5:
        bloques += [("<u4", (2,), 1), ("<i2", (NB, N1, h), QC1), ("<i4", (NB, N1), QA * QC),
                    ("<i2", (NB, N2, 2 * N1), QC), ("<i4", (NB, N2), QO * QC), ("<i2", (NB, N2), QC), ("<i4", (NB,), QO * QC)]
    for tipo, forma, escala in bloques:
        n = int(np.prod(forma))
        partes.append((np.frombuffer(raw, tipo, n, o) / escala).astype(np.float32).reshape(forma))
        o += n * int(tipo[2])
    w1, b1, w2, b2 = partes[:4]
    w1 = w1[[int(viejo[np.flatnonzero(MAPA == k)[0]]) for k in range(KB)]]   # cada cubo nuevo arranca como el que lo contenía
    f1 = np.clip((w1.max(0) + w1.min(0)) / 2, -0.99, 0.99)
    cero = np.zeros((1, h), np.float32)            # fila de relleno
    red = {"w1.weight": np.concatenate([(w1 - f1[None]).reshape(KB * 768, h), cero]),
           "f1.weight": np.concatenate([f1, cero]), "b1": b1, "w2": w2, "b2": b2}
    if ver == 5:
        assert tuple(partes[4]) == (N1, N2), "red con otras capas"
        red.update(zip(("c1", "d1", "c2", "d2", "c3", "d3"), partes[5:]))
    return {"neuronas": h, "tandas": 0, "cuadrado": bool(act), "red": {k: torch.from_numpy(v.copy()) for k, v in red.items()}}


def crecer(red, h):
    """La misma red con más neuronas: las nuevas arrancan al azar y sin peso en la salida, así al principio
    evalúa igual que antes y el entrenamiento las va usando."""
    v = red["b1"].numel()
    n = h - v
    assert n > 0 and "c1" not in red, "--crecer: más neuronas que la red de --desde, y sin --capas"
    g = torch.Generator().manual_seed(1)
    r = {k: x.cpu() for k, x in red.items()}
    for k in ("w1.weight", "f1.weight"):
        nuevas = torch.empty(len(r[k]), n).uniform_(-0.04, 0.04, generator=g)
        nuevas[-1] = 0                             # fila de relleno
        r[k] = torch.cat([r[k], nuevas], 1)
    r["b1"] = torch.cat([r["b1"], torch.full((n,), 0.1)])
    cero = torch.zeros(NB, n)
    r["w2"] = torch.cat([r["w2"][:, :v], cero, r["w2"][:, v:], cero], 1)
    return r


def bajar_si_es_web(ruta):
    return urllib.request.urlretrieve(ruta)[0] if ruta.startswith("https://") else ruta


def entrenar(red, opt, d, val, dev, horas, lr, lote, rng, al_medir, maestra=None, peso=0.0):
    """Entrena `horas` horas. Con `maestra`, el objetivo mezcla su opinión (`peso`) con el de siempre."""
    t0 = time.time(); fin = t0 + horas * 3600
    vistas_tot, vuelta = 0, 0
    while time.time() < fin:
        vuelta += 1
        rng.shuffle(d)
        tot, nl = 0.0, 0
        for i in range(0, len(d) - lote + 1, lote):
            frac = min(1.0, (time.time() - t0) / (fin - t0))
            for g in opt.param_groups:
                g["lr"] = lr * (0.02 + 0.98 * 0.5 * (1 + math.cos(math.pi * frac)))
            v, cub, y = a_tensores(d[i:i + lote], dev)
            if maestra is not None:
                with torch.no_grad():
                    y = peso * torch.sigmoid(maestra(v, cub)) + (1 - peso) * y
            loss = torch.mean((torch.sigmoid(red(v, cub)) - y) ** 2)
            opt.zero_grad(); loss.backward(); opt.step(); red.recortar()
            tot += loss.item(); nl += 1; vistas_tot += lote
            if time.time() >= fin:
                break
        lv = error_medicion(red, val, dev)
        print(f"vuelta {vuelta}: error entrenamiento {tot / max(1, nl):.5f}  error medición {lv:.5f}  "
              f"({vistas_tot:,} posiciones, {(time.time() - t0) / 60:.0f} min)", flush=True)
        al_medir()


def preparar_maestra(a, d, val, dev, rng):
    """Devuelve la maestra lista para enseñar y las horas que quedan para la red del motor."""
    horas = 0.0
    if a.maestra.isdigit():
        horas = a.horas_maestra or a.horas / 2
        assert horas < a.horas, "--horas-maestra tiene que ser menos que --horas"
        m = Maestra(int(a.maestra)).to(dev)
        ruta = os.path.join(os.path.dirname(a.salida), "maestra.pt")
        print(f"maestra de {m.h} neuronas, {horas:g} h", flush=True)
        entrenar(m, torch.optim.Adam(m.parameters(), lr=1e-3), d, val, dev, horas, 1e-3, a.lote, rng,
                 lambda: torch.save({"neuronas": m.h, "red": m.state_dict()}, ruta))
    else:
        g = torch.load(bajar_si_es_web(a.maestra), map_location=dev, weights_only=True)
        m = Maestra(g["neuronas"]).to(dev)
        m.load_state_dict(g["red"])
    m.eval()
    print(f"maestra: error medición {error_medicion(m, val, dev):.5f}", flush=True)
    return m, a.horas - horas


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--horas", type=float, default=6)
    ap.add_argument("--datos", default="profundos", choices=["profundos", "todos", "rondas"])
    ap.add_argument("--rondas", type=int, default=40)
    ap.add_argument("--medir", type=int, default=0, help="medir el error con las N rondas más nuevas, sin entrenar con ellas")
    ap.add_argument("--profundas", type=int, help="sumar las N rondas profundas más nuevas (0: solo medir con la última)")
    ap.add_argument("--peso-profundas", type=int, default=3)
    ap.add_argument("--lichess", type=int, default=0)
    ap.add_argument("--neuronas", type=int, default=512)
    ap.add_argument("--salida", default="red_gpu.nnue")
    ap.add_argument("--max", type=int, default=0, help="posiciones como máximo en memoria (4 GB de RAM: 10000000)")
    ap.add_argument("--hasta", default="", help="no usar rondas subidas desde esta fecha (ISO, UTC)")
    ap.add_argument("--saltar", nargs=2, default=("", ""), metavar=("A", "B"), help="no usar rondas subidas entre A y B")
    ap.add_argument("--sin-guardar", action="store_true", help="datos directo a la memoria; necesita --max")
    ap.add_argument("--lote", type=int, default=16384)
    ap.add_argument("--lr", type=float, default=0, help="por defecto 0.001, o 0.0003 al seguir una red con --desde")
    ap.add_argument("--desde", default="", help="archivo .pt (o dirección web) de una tanda anterior")
    ap.add_argument("--crecer", type=int, default=0, help="seguir la red de --desde con más neuronas (hasta 512)")
    ap.add_argument("--cubos-rey", type=int, default=0, choices=sorted(MAPAS),
                    help="cubos de rey (4 si no se dice); seguir una red con más cubos no cambia lo que evalúa")
    ap.add_argument("--cuadrado", action="store_true", help="neuronas al cuadrado (red desde cero)")
    ap.add_argument("--capas", action="store_true", help="sumar dos capas chicas a la red (formato 5)")
    ap.add_argument("--maestra", default="", help="neuronas de la red grande que enseña, o su .pt de otra tanda")
    ap.add_argument("--horas-maestra", type=float, default=0)
    ap.add_argument("--peso-maestra", type=float, default=0.7)
    a = ap.parse_args()
    assert not a.crecer or a.desde, "--crecer necesita --desde"
    assert 0 <= a.peso_maestra <= 1, "--peso-maestra va de 0 a 1"
    assert a.neuronas % 16 == 0 and a.neuronas <= 512, "neuronas: múltiplo de 16, como mucho 512"
    assert a.max or not a.sin_guardar, "--sin-guardar necesita --max"
    assert not a.medir or a.datos != "profundos", "--medir necesita rondas: --datos rondas o todos"
    assert a.profundas is None or (a.datos == "rondas" and a.sin_guardar), "--profundas va con --datos rondas --sin-guardar"
    dev = "cuda" if torch.cuda.is_available() else "cpu"
    print(f"usando: {torch.cuda.get_device_name(0) if dev == 'cuda' else 'PROCESADOR (no se encontró placa de video: va a ser lento)'}", flush=True)
    previa = None
    if a.desde:
        a.desde = bajar_si_es_web(a.desde)
        with open(a.desde, "rb") as f:
            cabeza = f.read(20)
        es_nnue = cabeza[:4] == b"MKNN"
        if es_nnue:
            usar_cubos(a.cubos_rey or struct.unpack("<I", cabeza[12:16])[0])
        previa = leer_nnue(a.desde) if es_nnue else torch.load(a.desde, map_location=dev, weights_only=True)
        if not es_nnue:
            usar_cubos(previa.get("cubos", 4))
            assert a.cubos_rey in (0, KB), "para agregar cubos de rey, seguir desde el .nnue"
        assert previa.get("cuadrado", False) or not a.cuadrado, "--cuadrado necesita una red desde cero"
        a.cuadrado = previa.get("cuadrado", False)
        if a.crecer:
            previa = {"neuronas": a.crecer, "tandas": 0, "red": crecer(previa["red"], a.crecer)}
        a.neuronas = previa["neuronas"]
    elif a.cubos_rey:
        usar_cubos(a.cubos_rey)
    a.lr = a.lr or (3e-4 if previa else 1e-3)
    tandas = previa["tandas"] + 1 if previa else 1
    d, val, val_prof = cargar(a)
    rng = np.random.default_rng(1)
    if val is None:
        val, d = apartar_medicion(d)
    ya_tiene = bool(previa) and "c1" in previa["red"]
    red = Red(a.neuronas, a.capas or ya_tiene, a.cuadrado).to(dev)
    opt = torch.optim.Adam(red.parameters(), lr=a.lr)
    if previa:
        red.load_state_dict(previa["red"], strict=ya_tiene or not a.capas)
        if "opt" in previa and red.capas == ya_tiene:
            opt.load_state_dict(previa["opt"])
        print(f"sigo {'la red de la tanda ' + str(tandas - 1) if tandas > 1 else 'la red del motor'} ({a.neuronas} neuronas): error medición {error_medicion(red, val, dev):.5f}", flush=True)
    def al_medir():
        if val_prof is not None:
            print(f"  error medición con búsquedas largas {error_medicion(red, val_prof, dev):.6f}", flush=True)
        guardar(red, opt, tandas, a.salida)
    if val_prof is not None:
        print(f"  error medición con búsquedas largas, al empezar: {error_medicion(red, val_prof, dev):.6f}", flush=True)
    maestra, horas = preparar_maestra(a, d, val, dev, rng) if a.maestra else (None, a.horas)
    entrenar(red, opt, d, val, dev, horas, a.lr, a.lote, rng, al_medir,
             maestra, a.peso_maestra)
    guardar(red, opt, tandas, a.salida)
    print(f"LISTO: {a.salida}. Subí ese archivo al chat del proyecto.")


if __name__ == "__main__":
    main()
