// MK Chess - niveles de fuerza (ver nivel.h)
#include "nivel.h"
#include <algorithm>
#include <cmath>
#include <vector>
#include "search.h"

namespace Nivel {
namespace {
uint64_t siguiente(uint64_t& s) {  // xorshift64*
    s ^= s >> 12; s ^= s << 25; s ^= s >> 27;
    return s * 2685821657736338717ULL;
}
double uniforme(uint64_t& s) { return ((siguiente(s) >> 11) + 0.5) / 9007199254740992.0; }
double gauss(uint64_t& s) { return std::sqrt(-2.0 * std::log(uniforme(s))) * std::cos(6.283185307179586 * uniforme(s)); }
}  // namespace

Eleccion elegir(const Position& pos, int nivel, uint64_t& rng) {
    Eleccion e;
    nivel = std::clamp(nivel, 0, MAXIMO - 1);
    MoveList legal;
    Position p0 = pos;
    p0.legal_moves(legal);
    if (legal.size == 0) return e;
    // cuántas jugadas se comparan, hasta qué profundidad, y cuánto ruido se suma (en centésimos de peón)
    const int lineas = nivel < 6 ? legal.size : std::min(legal.size, nivel < 11 ? 8 : nivel < 15 ? 5 : 3);
    const int prof = 1 + nivel / 2;                               // 1 a 10
    const uint64_t nodos = uint64_t(300 * std::pow(1.5, nivel));   // 300 a ~660.000 por línea
    const double ruido = 380.0 * std::pow(0.8, nivel);            // 380 a ~5,5
    SearchLimits lim;
    lim.depth = prof;
    lim.nodes = nodos;
    double mejor_valor = -1e9;
    for (int k = 0; k < lineas; k++) {
        Position copy = pos;
        SearchResult r = Search::think(copy, lim, false);
        if (r.best == NO_MOVE) break;
        int p = std::clamp(r.score, -2000, 2000);
        // un mate encontrado se respeta a partir del nivel 8
        if (std::abs(r.score) >= MATE_BOUND && nivel >= 8) p = r.score > 0 ? 100000 : -100000;
        double valor = p + ruido * gauss(rng);
        if (valor > mejor_valor) { mejor_valor = valor; e.jugada = r.best; e.puntos = r.score; e.profundidad = r.depth; }
        lim.excluir.push_back(r.best);
    }
    return e;
}
}  // namespace Nivel
