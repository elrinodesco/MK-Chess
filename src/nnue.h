// MK Chess - red neuronal de evaluacion (NNUE: se actualiza de a poco en cada jugada)
//
// Arquitectura (formato 4, paso 2 del plan): como la de Stockfish, cada pieza se mira junto con la
// casilla del rey propio ("HalfKA"). El tablero se refleja para que el rey quede siempre en el lado
// a-d, y la casilla del rey cae en uno de KB "cubos de rey" (mapa de 32 casillas guardado en la red).
// Entradas: KB x 768 (cubo de rey x pieza x casilla), vistas desde cada bando -> 2 x H neuronas
// (una mitad desde el bando que mueve, otra desde el rival) -> 8 salidas, se usa una según cuántas
// piezas quedan en el tablero.
// Formato 5: lo mismo más dos capas chicas que se suman a esa salida (ver N1 y N2).
// Los pesos se entrenan con las partidas del propio motor (scripts/entrenar_red_cubos.py; la red vieja de 768 entradas, con scripts/entrenar_red.py).
#pragma once
#include <cstddef>
#include <cstdint>
#include <string>
#include <vector>

namespace NNUE {

constexpr int H = 512;     // neuronas por lado como máximo (cada red dice cuántas usa)
constexpr int QA = 255;    // escala de la capa oculta
constexpr int QB = 64;     // escala de la salida
constexpr int SCALE = 400; // salida de la red -> centipeones
constexpr int NB = 8;      // salidas según cuántas piezas quedan
constexpr int KBMAX = 32;  // cubos de rey como máximo
// Capas de más del formato 5, sumadas a la salida directa de siempre: las neuronas de cada lado se multiplican
// de a dos (la i con la i + H/2), y esos H productos van a N1 -> N2 -> 1
constexpr int N1 = 8;
constexpr int N2 = 16;
constexpr int QC = 1024;   // escala de los pesos de esas capas
constexpr int QO = 4080;   // escala de sus neuronas (16 * QA)

// Cambio de una pieza hecho por una jugada (se aplica a la red recién cuando hace falta evaluar)
struct Cambio {
    int8_t pieza, casilla, signo;   // signo +1 = pieza que aparece, -1 = pieza que se va
};

struct alignas(64) Acc {
    int16_t v[2][H];
    uint8_t kb[2];       // cubo de rey con el que se calculó cada mitad
    uint8_t mir[2];      // 1 si esa mitad está reflejada (rey en las columnas e-h)
    bool ok[2];          // esa mitad ya está calculada
    bool recalcular[2];  // el rey de ese bando cambió de cubo en esta jugada: no se puede seguir de a poco
    uint8_t n = 0;       // cambios de la jugada que llevó a esta posición
    Cambio c[6];
};

struct Net {
    std::vector<int16_t> w1;  // KB*768 filas de H
    alignas(64) int16_t b1[H];
    alignas(64) int16_t w2[NB][2][H];
    int32_t b2[NB];
    bool w2_ancho = false;    // activación al cuadrado con pesos de salida que no entran en la cuenta rápida
    bool capas = false;       // formato 5: tiene las capas de más
    alignas(64) int16_t c1[NB][H][N1];   // por entrada: casi todas valen cero y se saltean
    int32_t d1[NB][N1];
    alignas(64) int16_t c2[NB][N1][N2][2];  // por pares de entradas
    int32_t d2[NB][N2];
    alignas(64) int16_t c3[NB][N2];
    int32_t d3[NB];
    uint64_t id = 0;          // número de carga: distingue una red de otra en la memoria de refresh_lado
    int h = H;                // neuronas por lado que usa esta red
    int kb = 1;               // cuántos cubos de rey
    bool espejo = true;       // reflejar el tablero con el rey en e-h (las redes viejas no)
    int act = 0;              // 0 = CReLU, 1 = SCReLU (cuadrado)
    uint8_t mapa[32] = {0};   // casilla del rey (fila*4 + columna a-d, desde su lado) -> cubo
};

extern bool enabled;

bool load(const std::string& path);                       // carga la red principal y la activa
bool load_from_memory(const unsigned char* data, size_t size);
bool load_file(const std::string& path, Net& net);        // carga una red aparte (para matches)
void usar(const Net* n);                                  // red con la que se evalua (nullptr = la principal)
const Net* principal();

// cubo de rey y reflejo de la mitad "persp" con el rey propio en ksq
void cubo_rey(int persp, int ksq, int& kb, int& mir);
// recalcula desde cero (las dos mitades, o una sola)
void refresh(const int board[64], Acc& a);
void refresh_lado(const int board[64], Acc& a, int persp);
void add(Acc& a, int piece, int sq);
void sub(Acc& a, int piece, int sq);
// calcula la mitad "persp" de "hijo" a partir de la del padre y los cambios de la jugada (en una pasada)
void aplicar(const Acc& padre, Acc& hijo, int persp);
int evaluate(const Acc& a, int stm, int piezas);

}  // namespace NNUE
