#!/usr/bin/env python3
"""Entrena la red neuronal de MK Chess desde cero con las posiciones de las partidas del propio motor.

  entrenar_red.py <salida red.nnue> <minutos> [--desde red.nnue] [--lr 0.001] <datos.bin>...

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
SCRELU = False         # activación: False = CReLU (versión 1 del archivo), True = SCReLU (versión 2)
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
            "w2": rng.uniform(-0.05, 0.05, 2 * H).astype(np.float32),
            "b2": np.zeros(1, np.float32),
        }
        self.m = {k: np.zeros_like(v) for k, v in self.p.items()}
        self.v = {k: np.zeros_like(v) for k, v in self.p.items()}
        self.t = 0

    def adelante(self, xs, xn):
        pre = np.concatenate([xs @ self.p["w1"], xn @ self.p["w1"]], 1) + np.tile(self.p["b1"], 2)
        h = np.clip(pre, 0, 1)
        if SCRELU:
            h = h * h
        return pre, h, h @ self.p["w2"] + self.p["b2"][0]

    def paso(self, xs, xn, y, lr):
        pre, h, out = self.adelante(xs, xn)
        p = 1 / (1 + np.exp(-out))
        loss = float(np.mean((p - y) ** 2))
        dout = (2 * (p - y) * p * (1 - p) / len(y)).astype(np.float32)
        g = {"w2": h.T @ dout, "b2": np.array([dout.sum()], np.float32)}
        dh = np.outer(dout, self.p["w2"]) * ((pre > 0) & (pre < 1))
        if SCRELU:
            dh = dh * (2 * np.clip(pre, 0, 1))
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

    def error(self, xs, xn, y):
        out = self.adelante(xs, xn)[2]
        return float(np.mean((1 / (1 + np.exp(-out)) - y) ** 2))


def exportar(red, ruta):
    q = lambda x, s: np.clip(np.round(x * s), -32767, 32767).astype("<i2")
    with open(ruta, "wb") as f:
        f.write(b"MKNN" + struct.pack("<II", 2 if SCRELU else 1, H))
        f.write(q(red.p["w1"], QA).tobytes()); f.write(q(red.p["b1"], QA).tobytes())
        f.write(q(red.p["w2"], QB).tobytes())
        f.write(struct.pack("<i", int(round(float(red.p["b2"][0]) * QA * QB))))


def importar(red, ruta):
    """Carga una red guardada (enteros) como punto de partida."""
    raw = open(ruta, "rb").read()
    assert raw[:4] == b"MKNN" and struct.unpack("<II", raw[4:12]) == (2 if SCRELU else 1, H), "red con formato distinto"
    o = 12
    w1 = np.frombuffer(raw, "<i2", 768 * H, o).reshape(768, H); o += 768 * H * 2
    b1 = np.frombuffer(raw, "<i2", H, o); o += H * 2
    w2 = np.frombuffer(raw, "<i2", 2 * H, o); o += 4 * H
    b2 = struct.unpack("<i", raw[o:o + 4])[0]
    red.p["w1"] = (w1 / QA).astype(np.float32)
    red.p["b1"] = (b1 / QA).astype(np.float32)
    red.p["w2"] = (w2 / QB).astype(np.float32)
    red.p["b2"] = np.array([b2 / (QA * QB)], np.float32)


def main():
    args = sys.argv[1:]
    desde, lr0 = None, 1e-3
    if "--desde" in args:
        i = args.index("--desde"); desde = args[i + 1]; del args[i:i + 2]
    global SCRELU
    if "--screlu" in args:
        args.remove("--screlu"); SCRELU = True
    if "--lr" in args:
        i = args.index("--lr"); lr0 = float(args[i + 1]); del args[i:i + 2]
    salida, minutos, archivos = args[0], float(args[1]), args[2:]
    rng = np.random.default_rng(1)
    d = np.concatenate([np.fromfile(a, dtype=REG) for a in archivos])
    rng.shuffle(d)
    nval = min(200000, len(d) // 50)
    val, d = d[:nval], d[nval:]
    print(f"posiciones: {len(d)} para entrenar, {nval} para medir", flush=True)
    vxs, vxn = rasgos(val); vy = objetivo(val)
    red = Red(rng)
    if desde:
        importar(red, desde)
        print(f"arranca desde {desde}: error medición {red.error(vxs, vxn, vy):.5f}", flush=True)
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
            total += red.paso(xs, xn, objetivo(b), lr); nl += 1
            if time.time() >= fin:
                break
        if nl * LOTE < 1_000_000 and epoca % 50:  # con pocos datos, no imprimir cada vuelta
            continue
        print(f"vuelta {epoca}: error entrenamiento {total / max(1, nl):.5f}  error medición {red.error(vxs, vxn, vy):.5f}  "
              f"({(time.time() - t0) / 60:.1f} min)", flush=True)
        exportar(red, salida)
    exportar(red, salida)
    # posiciones de control para comparar con el motor en C++ (desde el bando que mueve, en centipeones)
    ctl = val[:8]
    xs, xn = rasgos(ctl)
    print("CONTROL", " ".join(str(int(round(x * SCALE))) for x in red.adelante(xs, xn)[2]))


if __name__ == "__main__":
    main()
