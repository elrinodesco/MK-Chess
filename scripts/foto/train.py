import numpy as np, time, json, sys
rng = np.random.default_rng(0)
import os
D = os.environ.get('DATOS', 'datos/')
X = np.fromfile(D + 'tr_x.bin', np.uint8).reshape(-1, 32, 32, 3)
Y = np.fromfile(D + 'tr_y.bin', np.uint8).astype(np.int64)
Xv = np.fromfile(D + 'val_x.bin', np.uint8).reshape(-1, 32, 32, 3)
Yv = np.fromfile(D + 'val_y.bin', np.uint8).astype(np.int64)

def im2col(x, k=3):  # x: N,H,W,C (pad 1) -> N,H,W,k*k*C
    N, H, W, C = x.shape
    p = np.pad(x, ((0, 0), (1, 1), (1, 1), (0, 0)))
    cols = [p[:, i:i + H, j:j + W, :] for i in range(k) for j in range(k)]
    return np.concatenate(cols, axis=3)

def col2im(dcols, shape, k=3):
    N, H, W, C = shape
    dp = np.zeros((N, H + 2, W + 2, C), dcols.dtype)
    idx = 0
    for i in range(k):
        for j in range(k):
            dp[:, i:i + H, j:j + W, :] += dcols[..., idx * C:(idx + 1) * C]
            idx += 1
    return dp[:, 1:-1, 1:-1, :]

def he(*s, fan): return (rng.standard_normal(s) * np.sqrt(2 / fan)).astype(np.float32)
P = {
    'w1': he(27, 16, fan=27), 'b1': np.zeros(16, np.float32),
    'w2': he(144, 32, fan=144), 'b2': np.zeros(32, np.float32),
    'w3': he(288, 32, fan=288), 'b3': np.zeros(32, np.float32),
    'w4': he(512, 64, fan=512), 'b4': np.zeros(64, np.float32),
    'w5': he(64, 13, fan=64), 'b5': np.zeros(13, np.float32),
}

def pool(x):
    N, H, W, C = x.shape
    r = x.reshape(N, H // 2, 2, W // 2, 2, C)
    m = r.max(axis=(2, 4))
    mask = (r == m[:, :, None, :, None, :])
    return m, mask

def unpool(dm, mask):
    N, h, _, w, _, C = mask.shape
    d = mask * dm[:, :, None, :, None, :]
    return d.reshape(N, h * 2, w * 2, C)

def forward(x, train=False):
    c = {}
    a = x
    for l in (1, 2, 3):
        col = im2col(a)
        z = col @ P[f'w{l}'] + P[f'b{l}']
        r = np.maximum(z, 0)
        p, mask = pool(r)
        c[l] = (a.shape, col, z, mask)
        a = p
    f = a.reshape(len(a), -1)
    z4 = f @ P['w4'] + P['b4']; h = np.maximum(z4, 0)
    out = h @ P['w5'] + P['b5']
    c['f'] = (f, z4, h, a.shape)
    return out, c

def backward(out, y, c):
    G = {}
    e = np.exp(out - out.max(1, keepdims=True)); pr = e / e.sum(1, keepdims=True)
    loss = -np.log(pr[np.arange(len(y)), y] + 1e-9).mean()
    d = pr; d[np.arange(len(y)), y] -= 1; d /= len(y)
    f, z4, h, ashape = c['f']
    G['w5'] = h.T @ d; G['b5'] = d.sum(0)
    dh = d @ P['w5'].T * (z4 > 0)
    G['w4'] = f.T @ dh; G['b4'] = dh.sum(0)
    da = (dh @ P['w4'].T).reshape(ashape)
    for l in (3, 2, 1):
        shape, col, z, mask = c[l]
        dr = unpool(da, mask) * (z > 0)
        G[f'w{l}'] = col.reshape(-1, col.shape[-1]).T @ dr.reshape(-1, dr.shape[-1])
        G[f'b{l}'] = dr.sum((0, 1, 2))
        if l > 1:
            dcol = dr @ P[f'w{l}'].T
            da = col2im(dcol, shape)
    return loss, G

def prep(xb, aug=False):
    x = xb.astype(np.float32) / 255.0
    if aug:
        n = len(x)
        x = x * rng.uniform(0.8, 1.2, (n, 1, 1, 1)).astype(np.float32) + rng.uniform(-0.1, 0.1, (n, 1, 1, 3)).astype(np.float32)
        x += rng.normal(0, rng.uniform(0, 0.04), x.shape).astype(np.float32)
        flip = rng.random(n) < 0.5
        x[flip] = x[flip, :, ::-1]
    return x - 0.5

def accuracy(Xs, Ys):
    ok = 0
    for i in range(0, len(Xs), 1000):
        o, _ = forward(prep(Xs[i:i + 1000])); ok += (o.argmax(1) == Ys[i:i + 1000]).sum()
    return ok / len(Xs)

M = {k: np.zeros_like(v) for k, v in P.items()}; V = {k: np.zeros_like(v) for k, v in P.items()}
t, lr, B = 0, 2e-3, 128
epochs = int(sys.argv[1]) if len(sys.argv) > 1 else 4
t0 = time.time()
for ep in range(epochs):
    perm = rng.permutation(len(X))
    if ep == epochs - 1: lr *= 0.3
    tot = 0
    for bi in range(0, len(X) - B + 1, B):
        idx = perm[bi:bi + B]
        out, c = forward(prep(X[idx], True), True)
        loss, G = backward(out, Y[idx], c)
        tot += loss; t += 1
        for k in P:
            M[k] = 0.9 * M[k] + 0.1 * G[k]; V[k] = 0.999 * V[k] + 0.001 * G[k] ** 2
            P[k] -= lr * (M[k] / (1 - 0.9 ** t)) / (np.sqrt(V[k] / (1 - 0.999 ** t)) + 1e-8)
    print(f'epoca {ep+1} perdida {tot/(len(X)//B):.4f} precision_validacion {accuracy(Xv, Yv):.4f} ({time.time()-t0:.0f}s)', flush=True)
json.dump({k: [round(float(v), 5) for v in P[k].ravel()] for k in P}, open('modelo_piezas.json', 'w'))
print('entrenamiento', accuracy(X[:10000], Y[:10000]))
