# Stockfish 19 (versión liviana para el navegador)

Estos archivos son **Stockfish 19 Lite, de un solo hilo**, compilado a WebAssembly por el
proyecto [Stockfish.js](https://github.com/nmrugg/stockfish.js) (Nathan Rugg) a partir de
[Stockfish](https://github.com/official-stockfish/Stockfish) (los desarrolladores de Stockfish).

- Origen: paquete npm `stockfish` versión 19.0.2, carpeta `bin/`
  (`stockfish-19-lite-single.js` y `stockfish-19-lite-single.wasm`), sin cambios.
- Código fuente: https://github.com/nmrugg/stockfish.js/tree/v19.0.2
- Licencia: GNU GPL versión 3 (ver `Copying.txt`).

MK Chess **no** usa Stockfish para pensar: su motor es propio (`src/`). Stockfish está acá
como un rival más para elegir en "Nueva partida" (jugar contra él, o mirar MK Chess contra
Stockfish) y para calificar las jugadas cuando en Revisar se elige "Estilo chess.com".
