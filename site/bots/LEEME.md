# Otros motores para jugar en contra

MK Chess **no** usa ninguno de estos motores para pensar: su motor es propio (`src/`). Están acá
solamente como rivales para elegir en "Nueva partida" (jugar contra ellos, o mirar MK Chess contra
ellos). Cada uno corre en su propio Web Worker en el aparato de quien juega y se baja recién la
primera vez que alguien lo elige. Ninguno tiene un ELO medido por nosotros.

| Carpeta | Motor | Origen (sin cambios) | Licencia |
| --- | --- | --- | --- |
| `stockfish10/` | Stockfish 10 (2018, evaluación clásica) compilado a WebAssembly por lichess (Niklas Fiekas) | paquete npm `stockfish.js` 10.0.2: `stockfish.wasm.js` y `stockfish.wasm`. Código: https://github.com/niklasf/stockfish.js | GNU GPL v3 (`stockfish10/Copying.txt`) |
| `frozenight/` | Frozenight (MinusKelvin, Rust, red neuronal propia), commit `f4d5a00725b2` | paquete npm `chess-engine-kit` 0.1.0, carpeta `dist/assets/frozenight/` (worker y wasm). Código: https://github.com/MinusKelvin/frozenight y https://github.com/sximn/chess-engine-kit | MIT / Apache 2.0 (`frozenight/LICENSE-*.txt`, `frozenight/THIRD-PARTY-NOTICES.txt`) |
| `jsce/` | JS Chess Engine (Josef Jadrny, minimax en JavaScript) | paquete npm `js-chess-engine` 2.4.6, `dist/js-chess-engine.js`. `jsce/worker.js` es nuestro (lo hace correr en un worker) | MIT (`jsce/LICENSE`) |

Stockfish 19 Lite está en `site/stockfish/` (ver su `LEEME.md`).
