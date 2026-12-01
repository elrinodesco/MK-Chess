# MK Chess

Motor de ajedrez propio, escrito desde cero en C++, que aprende jugando contra sí mismo.

## Estado

- [x] Hito 1: generador de jugadas (bitboards + magic bitboards), FEN, búsqueda alfa-beta, protocolo UCI
- [x] Hito 1b: jugar contra el motor desde el navegador (WebAssembly, carpeta `site/`)
- [x] Hito 3a: bucle de autoaprendizaje en GitHub Actions y ELO en vivo
- [x] Hito 2: cargar una posición desde una foto o captura (red neuronal propia, `site/foto.js`)
- [ ] Hito 3b: evaluación con red neuronal (NNUE)

## Cómo aprende

Cada ronda (workflow `Entrenar`, unos 50 minutos, y arranca la siguiente al terminar):

1. **Partidas contra sí mismo:** 16 máquinas juegan durante 30 minutos desde aperturas aleatorias.
2. **Ajuste:** con esas posiciones y sus resultados se ajustan los pesos de la evaluación
   (descenso por gradiente con validación para no sobreajustar).
3. **Prueba:** la versión candidata juega contra la actual en 4 máquinas.
   Las máquinas 1 y 2 deciden si es mejor (con 95% de confianza); las 3 y 4 miden cuánto.
4. **Registro:** si se aprueba, pasa a ser la versión oficial y su ELO se suma en `data/elo.json`.
   Las rondas descartadas también quedan registradas.

El ELO es **interno**: la versión 0 vale 1000 y cada versión suma lo que le ganó a la anterior.
Sirve para ver si el motor mejora, pero no es comparable con el ELO FIDE ni con listas de motores.

## Comandos de entrenamiento

```sh
./mkchess selfplay datos.txt <partidas> <nodos> <semilla> [pesos] [segundos]
./mkchess tune nuevos.txt <pesos_actuales> <epocas> datos*.txt
./mkchess match nuevos.txt weights.txt <pares> <nodos> <semilla> [elo0 elo1] [segundos]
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

## Foto a FEN

La página busca el tablero en la imagen (el cuadrado donde las casillas alternan claro/oscuro),
corta las 64 casillas y una red neuronal convolucional pequeña decide qué hay en cada una.
La red se entrenó desde cero (`scripts/foto/`) con casillas generadas sintéticamente usando
juegos de piezas de código abierto del proyecto lichess (`public/piece`), con colores de tablero,
tamaños, desplazamientos, resaltados y desenfoques aleatorios. Tres juegos de piezas se dejan
afuera del entrenamiento para medir cómo funciona con estilos que nunca vio.
Las casillas dudosas se marcan en rojo para corregirlas a mano antes de usar la posición.
