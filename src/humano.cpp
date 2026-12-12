// MK Chess - modo "movimiento humano" (ver humano.h)
//
// Cómo elige:
// 1. Búsqueda profunda de las 4 mejores jugadas (igual que el análisis de 3 líneas).
// 2. Búsqueda corta (2 jugadas de profundidad) de las 3 mejores: lo que se ve "a simple vista".
// 3. Candidatas: jugadas que pierden como mucho unos pocos centésimos de peón frente a la mejor.
//    Nunca se elige una jugada que cambie el resultado (si hay mate, se juega el mate).
// 4. Entre las candidatas se sortea con más peso para las que pierden menos, las que se ven
//    a simple vista, las recapturas, si se va ganando los cambios de piezas (simplificar), y las
//    que siguen principios humanos (enrocar, desarrollar, no mover peones de torre ni la dama temprano).
// 5. La elegida se verifica con otra búsqueda; si no aguanta, se juega la del modo IA.
#include "humano.h"
#include <algorithm>
#include <cmath>
#include <cstdlib>
#include <vector>
#include "juego.h"
#include "search.h"

namespace Humano {

namespace {
struct Linea {
    Move m;
    int puntos;
    int prof;
};

// n líneas: la primera con "ms_prin" (o hasta "depth"); las demás, sin las anteriores, con "ms_resto" en total
std::vector<Linea> lineas(const Position& pos, int n, int64_t ms_prin, int64_t ms_resto, int depth) {
    std::vector<Linea> v;
    SearchLimits lim;
    if (depth > 0) lim.depth = depth;
    for (int k = 0; k < n; k++) {
        if (depth <= 0) lim.movetime = std::max<int64_t>(30, k == 0 ? ms_prin : ms_resto / (n - 1));
        Position copy = pos;
        SearchResult r = Search::think(copy, lim, false);
        if (r.best == NO_MOVE) break;
        v.push_back({r.best, r.score, r.depth});
        lim.excluir.push_back(r.best);
    }
    return v;
}
}  // namespace

Eleccion elegir(const Position& pos, int64_t ms, uint64_t& rng) {
    Eleccion e;
    MoveList legal;
    Position p0 = pos;
    p0.legal_moves(legal);
    if (legal.size == 0) return e;

    const int n = legal.size < 4 ? legal.size : 4;
    // el 15% del tiempo va a la búsqueda corta y al resto; lo demás, a la profunda
    const char* em = getenv("HUMANO_MARGEN");  // solo para experimentos de medición
    int escala = em ? atoi(em) : 100;
    // la línea principal piensa exactamente lo mismo que el modo IA; las otras 3 usan un 40% más de tiempo
    std::vector<Linea> prof = lineas(pos, n, ms, ms * 4 / 10, 0);
    if (prof.empty()) return e;
    const Linea& mejor = prof[0];
    e.mejor = mejor.m;
    e.mejor_puntos = mejor.puntos;
    e.jugada = mejor.m;
    e.puntos = mejor.puntos;
    e.profundidad = mejor.prof;
    e.candidatas = 1;
    // con mate a favor o en contra no se inventa nada: se juega lo mejor
    if (legal.size == 1 || std::abs(mejor.puntos) >= MATE_BOUND) return e;

    std::vector<Linea> corta = lineas(pos, n < 3 ? n : 3, 0, 0, 2);
    auto a_simple_vista = [&](Move m) {
        for (const Linea& l : corta) if (l.m == m) return true;
        return false;
    };

    // margen: cuánto se le permite perder frente a la mejor jugada
    int margen = 25;
    if (mejor.puntos >= 400) margen = 50;        // ganando claro: cualquier jugada sana gana igual
    else if (mejor.puntos <= -300) margen = 15;  // perdiendo: hay que encontrar la más resistente
    margen = margen * escala / 100;

    Move ultima = pos.history.empty() ? NO_MOVE : pos.history.back().move;
    std::vector<double> peso;
    std::vector<int> idx;
    for (size_t i = 0; i < prof.size(); i++) {
        const Linea& l = prof[i];
        // una línea secundaria que piensa menos puede parecer mejor que la principal: no se le cree
        int pierde = std::max(0, mejor.puntos - l.puntos);
        if (pierde > margen || l.puntos <= -MATE_BOUND) continue;
        // no pasar de ganar a no ganar, ni de igualado a perdiendo
        if (mejor.puntos >= 150 && l.puntos < 100) continue;
        if (mejor.puntos > -60 && l.puntos < -80) continue;
        double w = std::exp(-double(pierde) / 12.0);
        if (a_simple_vista(l.m)) w *= 2.5;  // las jugadas "de computadora" solo se ven buscando hondo
        if (ultima != NO_MOVE && is_capture(l.m) && move_to(l.m) == move_to(ultima)) w *= 1.8;  // recaptura
        if (mejor.puntos >= 150 && is_capture(l.m)) w *= 1.4;  // ganando: cambiar piezas
        // principios que sigue un humano fuerte (solo desempatan entre jugadas casi iguales)
        int desde = move_from(l.m), pieza = pos.board[desde] == NO_PIECE ? NO_PT : pos.board[desde] % 6;
        int fila = pos.side == WHITE ? desde / 8 : 7 - desde / 8;  // 0 = primera fila propia
        bool damas = pos.bb(WHITE, QUEEN) | pos.bb(BLACK, QUEEN);
        int flag = move_flag(l.m);
        if (flag == KING_CASTLE || flag == QUEEN_CASTLE) w *= 1.6;          // enrocar
        else if (pieza == KING && damas) w *= 0.6;                          // el rey no sale con damas
        if (pos.fullmove <= 12) {
            if ((pieza == KNIGHT || pieza == BISHOP) && fila == 0) w *= 1.5;  // desarrollar
            if (pieza == PAWN && !is_capture(l.m) && (desde % 8 == 0 || desde % 8 == 7)) w *= 0.5;  // peones de torre
            if (pieza == QUEEN && !is_capture(l.m)) w *= 0.7;                 // la dama no sale temprano
        }
        peso.push_back(w);
        idx.push_back(int(i));
    }
    e.candidatas = int(idx.size());
    if (idx.size() <= 1) return e;

    double total = 0;
    for (double w : peso) total += w;
    double r = double(Learn::rng_next(rng) >> 11) / double(1ULL << 53) * total;
    size_t k = 0;
    while (k + 1 < peso.size() && r >= peso[k]) { r -= peso[k]; k++; }
    const Linea& l = prof[idx[k]];
    if (l.m == mejor.m) return e;
    // verificación: se juega la elegida y se busca la respuesta con más tiempo; si resulta
    // peor de lo permitido, se juega la del modo IA
    Position c = pos;
    c.do_move(l.m);
    SearchLimits lim;
    lim.movetime = std::max<int64_t>(30, ms * 3 / 10);
    SearchResult rv = Search::think(c, lim, false);
    int verif = -rv.score;
    if (rv.best != NO_MOVE && (mejor.puntos - verif > margen || (mejor.puntos > -60 && verif < -80) ||
                              (mejor.puntos >= 150 && verif < 100)))
        return e;
    e.jugada = l.m;
    e.puntos = rv.best != NO_MOVE ? verif : l.puntos;
    e.profundidad = rv.best != NO_MOVE ? rv.depth + 1 : l.prof;
    return e;
}

}  // namespace Humano
