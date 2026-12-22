// MK Chess - interfaz para el navegador (WebAssembly)
// Se compila sin main(): la pagina llama a estas funciones exportadas.
#include <cstring>
#include <string>
#include "eval.h"
#include "search.h"
#include "juego.h"
#include "humano.h"
#include "nivel.h"
#include "nnue.h"

#define EXPORT(name) extern "C" __attribute__((export_name(name)))

static Position pos;
static char io_buf[65536];
static std::string out;

static const char* ret(const std::string& s) {
    out = s;
    return out.c_str();
}

EXPORT("buffer") char* buffer() { return io_buf; }

EXPORT("engine_init") void engine_init() {
    init_bitboards();
    Zobrist::init();
    Eval::init_defaults();
    Search::init();
    Search::set_hash(16);
}

// Pesos aprendidos (texto en io_buf). Devuelve 1 si se cargaron.
EXPORT("load_weights") int load_weights() { return Eval::load_from_string(io_buf) ? 1 : 0; }

// Red neuronal: la pagina pide un buffer del tamano del archivo, copia los bytes y llama a load_net.
static unsigned char* net_buf = nullptr;
EXPORT("net_buffer") unsigned char* net_buffer(int n) {
    delete[] net_buf;
    net_buf = new unsigned char[n > 0 ? n : 1];
    return net_buf;
}
EXPORT("load_net") int load_net(int n) {
    int ok = net_buf && NNUE::load_from_memory(net_buf, (size_t)n) ? 1 : 0;
    if (ok) Search::valores_desde_red();   // valores de las piezas medidos por la red
    delete[] net_buf;
    net_buf = nullptr;
    pos.nn_sync();
    return ok;
}

// FEN en io_buf. Devuelve 1 si es valido.
EXPORT("set_fen") int set_fen() {
    Position p;
    if (!p.set_fen(io_buf)) return 0;
    pos = p;
    return 1;
}

EXPORT("get_fen") const char* get_fen() { return ret(pos.fen()); }

// Jugada UCI en io_buf (ej. "e2e4"). Devuelve 1 si era legal.
EXPORT("play_move") int play_move() {
    Move m = pos.parse_uci(io_buf);
    if (m == NO_MOVE) return 0;
    pos.do_move(m);
    return 1;
}

// Jugada UCI en io_buf -> notacion algebraica (sin jugarla)
EXPORT("san") const char* san() {
    Move m = pos.parse_uci(io_buf);
    return ret(m == NO_MOVE ? std::string("?") : pos.san(m));
}

EXPORT("undo") void undo() {
    if (!pos.history.empty()) pos.undo_move();
}

EXPORT("legal_moves") const char* legal_moves() {
    MoveList list;
    pos.legal_moves(list);
    std::string s;
    for (int i = 0; i < list.size; i++) s += move_to_uci(list.moves[i]) + " ";
    return ret(s);
}

// 0 = sigue, 1 = mate (pierde el que mueve), 2 = ahogado, 3 = tablas (repeticion/50/material)
EXPORT("status") int status() {
    MoveList list;
    pos.legal_moves(list);
    if (list.size == 0) return pos.in_check() ? 1 : 2;
    if (pos.halfmove >= 100 || pos.insufficient_material() || pos.is_repetition(0)) return 3;
    return 0;
}

EXPORT("in_check") int in_check() { return pos.in_check() ? 1 : 0; }

static int last_score, last_depth;
// Piensa durante "ms" milisegundos (o hasta "depth"). Devuelve la jugada UCI.
EXPORT("think") const char* think(int ms, int depth) {
    SearchLimits lim;
    if (ms > 0) lim.movetime = ms;
    if (depth > 0) lim.depth = depth;
    Position copy = pos;
    SearchResult r = Search::think(copy, lim, false);
    last_score = r.score;
    last_depth = r.depth;
    return ret(move_to_uci(r.best));
}
// Modo "movimiento humano" (ver humano.h). Semilla de 64 bits en dos mitades.
static Move human_mejor = NO_MOVE;
static int human_cand = 0;
EXPORT("think_human") const char* think_human(int ms, unsigned hi, unsigned lo) {
    uint64_t rng = (uint64_t(hi) << 32) | lo;
    if (!rng) rng = 1;
    Humano::Eleccion el = Humano::elegir(pos, ms > 0 ? ms : 1000, rng);
    last_score = el.puntos;
    last_depth = el.profundidad;
    human_mejor = el.mejor;
    human_cand = el.candidatas;
    return ret(move_to_uci(el.jugada));
}
// Nivel de fuerza limitado (0 a 19, ver nivel.h): no depende del tiempo ni de la velocidad del aparato
EXPORT("think_level") const char* think_level(int nivel, unsigned hi, unsigned lo) {
    uint64_t rng = (uint64_t(hi) << 32) | lo;
    if (!rng) rng = 1;
    Nivel::Eleccion e = Nivel::elegir(pos, nivel, rng);
    last_score = e.puntos;
    last_depth = e.profundidad;
    return ret(move_to_uci(e.jugada));
}
static std::string human_out;
EXPORT("human_best") const char* human_best() { human_out = move_to_uci(human_mejor); return human_out.c_str(); }
EXPORT("human_candidates") int human_candidates() { return human_cand; }
EXPORT("last_score") int get_last_score() { return last_score; }
EXPORT("last_depth") int get_last_depth() { return last_depth; }
// Partida de entrenamiento para el modo voluntario (semilla de 64 bits en dos mitades)
EXPORT("volunteer_game") const char* volunteer_game(unsigned hi, unsigned lo, int nodes) {
    static bool listo = false;
    if (!listo) { Search::set_hash(4); listo = true; }  // mismo tamano que el entrenamiento: misma partida
    return ret(Learn::partida_voluntario((uint64_t(hi) << 32) | lo, uint64_t(nodes)));
}
// Análisis con varias líneas: piensa "ms" en total repartido entre "lineas" búsquedas.
// La línea 2 se busca sin la jugada de la línea 1, la 3 sin las dos anteriores, etc.
// Devuelve una línea de texto por variante: "puntos profundidad uci1,uci2,... san1 san2 ..."
// (puntos desde el lado que mueve).
EXPORT("analyze") const char* analyze(int ms, int lineas) {
    MoveList legal;
    pos.legal_moves(legal);
    if (lineas < 1) lineas = 1;
    if (lineas > legal.size) lineas = legal.size;
    std::string s;
    SearchLimits lim;
    for (int k = 0; k < lineas; k++) {
        // la primera línea se lleva la mitad del tiempo; las demás se reparten el resto
        lim.movetime = lineas == 1 ? ms : k == 0 ? ms / 2 : ms / 2 / (lineas - 1);
        if (lim.movetime < 30) lim.movetime = 30;
        Position copy = pos;
        SearchResult r = Search::think(copy, lim, false);
        if (r.best == NO_MOVE) break;
        std::vector<Move> pv = r.pv;
        if (pv.empty() || pv[0] != r.best) pv.assign(1, r.best);
        Position p = pos;
        std::string uci, san;
        for (size_t i = 0; i < pv.size() && i < 16; i++) {
            MoveList l2;
            p.legal_moves(l2);
            bool ok = false;
            for (int j = 0; j < l2.size; j++) ok |= l2.moves[j] == pv[i];
            if (!ok) break;
            uci += (i ? "," : "") + move_to_uci(pv[i]);
            san += (i ? " " : "") + p.san(pv[i]);
            p.do_move(pv[i]);
        }
        s += std::to_string(r.score) + " " + std::to_string(r.depth) + " " + uci + " " + san + "\n";
        if (k == 0) { last_score = r.score; last_depth = r.depth; }
        lim.excluir.push_back(r.best);
    }
    return ret(s);
}
EXPORT("evaluate") int evaluate() { return Eval::evaluate(pos); }

// La libreria estandar de WASI viene sin soporte de excepciones: si algo
// intentara lanzar una (por ejemplo, falta de memoria), se aborta.
extern "C" void* __cxa_allocate_exception(unsigned long) { __builtin_trap(); }
extern "C" void __cxa_throw(void*, void*, void (*)(void*)) { __builtin_trap(); }
