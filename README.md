# MK Chess

Motor de ajedrez propio, escrito desde cero en C++, que aprende jugando contra sí mismo.

## Estado

- [x] Hito 1: generador de jugadas (bitboards + magic bitboards), FEN, búsqueda alfa-beta, protocolo UCI
- [ ] Hito 1b: jugar contra el motor desde el navegador
- [ ] Hito 2: cargar una posición desde una foto
- [ ] Hito 3: bucle de autoaprendizaje (self-play + entrenamiento + match SPRT) y ELO en vivo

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
