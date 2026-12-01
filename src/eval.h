// MK Chess - evaluacion lineal parametrizada (aprendible)
//
// Cada termino de la evaluacion es "peso x cantidad". Los pesos viven en una
// tabla (mg = medio juego, eg = final) que el entrenador ajusta a partir de las
// partidas que el motor juega contra si mismo. Los valores iniciales son
// heuristicas simples escritas a mano: nada se copia de otros motores.
#pragma once
#include <string>
#include <vector>
#include "position.h"

namespace Eval {

// Indices de los parametros
enum {
    P_MATERIAL = 0,                     // 6
    P_PST = P_MATERIAL + 6,             // 6 * 64
    P_MOB_N = P_PST + 6 * 64,           // 9
    P_MOB_B = P_MOB_N + 9,              // 14
    P_MOB_R = P_MOB_B + 14,             // 15
    P_MOB_Q = P_MOB_R + 15,             // 28
    P_PASSED = P_MOB_Q + 28,            // 8
    P_DOUBLED = P_PASSED + 8,
    P_ISOLATED,
    P_BISHOP_PAIR,
    P_ROOK_OPEN,
    P_ROOK_SEMI,
    P_KING_SHIELD,
    P_KING_ATTACK,                      // 4 (N, B, R, Q)
    P_TEMPO = P_KING_ATTACK + 4,
    NUM_PARAMS
};

extern int W[NUM_PARAMS][2];

void init_defaults();
bool load(const std::string& path);
bool load_from_string(const std::string& text);
bool save(const std::string& path);

int evaluate(const Position& pos);  // desde el punto de vista del bando que mueve

// Para el entrenador: coeficientes (blancas - negras) de cada parametro y fase (0..24)
struct Trace {
    std::vector<std::pair<int, int>> coefs;  // (indice, coeficiente)
    int phase;
};
void trace(const Position& pos, Trace& t);

}  // namespace Eval
