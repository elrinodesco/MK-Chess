// MK Chess - red neuronal de evaluacion (NNUE: se actualiza de a poco en cada jugada)
//
// Arquitectura: 768 entradas (pieza x casilla, vistas desde cada bando) -> 2 x H neuronas
// (una mitad desde el bando que mueve, otra desde el rival) -> 1 salida.
// Los pesos se entrenan desde cero con las partidas del propio motor (scripts/entrenar_red.py).
#pragma once
#include <cstddef>
#include <cstdint>
#include <string>

namespace NNUE {

constexpr int IN = 768;
constexpr int H = 256;
constexpr int QA = 255;    // escala de la capa oculta
constexpr int QB = 64;     // escala de la salida
constexpr int SCALE = 400; // salida de la red -> centipeones

struct alignas(64) Acc {
    int16_t v[2][H];
};

extern bool enabled;

bool load(const std::string& path);
bool load_from_memory(const unsigned char* data, size_t size);

inline int feature(int persp, int piece, int sq) {
    int c = piece / 6, pt = piece % 6;
    if (persp == 1) sq ^= 56;
    return ((c != persp) * 6 + pt) * 64 + sq;
}

void refresh(const int board[64], Acc& a);
void add(Acc& a, int piece, int sq);
void sub(Acc& a, int piece, int sq);
int evaluate(const Acc& a, int stm);

}  // namespace NNUE
