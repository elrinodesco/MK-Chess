// MK Chess - tablero para tocar o arrastrar piezas (ejercicios). Usa Ajedrez (ajedrez.js) para las jugadas legales.
// const t = Tablero(elemento, { alMover: (uci) => {...} });  t.poner(fen, { girado, ultima, activo, flechas });
function Tablero(el, op = {}) {
  el.classList.add("tab");
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 800 800"); svg.classList.add("tabFlechas");
  let estado = { fen: Ajedrez.INICIAL, girado: false, ultima: null, activo: false, marcas: {} }, sel = -1, arr = null;
  const P = () => Ajedrez.leerFen(estado.fen);
  const img = (p) => `piezas/${p === p.toUpperCase() ? "w" : "b"}${p.toUpperCase()}.svg`;
  function sqDeIndice(i) { const r = estado.girado ? i >> 3 : 7 - (i >> 3), f = estado.girado ? 7 - (i & 7) : i & 7; return r * 8 + f; }
  function dibujar() {
    const pos = P(), leg = sel >= 0 ? Ajedrez.legales(pos).filter((u) => Ajedrez.casilla(u.slice(0, 2)) === sel) : [];
    const dest = new Set(leg.map((u) => Ajedrez.casilla(u.slice(2, 4))));
    const ult = estado.ultima ? [Ajedrez.casilla(estado.ultima.slice(0, 2)), Ajedrez.casilla(estado.ultima.slice(2, 4))] : [];
    let h = "";
    for (let i = 0; i < 64; i++) {
      const sq = sqDeIndice(i), f = sq & 7, r = sq >> 3, p = pos.b[sq];
      const cls = ["c", (r + f) % 2 ? "l" : "d"];
      if (ult.includes(sq)) cls.push("ult");
      if (sq === sel) cls.push("sel");
      if (dest.has(sq)) cls.push("dest", p ? "ocup" : "");
      const m = estado.marcas[Ajedrez.nombre(sq)];
      h += `<div class="${cls.join(" ")}" data-sq="${sq}">` +
        (p && !(arr && arr.movio && arr.de === sq) ? `<img class="p" src="${img(p)}" alt="${p}" draggable="false">` : "") +
        (i % 8 === 0 ? `<span class="coord r">${r + 1}</span>` : "") + (i >= 56 ? `<span class="coord f">${"abcdefgh"[f]}</span>` : "") +
        (m ? `<span class="marca ${m.c}">${m.t}</span>` : "") + "</div>";
    }
    el.innerHTML = h; el.appendChild(svg);
    svg.innerHTML = (estado.flechas || []).map(([u, color]) => flecha(u, color)).join("");
    if (arr && arr.movio) el.appendChild(arr.fantasma);
  }
  function flecha(uci, color) {
    const xy = (s) => { let f = s.charCodeAt(0) - 97, r = +s[1] - 1; if (estado.girado) { f = 7 - f; r = 7 - r; } return [f * 100 + 50, (7 - r) * 100 + 50]; };
    const [x1, y1] = xy(uci.slice(0, 2)), [x2, y2] = xy(uci.slice(2, 4));
    const ang = Math.atan2(y2 - y1, x2 - x1), L = Math.hypot(x2 - x1, y2 - y1) - 30, ex = x1 + Math.cos(ang) * L, ey = y1 + Math.sin(ang) * L;
    const pt = (d, a) => `${ex + Math.cos(ang + a) * d},${ey + Math.sin(ang + a) * d}`;
    return `<line x1="${x1}" y1="${y1}" x2="${ex}" y2="${ey}" stroke="${color}" stroke-width="18" stroke-linecap="round" opacity=".85"/>` +
      `<polygon points="${x2 - Math.cos(ang) * 8},${y2 - Math.sin(ang) * 8} ${pt(34, Math.PI * 0.72)} ${pt(34, -Math.PI * 0.72)}" fill="${color}" opacity=".85"/>`;
  }
  const sqEn = (x, y) => { const c = document.elementsFromPoint(x, y).find((e) => e.parentElement === el && e.dataset.sq); return c ? +c.dataset.sq : -1; };
  const mio = (sq) => { const pos = P(), p = pos.b[sq]; return p && Ajedrez.colorDe(p) === pos.turno; };
  function intentar(de, a) {
    const pos = P(), cand = Ajedrez.legales(pos).filter((u) => Ajedrez.casilla(u.slice(0, 2)) === de && Ajedrez.casilla(u.slice(2, 4)) === a);
    if (!cand.length) return false;
    // coronación: si la jugada esperada es una coronación con esa pieza se usa esa; si no, dama
    const pref = op.coronacion ? op.coronacion(cand) : null;
    const u = cand.length > 1 ? pref || cand.find((x) => x[4] === "q") : cand[0];
    sel = -1; op.alMover && op.alMover(u); return true;
  }
  el.addEventListener("pointerdown", (e) => {
    if (!estado.activo) return;
    const sq = sqEn(e.clientX, e.clientY); if (sq < 0) return;
    if (sel >= 0 && sq !== sel && !mio(sq)) { if (intentar(sel, sq)) return; sel = -1; dibujar(); return; }
    if (!mio(sq)) { sel = -1; dibujar(); return; }
    e.preventDefault();
    const tam = el.getBoundingClientRect().width / 8, g = document.createElement("img");
    g.src = img(P().b[sq]); g.className = "fantasma"; g.style.width = g.style.height = tam + "px";
    arr = { de: sq, x0: e.clientX, y0: e.clientY, movio: false, fantasma: g, tam, yaSel: sel === sq };
    sel = sq; dibujar();
    el.setPointerCapture && el.setPointerCapture(e.pointerId);
  });
  el.addEventListener("pointermove", (e) => {
    if (!arr) return;
    if (!arr.movio && Math.hypot(e.clientX - arr.x0, e.clientY - arr.y0) < 6) return;
    if (!arr.movio) { arr.movio = true; dibujar(); }
    const r = el.getBoundingClientRect();
    arr.fantasma.style.left = e.clientX - r.left - arr.tam / 2 + "px"; arr.fantasma.style.top = e.clientY - r.top - arr.tam / 2 + "px";
  });
  const soltar = (e) => {
    if (!arr) return;
    const a = arr; arr = null;
    if (!a.movio) { if (a.yaSel) { sel = -1; } dibujar(); return; }
    const sq = sqEn(e.clientX, e.clientY);
    if (sq >= 0 && sq !== a.de && intentar(a.de, sq)) return;
    dibujar();
  };
  el.addEventListener("pointerup", soltar);
  el.addEventListener("pointercancel", () => { arr = null; dibujar(); });
  return {
    poner(fen, o = {}) { estado = { ...estado, marcas: {}, flechas: [], ...o, fen }; sel = -1; dibujar(); },
    activo(v) { estado.activo = v; if (!v) sel = -1; dibujar(); },
    flechas(l) { estado.flechas = l; dibujar(); },
    get fen() { return estado.fen; },
  };
}
// tablero chico de solo mirar (HTML), para las listas del informe
function tableroChico(fen, girado, ultima) {
  const { b } = Ajedrez.leerFen(fen);
  const ult = ultima ? [Ajedrez.casilla(ultima.slice(0, 2)), Ajedrez.casilla(ultima.slice(2, 4))] : [];
  let h = '<div class="mini">';
  for (let i = 0; i < 64; i++) {
    const r = girado ? i >> 3 : 7 - (i >> 3), f = girado ? 7 - (i & 7) : i & 7, sq = r * 8 + f, p = b[sq];
    h += `<div class="${(r + f) % 2 ? "l" : "d"}${ult.includes(sq) ? " ult" : ""}">${p ? `<img src="piezas/${p === p.toUpperCase() ? "w" : "b"}${p.toUpperCase()}.svg" alt="">` : ""}</div>`;
  }
  return h + "</div>";
}
