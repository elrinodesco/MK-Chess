#!/usr/bin/env python3
"""Entrena la red neuronal de MK Chess (formato 4: cubos de rey, como la de Stockfish).

  entrenar_red_cubos.py <salida red.nnue> <minutos> [--desde red.nnue] [--lr 0.001] [--lambda 0.75]
                  [--screlu] [--max N] <datos.bin>...

Cada pieza se mira junto con la casilla del rey propio: el tablero se refleja para que el rey quede del
lado a-d y su casilla cae en uno de los KB "cubos de rey" (MAPA). Así la red puede aprender, por ejemplo,
que un peón delante del rey enrocado vale distinto que en el centro.

"Factorizador": durante el entrenamiento cada pieza/casilla tiene además un peso común a todos los cubos.
Así lo que se aprende en un cubo ayuda a los demás (se necesitan menos datos). Al guardar, el peso común
se suma a cada cubo, y el motor no nota la diferencia.

Con --desde, la red nueva arranca desde una red ya entrenada (formato 4) y sigue aprendiendo.
Con --max N, usa como mucho N posiciones (al azar) de los archivos.

Los datos salen de `mkchess redbin` o `mkchess reetiquetar` (registros de 72 bytes). Para cada posición
la red aprende a predecir una mezcla de lo que dijo la búsqueda (puntaje) y de cómo terminó la partida.
Sin GPU: todo con numpy/scipy. Al final se guarda en enteros (la misma cuenta que hace el motor en C++).
"""
import struct, sys, time
import numpy as np
import scipy.sparse as sp

H, QA, QB, SCALE = 512, 255, 64, 400
NB = 8                 # salidas por cantidad de piezas
LOTE = 16384
LAMBDA = 0.75          # peso del puntaje de la búsqueda frente al resultado de la partida
SCRELU = False
# casilla del rey vista desde su lado y reflejada a las columnas a-d: fila*4 + columna -> cubo
MAPA = np.array([0, 0, 1, 1,      # fila 1: rey enrocado (a-b / g-h) o en el centro (c-f)
                 2, 2, 2, 2,      # fila 2
                 3, 3, 3, 3] + [3] * 20, np.int64)
KB = int(MAPA.max()) + 1
REG = np.dtype([("n", "u1"), ("stm", "u1"), ("score", "<i2"), ("res", "u1"), ("pad", "u1", 3),
                ("sq", "u1", 32), ("pc", "u1", 32)])


def rasgos(d):
    """Matrices dispersas de entrada (vista del bando que mueve y del rival): una fila por posición."""
    n = len(d)
    k = np.arange(32)[None, :] < d["n"][:, None]
    sq, pc = d["sq"].astype(np.int64), d["pc"].astype(np.int64)
    c, pt = pc // 6, pc % 6
    stm = d["stm"].astype(np.int64)[:, None]
    filas = np.concatenate([[0], np.cumsum(d["n"].astype(np.int64))])
    out = []
    for persp in (stm, 1 - stm):
        # casilla del rey propio de esta vista
        rey = np.where(k & (pc == np.where(persp == 1, 11, 5)), sq, -1).max(1)[:, None]
        rey_v = np.where(persp == 1, rey ^ 56, rey)
        mir = (rey_v & 7) >= 4
        col = np.where(mir, 7 - (rey_v & 7), rey_v & 7)
        cubo_r = MAPA[(rey_v >> 3) * 4 + col]
        s = np.where(persp == 1, sq ^ 56, sq)
        s = np.where(mir, s ^ 7, s)
        f = (cubo_r * 768 + ((c != persp) * 6 + pt) * 64 + s)[k]
        out.append(sp.csr_matrix((np.ones(len(f), np.float32), f, filas), shape=(n, KB * 768)))
    return out


def cubo(d):
    """Qué salida usa cada posición: (piezas - 2) / 4, entre 0 y NB-1 (igual que en el motor)."""
    return np.clip((d["n"].astype(np.int64) - 2) // 4, 0, NB - 1)


def objetivo(d):
    sc = d["score"].astype(np.float32)
    res = d["res"].astype(np.float32) / 2
    return LAMBDA / (1 + np.exp(-sc / 400)) + (1 - LAMBDA) * res


def act(pre):
    h = np.clip(pre, 0, 1)
    return h * h if SCRELU else h


class Red:
    """KB*768 -> 2 x H (CReLU o SCReLU) -> 8 salidas, con Adam escrito a mano y factorizador."""
    def __init__(self, rng):
        self.p = {
            "w1": rng.uniform(-0.04, 0.04, (KB * 768, H)).astype(np.float32),
            "f1": rng.uniform(-0.04, 0.04, (768, H)).astype(np.float32),   # peso común (factorizador)
            "b1": np.full(H, 0.1, np.float32),
            "w2": rng.uniform(-0.05, 0.05, (NB, 2 * H)).astype(np.float32),
            "b2": np.zeros(NB, np.float32),
        }
        self.m = {k: np.zeros_like(v) for k, v in self.p.items()}
        self.v = {k: np.zeros_like(v) for k, v in self.p.items()}
        self.t = 0

    def w1_efectivo(self):
        return (self.p["w1"].reshape(KB, 768, H) + self.p["f1"][None]).reshape(KB * 768, H)

    def adelante(self, xs, xn, bk, w1=None):
        w1 = self.w1_efectivo() if w1 is None else w1
        pre = np.concatenate([xs @ w1, xn @ w1], 1) + np.tile(self.p["b1"], 2)
        h = act(pre)
        return pre, h, np.einsum("ij,ij->i", h, self.p["w2"][bk]) + self.p["b2"][bk]

    def paso(self, xs, xn, bk, y, lr):
        pre, h, out = self.adelante(xs, xn, bk)
        p = 1 / (1 + np.exp(-out))
        loss = float(np.mean((p - y) ** 2))
        dout = (2 * (p - y) * p * (1 - p) / len(y)).astype(np.float32)
        uno = sp.csr_matrix((np.ones(len(bk), np.float32), (bk, np.arange(len(bk)))), shape=(NB, len(bk)))
        g = {"w2": np.asarray(uno @ (h * dout[:, None])), "b2": np.asarray(uno @ dout).ravel().astype(np.float32)}
        dact = ((pre > 0) & (pre < 1)).astype(np.float32)
        if SCRELU:
            dact *= 2 * pre
        dh = dout[:, None] * self.p["w2"][bk] * dact
        ds, dn = dh[:, :H], dh[:, H:]
        g["b1"] = ds.sum(0) + dn.sum(0)
        g["w1"] = np.asarray(xs.T @ ds) + np.asarray(xn.T @ dn)
        g["f1"] = g["w1"].reshape(KB, 768, H).sum(0)
        self.t += 1
        for k in self.p:
            self.m[k] = 0.9 * self.m[k] + 0.1 * g[k]
            self.v[k] = 0.999 * self.v[k] + 0.001 * g[k] * g[k]
            mh = self.m[k] / (1 - 0.9 ** self.t)
            vh = self.v[k] / (1 - 0.999 ** self.t)
            self.p[k] -= (lr * mh / (np.sqrt(vh) + 1e-8)).astype(np.float32)
        # que los pesos entren en enteros de 16 bits (también la suma con el peso común)
        np.clip(self.p["f1"], -0.99, 0.99, out=self.p["f1"])
        np.clip(self.p["w1"], -0.99, 0.99, out=self.p["w1"])
        np.clip(self.p["w2"], -500, 500, out=self.p["w2"])
        return loss

    def error(self, xs, xn, bk, y):
        out = self.adelante(xs, xn, bk)[2]
        return float(np.mean((1 / (1 + np.exp(-out)) - y) ** 2))


def exportar(red, ruta):
    q = lambda x, s: np.clip(np.round(x * s), -32767, 32767).astype("<i2")
    with open(ruta, "wb") as f:
        f.write(b"MKNN" + struct.pack("<IIII", 4, H, KB, 1 if SCRELU else 0))
        f.write(MAPA[:32].astype(np.uint8).tobytes())
        f.write(q(red.w1_efectivo(), QA).tobytes()); f.write(q(red.p["b1"], QA).tobytes())
        f.write(q(red.p["w2"], QB).tobytes())
        for b in red.p["b2"]:
            f.write(struct.pack("<i", int(round(float(b) * QA * QB))))


def importar(red, ruta):
    """Carga una red guardada (enteros, formato 4) como punto de partida."""
    global SCRELU
    raw = open(ruta, "rb").read()
    ver, h, kb, a = struct.unpack("<IIII", raw[4:20])
    assert raw[:4] == b"MKNN" and ver == 4 and h == H and kb == KB, "red con formato distinto"
    assert np.array_equal(np.frombuffer(raw, np.uint8, 32, 20), MAPA[:32]), "red con otros cubos de rey"
    SCRELU = a == 1
    o = 52
    w1 = np.frombuffer(raw, "<i2", KB * 768 * H, o).reshape(KB * 768, H); o += KB * 768 * H * 2
    b1 = np.frombuffer(raw, "<i2", H, o); o += H * 2
    w2 = np.frombuffer(raw, "<i2", NB * 2 * H, o).reshape(NB, 2 * H); o += NB * 4 * H
    b2 = np.frombuffer(raw, "<i4", NB, o)
    # el archivo trae la suma (peso común + cubo), que llega a ±1,98. Se vuelve a partir en dos con el punto
    # medio entre cubos como peso común: así cada parte queda dentro de ±0,99 y el recorte no rompe nada
    w1 = (w1 / QA).astype(np.float32).reshape(KB, 768, H)
    f1 = np.clip((w1.max(0) + w1.min(0)) / 2, -0.99, 0.99)
    red.p["f1"] = f1
    red.p["w1"] = (w1 - f1[None]).reshape(KB * 768, H)
    red.p["b1"] = (b1 / QA).astype(np.float32)
    red.p["w2"] = (w2 / QB).astype(np.float32)
    red.p["b2"] = (b2 / (QA * QB)).astype(np.float32)


def main():
    global SCRELU, LAMBDA, H
    args = sys.argv[1:]
    desde, lr0, maximo = None, 1e-3, 0
    if "--cubos" in args:   # opción vieja (ahora siempre hay 8 salidas)
        args.remove("--cubos")
    if "--screlu" in args:
        args.remove("--screlu"); SCRELU = True
    if "--neuronas" in args:   # neuronas de la capa oculta (512 por defecto; 256 = tan rápida como la red actual)
        i = args.index("--neuronas"); H = int(args[i + 1]); del args[i:i + 2]
    for op in ("--desde", "--lr", "--lambda", "--max"):
        if op in args:
            i = args.index(op); v = args[i + 1]; del args[i:i + 2]
            if op == "--desde": desde = v
            elif op == "--lr": lr0 = float(v)
            elif op == "--lambda": LAMBDA = float(v)
            else: maximo = int(v)
    salida, minutos, archivos = args[0], float(args[1]), args[2:]
    rng = np.random.default_rng(1)
    # se lee sin pasar dos veces por la memoria: con --max, de cada archivo se toma su parte al azar
    tam = [np.memmap(a, dtype=REG, mode="r").shape[0] for a in archivos]
    total = sum(tam)
    frac = min(1.0, maximo / total) if maximo else 1.0
    d = np.empty(sum(int(t * frac) for t in tam), REG)
    o = 0
    for a, t in zip(archivos, tam):
        m = np.memmap(a, dtype=REG, mode="r")
        k = int(t * frac)
        idx = np.sort(rng.choice(t, k, replace=False)) if k < t else np.arange(t)
        d[o:o + k] = m[idx]; o += k
        del m
    rng.shuffle(d)
    nval = min(200000, len(d) // 50)
    val, d = d[:nval], d[nval:]
    print(f"posiciones: {len(d)} para entrenar, {nval} para medir · H={H} cubos de rey={KB} "
          f"{'SCReLU' if SCRELU else 'CReLU'} lambda={LAMBDA}", flush=True)
    vxs, vxn = rasgos(val); vy = objetivo(val); vb = cubo(val)
    red = Red(rng)
    if desde:
        importar(red, desde)
        print(f"arranca desde {desde}: error medición {red.error(vxs, vxn, vb, vy):.5f}", flush=True)
    t0 = time.time(); fin = t0 + minutos * 60
    epoca, vistas = 0, 0
    while time.time() < fin:
        epoca += 1
        rng.shuffle(d)
        total, nl = 0.0, 0
        for i in range(0, max(1, len(d) - LOTE + 1), LOTE):
            frac = min(1.0, (time.time() - t0) / (fin - t0))
            lr = lr0 * (0.02 + 0.98 * 0.5 * (1 + np.cos(np.pi * frac)))  # baja de a poco
            b = d[i:i + LOTE]
            xs, xn = rasgos(b)
            total += red.paso(xs, xn, cubo(b), objetivo(b), lr); nl += 1
            vistas += len(b)
            if nl % 500 == 0:
                print(f"  {vistas:,} posiciones vistas, error {total / nl:.5f} ({(time.time() - t0) / 60:.1f} min)", flush=True)
                exportar(red, salida)
            if time.time() >= fin:
                break
        if nl * LOTE < 1_000_000 and epoca % 50:  # con pocos datos, no imprimir cada vuelta
            continue
        print(f"vuelta {epoca}: error entrenamiento {total / max(1, nl):.5f}  error medición {red.error(vxs, vxn, vb, vy):.5f}  "
              f"({(time.time() - t0) / 60:.1f} min)", flush=True)
        exportar(red, salida)
    exportar(red, salida)
    print(f"final: error medición {red.error(vxs, vxn, vb, vy):.5f}, {vistas:,} posiciones vistas en {epoca} vueltas")
    # posiciones de control para comparar con el motor en C++ (desde el bando que mueve, en centipeones)
    ctl = val[:8]
    xs, xn = rasgos(ctl)
    print("CONTROL", " ".join(str(int(round(x * SCALE))) for x in red.adelante(xs, xn, cubo(ctl))[2]))
    for r in ctl:
        print("CONTROL_FEN", fen(r))


def fen(r):
    """FEN de un registro (sin enroques ni al paso: no cambian la evaluación de la red)."""
    b = ["."] * 64
    for k in range(r["n"]):
        b[r["sq"][k]] = "PNBRQKpnbrqk"[r["pc"][k]]
    filas = []
    for fila in range(7, -1, -1):
        t, v = "", 0
        for c in range(8):
            x = b[fila * 8 + c]
            if x == ".":
                v += 1
            else:
                t += (str(v) if v else "") + x; v = 0
        filas.append(t + (str(v) if v else ""))
    return "/".join(filas) + (" b" if r["stm"] else " w") + " - - 0 1"


if __name__ == "__main__":
    main()
