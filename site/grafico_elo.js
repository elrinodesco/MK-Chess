// Gráfico del ELO de MK Chess a lo largo del tiempo (lo usan index.html y ayudar.html).
// Dibuja solo datos medidos tal cual están en data/elo_externo.json o data/elo.json: nada inventado ni suavizado.
//   graficoElo(svg, info, puntos, opciones)
//   puntos: [{ fecha, elo, error?, version?, partidas? }]
//   opciones: { alto, vacio, conBanda }
// Tocando o pasando el dedo por el gráfico se ve cada medición en "info" (un elemento de texto).
(function () {
  const C = { linea: "#f3c34d", banda: "rgba(243,195,77,.16)", grilla: "#2c3266", texto: "#a3a8d3", fondo: "#1b1f40", cruz: "#6b72b8" };
  const fechaCorta = (t) => new Date(t).toLocaleDateString("es-AR", { day: "numeric", month: "short" });
  const fechaLarga = (t) => new Date(t).toLocaleString("es-AR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const n = (x) => Number(x).toLocaleString("es-AR");

  function textoPunto(p) {
    let t = `<b>${Math.round(p.elo)}</b>`;
    if (p.error != null) t += ` ± ${Math.round(p.error)}`;
    t += ` · ${fechaLarga(p.fecha)}`;
    if (p.version != null) t += ` · motor v${p.version}`;
    if (p.partidas) t += ` · ${n(p.partidas)} partidas`;
    return t;
  }

  window.graficoElo = function (svg, info, puntos, op) {
    op = op || {};
    const W = svg.clientWidth || svg.parentNode.clientWidth || 500, H = op.alto || 220;
    const m = { l: 46, r: 14, t: 14, b: 28 };
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    svg.style.height = H + "px";
    const ps = (puntos || []).filter((p) => p && p.fecha && Number.isFinite(p.elo)).slice().sort((a, b) => new Date(a.fecha) - new Date(b.fecha));
    if (ps.length < 2) {
      svg.innerHTML = `<text x="${W / 2}" y="${H / 2}" fill="${C.texto}" text-anchor="middle" font-size="13">${op.vacio || "Todavía no hay mediciones suficientes."}</text>`;
      if (info) info.innerHTML = "";
      return;
    }
    const banda = op.conBanda && ps.every((p) => p.error != null);
    const xs = ps.map((p) => new Date(p.fecha).getTime());
    const bajo = ps.map((p) => p.elo - (banda ? p.error : 0)), alto = ps.map((p) => p.elo + (banda ? p.error : 0));
    let x0 = xs[0], x1 = xs[xs.length - 1]; if (x1 === x0) x1 = x0 + 1;
    // eje vertical con números redondos
    const rango = Math.max(...alto) - Math.min(...bajo);
    const paso = [10, 20, 25, 50, 100, 200, 250, 500].find((s) => rango / s <= 5) || 1000;
    const y0 = Math.floor(Math.min(...bajo) / paso) * paso, y1 = Math.max(y0 + paso, Math.ceil(Math.max(...alto) / paso) * paso);
    const X = (x) => m.l + (x - x0) / (x1 - x0) * (W - m.l - m.r);
    const Y = (y) => H - m.b - (y - y0) / (y1 - y0) * (H - m.t - m.b);

    let s = "";
    for (let y = y0; y <= y1 + 1e-9; y += paso)
      s += `<line x1="${m.l}" x2="${W - m.r}" y1="${Y(y)}" y2="${Y(y)}" stroke="${C.grilla}"/><text x="${m.l - 7}" y="${Y(y) + 4}" fill="${C.texto}" font-size="11" text-anchor="end">${y}</text>`;
    // fechas abajo: hasta 5, sin pisarse
    const nf = Math.max(2, Math.min(5, Math.floor((W - m.l - m.r) / 80)));
    for (let k = 0; k < nf; k++) {
      const t = x0 + (x1 - x0) * k / (nf - 1);
      s += `<text x="${X(t)}" y="${H - 8}" fill="${C.texto}" font-size="11" text-anchor="${k === 0 ? "start" : k === nf - 1 ? "end" : "middle"}">${fechaCorta(t)}</text>`;
    }
    if (banda) {
      const arriba = ps.map((p, i) => `${X(xs[i])},${Y(alto[i])}`), abajo = ps.map((p, i) => `${X(xs[i])},${Y(bajo[i])}`).reverse();
      s += `<polygon fill="${C.banda}" points="${arriba.concat(abajo).join(" ")}"/>`;
    }
    s += `<polyline fill="none" stroke="${C.linea}" stroke-width="2" stroke-linejoin="round" points="${ps.map((p, i) => X(xs[i]) + "," + Y(p.elo)).join(" ")}"/>`;
    const r = ps.length > 60 ? 2 : 4;
    ps.forEach((p, i) => { s += `<circle cx="${X(xs[i])}" cy="${Y(p.elo)}" r="${r}" fill="${C.linea}" stroke="${C.fondo}" stroke-width="2"/>`; });
    s += `<line class="cruz" x1="0" x2="0" y1="${m.t}" y2="${H - m.b}" stroke="${C.cruz}" stroke-dasharray="3 3" visibility="hidden"/>`;
    s += `<circle class="marca" r="6" fill="${C.linea}" stroke="${C.fondo}" stroke-width="2" visibility="hidden"/>`;
    s += `<rect x="${m.l}" y="0" width="${W - m.l - m.r}" height="${H}" fill="transparent" style="cursor:crosshair"/>`;
    svg.innerHTML = s;

    const ultimo = ps[ps.length - 1];
    const textoBase = (op.prefijo || "Última medición: ") + textoPunto(ultimo);
    if (info) info.innerHTML = textoBase;
    const cruz = svg.querySelector(".cruz"), marca = svg.querySelector(".marca");
    const elegir = (ev) => {
      const caja = svg.getBoundingClientRect();
      const px = (ev.clientX - caja.left) * (W / caja.width);
      let mejor = 0;
      xs.forEach((x, i) => { if (Math.abs(X(x) - px) < Math.abs(X(xs[mejor]) - px)) mejor = i; });
      const p = ps[mejor], cx = X(xs[mejor]);
      cruz.setAttribute("x1", cx); cruz.setAttribute("x2", cx); cruz.setAttribute("visibility", "visible");
      marca.setAttribute("cx", cx); marca.setAttribute("cy", Y(p.elo)); marca.setAttribute("visibility", "visible");
      if (info) info.innerHTML = textoPunto(p);
    };
    const soltar = () => { cruz.setAttribute("visibility", "hidden"); marca.setAttribute("visibility", "hidden"); if (info) info.innerHTML = textoBase; };
    svg.onpointerdown = svg.onpointermove = elegir;
    svg.onpointerleave = (ev) => { if (ev.pointerType === "mouse") soltar(); };  // con el dedo queda marcada la última que tocaste
    svg.style.touchAction = "pan-y";
  };
})();
