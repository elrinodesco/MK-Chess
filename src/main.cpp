// MK Chess - protocolo UCI
#include <algorithm>
#include <chrono>
#include <cstdio>
#include <iostream>
#include <sstream>
#include <string>
#include <thread>
#include "eval.h"
#include "nnue.h"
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
}

static const char* BENCH_FENS[] = {
    "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
    "r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1",
    "8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1",
    "r1bq1rk1/pp2ppbp/2np1np1/8/3NP3/2N1BP2/PPPQ2PP/R3KB1R w KQ - 3 9",
    "6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1",
    "r2q1rk1/ppp2ppp/2n1bn2/2bpp3/4P3/2PP1NP1/PP1N1PBP/R1BQ1RK1 w - - 0 8",
};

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
    }
    join_search();
    Position copy = pos;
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
        NNUE::load("red.nnue");
        if (mode == "selfplay") return Learn::selfplay(argc, argv);
        if (mode == "tune") return Learn::tune(argc, argv);
        if (mode == "match") return Learn::match(argc, argv);
        if (mode == "voluntario") return Learn::voluntario(argc, argv);
        if (mode == "verificar") return Learn::verificar(argc, argv);
        if (mode == "aperturas") return Learn::aperturas(argc, argv);
        if (mode == "etiquetar") return Learn::etiquetar(argc, argv);
        if (mode == "redbin") return Learn::redbin(argc, argv);
        if (mode == "pesos" && argc > 2) return Eval::save(argv[2]) ? 0 : 1;  // exporta los pesos por defecto
    }
    // si existe weights.txt junto al ejecutable/directorio actual, se usa
    Eval::load("weights.txt");
    // y si existe red.nnue, la evaluacion la hace la red neuronal
    if (NNUE::load("red.nnue")) pos.nn_sync();

    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream is(line);
        std::string cmd;
        is >> cmd;
        if (cmd == "uci") {
            printf("id name MK Chess 0.1\nid author Mati\n");
            printf("option name Hash type spin default 64 min 1 max 4096\n");
            printf("option name EvalFile type string default <empty>\n");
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
            } else if (name == "RedFile") {
                if (value != "<empty>" && !value.empty())
                    printf("info string RedFile %s %s\n", value.c_str(), NNUE::load(value) ? "cargada" : "NO encontrada");
                pos.nn_sync();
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
        } else if (cmd == "stop") {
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
