const { chromium } = require('playwright'); const fs = require('fs');
(async () => {
  const casos = JSON.parse(fs.readFileSync('prueba/casos.json'));
  const b = await chromium.launch(); const p = await b.newPage();
  p.on('pageerror', e => console.log('err', e.message));
  await p.goto('http://localhost:8765/index.html'); await p.waitForTimeout(800);
  let okCas = 0, totCas = 0, okTab = 0, okDet = 0, dud = 0, ms = 0;
  for (const c of casos) {
    const data = 'data:image/jpeg;base64,' + fs.readFileSync(c.archivo).toString('base64');
    const r = await p.evaluate(async (src) => { const img = new Image(); img.src = src; await img.decode(); const t = performance.now(); const r = await reconocerFoto(img); r.ms = performance.now() - t; return r; }, data);
    const got = r.casillas.join('');
    let ok = 0; for (let i = 0; i < 64; i++) ok += got[i] === c.casillas[i];
    okCas += ok; totCas += 64; if (ok === 64) okTab++; if (ok >= 56) okDet++; dud += r.dudosas.length; ms += r.ms;
    const errores = []; for (let i = 0; i < 64; i++) if (got[i] !== c.casillas[i]) errores.push(c.casillas[i] + '>' + got[i]);
    console.log(c.archivo, JSON.stringify([c.rect.x,c.rect.y,c.rect.width].map(Math.round)), JSON.stringify([r.rect.x,r.rect.y,r.rect.lado].map(Math.round)), c.set, c.girado ? 'girado' : '', ok + '/64', errores.join(' '), Math.round(r.ms) + 'ms');
  }
  console.log(`CASILLAS ${okCas}/${totCas} = ${(100 * okCas / totCas).toFixed(1)}%  TABLEROS PERFECTOS ${okTab}/${casos.length}  tiempo medio ${Math.round(ms / casos.length)}ms`);
  await b.close();
})();
