#!/usr/bin/env python3
"""Entrena la red neuronal de MK Chess desde cero con las posiciones de las partidas del propio motor.

  entrenar_red.py <salida red.nnue> <minutos> [--desde red.nnue] [--lr 0.001] [--cubos] <datos.bin>...

Con --cubos, la red tiene 8 salidas y usa una u otra según cuántas piezas quedan en el tablero
(apertura, medio juego, final...). Se guarda en el formato 3.

Con --desde, la red nueva arranca desde una red ya entrenada (la actual) y sigue aprendiendo.

Los datos salen de `mkchess redbin` (registros de 72 bytes). Para cada posición la red aprende a
predecir una mezcla de lo que dijo la búsqueda (puntaje) y de cómo terminó la partida (resultado).
Sin GPU: todo con numpy/scipy. Al final se guarda en enteros (la misma cuenta que hace el motor en C++) en red.nnue.
"""
import struct, sys, time
import numpy as np
import scipy.sparse as sp

H, QA, QB, SCALE = 256, 255, 64, 400
LAMBDA = 0.75          # peso del puntaje de la búsqueda frente al resultado de la partida
LOTE = 16384
NB = 8                 # salidas por cantidad de piezas (con --cubos)
CUBOS = False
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
        s = np.where(persp == 1, sq ^ 56, sq)
        f = (((c != persp) * 6 + pt) * 64 + s)[k]
        out.append(sp.csr_matrix((np.ones(len(f), np.float32), f, filas), shape=(n, 768)))
    return out


def cubo(d):
    """Qué salida usa cada posición: (piezas - 2) / 4, entre 0 y NB-1 (igual que en el motor)."""
    if not CUBOS:
        return np.zeros(len(d), np.int64)
    return np.clip((d["n"].astype(np.int64) - 2) // 4, 0, NB - 1)


def objetivo(d):
    sc = d["score"].astype(np.float32)
    res = d["res"].astype(np.float32) / 2
    return LAMBDA / (1 + np.exp(-sc / 400)) + (1 - LAMBDA) * res


class Red:
    """768 -> 2 x H (recortada entre 0 y 1) -> 1, con Adam escrito a mano."""
    def __init__(self, rng):
        self.p = {
            "w1": rng.uniform(-0.08, 0.08, (768, H)).astype(np.float32),
            "b1": np.full(H, 0.1, np.float32),
            "w2": rng.uniform(-0.05, 0.05, (NB if CUBOS else 1, 2 * H)).astype(np.float32),
            "b2": np.zeros(NB if CUBOS else 1, np.float32),
        }
        self.m = {k: np.zeros_like(v) for k, v in self.p.items()}
        self.v = {k: np.zeros_like(v) for k, v in self.p.items()}
        self.t = 0

    def adelante(self, xs, xn, bk):
        pre = np.concatenate([xs @ self.p["w1"], xn @ self.p["w1"]], 1) + np.tile(self.p["b1"], 2)
        h = np.clip(pre, 0, 1)
        return pre, h, np.einsum("ij,ij->i", h, self.p["w2"][bk]) + self.p["b2"][bk]

    def paso(self, xs, xn, bk, y, lr):
        pre, h, out = self.adelante(xs, xn, bk)
        p = 1 / (1 + np.exp(-out))
        loss = float(np.mean((p - y) ** 2))
        dout = (2 * (p - y) * p * (1 - p) / len(y)).astype(np.float32)
        nb = len(self.p["b2"])
        uno = sp.csr_matrix((np.ones(len(bk), np.float32), (bk, np.arange(len(bk)))), shape=(nb, len(bk)))
        g = {"w2": np.asarray(uno @ (h * dout[:, None])), "b2": np.asarray(uno @ dout).ravel().astype(np.float32)}
        dh = dout[:, None] * self.p["w2"][bk] * ((pre > 0) & (pre < 1))
        ds, dn = dh[:, :H], dh[:, H:]
        g["b1"] = ds.sum(0) + dn.sum(0)
        g["w1"] = np.asarray(xs.T @ ds) + np.asarray(xn.T @ dn)
        self.t += 1
        for k in self.p:
            self.m[k] = 0.9 * self.m[k] + 0.1 * g[k]
            self.v[k] = 0.999 * self.v[k] + 0.001 * g[k] * g[k]
            mh = self.m[k] / (1 - 0.9 ** self.t)
            vh = self.v[k] / (1 - 0.999 ** self.t)
            self.p[k] -= (lr * mh / (np.sqrt(vh) + 1e-8)).astype(np.float32)
        np.clip(self.p["w1"], -1.98, 1.98, out=self.p["w1"])  # que entre en enteros de 16 bits
        return loss

    def error(self, xs, xn, bk, y):
        out = self.adelante(xs, xn, bk)[2]
        return float(np.mean((1 / (1 + np.exp(-out)) - y) ** 2))


def exportar(red, ruta):
    q = lambda x, s: np.clip(np.round(x * s), -32767, 32767).astype("<i2")
    with open(ruta, "wb") as f:
        f.write(b"MKNN" + struct.pack("<II", 3 if CUBOS else 1, H))
        f.write(q(red.p["w1"], QA).tobytes()); f.write(q(red.p["b1"], QA).tobytes())
        f.write(q(red.p["w2"], QB).tobytes())
        for b in red.p["b2"]:
            f.write(struct.pack("<i", int(round(float(b) * QA * QB))))


def importar(red, ruta):
    """Carga una red guardada (enteros) como punto de partida."""
    raw = open(ruta, "rb").read()
    ver, h = struct.unpack("<II", raw[4:12])
    assert raw[:4] == b"MKNN" and ver in (1, 3) and h == H, "red con formato distinto"
    nb = NB if ver == 3 else 1
    assert nb == 1 or CUBOS, "esa red tiene 8 salidas: entrenar con --cubos"
    o = 12
    w1 = np.frombuffer(raw, "<i2", 768 * H, o).reshape(768, H); o += 768 * H * 2
    b1 = np.frombuffer(raw, "<i2", H, o); o += H * 2
    w2 = np.frombuffer(raw, "<i2", nb * 2 * H, o).reshape(nb, 2 * H); o += nb * 4 * H
    b2 = np.frombuffer(raw, "<i4", nb, o)
    red.p["w1"] = (w1 / QA).astype(np.float32)
    red.p["b1"] = (b1 / QA).astype(np.float32)
    # una red de una sola salida se copia a las 8 salidas (después cada una aprende lo suyo)
    red.p["w2"] = np.repeat(w2 / QB, len(red.p["b2"]) // nb, 0).astype(np.float32)
    red.p["b2"] = np.repeat(b2 / (QA * QB), len(red.p["b2"]) // nb).astype(np.float32)


def main():
    global CUBOS, LAMBDA
    args = sys.argv[1:]
    desde, lr0 = None, 1e-3
    if "--cubos" in args:
        args.remove("--cubos"); CUBOS = True
    if "--desde" in args:
        i = args.index("--desde"); desde = args[i + 1]; del args[i:i + 2]
    if "--lr" in args:
        i = args.index("--lr"); lr0 = float(args[i + 1]); del args[i:i + 2]
    if "--lambda" in args:   # cuánto pesa el puntaje de la búsqueda frente al resultado (0 = solo resultados)
        i = args.index("--lambda"); LAMBDA = float(args[i + 1]); del args[i:i + 2]
    salida, minutos, archivos = args[0], float(args[1]), args[2:]
    rng = np.random.default_rng(1)
    d = np.concatenate([np.fromfile(a, dtype=REG) for a in archivos])
    rng.shuffle(d)
    nval = min(200000, len(d) // 50)
    val, d = d[:nval], d[nval:]
    print(f"posiciones: {len(d)} para entrenar, {nval} para medir", flush=True)
    vxs, vxn = rasgos(val); vy = objetivo(val); vb = cubo(val)
    red = Red(rng)
    if desde:
        importar(red, desde)
        print(f"arranca desde {desde}: error medición {red.error(vxs, vxn, vb, vy):.5f}", flush=True)
    t0 = time.time(); fin = t0 + minutos * 60
    epoca = 0
    while time.time() < fin:
        epoca += 1
        rng.shuffle(d)
        total, nl = 0.0, 0
        for i in range(0, max(1, len(d) - LOTE + 1), LOTE):
            frac = min(1.0, (time.time() - t0) / (fin - t0))
            lr = lr0 * (0.05 + 0.95 * 0.5 * (1 + np.cos(np.pi * frac)))  # baja de a poco
            b = d[i:i + LOTE]
            xs, xn = rasgos(b)
            total += red.paso(xs, xn, cubo(b), objetivo(b), lr); nl += 1
            if time.time() >= fin:
                break
        if nl * LOTE < 1_000_000 and epoca % 50:  # con pocos datos, no imprimir cada vuelta
            continue
        print(f"vuelta {epoca}: error entrenamiento {total / max(1, nl):.5f}  error medición {red.error(vxs, vxn, vb, vy):.5f}  "
              f"({(time.time() - t0) / 60:.1f} min)", flush=True)
        exportar(red, salida)
    exportar(red, salida)
    # posiciones de control para comparar con el motor en C++ (desde el bando que mueve, en centipeones)
    ctl = val[:8]
    xs, xn = rasgos(ctl)
    print("CONTROL", " ".join(str(int(round(x * SCALE))) for x in red.adelante(xs, xn, cubo(ctl))[2]))


if __name__ == "__main__":
    main()
