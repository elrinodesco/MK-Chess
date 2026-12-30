# MK Chess

Motor de ajedrez propio, escrito desde cero en C++, que aprende jugando contra sí mismo.

## Estado

- [x] Hito 1: generador de jugadas (bitboards + magic bitboards), FEN, búsqueda alfa-beta, protocolo UCI
- [x] Hito 1b: jugar contra el motor desde el navegador (WebAssembly, carpeta `site/`)
- [x] Hito 3a: bucle de autoaprendizaje en GitHub Actions y ELO en vivo
- [x] Hito 2: cargar una posición desde una foto o captura (red neuronal propia, `site/foto.js`)
- [ ] Hito 3b: evaluación con red neuronal (NNUE)

## Cómo aprende

Cada ronda (workflow `Entrenar`, un poco más de una hora, y arranca la siguiente al terminar):

1. **Partidas contra sí mismo:** hasta 16 máquinas juegan durante una hora desde aperturas aleatorias.
2. **Guardado:** las posiciones van al release `datos-red`.

Cada unas 6 horas, `Entrenar la red larga` (`comparar-recetas.yml`):

1. **Entrena** tres redes con las partidas más recientes (4,5 horas cada una) y las junta en una.
2. **Prueba:** la red nueva juega con reloj contra la actual en 12 máquinas (`probar.yml`).
3. **Registro:** si gana y no comete más errores graves, pasa a ser la oficial y su ELO se suma en `data/elo.json`.
   Entre o no, su resultado queda en `data/redes_probadas.json`.

El ELO es **interno**: la versión 0 vale 1000 y cada versión suma lo que le ganó a la anterior.
Sirve para ver si el motor mejora, pero no es comparable con el ELO FIDE ni con listas de motores.

## Comandos de entrenamiento

```sh
./mkchess selfplay datos.txt <partidas> <nodos> <semilla> [pesos] [segundos]
./mkchess tune nuevos.txt <pesos_actuales> <epocas> datos*.txt
./mkchess match nuevos.txt weights.txt <pares> <nodos> <semilla> [elo0 elo1] [segundos]
./mkchess humano <partidas> <ms> [semilla]   # mide el modo "movimiento humano" contra el modo IA
./scripts/perft.sh     # verifica el generador de jugadas
make wasm              # versión para el navegador (site/mkchess.wasm)
```

## Compilar y usar

```sh
make
./mkchess            # modo UCI (para Arena, Cute Chess, etc.)
./mkchess bench      # prueba de velocidad
```

Comandos extra en modo UCI: `d` (muestra el tablero), `eval`, `perft N`.

## Principios

- Todo el código del motor es propio: no se llama a ninguna API ni a otro motor para decidir jugadas.
- La evaluación es una función con pesos aprendibles; los valores iniciales son reglas simples escritas a mano
  y el motor los mejora a partir de sus propias partidas.

## Jugar sin conexión

La página se guarda en el aparato la primera vez que se abre (`site/sw.js`, `site/sin_conexion.js`) y después
abre y juega sin internet. Al publicar, `scripts/preparar_offline.py` anota la huella de cada archivo: con internet
siempre se ve la última publicación y se bajan solo los archivos que cambiaron.

## Foto a FEN

La página busca el tablero en la imagen (el cuadrado donde las casillas alternan claro/oscuro),
corta las 64 casillas y una red neuronal convolucional pequeña decide qué hay en cada una.
La red se entrenó desde cero (`scripts/foto/`) con casillas generadas sintéticamente usando
juegos de piezas de código abierto del proyecto lichess (`public/piece`), con colores de tablero,
tamaños, desplazamientos, resaltados y desenfoques aleatorios. Tres juegos de piezas se dejan
afuera del entrenamiento para medir cómo funciona con estilos que nunca vio.
Las casillas dudosas se marcan en rojo para corregirlas a mano antes de usar la posición.

## Movimiento IA y movimiento humano

Al empezar una partida (o una simulación) se elige cómo mueve el motor:

- **Movimiento IA**: juega siempre la jugada que su búsqueda encuentra como la más fuerte.
- **Movimiento humano** (`src/humano.cpp`): hace la misma búsqueda que el modo IA y además mira
  las otras 3 mejores jugadas y lo que se ve a 2 jugadas de profundidad ("a simple vista").
  Entre las jugadas que pierden muy poco frente a la mejor, sortea con más peso las que un humano
  fuerte jugaría: las que se ven a simple vista, las recapturas, enrocar y desarrollar en la
  apertura, y cambiar piezas cuando va ganando. Nunca cambia un mate ni pasa de ganar a no ganar,
  y la elegida se verifica con otra búsqueda: si no aguanta, juega la del modo IA.
  Es parecido en espíritu a Maia (Lichess/Cornell), pero sin red entrenada con partidas humanas.
  Cuánta fuerza pierde se mide con `./mkchess humano`.

## Traer partidas de chess.com y Lichess

En **Revisar** se pone el usuario de chess.com o Lichess y aparecen sus últimas 20 partidas
(las APIs públicas de las dos páginas). El usuario queda guardado en el navegador y la lista
aparece sola cada vez. Si el navegador no deja pedir directo a chess.com, se pide por el
receptor de Cloudflare (`/chesscom` en `cloudflare/worker.js`).
