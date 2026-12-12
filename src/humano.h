// MK Chess - modo "movimiento humano"
// El motor busca igual de fuerte, pero entre las jugadas casi igual de buenas elige
// la que un humano fuerte vería y jugaría, en vez de la jugada "de computadora"
// que solo aparece buscando muy profundo.
#pragma once
#include <cstdint>
#include "position.h"

namespace Humano {
struct Eleccion {
    Move jugada = NO_MOVE;
    int puntos = 0;       // evaluación de la jugada elegida (desde el lado que mueve)
    int profundidad = 0;
    Move mejor = NO_MOVE; // la jugada que habría hecho el modo IA
    int mejor_puntos = 0;
    int candidatas = 0;   // cuántas jugadas estaban dentro del margen
};
// Piensa "ms" milisegundos en total. rng: semilla para elegir entre las candidatas.
Eleccion elegir(const Position& pos, int64_t ms, uint64_t& rng);
}  // namespace Humano
