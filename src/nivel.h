// MK Chess - niveles de fuerza (para elegir el ELO del rival en la página)
// Nivel 0 (el más débil) a 19. El nivel 20 es la fuerza completa (búsqueda normal por tiempo).
// Cada nivel busca hasta una profundidad y una cantidad de nodos fijas, así juega igual de fuerte
// en cualquier computadora o celular, y elige entre las mejores jugadas con un "ruido" que
// achica a medida que sube el nivel. El ELO de cada nivel se MIDE jugando (scripts/niveles.py).
#pragma once
#include <cstdint>
#include "position.h"

namespace Nivel {
constexpr int MAXIMO = 20;
struct Eleccion {
    Move jugada = NO_MOVE;
    int puntos = 0;
    int profundidad = 0;
};
Eleccion elegir(const Position& pos, int nivel, uint64_t& rng);
}  // namespace Nivel
