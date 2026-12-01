// Genera capturas de tableros con estilos de piezas que la red NO vio al entrenar
const { chromium } = require('playwright'); const fs = require('fs');
const SETS = ['staunty', 'cardinal', 'maestro'];
const TEMAS = [['#f0d9b5', '#b58863'], ['#dee3e6', '#8ca2ad'], ['#eeeed2', '#769656'], ['#ebecd0', '#739552'], ['#e8e0f0', '#9f90b0']];
function posAleatoria(rng) {
  const cas = Array(64).fill('.');
  const pone = (p, filtro) => { for (;;) { const i = Math.floor(rng() * 64); if (cas[i] === '.' && (!filtro || filtro(i))) { cas[i] = p; return; } } };
  pone('K'); pone('k');
  const n = 6 + Math.floor(rng() * 20);
  for (let k = 0; k < n; k++) { const p = 'PNBRQpnbrq'[Math.floor(rng() * 10)]; pone(p, (i) => !(p.toLowerCase() === 'p' && (i < 8 || i >= 56))); }
  return cas;
}
const POS = JSON.parse(fs.readFileSync('posiciones.json'));
let seed = 7; const rng = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
(async () => {
  const b = await chromium.launch(); const casos = [];
  for (let t = 0; t < 24; t++) {
    const set = SETS[t % 3], tema = TEMAS[t % TEMAS.length], cas = POS[t].split('');
    const girado = t % 4 === 3, lado = 280 + Math.floor(rng() * 420);
    const vw = t % 2 ? 390 : 1280, vh = t % 2 ? 844 : 800;
    const L = Math.min(lado, vw - 100);
    let celdas = '';
    for (let i = 0; i < 64; i++) {
      const idx = girado ? 63 - i : i, r = idx >> 3, f = idx & 7, p = cas[idx];
      const color = (r + f) % 2 ? tema[1] : tema[0];
      const img = p === '.' ? '' : `<img src="http://localhost:8766/${set}/${p === p.toUpperCase() ? 'w' : 'b'}${p.toUpperCase()}.svg" style="width:100%;height:100%">`;
      celdas += `<div style="background:${color}">${img}</div>`;
    }
    const html = `<html><body style="margin:0;background:#${t % 3 ? '302e2b' : 'ffffff'};font-family:sans-serif;color:#888">
      <div style="padding:${10 + Math.floor(rng() * 60)}px ${5 + Math.floor(rng() * 80)}px">
      <h3>Partida en vivo · Jugador1 (1850) vs Jugador2 (1790)</h3>
      <div id="tab" style="display:grid;grid-template-columns:repeat(8,1fr);grid-template-rows:repeat(8,1fr);width:${L}px;height:${L}px">${celdas}</div>
      <p>1. e4 e5 2. Cf3 Cc6 3. Ac4 ... 10:00 | 09:42</p></div></body></html>`;
    const p = await b.newPage({ viewport: { width: vw, height: vh } });
    await p.setContent(html); await p.waitForTimeout(150);
    const nombre = `prueba/caso${t}.jpg`;
    await p.screenshot({ path: nombre, fullPage: true, type: 'jpeg', quality: 60 + Math.floor(rng() * 30) });
    const bb = await p.locator('#tab').boundingBox();
    casos.push({ rect: bb, archivo: nombre, casillas: cas.join(''), set, girado });
    await p.close();
  }
  fs.writeFileSync('prueba/casos.json', JSON.stringify(casos));
  await b.close();
})();
