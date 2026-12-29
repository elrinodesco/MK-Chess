// MK Chess - protocolo UCI
#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdlib>
#include <cstdio>
#include <iostream>
#include <sstream>
#include <string>
#include <thread>
#include "eval.h"
#include "humano.h"
#include "nivel.h"
#include "juego.h"
#include "nnue.h"
#include "ajustes.h"
#include "search.h"

namespace Learn {
int selfplay(int argc, char** argv);
int tune(int argc, char** argv);
int match(int argc, char** argv);
int voluntario(int argc, char** argv);
int verificar(int argc, char** argv);
int aperturas(int argc, char** argv);
int etiquetar(int argc, char** argv);
int redbin(int argc, char** argv);
int reetiquetar(int argc, char** argv);
}

static const char* BENCH_FENS[] = {
    "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
    "r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1",
    "8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1",
    "r1bq1rk1/pp2ppbp/2np1np1/8/3NP3/2N1BP2/PPPQ2PP/R3KB1R w KQ - 3 9",
    "6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1",
    "r2q1rk1/ppp2ppp/2n1bn2/2bpp3/4P3/2PP1NP1/PP1N1PBP/R1BQ1RK1 w - - 0 8",
};


// Partido de medición: modo humano contra modo IA, mismo tiempo por jugada para los dos.
// mkchess humano <partidas> <ms> [semilla]. Cada apertura se juega dos veces cambiando colores.
static int partido_humano(int argc, char** argv) {
    int partidas = argc > 2 ? atoi(argv[2]) : 20;
    int ms = argc > 3 ? atoi(argv[3]) : 100;
    uint64_t rng = argc > 4 ? strtoull(argv[4], nullptr, 10) : 12345;
    if (!rng) rng = 1;
    int g = 0, e = 0, p = 0;  // ganadas / empatadas / perdidas por el modo humano
    long jugadas = 0, distintas = 0, perdida = 0, vistas = 0;
    std::vector<Move> ap;
    for (int i = 0; i < partidas; i++) {
        if (i % 2 == 0) ap = Learn::random_opening(rng, 8);
        Position pos;
        for (Move m : ap) pos.do_move(m);
        Color humano = i % 2 == 0 ? WHITE : BLACK;
        int res = 0;  // desde blancas
        for (int ply = 0; ; ply++) {
            MoveList l;
            pos.legal_moves(l);
            if (l.size == 0) { res = pos.in_check() ? (pos.side == WHITE ? -1 : 1) : 0; break; }
            if (pos.halfmove >= 100 || pos.insufficient_material() || pos.is_repetition(0) || ply >= 300) break;
            Move m;
            if (pos.side == humano) {
                Humano::Eleccion el = Humano::elegir(pos, ms, rng);
                m = el.jugada;
                jugadas++;
                if (el.jugada != el.mejor) { distintas++; perdida += el.mejor_puntos - el.puntos; }
                if (el.candidatas > 1) vistas++;
            } else {
                SearchLimits lim;
                lim.movetime = ms;
                Position c = pos;
                m = Search::think(c, lim, false).best;
            }
            pos.do_move(m);
        }
        int r = humano == WHITE ? res : -res;
        if (r > 0) g++; else if (r < 0) p++; else e++;
        printf("partida %d: humano con %s, resultado %s  (total humano +%d =%d -%d)\n", i + 1,
               humano == WHITE ? "blancas" : "negras", r > 0 ? "gana" : r < 0 ? "pierde" : "tablas", g, e, p);
        fflush(stdout);
    }
    double s = (g + 0.5 * e) / std::max(1, g + e + p);
    double elo = s <= 0 ? -999 : s >= 1 ? 999 : -400.0 * std::log10(1.0 / s - 1.0);
    printf("RESULTADO humano vs IA: +%d =%d -%d  puntos %.1f%%  diferencia %.0f ELO\n", g, e, p, 100 * s, elo);
    printf("jugadas del modo humano: %ld, con varias candidatas: %ld, distintas a la del modo IA: %ld (%.1f%%), "
           "pérdida media cuando cambia: %.1f centésimos de peón\n",
           jugadas, vistas, distintas, 100.0 * distintas / std::max(1L, jugadas), double(perdida) / std::max(1L, distintas));
    return 0;
}

static void position_cmd(Position& pos, std::istringstream& is) {
    std::string tok, fen;
    is >> tok;
    if (tok == "startpos") {
        fen = Position::START_FEN;
        is >> tok;  // "moves"
    } else if (tok == "fen") {
        while (is >> tok && tok != "moves") fen += tok + " ";
    } else return;
    if (!pos.set_fen(fen)) {
        printf("info string FEN invalido\n");
        pos.set_fen(Position::START_FEN);
        return;
    }
    while (is >> tok) {
        Move m = pos.parse_uci(tok);
        if (m == NO_MOVE) {
            printf("info string jugada ilegal: %s\n", tok.c_str());
            break;
        }
        pos.do_move(m);
    }
}

static std::thread search_thread;

static void join_search() {
    if (search_thread.joinable()) search_thread.join();
}

// tablas contra rivales más débiles: valor medido contra una versión con la mitad del tiempo
// (23-dic-2026: 0 → 70,6%, 30 → 71,9%, 80 → 71,7%; derrotas 8,2%, 8,1%, 8,3%)
static int desprecio_uci = 30, ventaja_rating = 0;
static int nivel_uci = Nivel::MAXIMO;     // "setoption name Nivel value N" (0 a 20; 20 = fuerza completa)
static uint64_t nivel_semilla = 0x9E3779B97F4A7C15ULL;

static void go_cmd(Position& pos, std::istringstream& is) {
    SearchLimits lim;
    std::string tok;
    while (is >> tok) {
        if (tok == "wtime") is >> lim.wtime;
        else if (tok == "btime") is >> lim.btime;
        else if (tok == "winc") is >> lim.winc;
        else if (tok == "binc") is >> lim.binc;
        else if (tok == "movestogo") is >> lim.movestogo;
        else if (tok == "movetime") is >> lim.movetime;
        else if (tok == "depth") is >> lim.depth;
        else if (tok == "nodes") is >> lim.nodes;
        else if (tok == "infinite") lim.infinite = true;
        else if (tok == "ponder") lim.ponder = true;
        else if (tok == "searchmoves") {
            // solo se miran estas jugadas en la raíz: las demás se excluyen
            std::vector<Move> buscar;
            std::string mv;
            while (is >> mv) { Move m = pos.parse_uci(mv); if (m != NO_MOVE) buscar.push_back(m); }
            MoveList legales;
            pos.legal_moves(legales);
            for (int i = 0; i < legales.size; i++)
                if (std::find(buscar.begin(), buscar.end(), legales.moves[i]) == buscar.end()) lim.excluir.push_back(legales.moves[i]);
        }
    }
    Search::pensando_rival = lim.ponder;
    join_search();
    Position copy = pos;
    if (nivel_uci < Nivel::MAXIMO) {
        // nivel limitado: no depende del reloj, juega con profundidad y nodos fijos
        search_thread = std::thread([copy]() mutable {
            Nivel::Eleccion e = Nivel::elegir(copy, nivel_uci, nivel_semilla);
            printf("info depth %d score cp %d\nbestmove %s\n", e.profundidad, e.puntos, move_to_uci(e.jugada).c_str());
            fflush(stdout);
        });
        return;
    }
    search_thread = std::thread([copy, lim]() mutable {
        SearchResult r = Search::think(copy, lim, true);
        if (r.ponder != NO_MOVE)
            printf("bestmove %s ponder %s\n", move_to_uci(r.best).c_str(), move_to_uci(r.ponder).c_str());
        else
            printf("bestmove %s\n", move_to_uci(r.best).c_str());
        fflush(stdout);
    });
}

static void bench() {
    uint64_t total = 0;
    auto t0 = std::chrono::steady_clock::now();
    for (const char* f : BENCH_FENS) {
        Position p;
        p.set_fen(f);
        Search::clear();
        SearchLimits lim;
        lim.depth = 13;
        SearchResult r = Search::think(p, lim, false);
        total += r.nodes;
        printf("%-70s %s %d\n", f, move_to_uci(r.best).c_str(), r.score);
    }
    auto ms = std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now() - t0).count();
    printf("Nodos: %llu  Tiempo: %lld ms  NPS: %llu\n", (unsigned long long)total, (long long)ms,
           (unsigned long long)(ms ? total * 1000 / ms : 0));
}

#ifdef RED_ADENTRO
extern "C" const unsigned char red_adentro[], red_adentro_fin[];
extern "C" const char pesos_adentro[], pesos_adentro_fin[];
#endif

int main(int argc, char** argv) {
    init_bitboards();
    Zobrist::init();
    Eval::init_defaults();
    Search::init();
    Position pos;

    if (argc > 1) {
        std::string mode = argv[1];
        if (mode == "bench") { bench(); return 0; }
        // si hay red neuronal junto al programa, todo (partidas, verificación, etiquetas) se juega con ella,
        // igual que en el navegador
        if (NNUE::load("red.nnue")) Search::valores_desde_red();
        if (mode == "humano") return partido_humano(argc, argv);
        if (mode == "selfplay") return Learn::selfplay(argc, argv);
        if (mode == "tune") return Learn::tune(argc, argv);
        if (mode == "match") return Learn::match(argc, argv);
        if (mode == "voluntario") return Learn::voluntario(argc, argv);
        if (mode == "verificar") return Learn::verificar(argc, argv);
        if (mode == "aperturas") return Learn::aperturas(argc, argv);
        if (mode == "etiquetar") return Learn::etiquetar(argc, argv);
        if (mode == "redbin") return Learn::redbin(argc, argv);
        if (mode == "reetiquetar") return Learn::reetiquetar(argc, argv);
        if (mode == "pesos" && argc > 2) return Eval::save(argv[2]) ? 0 : 1;  // exporta los pesos por defecto
    }
#ifdef RED_ADENTRO
    // programa de un solo archivo (windows/uci/armar.sh): los pesos y la red van adentro
    Eval::load_from_string(std::string(pesos_adentro, pesos_adentro_fin));
    if (!NNUE::load_from_memory(red_adentro, size_t(red_adentro_fin - red_adentro))) { printf("info string no se pudo leer la red\n"); return 1; }
    pos.nn_sync(); Search::valores_desde_red();
#else
    // si existe weights.txt junto al ejecutable/directorio actual, se usa
    Eval::load("weights.txt");
    // y si existe red.nnue, la evaluacion la hace la red neuronal
    if (NNUE::load("red.nnue")) { pos.nn_sync(); Search::valores_desde_red(); }
#endif

    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream is(line);
        std::string cmd;
        is >> cmd;
        if (cmd == "uci") {
            printf("id name MK Chess 0.1\nid author Mati\n");
            printf("option name Hash type spin default 64 min 1 max 4096\n");
            printf("option name Threads type spin default 1 min 1 max 256\n");
            printf("option name Move Overhead type spin default 30 min 0 max 5000\n");
            printf("option name Desprecio type spin default 30 min 0 max 300\n");
            printf("option name UCI_RatingAdv type spin default 0 min -10000 max 10000\n");
            printf("option name UCI_Opponent type string default <empty>\n");
            printf("option name Ponder type check default false\n");
            printf("option name EvalFile type string default <empty>\n");
            printf("option name Nivel type spin default 20 min 0 max 20\n");
            printf("option name Semilla type string default 0\n");
            for (auto& aj : ajustes())
                printf("option name %s type spin default %d min %d max %d\n", aj.nombre, *aj.valor, aj.min, aj.max);
            printf("uciok\n");
        } else if (cmd == "isready") {
            printf("readyok\n");
        } else if (cmd == "ucinewgame") {
            Search::stop = true;
            join_search();
            Search::clear();
        } else if (cmd == "setoption") {
            std::string tok, name, value;
            is >> tok;  // name
            while (is >> tok && tok != "value") name += (name.empty() ? "" : " ") + tok;
            std::getline(is, value);
            if (!value.empty() && value[0] == ' ') value.erase(0, 1);
            if (name == "Hash") {
                Search::stop = true;
                join_search();
                Search::set_hash(std::max(1, std::stoi(value)));
            } else if (name == "Threads") {
                Search::stop = true;
                join_search();
                Search::set_threads(std::atoi(value.c_str()));
            } else if (name == "Desprecio") {
                desprecio_uci = std::atoi(value.c_str());
                Search::set_desprecio(ventaja_rating > 0 ? desprecio_uci : 0);
            } else if (name == "UCI_RatingAdv") {
                // el programa de Lichess avisa cuántos puntos de rating le lleva al rival: solo contra rivales
                // más débiles las tablas valen un poco menos que 0 (medido: gana más sin perder más)
                ventaja_rating = std::atoi(value.c_str());
                Search::set_desprecio(ventaja_rating > 0 ? desprecio_uci : 0);
            } else if (name == "UCI_Opponent") {
            } else if (name == "Move Overhead") {
                Search::set_margen(std::atoi(value.c_str()));
            } else if (name == "RedFile") {
                if (value != "<empty>" && !value.empty())
                    printf("info string RedFile %s %s\n", value.c_str(), NNUE::load(value) ? (Search::valores_desde_red(), "cargada") : "NO encontrada");
                pos.nn_sync();
            } else if (name == "Nivel") {
                nivel_uci = std::clamp(std::stoi(value), 0, int(Nivel::MAXIMO));
            } else if (name == "Semilla") {
                nivel_semilla = std::stoull(value) | 1;
            } else if (cambiar_ajuste(name, std::atoi(value.c_str()))) {
                // número de la búsqueda (para el ajuste automático)
            } else if (name == "EvalFile") {
                if (value != "<empty>" && !value.empty())
                    printf("info string EvalFile %s %s\n", value.c_str(), Eval::load(value) ? "cargado" : "NO encontrado");
            }
        } else if (cmd == "position") {
            Search::stop = true;
            join_search();
            position_cmd(pos, is);
        } else if (cmd == "go") {
            go_cmd(pos, is);
        } else if (cmd == "ponderhit") {
            // el rival jugó lo que esperábamos: lo pensado sirve y desde ahora corre nuestro reloj
            Search::pensando_rival = false;
        } else if (cmd == "stop") {
            Search::pensando_rival = false;
            Search::stop = true;
            join_search();
        } else if (cmd == "quit") {
            Search::stop = true;
            join_search();
            break;
        } else if (cmd == "d") {
            pos.print();
        } else if (cmd == "eval") {
            printf("eval (bando que mueve): %d cp\n", Eval::evaluate(pos));
        } else if (cmd == "perft") {
            int d = 1;
            is >> d;
            auto t0 = std::chrono::steady_clock::now();
            uint64_t n = perft(pos, d);
            auto ms = std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now() - t0).count();
            printf("perft %d: %llu (%lld ms)\n", d, (unsigned long long)n, (long long)ms);
        } else if (cmd == "bench") {
            bench();
        }
        fflush(stdout);
    }
    join_search();
    return 0;
}
