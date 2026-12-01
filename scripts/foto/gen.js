const { chromium } = require('playwright'); const fs = require('fs');
const [,, sets, n, out, pu] = process.argv;
(async () => {
  const b = await chromium.launch(); const p = await b.newPage();
  await p.goto('http://localhost:8766/gen.html');
  const X = [], Y = [];
  for (let done = 0; done < +n; done += 2000) {
    const r = await p.evaluate(([s, k, pu]) => window.generar(s, k, pu), [sets.split(','), Math.min(2000, +n - done), +pu]);
    X.push(Buffer.from(r.x, 'base64')); Y.push(Buffer.from(r.y, 'base64'));
  }
  fs.writeFileSync(out + '_x.bin', Buffer.concat(X)); fs.writeFileSync(out + '_y.bin', Buffer.concat(Y));
  await b.close();
})();
