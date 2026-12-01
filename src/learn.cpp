// MK Chess - autoaprendizaje: partidas contra si mismo, ajuste de pesos y matches con SPRT
//
//   mkchess selfplay <salida> <partidas> <nodos> <semilla> [pesos] [segundos]
//   mkchess tune <salida_pesos> <pesos_iniciales|-> <epocas> <datos...>
//   mkchess match <pesosA|-> <pesosB|-> <pares> <nodos> <semilla> [elo0 elo1] [segundos]
#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <fstream>
#include <sstream>
#include <string>
#include <vector>
#include "eval.h"
#include "search.h"

namespace Learn {

using WeightSet = std::vector<int>;

static WeightSet current_weights() {
    WeightSet w(Eval::NUM_PARAMS * 2);
    for (int i = 0; i < Eval::NUM_PARAMS; i++) w[2 * i] = Eval::W[i][0], w[2 * i + 1] = Eval::W[i][1];
    return w;
}
static void apply_weights(const WeightSet& w) {
    for (int i = 0; i < Eval::NUM_PARAMS; i++) Eval::W[i][0] = w[2 * i], Eval::W[i][1] = w[2 * i + 1];
}
static WeightSet load_weights(const std::string& path) {
    Eval::init_defaults();
    if (path != "-" && !Eval::load(path)) fprintf(stderr, "aviso: no pude leer %s, uso pesos por defecto\n", path.c_str());
    return current_weights();
}

static double seconds_since(std::chrono::steady_clock::time_point t0) {
    return std::chrono::duration<double>(std::chrono::steady_clock::now() - t0).count();
}

static uint64_t rng_next(uint64_t& s) {
    s ^= s << 13;
    s ^= s >> 7;
    s ^= s << 17;
    return s;
}

// Apertura aleatoria: la variedad evita que el motor juegue siempre la misma partida
static std::vector<Move> random_opening(uint64_t& rng, int plies) {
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

struct Sample {
    std::string fen;
    int score_white;
};

// Juega una partida. Devuelve 1 (ganan blancas), 0 (tablas) o -1 (ganan negras).
static int play_game(const std::vector<Move>& opening, uint64_t nodes, const WeightSet* white,
                     const WeightSet* black, std::vector<Sample>* samples) {
    Position pos;
    for (Move m : opening) pos.do_move(m);
    int win_streak = 0, draw_streak = 0;
    for (int ply = 0; ply < 400; ply++) {
        MoveList list;
        pos.legal_moves(list);
        if (list.size == 0) return pos.in_check() ? (pos.side == WHITE ? -1 : 1) : 0;
        if (pos.halfmove >= 100 || pos.insufficient_material() || pos.is_repetition(0)) return 0;

        const WeightSet* w = pos.side == WHITE ? white : black;
        if (w) apply_weights(*w);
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

int selfplay(int argc, char** argv) {
    if (argc < 6) { fprintf(stderr, "uso: selfplay <salida> <partidas> <nodos> <semilla> [pesos]\n"); return 1; }
    std::string out = argv[2];
    int games = atoi(argv[3]);
    uint64_t nodes = strtoull(argv[4], nullptr, 10);
    uint64_t rng = strtoull(argv[5], nullptr, 10) * 0x9E3779B97F4A7C15ULL + 1;
    WeightSet w = load_weights(argc > 6 ? argv[6] : "-");
    double max_secs = argc > 7 ? atof(argv[7]) : 0;
    auto t0 = std::chrono::steady_clock::now();
    Search::set_hash(4);
    std::ofstream f(out, std::ios::app);
    int wins = 0, draws = 0, losses = 0;
    size_t total = 0;
    int played = 0;
    for (int g = 0; g < games; g++) {
        if (max_secs > 0 && seconds_since(t0) >= max_secs) break;
        played++;
        std::vector<Move> opening = random_opening(rng, 8 + int(rng_next(rng) % 5));
        std::vector<Sample> samples;
        int res = play_game(opening, nodes, &w, &w, &samples);
        if (res > 0) wins++;
        else if (res < 0) losses++;
        else draws++;
        const char* rs = res > 0 ? "1.0" : res < 0 ? "0.0" : "0.5";
        // se guarda ~1 de cada 8 posiciones: posiciones de la misma partida se parecen mucho
        for (auto& s : samples) {
            if (rng_next(rng) % 8) continue;
            f << s.fen << ';' << s.score_white << ';' << rs << '\n';
            total++;
        }
        if ((g + 1) % 50 == 0) {
            fprintf(stderr, "partidas %d/%d  +%d =%d -%d  posiciones %zu\n", g + 1, games, wins, draws, losses, total);
            f.flush();
        }
    }
    printf("SELFPLAY partidas=%d posiciones=%zu ganan_blancas=%d tablas=%d ganan_negras=%d\n", played, total, wins, draws, losses);
    return 0;
}

// ---------------------------------------------------------------- ajuste de pesos (gradiente + Adam)
struct PackedCoef {
    uint16_t idx;
    int16_t c;
};
struct TunePos {
    uint32_t start;
    uint16_t n;
    uint8_t phase;
    float target;
};

int tune(int argc, char** argv) {
    if (argc < 6) { fprintf(stderr, "uso: tune <salida> <pesos|-> <epocas> <datos...>\n"); return 1; }
    std::string out = argv[2];
    WeightSet w0 = load_weights(argv[3]);
    int epochs = atoi(argv[4]);
    const double K0 = std::log(10.0) / 400.0;
    const double LAMBDA = 0.5;  // mezcla entre resultado de la partida y evaluacion de la busqueda

    std::vector<PackedCoef> coefs;
    std::vector<TunePos> data;
    Position pos;
    Eval::Trace tr;
    for (int a = 5; a < argc; a++) {
        std::ifstream in(argv[a]);
        std::string line;
        while (std::getline(in, line)) {
            size_t p1 = line.find(';'), p2 = line.rfind(';');
            if (p1 == std::string::npos || p2 == p1) continue;
            if (!pos.set_fen(line.substr(0, p1))) continue;
            int sc = std::clamp(atoi(line.substr(p1 + 1, p2 - p1 - 1).c_str()), -2000, 2000);
            double res = atof(line.substr(p2 + 1).c_str());
            Eval::trace(pos, tr);
            TunePos tp;
            tp.start = uint32_t(coefs.size());
            tp.n = uint16_t(tr.coefs.size());
            tp.phase = uint8_t(tr.phase);
            tp.target = float(LAMBDA * res + (1 - LAMBDA) / (1 + std::exp(-K0 * sc)));
            for (auto& c : tr.coefs) coefs.push_back({uint16_t(c.first), int16_t(c.second)});
            data.push_back(tp);
        }
    }
    fprintf(stderr, "posiciones cargadas: %zu\n", data.size());
    if (data.empty()) return 1;

    // separar 10% para validacion (si el error de validacion sube, paramos: evita sobreajuste)
    std::vector<TunePos> valid;
    {
        uint64_t r = 12345;
        std::vector<TunePos> train;
        for (auto& tp : data) (rng_next(r) % 10 == 0 ? valid : train).push_back(tp);
        data.swap(train);
    }
    const int NP = Eval::NUM_PARAMS * 2;
    std::vector<double> w(NP), m(NP, 0), v(NP, 0), grad(NP), best_w;
    for (int i = 0; i < NP; i++) w[i] = w0[i];
    const double REG = 2e-8;  // penaliza alejarse de los pesos actuales
    double K = std::log(10.0) / 400.0;
    auto loss_on = [&](std::vector<TunePos>& set, bool want_grad, double k) {
        double loss = 0;
        if (want_grad) std::fill(grad.begin(), grad.end(), 0.0);
        for (auto& tp : set) {
            double mg = 0, eg = 0;
            for (uint32_t j = tp.start; j < tp.start + tp.n; j++) {
                mg += w[2 * coefs[j].idx] * coefs[j].c;
                eg += w[2 * coefs[j].idx + 1] * coefs[j].c;
            }
            double ph = tp.phase / 24.0;
            double e = mg * ph + eg * (1 - ph);
            double s = 1 / (1 + std::exp(-k * e));
            double err = s - tp.target;
            loss += err * err;
            if (want_grad) {
                double g = 2 * err * s * (1 - s) * k;
                for (uint32_t j = tp.start; j < tp.start + tp.n; j++) {
                    grad[2 * coefs[j].idx] += g * coefs[j].c * ph;
                    grad[2 * coefs[j].idx + 1] += g * coefs[j].c * (1 - ph);
                }
            }
        }
        return loss / set.size();
    };
    // escala K: se ajusta para que los pesos actuales encajen mejor (mantiene la unidad "centipeon")
    {
        double lo = 0.001, hi = 0.02;
        for (int it = 0; it < 40; it++) {
            double a = lo + (hi - lo) * 0.382, b = lo + (hi - lo) * 0.618;
            if (loss_on(data, false, a) < loss_on(data, false, b)) hi = b;
            else lo = a;
        }
        K = (lo + hi) / 2;
        fprintf(stderr, "K = %.6f\n", K);
    }
    const double lr = 0.3, b1 = 0.9, b2 = 0.999, eps = 1e-8;
    double best_valid = loss_on(valid, false, K);
    fprintf(stderr, "validacion inicial %.6f\n", best_valid);
    best_w = w;
    int since_best = 0;
    for (int ep = 1; ep <= epochs; ep++) {
        double loss = loss_on(data, true, K);
        for (int i = 0; i < NP; i++) {
            double g = grad[i] / data.size() + 2 * REG * (w[i] - w0[i]);
            m[i] = b1 * m[i] + (1 - b1) * g;
            v[i] = b2 * v[i] + (1 - b2) * g * g;
            double mh = m[i] / (1 - std::pow(b1, ep)), vh = v[i] / (1 - std::pow(b2, ep));
            w[i] -= lr * mh / (std::sqrt(vh) + eps);
        }
        if (ep % 10 == 0) {
            double vl = loss_on(valid, false, K);
            if (vl < best_valid) { best_valid = vl; best_w = w; since_best = 0; }
            else if (++since_best >= 5) { fprintf(stderr, "parada temprana en epoca %d\n", ep); break; }
            if (ep % 100 == 0) fprintf(stderr, "epoca %d  entrenamiento %.6f  validacion %.6f\n", ep, loss, vl);
        }
    }
    w = best_w;
    auto loss_and_grad = [&](bool g) { return loss_on(valid, g, K); };
    for (int i = 0; i < Eval::NUM_PARAMS; i++) {
        Eval::W[i][0] = int(std::lround(w[2 * i]));
        Eval::W[i][1] = int(std::lround(w[2 * i + 1]));
    }
    Eval::save(out);
    printf("pesos guardados en %s (error final %.6f)\n", out.c_str(), loss_and_grad(false));
    return 0;
}

// ---------------------------------------------------------------- match con SPRT
static double elo_from_score(double s) {
    s = std::clamp(s, 1e-6, 1 - 1e-6);
    return -400.0 * std::log10(1.0 / s - 1.0);
}
static double score_from_elo(double e) { return 1.0 / (1.0 + std::pow(10.0, -e / 400.0)); }

int match(int argc, char** argv) {
    if (argc < 7) { fprintf(stderr, "uso: match <pesosA|-> <pesosB|-> <pares> <nodos> <semilla> [elo0 elo1]\n"); return 1; }
    WeightSet a = load_weights(argv[2]);
    WeightSet b = load_weights(argv[3]);
    int pairs = atoi(argv[4]);
    uint64_t nodes = strtoull(argv[5], nullptr, 10);
    uint64_t rng = strtoull(argv[6], nullptr, 10) * 0x9E3779B97F4A7C15ULL + 7;
    double elo0 = argc > 7 ? atof(argv[7]) : 0.0, elo1 = argc > 8 ? atof(argv[8]) : 5.0;
    double max_secs = argc > 9 ? atof(argv[9]) : 0;
    bool sprt = elo1 > elo0;  // con "0 0" no se corta antes (se usa al repartir el match en varias maquinas)
    auto t0 = std::chrono::steady_clock::now();
    const double lower = std::log(0.05 / 0.95), upper = std::log(0.95 / 0.05);
    Search::set_hash(4);
    int W = 0, D = 0, L = 0;
    double llr = 0;
    const char* decision = "ninguna";
    for (int p = 0; p < pairs; p++) {
        if (max_secs > 0 && seconds_since(t0) >= max_secs) break;
        std::vector<Move> opening = random_opening(rng, 8 + int(rng_next(rng) % 5));
        int r1 = play_game(opening, nodes, &a, &b, nullptr);   // A con blancas
        int r2 = -play_game(opening, nodes, &b, &a, nullptr);  // A con negras
        for (int r : {r1, r2}) {
            if (r > 0) W++;
            else if (r < 0) L++;
            else D++;
        }
        int N = W + D + L;
        double s = (W + 0.5 * D) / N;
        double var = (W * (1 - s) * (1 - s) + D * (0.5 - s) * (0.5 - s) + L * s * s) / N;
        if (sprt && var > 1e-9) {
            double s0 = score_from_elo(elo0), s1 = score_from_elo(elo1);
            llr = N * (s1 - s0) * (2 * s - s0 - s1) / (2 * var);
        }
        if ((p + 1) % 10 == 0) fprintf(stderr, "par %d: +%d =%d -%d  elo %.1f  llr %.2f\n", p + 1, W, D, L, elo_from_score(s), llr);
        if (N >= 40 && llr >= upper) { decision = "acepta"; break; }
        if (N >= 40 && llr <= lower) { decision = "rechaza"; break; }
    }
    int N = W + D + L;
    if (N == 0) { printf("RESULTADO partidas=0 ganadas=0 tablas=0 perdidas=0\n"); return 0; }
    double s = (W + 0.5 * D) / N;
    double var = (W * (1 - s) * (1 - s) + D * (0.5 - s) * (0.5 - s) + L * s * s) / N;
    double se = std::sqrt(var / N);
    double elo = elo_from_score(s);
    double err = (elo_from_score(std::min(s + 1.96 * se, 0.999)) - elo_from_score(std::max(s - 1.96 * se, 0.001))) / 2;
    printf("RESULTADO partidas=%d ganadas=%d tablas=%d perdidas=%d elo=%.1f error=%.1f llr=%.2f decision=%s\n", N, W, D, L,
           elo, err, llr, decision);
    return 0;
}

}  // namespace Learn
