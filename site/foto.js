// MK Chess - reconocer una posicion a partir de una foto o captura de pantalla
//
// 1. Busca el tablero: el cuadrado de la imagen donde las esquinas de las 64 casillas
//    alternan claro/oscuro con mas claridad.
// 2. Corta las 64 casillas y una red neuronal propia (entrenada con piezas dibujadas
//    sinteticamente) decide que hay en cada una: vacia o una de las 12 piezas.
// 3. Si las blancas quedaron arriba, gira el tablero.
const CLASES = [".", "P", "N", "B", "R", "Q", "K", "p", "n", "b", "r", "q", "k"];
let MODELO = null;

// Un lienzo que sirve tanto en la pagina como dentro de un Web Worker (OffscreenCanvas)
function lienzo(w, h) {
  if (typeof document === "undefined") return new OffscreenCanvas(w, h);
  const c = document.createElement("canvas"); c.width = w; c.height = h; return c;
}

async function cargarModeloPiezas() {
  if (!MODELO) {
    const m = await (await fetch("modelo_piezas.json?v=" + (typeof VERSION !== "undefined" ? VERSION : ""))).json();
    MODELO = {};
    for (const k in m) MODELO[k] = Float32Array.from(m[k]);
  }
  return MODELO;
}

function conv3x3(inp, H, W, C, w, b, O) {
  const out = new Float32Array(H * W * O);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const base = (y * W + x) * O;
      for (let o = 0; o < O; o++) out[base + o] = b[o];
      for (let i = 0; i < 3; i++) {
        const yy = y + i - 1;
        if (yy < 0 || yy >= H) continue;
        for (let j = 0; j < 3; j++) {
          const xx = x + j - 1;
          if (xx < 0 || xx >= W) continue;
          const ib = (yy * W + xx) * C, wb = (i * 3 + j) * C;
          for (let c = 0; c < C; c++) {
            const v = inp[ib + c];
            if (v === 0) continue;
            const wr = (wb + c) * O;
            for (let o = 0; o < O; o++) out[base + o] += v * w[wr + o];
          }
        }
      }
      for (let o = 0; o < O; o++) if (out[base + o] < 0) out[base + o] = 0;  // ReLU
    }
  return out;
}

function pool2(inp, H, W, C) {
  const h = H >> 1, w = W >> 1, out = new Float32Array(h * w * C);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      for (let c = 0; c < C; c++) {
        const a = inp[((2 * y) * W + 2 * x) * C + c], b = inp[((2 * y) * W + 2 * x + 1) * C + c];
        const d = inp[((2 * y + 1) * W + 2 * x) * C + c], e = inp[((2 * y + 1) * W + 2 * x + 1) * C + c];
        out[(y * w + x) * C + c] = Math.max(a, b, d, e);
      }
  return out;
}

function dense(inp, w, b, O, relu) {
  const out = Float32Array.from(b);
  for (let k = 0; k < inp.length; k++) {
    const v = inp[k];
    if (v === 0) continue;
    for (let o = 0; o < O; o++) out[o] += v * w[k * O + o];
  }
  if (relu) for (let o = 0; o < O; o++) if (out[o] < 0) out[o] = 0;
  return out;
}

// pix: Uint8ClampedArray RGBA de 32x32. Devuelve probabilidades de las 13 clases.
function clasificarCasilla(pix) {
  const M = MODELO;
  let x = new Float32Array(32 * 32 * 3);
  for (let i = 0, k = 0; i < pix.length; i += 4) {
    x[k++] = pix[i] / 255 - 0.5; x[k++] = pix[i + 1] / 255 - 0.5; x[k++] = pix[i + 2] / 255 - 0.5;
  }
  x = pool2(conv3x3(x, 32, 32, 3, M.w1, M.b1, 16), 32, 32, 16);
  x = pool2(conv3x3(x, 16, 16, 16, M.w2, M.b2, 32), 16, 16, 32);
  x = pool2(conv3x3(x, 8, 8, 32, M.w3, M.b3, 32), 8, 8, 32);
  x = dense(x, M.w4, M.b4, 64, true);
  const z = dense(x, M.w5, M.b5, 13, false);
  const mx = Math.max(...z), e = z.map((v) => Math.exp(v - mx)), s = e.reduce((a, b) => a + b, 0);
  return e.map((v) => v / s);
}

function grises(img, maxLado) {
  const k = Math.min(1, maxLado / Math.max(img.width, img.height));
  const w = Math.max(1, Math.round(img.width * k)), h = Math.max(1, Math.round(img.height * k));
  const c = lienzo(w, h);
  const g = c.getContext("2d", { willReadFrequently: true });
  g.drawImage(img, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h).data, out = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) out[i] = 0.299 * d[4 * i] + 0.587 * d[4 * i + 1] + 0.114 * d[4 * i + 2];
  return { gris: out, w, h, k };
}

// Puntaje de "tablero" para un cuadrado (x, y, lado): cada fila y cada columna de las 8
// tiene que alternar claro/oscuro. Se toma la peor, asi un cuadrado corrido una casilla
// (que incluye una franja de fondo) puntua mal.
const _v = new Float32Array(64);
function puntaje(G, W, x, y, s, estricto) {
  const q = s / 8, m = q * 0.14;
  for (let i = 0; i < 8; i++)
    for (let j = 0; j < 8; j++) {
      const x0 = x + j * q, y0 = y + i * q;
      // promedio de las 4 esquinas internas (las piezas casi nunca las tocan)
      _v[i * 8 + j] = (G[((y0 + m) | 0) * W + ((x0 + m) | 0)] + G[((y0 + m) | 0) * W + ((x0 + q - m) | 0)] +
                       G[((y0 + q - m) | 0) * W + ((x0 + m) | 0)] + G[((y0 + q - m) | 0) * W + ((x0 + q - m) | 0)]) / 4;
    }
  let tot = 0;
  for (let i = 0; i < 64; i++) tot += (((i >> 3) + i) & 1) ? -_v[i] : _v[i];
  if (!estricto) {
    // version rapida: contraste global entre casillas "claras" y "oscuras"
    let s0 = 0, s1 = 0, ss0 = 0, ss1 = 0;
    for (let i = 0; i < 64; i++) { const v = _v[i]; if (((i >> 3) + i) & 1) { s1 += v; ss1 += v * v; } else { s0 += v; ss0 += v * v; } }
    const m0 = s0 / 32, m1 = s1 / 32;
    return Math.abs(m0 - m1) / (Math.sqrt(Math.max(0, ss0 / 32 - m0 * m0) + Math.max(0, ss1 / 32 - m1 * m1)) + 6);
  }
  const signo = tot >= 0 ? 1 : -1;
  let peor = Infinity, sum = 0, sum2 = 0;
  for (let i = 0; i < 8; i++) {
    let df = 0, dc = 0;
    for (let j = 0; j < 8; j++) {
      const a = _v[i * 8 + j], b = _v[j * 8 + i];
      df += ((i + j) & 1) ? -a : a;
      dc += ((i + j) & 1) ? -b : b;
      sum += a; sum2 += a * a;
    }
    peor = Math.min(peor, signo * df / 4, signo * dc / 4);
  }
  const media = sum / 64, desv = Math.sqrt(Math.max(0, sum2 / 64 - media * media));
  return peor / (desv + 6);
}

function detectarTablero(img) {
  // 1) busqueda gruesa en imagen chica: donde las esquinas de las casillas alternan claro/oscuro
  const A = grises(img, 260);
  let mejor = { p: -1 };
  const minLado = Math.floor(Math.min(A.w, A.h) * 0.25);
  for (let s = Math.min(A.w, A.h) - 1; s >= minLado; s--)
    for (let y = 0; y + s < A.h; y += 2)
      for (let x = 0; x + s < A.w; x += 2) {
        const p = puntaje(A.gris, A.w, x, y, s);
        if (p > mejor.p * 1.0001) mejor = { p, x, y, s };
      }
  // 2) ajuste fino: los bordes entre casillas forman 9 lineas parejas en cada direccion
  const B = grises(img, 1100), f = B.k / A.k;
  const x0 = mejor.x * f, y0 = mejor.y * f, s0 = mejor.s * f;
  const fx = ajustarLineas(B, x0, y0, s0, true), fy = ajustarLineas(B, y0, x0, s0, false);
  // la grilla de lineas no distingue un corrimiento de una casilla entera: lo decide el puntaje
  let fin = null;
  for (let kx = -1; kx <= 1; kx++)
    for (let ky = -1; ky <= 1; ky++) {
      const x = fx.ini + kx * fx.paso, y = fy.ini + ky * fy.paso, s = 4 * (fx.paso + fy.paso);
      if (x < 0 || y < 0 || x + 8 * fx.paso >= B.w || y + 8 * fy.paso >= B.h) continue;
      const p = puntaje(B.gris, B.w, x, y, s, true);
      if (!fin || p > fin.p) fin = { p, x, y };
    }
  if (!fin) fin = { p: mejor.p, x: fx.ini, y: fy.ini };
  return { x: fin.x / B.k, y: fin.y / B.k, ladoX: fx.paso * 8 / B.k, ladoY: fy.paso * 8 / B.k,
           lado: (fx.paso + fy.paso) * 4 / B.k, confianza: fin.p };
}

// Perfil de bordes a lo largo de un eje y mejor grilla de 9 lineas sobre ese perfil
function ajustarLineas(B, ini, otro, s, vertical) {
  const W = B.w, H = B.h, G = B.gris, q = s / 8;
  const largo = vertical ? W : H, ancho = vertical ? H : W;
  const desde = Math.max(0, Math.floor(otro + s * 0.05)), hasta = Math.min(ancho - 1, Math.ceil(otro + s * 0.95));
  const perfil = new Float32Array(largo);
  for (let a = Math.max(1, Math.floor(ini - 2 * q)); a < Math.min(largo - 1, Math.ceil(ini + s + 2 * q)); a++) {
    let t = 0;
    for (let b = desde; b <= hasta; b++)
      t += vertical ? Math.abs(G[b * W + a + 1] - G[b * W + a - 1]) : Math.abs(G[(a + 1) * W + b] - G[(a - 1) * W + b]);
    perfil[a] = t;
  }
  const v = (pos) => { const i = Math.floor(pos); return i < 1 || i >= largo - 1 ? 0 : Math.max(perfil[i], perfil[i + 1]); };
  let mejor = { p: -1, ini, paso: q };
  for (let pq = q * 0.9; pq <= q * 1.1; pq += Math.max(0.25, q * 0.004))
    for (let x = ini - q * 0.6; x <= ini + q * 0.6; x += 0.5) {
      let p = 0.5 * (v(x) + v(x + 8 * pq));
      for (let k = 1; k < 8; k++) p += v(x + k * pq);
      if (p > mejor.p) mejor = { p, ini: x, paso: pq };
    }
  return mejor;
}

// Devuelve { casillas: [64 letras, fila 8 primero], rect, girado, dudosas }
async function reconocerFoto(img, rect) {
  await cargarModeloPiezas();
  rect = rect || detectarTablero(img);
  const qx = (rect.ladoX || rect.lado) / 8, qy = (rect.ladoY || rect.lado) / 8;
  const c = lienzo(32, 32);
  const g = c.getContext("2d", { willReadFrequently: true });
  g.imageSmoothingEnabled = true; g.imageSmoothingQuality = "high";
  let casillas = [], dudosas = [];
  for (let i = 0; i < 64; i++) {
    const fila = i >> 3, col = i & 7;
    g.clearRect(0, 0, 32, 32);
    g.drawImage(img, rect.x + col * qx, rect.y + fila * qy, qx, qy, 0, 0, 32, 32);
    const pr = clasificarCasilla(g.getImageData(0, 0, 32, 32).data);
    let k = 0;
    for (let j = 1; j < 13; j++) if (pr[j] > pr[k]) k = j;
    casillas.push(CLASES[k]);
    if (pr[k] < 0.8) dudosas.push(i);
  }
  // orientacion: normalmente las blancas se ven desde abajo. Se gira solo si hay mas
  // indicios de lo contrario: peones en su fila inicial, reyes cerca de su lado, peones
  // blancos "por encima" de los negros.
  const fila = (i) => i >> 3;
  let normal = 0, alreves = 0, tb = 0, nb = 0, tn = 0, nn = 0;
  casillas.forEach((p, i) => {
    const r = fila(i);
    if (p === "P") { if (r === 6) normal++; if (r === 1) alreves++; tb += r; nb++; }
    if (p === "p") { if (r === 1) normal++; if (r === 6) alreves++; tn += r; nn++; }
    if (p === "K") { if (r >= 6) normal++; if (r <= 1) alreves++; }
    if (p === "k") { if (r <= 1) normal++; if (r >= 6) alreves++; }
  });
  if (nb && nn) { const d = tb / nb - tn / nn; if (d > 0.5) normal += 1.5; if (d < -0.5) alreves += 1.5; }
  const girado = alreves > normal;
  if (girado) { casillas = casillas.reverse(); dudosas = dudosas.map((i) => 63 - i); }
  return { casillas, rect, girado, dudosas };
}

function casillasAFen(cas, turno) {
  let fen = "";
  for (let r = 0; r < 8; r++) {
    let vacias = 0;
    for (let f = 0; f < 8; f++) {
      const p = cas[r * 8 + f];
      if (p === ".") { vacias++; continue; }
      if (vacias) { fen += vacias; vacias = 0; }
      fen += p;
    }
    if (vacias) fen += vacias;
    if (r < 7) fen += "/";
  }
  // enroques posibles si rey y torre estan en su casilla original
  let enr = "";
  if (cas[60] === "K" && cas[63] === "R") enr += "K";
  if (cas[60] === "K" && cas[56] === "R") enr += "Q";
  if (cas[4] === "k" && cas[7] === "r") enr += "k";
  if (cas[4] === "k" && cas[0] === "r") enr += "q";
  return `${fen} ${turno} ${enr || "-"} - 0 1`;
}
