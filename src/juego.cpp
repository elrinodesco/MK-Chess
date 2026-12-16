// MK Chess - una partida de entrenamiento (compartido entre el programa y el navegador)
#include <cstdlib>
#include <string>
#include <vector>
#include "eval.h"
#include "search.h"
#include "juego.h"

namespace Learn {


WeightSet current_weights() {
    WeightSet w(Eval::NUM_PARAMS * 2);
    for (int i = 0; i < Eval::NUM_PARAMS; i++) w[2 * i] = Eval::W[i][0], w[2 * i + 1] = Eval::W[i][1];
    return w;
}
void apply_weights(const WeightSet& w) {
    for (int i = 0; i < Eval::NUM_PARAMS; i++) Eval::W[i][0] = w[2 * i], Eval::W[i][1] = w[2 * i + 1];
}
uint64_t rng_next(uint64_t& s) {
    s ^= s << 13;
    s ^= s >> 7;
    s ^= s << 17;
    return s;
}

// Apertura aleatoria: la variedad evita que el motor juegue siempre la misma partida
std::vector<Move> random_opening(uint64_t& rng, int plies) {
    while (true) {
        Position pos;
        std::vector<Move> moves;
        bool ok = true;
        for (int i = 0; i < plies; i++) {
            MoveList list;
            pos.legal_moves(list);
            if (list.size == 0) { ok = false; break; }
            Move m = list.moves[rng_next(rng) % list.size];
            moves.push_back(m);
            pos.do_move(m);
        }
        if (!ok) continue;
        MoveList list;
        pos.legal_moves(list);
        if (list.size == 0) continue;
        // descartar aperturas ya muy desequilibradas
        Search::clear();
        SearchLimits lim;
        lim.nodes = 3000;
        SearchResult r = Search::think(pos, lim, false);
        if (std::abs(r.score) > 150) continue;
        return moves;
    }
}


// Juega una partida. Devuelve 1 (ganan blancas), 0 (tablas) o -1 (ganan negras).
int play_game(const std::vector<Move>& opening, uint64_t nodes, const WeightSet* white,
                     const WeightSet* black, std::vector<Sample>* samples,
                     const NNUE::Net* red_blancas, const NNUE::Net* red_negras, const std::string& fen_inicio) {
    Position pos;
    if (!fen_inicio.empty() && pos.set_fen(fen_inicio)) {}   // partida que arranca de una posición dada
    else { pos = Position(); for (Move m : opening) pos.do_move(m); }
    int win_streak = 0, draw_streak = 0;
    for (int ply = 0; ply < 400; ply++) {
        MoveList list;
        pos.legal_moves(list);
        if (list.size == 0) return pos.in_check() ? (pos.side == WHITE ? -1 : 1) : 0;
        if (pos.halfmove >= 100 || pos.insufficient_material() || pos.is_repetition(0)) return 0;

        const WeightSet* w = pos.side == WHITE ? white : black;
        if (w) apply_weights(*w);
        if (red_blancas || red_negras) NNUE::usar(pos.side == WHITE ? red_blancas : red_negras);
        Search::clear();
        SearchLimits lim;
        lim.nodes = nodes;
        SearchResult r = Search::think(pos, lim, false);
        int sw = pos.side == WHITE ? r.score : -r.score;

        if (samples && !pos.in_check() && !is_capture(r.best) && !is_promo(r.best) && std::abs(r.score) < MATE_BOUND)
            samples->push_back({pos.fen(), sw});

        // adjudicacion para no perder tiempo en partidas decididas
        if (std::abs(sw) >= 1000) {
            if (++win_streak >= 6) return sw > 0 ? 1 : -1;
        } else win_streak = 0;
        if (ply >= 60 && std::abs(sw) <= 8) {
            if (++draw_streak >= 12) return 0;
        } else draw_streak = 0;

        pos.do_move(r.best);
    }
    return 0;
}

// Partida de voluntario: queda totalmente determinada por (pesos, semilla, nodos), asi el
// entrenamiento puede volver a jugarla y comprobar que el resultado enviado es real.
std::string partida_voluntario(uint64_t seed, uint64_t nodes) {
    uint64_t rng = seed * 0x9E3779B97F4A7C15ULL + 1;
    std::vector<Move> opening = random_opening(rng, 8 + int(rng_next(rng) % 5));
    std::vector<Sample> samples;
    int res = play_game(opening, nodes, nullptr, nullptr, &samples);
    const char* rs = res > 0 ? "1.0" : res < 0 ? "0.0" : "0.5";
    std::string out = "#P " + std::to_string(seed) + " " + rs + "\n";
    for (auto& s : samples) {
        if (rng_next(rng) % 8) continue;
        out += s.fen + ";" + std::to_string(s.score_white) + ";" + rs + "\n";
    }
    return out;
}

}  // namespace Learn
