# Entrenar la red que reconoce piezas

1. Descargar los juegos de piezas SVG de lichess (`public/piece/<juego>/{w,b}{K,Q,R,B,N,P}.svg`) en una carpeta, un subdirectorio por juego, junto a `gen.html`.
2. Servir esa carpeta: `python3 -m http.server 8766`
3. Generar casillas sintéticas (Playwright): `node gen.js <juegos,separados,por,coma> <cantidad> <prefijo> <prob_unicode>`
   - entrenamiento: `tr_x.bin` / `tr_y.bin`; validación con juegos que no se usan al entrenar: `val_x.bin` / `val_y.bin`
4. Entrenar (solo numpy): `DATOS=carpeta/ python3 train.py 8` → `modelo_piezas.json` (copiar a `site/`)
5. Medir con capturas completas: `node hacer_pruebas.js` y luego `node evaluar.js` con la página servida en el puerto 8765.
