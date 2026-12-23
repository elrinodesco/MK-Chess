// MK Chess - autoaprendizaje: partidas contra si mismo, ajuste de pesos y matches con SPRT
//
//   mkchess selfplay <salida> <partidas> <nodos> <semilla> [pesos] [segundos]
//   mkchess tune <salida_pesos> <pesos_iniciales|-> <epocas> <datos...>
//   mkchess match <pesosA|-> <pesosB|-> <pares> <nodos> <semilla> [elo0 elo1] [segundos]
#include <algorithm>
#include <chrono>
#include <cmath>
#include <ctime>
#include <cstdio>
#include <cstring>
#include <fstream>
#include <queue>
#include <sstream>
#include <string>
#include <vector>
#include "eval.h"
#include "search.h"
#include "juego.h"

namespace Learn {

static WeightSet load_weights(const std::string& path) {
    Eval::init_defaults();
    if (path != "-" && !Eval::load(path)) fprintf(stderr, "aviso: no pude leer %s, uso pesos por defecto\n", path.c_str());
    return current_weights();
}

static double seconds_since(std::chrono::steady_clock::time_point t0) {
    return std::chrono::duration<double>(std::chrono::steady_clock::now() - t0).count();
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
    // posiciones de inicio opcionales (variable MKCHESS_INICIOS): posiciones justo antes de errores graves en
    // partidas reales (Lichess). Una de cada 4 partidas arranca de una de ellas, con la cantidad de nodos
    // variada para que cada vez se juegue distinto: así el motor juega muchas veces, solo, las posiciones donde
    // se equivocó (él o el rival) y aprende de los resultados, sin ninguna regla de afuera.
    std::vector<std::string> inicios;
    if (const char* fi = getenv("MKCHESS_INICIOS")) {
        std::ifstream in(fi);
        std::string line;
        Position tmp;
        while (std::getline(in, line)) {
            std::string fen = line.substr(0, line.find(';'));
            if (!fen.empty() && tmp.set_fen(fen)) inicios.push_back(fen);
        }
        fprintf(stderr, "posiciones de inicio: %zu\n", inicios.size());
    }
    // ejercicios propios (variable MKCHESS_EJERCICIOS=1): mientras juega, guarda las posiciones donde su primera
    // impresión (la red sola) y lo que encontró pensando (la búsqueda) más difieren; algunas partidas arrancan
    // de ellas. Nadie le dice qué está mal ni cuál es la respuesta: las encuentra y las resuelve él.
    const bool ejercicios = getenv("MKCHESS_EJERCICIOS") && atoi(getenv("MKCHESS_EJERCICIOS")) > 0;
    const size_t POZO = 4000;
    // montículo de mínimos: arriba la de menor diferencia, que es la que se reemplaza
    std::priority_queue<std::pair<int, std::string>, std::vector<std::pair<int, std::string>>, std::greater<>> pozo;
    int jugados_ejercicio = 0;
    for (int g = 0; g < games; g++) {
        if (max_secs > 0 && seconds_since(t0) >= max_secs) break;
        played++;
        std::vector<Move> opening;
        std::string fen0;
        uint64_t nodos_partida = nodes;
        if (ejercicios && pozo.size() >= 200 && rng_next(rng) % 4 == 0) {
            // una al azar del pozo (se recorre el contenedor interno: el orden no importa)
            auto copia = pozo;
            int k = int(rng_next(rng) % pozo.size());
            for (int i = 0; i <= k; i++) { if (i == k) fen0 = copia.top().second; copia.pop(); }
            nodos_partida = nodes / 2 + rng_next(rng) % (nodes + 1);
            jugados_ejercicio++;
        } else if (!inicios.empty() && rng_next(rng) % 4 == 0) {
            fen0 = inicios[rng_next(rng) % inicios.size()];
            nodos_partida = nodes / 2 + rng_next(rng) % (nodes + 1);   // entre 0,5x y 1,5x
        } else opening = random_opening(rng, 8 + int(rng_next(rng) % 5));
        std::vector<Sample> samples;
        int res = play_game(opening, nodos_partida, &w, &w, &samples, nullptr, nullptr, fen0);
        if (res > 0) wins++;
        else if (res < 0) losses++;
        else draws++;
        const char* rs = res > 0 ? "1.0" : res < 0 ? "0.0" : "0.5";
        if (ejercicios)
            for (auto& s : samples) {
                if (std::abs(s.score_white) >= 3000) continue;
                Position p;
                if (!p.set_fen(s.fen) || p.in_check()) continue;
                p.nn_sync();
                int est = Eval::evaluate(p);
                if (p.side == BLACK) est = -est;
                int dif = std::abs(s.score_white - est);
                if (pozo.size() < POZO) pozo.emplace(dif, s.fen);
                else if (dif > pozo.top().first) { pozo.pop(); pozo.emplace(dif, s.fen); }
            }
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
    if (ejercicios) fprintf(stderr, "ejercicios propios: %d partidas, pozo %zu (diferencia mínima %d)\n",
                            jugados_ejercicio, pozo.size(), pozo.empty() ? 0 : pozo.top().first);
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
    // si se pasan dos redes (.nnue), se enfrentan las redes; si no, dos juegos de pesos
    auto es_red = [](const std::string& s) { return s.size() > 5 && s.substr(s.size() - 5) == ".nnue"; };
    bool redes = es_red(argv[2]) && es_red(argv[3]);
    static NNUE::Net red_a, red_b;
    if (redes) {
        if (!NNUE::load_file(argv[2], red_a) || !NNUE::load_file(argv[3], red_b)) { fprintf(stderr, "no pude leer las redes\n"); return 1; }
        NNUE::enabled = true;
    }
    WeightSet a = load_weights(redes ? "-" : argv[2]);
    WeightSet b = load_weights(redes ? "-" : argv[3]);
    if (redes) a = b = current_weights();
    const NNUE::Net* na = redes ? &red_a : nullptr;
    const NNUE::Net* nb = redes ? &red_b : nullptr;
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
        int r1 = play_game(opening, nodes, &a, &b, nullptr, na, nb);   // A con blancas
        int r2 = -play_game(opening, nodes, &b, &a, nullptr, nb, na);  // A con negras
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


// ---------------------------------------------------------------- voluntarios
//   mkchess voluntario <pesos|-> <semilla> <nodos>      juega una partida de voluntario (para pruebas)
int voluntario(int argc, char** argv) {
    if (argc < 5) { fprintf(stderr, "uso: voluntario <pesos|-> <semilla> <nodos>\n"); return 1; }
    load_weights(argv[2]);
    Search::set_hash(4);
    fputs(partida_voluntario(strtoull(argv[3], nullptr, 10), strtoull(argv[4], nullptr, 10)).c_str(), stdout);
    return 0;
}

//   mkchess verificar <pesos|-> <nodos> <version> <entrada> <salida> <chequeos_por_lote>
// Lee los lotes de los voluntarios ("#LOTE id version" + partidas "#P semilla resultado" + posiciones).
// De cada lote vuelve a jugar algunas partidas al azar con los mismos pesos: si alguna no coincide
// exactamente con lo enviado, se descarta el lote entero. Solo se aceptan lotes de la version actual.
int verificar(int argc, char** argv) {
    if (argc < 8) { fprintf(stderr, "uso: verificar <pesos|-> <nodos> <version> <entrada> <salida> <chequeos>\n"); return 1; }
    load_weights(argv[2]);
    Search::set_hash(4);
    uint64_t nodes = strtoull(argv[3], nullptr, 10);
    std::string version = argv[4];
    std::ifstream in(argv[5]);
    std::ofstream out(argv[6]);
    int checks = atoi(argv[7]);
    struct Juego { uint64_t seed; std::string res, texto; int lineas; bool ok; };
    struct Lote { std::string id, version; std::vector<Juego> juegos; };
    std::vector<Lote> lotes;
    std::string line;
    while (std::getline(in, line)) {
        if (line.rfind("#LOTE ", 0) == 0) {
            std::istringstream ss(line.substr(6));
            Lote l; ss >> l.id >> l.version; lotes.push_back(l);
        } else if (line.rfind("#P ", 0) == 0 && !lotes.empty()) {
            std::istringstream ss(line.substr(3));
            Juego j{}; ss >> j.seed >> j.res; j.texto = line + "\n"; j.ok = (j.res == "1.0" || j.res == "0.5" || j.res == "0.0");
            lotes.back().juegos.push_back(j);
        } else if (!lotes.empty() && !lotes.back().juegos.empty()) {
            Juego& j = lotes.back().juegos.back();
            j.texto += line + "\n"; j.lineas++;
            // cada posicion debe tener el formato fen;puntos;resultado y el resultado de su partida
            size_t p1 = line.find(';'), p2 = line.rfind(';');
            Position p;
            if (p1 == std::string::npos || p2 == p1 || line.substr(p2 + 1) != j.res || !p.set_fen(line.substr(0, p1))) j.ok = false;
        }
    }
    std::vector<uint64_t> vistas;
    uint64_t rng = 0x1234567ULL ^ uint64_t(time(nullptr));
    int aceptados = 0, rechazados = 0, viejos = 0, partidas = 0, posiciones = 0, chequeadas = 0;
    for (auto& l : lotes) {
        if (l.version != version) { viejos++; continue; }
        bool ok = !l.juegos.empty();
        for (auto& j : l.juegos) ok = ok && j.ok;
        for (int c = 0; ok && c < checks && c < int(l.juegos.size()); c++) {
            const Juego& j = l.juegos[rng_next(rng) % l.juegos.size()];
            chequeadas++;
            if (partida_voluntario(j.seed, nodes) != j.texto) ok = false;
        }
        if (!ok) { rechazados++; fprintf(stderr, "lote %s rechazado\n", l.id.c_str()); continue; }
        aceptados++;
        for (auto& j : l.juegos) {
            if (std::find(vistas.begin(), vistas.end(), j.seed) != vistas.end()) continue;  // partida repetida
            vistas.push_back(j.seed);
            partidas++; posiciones += j.lineas;
            out << j.texto.substr(j.texto.find('\n') + 1);
        }
    }
    printf("VOLUNTARIOS lotes=%zu aceptados=%d rechazados=%d version_vieja=%d partidas=%d posiciones=%d chequeadas=%d\n",
           lotes.size(), aceptados, rechazados, viejos, partidas, posiciones, chequeadas);
    return 0;
}


//   mkchess aperturas <cantidad> <semilla>   posiciones de apertura variadas y parejas (para el banco de pruebas)
int aperturas(int argc, char** argv) {
    if (argc < 4) { fprintf(stderr, "uso: aperturas <cantidad> <semilla>\n"); return 1; }
    int n = atoi(argv[2]);
    uint64_t rng = strtoull(argv[3], nullptr, 10) * 0x9E3779B97F4A7C15ULL + 1;
    Search::set_hash(4);
    for (int i = 0; i < n; i++) {
        std::vector<Move> op = random_opening(rng, 6 + int(rng_next(rng) % 5));
        Position pos;
        for (Move m : op) pos.do_move(m);
        printf("%s\n", pos.fen().c_str());
    }
    return 0;
}

//   mkchess etiquetar <pesos|-> <nodos> <entrada> <salida> [todas]
// Con "todas" se usan todas las posiciones de cada partida (por ejemplo las de Lichess, que son pocas y
// valiosas); sin eso, 1 de cada 3 (partidas humanas de la página).
// Partidas jugadas por personas en la pagina: "#H <fen inicial>" y en la linea siguiente las jugadas (uci).
// No se confia en nada de lo que llega: se reproducen las jugadas (las ilegales cortan la partida) y cada
// posicion elegida se evalua con una busqueda propia. El objetivo de aprendizaje sale de esa evaluacion,
// no del resultado de la partida.
int etiquetar(int argc, char** argv) {
    if (argc < 6) { fprintf(stderr, "uso: etiquetar <pesos|-> <nodos> <entrada> <salida> [todas]\n"); return 1; }
    bool todas = argc > 6 && std::string(argv[6]) == "todas";
    load_weights(argv[2]);
    Search::set_hash(4);
    uint64_t nodes = strtoull(argv[3], nullptr, 10);
    std::ifstream in(argv[4]);
    std::ofstream out(argv[5]);
    const double K0 = std::log(10.0) / 400.0;
    std::string fen, line;
    int partidas = 0, posiciones = 0;
    uint64_t rng = 0x9E3779B97F4A7C15ULL;
    while (std::getline(in, line)) {
        if (line.rfind("#H ", 0) == 0) { fen = line.substr(3); continue; }
        if (fen.empty()) continue;
        Position pos;
        if (!pos.set_fen(fen)) { fen.clear(); continue; }
        fen.clear();
        std::istringstream ss(line);
        std::string uci;
        int ply = 0, usadas = 0;
        while (ss >> uci && ply < 600) {
            Move m = pos.parse_uci(uci);
            if (m == NO_MOVE) break;
            pos.do_move(m);
            ply++;
            if (ply < 8 || pos.in_check() || (!todas && rng_next(rng) % 3)) continue;  // ~1 de cada 3 posiciones
            MoveList list;
            pos.legal_moves(list);
            if (list.size == 0) break;
            Search::clear();
            SearchLimits lim;
            lim.nodes = nodes;
            Position copia = pos;
            SearchResult r = Search::think(copia, lim, false);
            if (std::abs(r.score) >= MATE_BOUND || is_capture(r.best) || is_promo(r.best)) continue;
            int sw = pos.side == WHITE ? r.score : -r.score;
            out << pos.fen() << ';' << sw << ';' << 1.0 / (1.0 + std::exp(-K0 * sw)) << '\n';
            usadas++;
        }
        if (usadas) { partidas++; posiciones += usadas; }
    }
    printf("HUMANAS partidas=%d posiciones=%d\n", partidas, posiciones);
    return 0;
}
// Convierte posiciones de texto (fen;puntaje_blancas;resultado_blancas) al formato binario con el
// que se entrena la red neuronal. Cada registro ocupa 72 bytes:
//   n, bando, puntaje (int16, desde el bando que mueve), resultado (0/1/2 desde el bando que mueve),
//   3 de relleno, 32 casillas, 32 piezas
int redbin(int argc, char** argv) {
    if (argc < 4) { fprintf(stderr, "uso: redbin <salida.bin> <entrada.txt>...\n"); return 1; }
    FILE* out = fopen(argv[2], "wb");
    if (!out) return 1;
    long n = 0, malas = 0;
    Position pos;
    for (int a = 3; a < argc; a++) {
        std::ifstream in(argv[a]);
        std::string line;
        while (std::getline(in, line)) {
            size_t p1 = line.find(';'), p2 = line.rfind(';');
            if (p1 == std::string::npos || p2 == p1) { malas++; continue; }
            if (!pos.set_fen(line.substr(0, p1))) { malas++; continue; }
            int sw = atoi(line.substr(p1 + 1, p2 - p1 - 1).c_str());
            double rw = atof(line.substr(p2 + 1).c_str());
            unsigned char rec[72] = {0};
            int k = 0;
            for (int sq = 0; sq < 64 && k < 32; sq++)
                if (pos.board[sq] != NO_PIECE) rec[8 + k] = (unsigned char)sq, rec[40 + k] = (unsigned char)pos.board[sq], k++;
            int stm = pos.side;
            int sc = std::max(-32000, std::min(32000, stm == WHITE ? sw : -sw));
            int r = rw > 0.75 ? 2 : rw < 0.25 ? 0 : 1;
            if (stm == BLACK) r = 2 - r;
            rec[0] = (unsigned char)k;
            rec[1] = (unsigned char)stm;
            int16_t s16 = (int16_t)sc;
            memcpy(rec + 2, &s16, 2);
            rec[4] = (unsigned char)r;
            fwrite(rec, 1, 72, out);
            n++;
        }
    }
    fclose(out);
    printf("REDBIN posiciones=%ld descartadas=%ld\n", n, malas);
    return 0;
}

// Arma un FEN a partir de un registro de 72 bytes (formato redbin). El registro no guarda enroques ni
// captura al paso: los enroques se suponen posibles si rey y torre están en su casilla inicial.
static std::string fen_de_registro(const unsigned char* rec) {
    int b[64];
    for (int i = 0; i < 64; i++) b[i] = -1;
    int n = std::min<int>(rec[0], 32);
    for (int k = 0; k < n; k++) if (rec[8 + k] < 64 && rec[40 + k] < 12) b[rec[8 + k]] = rec[40 + k];
    const char* letras = "PNBRQKpnbrqk";
    std::string f;
    for (int r = 7; r >= 0; r--) {
        int vacias = 0;
        for (int c = 0; c < 8; c++) {
            int pz = b[r * 8 + c];
            if (pz < 0) { vacias++; continue; }
            if (vacias) f += char('0' + vacias), vacias = 0;
            f += letras[pz];
        }
        if (vacias) f += char('0' + vacias);
        if (r) f += '/';
    }
    f += rec[1] ? " b " : " w ";
    std::string e;
    if (b[4] == 5 && b[7] == 3) e += 'K';
    if (b[4] == 5 && b[0] == 3) e += 'Q';
    if (b[60] == 11 && b[63] == 9) e += 'k';
    if (b[60] == 11 && b[56] == 9) e += 'q';
    f += e.empty() ? "-" : e;
    f += " - 0 1";
    return f;
}

//   mkchess reetiquetar <pesos|-> <nodos> <entrada.bin> <salida.bin> <parte> <partes> [segundos]
// Datos profundos: vuelve a evaluar posiciones ya guardadas (formato redbin) con una búsqueda mucho más
// larga que la de las partidas (por ejemplo 60.000 nodos en vez de 5.000), para que la red aprenda de un
// maestro más fuerte. Se mantiene el resultado de la partida. Se descartan las posiciones con jaque, las
// que tienen mate a la vista y aquellas cuya mejor jugada es una captura o coronación (posiciones "no
// tranquilas", donde la evaluación estática no tiene sentido). Cada proceso toma 1 de cada <partes>
// posiciones, empezando por <parte>, así varias máquinas se reparten el archivo sin repetir.
int reetiquetar(int argc, char** argv) {
    if (argc < 8) { fprintf(stderr, "uso: reetiquetar <pesos|-> <nodos> <entrada.bin> <salida.bin> <parte> <partes> [segundos]\n"); return 1; }
    load_weights(argv[2]);
    uint64_t nodes = strtoull(argv[3], nullptr, 10);
    FILE* in = fopen(argv[4], "rb");
    FILE* out = fopen(argv[5], "wb");
    if (!in || !out) { fprintf(stderr, "no pude abrir los archivos\n"); return 1; }
    long parte = atol(argv[6]), partes = std::max(1L, atol(argv[7]));
    double limite = argc > 8 ? atof(argv[8]) : 0;
    Search::set_hash(16);
    auto t0 = std::chrono::steady_clock::now();
    long idx = 0, vistas = 0, escritas = 0, cambio_total = 0;
    unsigned char rec[72];
    while (fread(rec, 1, 72, in) == 72) {
        if (idx++ % partes != parte) continue;
        if (limite > 0 && seconds_since(t0) > limite) break;
        vistas++;
        Position pos;
        if (!pos.set_fen(fen_de_registro(rec)) || pos.in_check()) continue;
        MoveList list;
        pos.legal_moves(list);
        if (list.size == 0) continue;
        SearchLimits lim;
        lim.nodes = nodes;
        SearchResult r = Search::think(pos, lim, false);
        if (r.best == NO_MOVE || std::abs(r.score) >= MATE_BOUND || is_capture(r.best) || is_promo(r.best)) continue;
        int16_t viejo;
        memcpy(&viejo, rec + 2, 2);
        int sc = std::max(-32000, std::min(32000, r.score));
        cambio_total += std::abs(sc - viejo);
        int16_t s16 = (int16_t)sc;
        memcpy(rec + 2, &s16, 2);
        fwrite(rec, 1, 72, out);
        escritas++;
    }
    fclose(in);
    fclose(out);
    printf("REETIQUETAR vistas=%ld escritas=%ld cambio_medio=%.1f segundos=%.0f\n", vistas, escritas,
           escritas ? double(cambio_total) / escritas : 0.0, seconds_since(t0));
    return 0;
}

}  // namespace Learn
