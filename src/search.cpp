// MK Chess - busqueda alfa-beta (PVS) con profundizacion iterativa
#include "search.h"
#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <iterator>
#include <memory>
#ifndef __wasm__
#include <thread>   // en el navegador (WebAssembly) se busca con un solo hilo
#endif
#ifdef __linux__
#include <sys/mman.h>
#endif
#include <vector>
#include "eval.h"
#include "nnue.h"
#include "ajustes.h"

std::vector<Ajuste>& ajustes() {
    static std::vector<Ajuste> v;
    return v;
}

namespace Search {

// números de la búsqueda (ajustables con SPSA). Los que llevan x100 son decimales multiplicados por 100.
AJUSTE(rfp_margen, 79, 30, 160, 6);
AJUSTE(rfp_mejora, 24, 0, 60, 4);
AJUSTE(rfp_prof, 2, 1, 12, 0.5);
AJUSTE(nula_base, 4, 1, 6, 0.4);
AJUSTE(nula_div_prof, 4, 2, 8, 0.4);
AJUSTE(nula_div_eval, 222, 80, 400, 15);
AJUSTE(razor_margen, 904, 100, 2000, 25);
AJUSTE(lmp_base, 3, 1, 8, 0.5);
AJUSTE(fut_base, 104, 30, 250, 10);
AJUSTE(fut_mult, 100, 40, 200, 8);
AJUSTE(fut_prof, 2, 1, 10, 0.5);
AJUSTE(see_capt, 45, 40, 200, 8);
AJUSTE(lmr_base_x100, 27, 0, 150, 6);
AJUSTE(lmr_div_x100, 229, 150, 350, 10);
AJUSTE(lmr_hist_div, 7251, 3000, 20000, 600);
AJUSTE(asp_delta, 15, 8, 60, 3);
AJUSTE(sing_prof, 6, 5, 10, 0.5);
AJUSTE(sing_mult, 2, 1, 4, 0.3);
AJUSTE(sing_doble, 17, 5, 60, 4);
AJUSTE(hist_mult, 16, 6, 32, 1.5);
AJUSTE(hist_max, 8374, 3000, 16000, 600);
AJUSTE(qs_delta, 2000, 80, 2000, 15);
AJUSTE(corr_peso, 15, 4, 32, 1.5);
// manejo del tiempo: cuánto más piensa por cada cambio de mejor jugada (%) y cuántos cp de caída lo duplican
AJUSTE(tiempo_cambio, 136, 40, 250, 15);
AJUSTE(tiempo_caida, 149, 60, 400, 20);
// ProbCut: si una captura buena supera beta por este margen con una búsqueda corta, se corta el nodo
AJUSTE(probcut_margen, 196, 80, 400, 15);
AJUSTE(probcut_prof, 7, 3, 100, 0.5);   // midió -25 con las cotas falsas de la búsqueda de capturas; corregidas, suma
// historial de capturas: cuánto pesa en el orden de las capturas (dividido por esto)
AJUSTE(capt_div, 4, 1, 16, 1);
// interruptores de lo que se está midiendo (0 = apagado)
AJUSTE(x_corte, 1, 0, 3, 1);        // A: nodos donde se espera un corte: reducir más
AJUSTE(x_see_q, 73, 0, 200, 5);      // B: podar jugadas tranquilas que pierden material (margen por profundidad)
AJUSTE(x_hist, 0, 0, 20000, 500);   // C: podar jugadas tranquilas con mal historial
AJUSTE(x_fut, 6, 0, 12, 1);         // D: futilidad según la profundidad ya reducida
AJUSTE(x_fut_m, 109, 20, 300, 8);
AJUSTE(x_lmr_c, 0, 0, 2, 1);        // E: reducir también las capturas tardías
AJUSTE(x_corr, 3, 0, 3, 1);         // F: corrección por piezas (1) y por las jugadas anteriores (2)
AJUSTE(x_amen, 1, 0, 1, 1);         // G: historial según si origen y destino están atacados
AJUSTE(x_hondo, 28, 0, 200, 5);      // J: después de reducir y superar alfa, mirar más o menos hondo
AJUSTE(x_cont4, 0, 0, 1, 1);        // K: historia continua con la jugada propia de 4 plies antes
AJUSTE(x_orden, 1, 0, 1, 1);        // L: calcular el intercambio (SEE) recién cuando le toca a la captura
AJUSTE(x_jaque, 1, 0, 1, 1);        // N: no extender siempre al estar en jaque
AJUSTE(x_qcorr, 1, 0, 1, 1);        // W: en la búsqueda de capturas, evaluación corregida y ajustada con la tabla
AJUSTE(x_cota, 1, 0, 1, 1);         // lo podado en capturas y por futilidad cuenta en la cota que se devuelve
AJUSTE(x_rfp_medio, 0, 0, 1, 1);    // la poda inversa devuelve un punto medio entre la evaluación y beta
AJUSTE(x_iir, 0, 0, 1, 1);          // donde se espera un corte y la tabla sabe poco, buscar una menos
AJUSTE(x_premio, 0, 0, 1, 1);       // si la tabla ya corta, premiar también la jugada tranquila guardada
AJUSTE(x_hist_ev, 0, 0, 40, 2);     // premiar la jugada anterior según cuánto cambió la evaluación
AJUSTE(x_pvtt, 1, 0, 3, 1);         // I: reducir menos en posiciones que fueron de la línea principal

// tercera tanda
AJUSTE(x_evas, 1, 0, 1, 1);         // en capturas y en jaque: encontrada una defensa, no mirar más tranquilas
AJUSTE(x_qmax, 0, 0, 10, 1);        // en capturas: mirar solo las primeras N, salvo recapturas
AJUSTE(x_qmedio, 0, 0, 1, 1);       // en capturas: si ya alcanza sin jugar, devolver un punto medio con beta
AJUSTE(x_mezcla, 0, 0, 1, 1);       // al cortar, acercar a beta el puntaje de las búsquedas cortas
AJUSTE(x_alfa, 1, 0, 2, 1);         // encontrada una jugada buena, mirar menos hondo las demás
AJUSTE(x_retro, 1, 0, 1, 1);        // corregir la profundidad si la reducción anterior resultó mal elegida
AJUSTE(x_cortes, 0, 0, 10, 1);      // reducir más si las respuestas del rival ya cortaron más de N veces
AJUSTE(x_hpeon, 1, 0, 1, 1);        // historial según la estructura de peones
AJUSTE(x_pc_chico, 0, 0, 1000, 20); // cortar si la tabla ya supera beta por este margen con casi la misma profundidad
AJUSTE(x_fallo, 2, 0, 4, 1);        // si ninguna jugada sirvió, premiar la tranquila anterior del rival
AJUSTE(x_sing_corte, 0, 0, 2, 1);   // la jugada de la tabla no es la única buena y se espera un corte: menos hondo
AJUSTE(x_ttcapt, 1, 0, 2, 1);       // reducir más las tranquilas si la mejor conocida es una captura
AJUSTE(x_nula_corte, 0, 0, 1, 1);   // jugada nula solo donde se espera un corte
AJUSTE(x_ttpv, 1, 0, 2, 1);         // recordar en la tabla qué posiciones fueron de la línea principal

// cuarta tanda
AJUSTE(x_tt_corte, 0, 0, 1, 1);     // cortar con la tabla solo si el resultado es el que se esperaba del nodo
AJUSTE(x_lmr_hist, 0, 0, 1, 1);     // si al buscarla entera la reducida sirve o no, anotarlo en el historial
AJUSTE(x_bono, 333, 0, 1000, 30);     // premio del historial lineal en la profundidad (0: al cuadrado)
AJUSTE(x_castigo, 173, 20, 300, 10); // castigo de las tranquilas que no sirvieron (% del premio)
AJUSTE(x_asp_alto, 0, 0, 1, 1);     // en la raíz, si supera la ventana, repetir una menos hondo
AJUSTE(x_nula_margen, 0, 0, 40, 3); // jugada nula aunque la evaluación quede un poco abajo de beta, si hay profundidad
AJUSTE(x_lmr2, 1, 0, 1, 1);         // reducir también con profundidad 2, y hasta llegar a la búsqueda de capturas
AJUSTE(x_sing_neg, 1, 1, 3, 1);     // cuánto menos mirar la jugada de la tabla si no es la única que alcanza beta
AJUSTE(x_triple, 0, 0, 300, 10);    // tres más hondo si la jugada de la tabla es mejor que todas por este margen
AJUSTE(x_mejora4, 0, 0, 1, 1);      // si hace 2 plies había jaque, comparar con hace 4 para saber si mejora
AJUSTE(x_empeora, 0, 0, 1, 1);      // poda inversa con menos margen si al rival le empeoró la evaluación
AJUSTE(x_raiz, 0, 0, 8, 1);         // historial aparte para las jugadas cerca de la raíz

// quinta tanda
AJUSTE(x_frac, 1, 0, 1, 1);         // sumar las reducciones con decimales y redondear recién al final
AJUSTE(x_fut_c, 0, 0, 800, 20);     // futilidad también para las capturas: margen además del valor de la pieza
AJUSTE(x_corr_lmr, 28, 0, 100, 5);   // reducir menos donde la corrección de la evaluación es grande (cp)
AJUSTE(x_edad, 8, 1, 16, 1);        // tabla: cuánto pesa la antigüedad al elegir qué entrada reemplazar
AJUSTE(x_alfa_max, 14, 5, 100, 3);  // hasta qué profundidad vale x_alfa
AJUSTE(x_bono_ev, 1, 0, 1, 1);      // premio mayor si la evaluación no veía venir el corte
AJUSTE(x_asp_paso, 100, 20, 200, 10); // cuánto se agranda la ventana de la raíz en cada repetición (%)
AJUSTE(x_razor_prof, 2, 1, 6, 1);   // profundidad máxima del razoring
AJUSTE(x_hist_c, 1, 0, 1, 1);       // podar capturas por intercambio según su historial

// sexta tanda
AJUSTE(tiempo_jugadas, 22, 10, 60, 2);  // para cuántas jugadas más se reparte el reloj
AJUSTE(tiempo_vuelta, 78, 30, 100, 4);  // no empezar otra vuelta pasado este % del tiempo de la jugada
AJUSTE(tiempo_duro, 4, 2, 10, 0.5);     // límite duro: cuántas veces el tiempo de la jugada
AJUSTE(x_memoria, 75, 0, 100, 5);       // qué % del historial se conserva de una jugada a la siguiente
AJUSTE(x_sing_mitad, 39, 25, 75, 3);    // a qué % de la profundidad se comprueba si la jugada es la única buena
AJUSTE(x_corr_rfp, 112, 0, 200, 10);      // poda inversa con más margen donde la corrección es grande (%)
AJUSTE(x_nula_hist, 1, 0, 1, 1);        // si sin jugar nos dan mate, mirar una más hondo
AJUSTE(x_rfp_tt, 0, 0, 1, 1);           // poda inversa solo si la jugada conocida no es tranquila o no hay

// séptima tanda
AJUSTE(x_voto, 0, 0, 1, 1);             // con varios hilos, jugar lo que eligen entre todos según profundidad y puntaje
AJUSTE(x_pv_menos, 0, 0, 1, 1);         // en la línea principal sin jugada conocida, mirar una menos
AJUSTE(x_lmp_empeora, 0, 0, 1, 1);      // saltear menos tranquilas si al rival le empeoró la evaluación
AJUSTE(x_fut_hist, 0, 0, 200, 10);      // futilidad: margen según el historial de la jugada
AJUSTE(x_contra, 100, 0, 200, 10);      // peso de la continuación con la jugada del rival (%)
AJUSTE(x_propia, 100, 0, 200, 10);      // peso de la continuación con la jugada propia anterior (%)
AJUSTE(x_peones, 100, 0, 200, 10);      // peso del historial por estructura de peones (%)
AJUSTE(x_killers, 1, 0, 1, 1);          // killers y contrajugada antes que las demás tranquilas
AJUSTE(x_lmr_div_pv, 1, 0, 2, 1);       // cuánto más se reduce fuera de la línea principal
AJUSTE(x_qs_hondo, 0, 0, 1, 1);         // en capturas: las de mal historial se miran solo si alcanzan por intercambio

// con varios hilos
AJUSTE(x_salto, 0, 0, 1, 1);            // los ayudantes se saltean profundidades
AJUSTE(x_comp, 1, 0, 1, 1);             // todos los hilos comparten lo aprendido sobre los errores de la evaluación
AJUSTE(x_vent_hilos, 50, 0, 100, 10);    // cada ayudante arranca con una ventana más ancha que el anterior (%)

static void init_lmr();

}  // namespace Search

bool cambiar_ajuste(const std::string& nombre, int valor) {
    for (auto& a : ajustes())
        if (nombre == a.nombre) {
            *a.valor = valor < a.min ? a.min : valor > a.max ? a.max : valor;
            Search::init_lmr_publico();
            return true;
        }
    return false;
}

namespace Search {

std::atomic<bool> stop{false};
std::atomic<bool> pensando_rival{false};

// ---------------------------------------------------------------- tabla de transposicion
enum { TT_NONE = 0, TT_EXACT, TT_LOWER, TT_UPPER };
struct TTEntry {
    U64 key = 0;
    Move move = NO_MOVE;
    int16_t score = 0;
    int16_t eval = 0;
    uint8_t depth = 0;
    uint8_t flag : 2;
    uint8_t pv : 1;
    uint8_t gen : 5;    // en qué búsqueda se guardó (para reemplazar primero lo viejo)
    TTEntry() : flag(TT_NONE), pv(0), gen(0) {}
};
// La tabla se arma en grupos de 4 entradas (64 bytes, una línea de caché): cada posición puede quedar en
// cualquiera de las 4, y al guardar se reemplaza la menos valiosa (la más vieja y menos profunda).
constexpr int TT_GRUPO = 4;
static_assert(sizeof(TTEntry) == 16, "cada entrada ocupa 16 bytes");
static std::vector<TTEntry> tt;
static U64 tt_mask = 0;     // cantidad de grupos - 1
static uint8_t tt_gen = 0;

void set_hash(int mb) {
    size_t n = TT_GRUPO;
    while (n * 2 * sizeof(TTEntry) <= size_t(mb) * 1024 * 1024) n *= 2;
#ifdef __linux__
    // páginas grandes de memoria: con tablas de cientos de MB, buscar la dirección de cada página cuesta más que leerla
    std::vector<TTEntry>().swap(tt);
    tt.reserve(n);
    if (n >= 65536) {
        const uintptr_t a = (reinterpret_cast<uintptr_t>(tt.data()) + 4095) & ~uintptr_t(4095);
        madvise(reinterpret_cast<void*>(a), n * sizeof(TTEntry) - 4096, MADV_HUGEPAGE);
    }
#endif
    tt.assign(n, TTEntry{});
    tt_mask = n / TT_GRUPO - 1;
}

static int to_tt(int s, int ply) { return s >= MATE_BOUND ? s + ply : s <= -MATE_BOUND ? s - ply : s; }
static int from_tt(int s, int ply) { return s >= MATE_BOUND ? s - ply : s <= -MATE_BOUND ? s + ply : s; }

static inline TTEntry* tt_grupo(U64 key) { return &tt[(key & tt_mask) * TT_GRUPO]; }

// pedir la entrada antes de necesitarla: mientras llega de la memoria se sigue trabajando
static inline void tt_adelantar(U64 key) { __builtin_prefetch(tt_grupo(key)); }

static TTEntry* tt_probe(U64 key, bool& hit) {
    TTEntry* g = tt_grupo(key);
    for (int i = 0; i < TT_GRUPO; i++)
        if (g[i].key == key && g[i].flag != TT_NONE) { hit = true; return &g[i]; }
    hit = false;
    return g;
}

// valor de una entrada para decidir cuál se reemplaza: profundidad, menos 8 por cada búsqueda de antigüedad
static inline int tt_valor(const TTEntry& e) { return e.depth - x_edad * ((tt_gen - e.gen) & 31); }

static void tt_store(U64 key, Move m, int score, int eval, int depth, int flag, int ply, bool pv = false) {
    TTEntry* g = tt_grupo(key);
    TTEntry* e = nullptr;
    for (int i = 0; i < TT_GRUPO && !e; i++)
        if (g[i].key == key && g[i].flag != TT_NONE) e = &g[i];
    for (int i = 0; i < TT_GRUPO && !e; i++)
        if (g[i].flag == TT_NONE) e = &g[i];
    if (!e) {
        e = &g[0];
        for (int i = 1; i < TT_GRUPO; i++)
            if (tt_valor(g[i]) < tt_valor(*e)) e = &g[i];
    }
    if (e->key != key || depth >= e->depth - 2 || flag == TT_EXACT || e->gen != (tt_gen & 31)) {
        if (m != NO_MOVE || e->key != key) e->move = m;
        e->key = key;
        e->score = int16_t(to_tt(score, ply));
        e->eval = int16_t(eval);
        e->depth = uint8_t(std::max(depth, 0));
        e->flag = uint8_t(flag);
        e->pv = pv;
        e->gen = tt_gen & 31;
    }
}

// ---------------------------------------------------------------- estado de busqueda
static int LMR[64][64], LMR_F[64][64];   // LMR_F: en 1024avos
static uint64_t node_limit;
// historia continua: que tan buena fue una jugada (pieza+destino) despues de la jugada de 1 y 2 plies antes
static int pieza_destino(const Position& pos, Move m) { return pos.board[move_from(m)] * 64 + move_to(m); }
// Estado propio de cada hilo de búsqueda (varios hilos buscan a la vez la misma posición y comparten
// solo la tabla de transposición: "Lazy SMP").
constexpr int CORR_N = 16384, CORR_GRANO = 256, CORR_MAX = 64 * CORR_GRANO;
constexpr int HPEON_N = 1024;
struct Hilo {
    uint64_t nodes = 0;
    int seldepth = 0;
    Move killers[MAX_PLY + 2][2];
    int history_tbl[2][4][64][64];
    // historia continua: que tan buena fue una jugada (pieza+destino) despues de la jugada de 1 y 2 plies antes
    int16_t cont_hist[3][12 * 64][12 * 64];
    // historial de capturas: qué tan seguido una captura (pieza, destino, víctima) produjo un corte
    int capt_hist[12][64][6];
    Move countermove[12 * 64];       // la respuesta que refuto una jugada (pieza+destino)
    int ply_pt[MAX_PLY + 2];         // pieza*64+destino de la jugada hecha en cada ply (-1 = nula)
    Move pv_table[MAX_PLY + 1][MAX_PLY + 1];
    int pv_len[MAX_PLY + 1];
    int static_eval[MAX_PLY + 2];
    // extensiones singulares: jugada que no se mira en este ply
    Move excluded[MAX_PLY + 2];
    int depth_root = 1;
    // nodos gastados en cada jugada de la raíz (desde*64+hasta), para saber si la mejor jugada es obvia
    uint64_t nodos_raiz[4096];
    // historial de corrección por estructura de peones
    int corr_hist[2][CORR_N];
    int16_t hist_raiz[4][64][64];
    int16_t hist_peon[HPEON_N][12 * 64];
    int cortes[MAX_PLY + 3];                    // cuántas veces cortó cada ply desde la última vez que se lo empezó
    int reduccion[MAX_PLY + 2];                 // cuánto se redujo la jugada hecha en cada ply
    int idx_peon[MAX_PLY + 2];
    int corr_piezas[2][2][CORR_N];              // por las piezas (sin peones) de cada color
    int corr_cont[2][12 * 64][12 * 64];         // por las dos jugadas anteriores
    Move tranquila[MAX_PLY + 2] = {};           // la jugada hecha en cada ply, si fue tranquila
    U64 amenaza[MAX_PLY + 2];                   // casillas atacadas por el rival en cada ply
    void limpiar() {
        std::memset(history_tbl, 0, sizeof(history_tbl));
        std::memset(cont_hist, 0, sizeof(cont_hist));
        std::memset(capt_hist, 0, sizeof(capt_hist));
        std::fill(std::begin(countermove), std::end(countermove), NO_MOVE);
        std::memset(killers, 0, sizeof(killers));
        std::fill(std::begin(excluded), std::end(excluded), NO_MOVE);
        std::memset(corr_hist, 0, sizeof(corr_hist));
        std::memset(hist_raiz, 0, sizeof(hist_raiz));
        std::memset(hist_peon, 0, sizeof(hist_peon));
        std::memset(cortes, 0, sizeof(cortes));
        std::memset(reduccion, 0, sizeof(reduccion));
        std::memset(idx_peon, 0, sizeof(idx_peon));
        std::memset(corr_piezas, 0, sizeof(corr_piezas));
        std::memset(corr_cont, 0, sizeof(corr_cont));
        std::memset(pv_len, 0, sizeof(pv_len));
    }
};
static std::vector<std::unique_ptr<Hilo>> hilos;
static int num_hilos = 1;
static int margen_ms = 30;
void set_margen(int ms) { margen_ms = std::clamp(ms, 0, 5000); }
static thread_local Hilo* th = nullptr;
static Hilo& hilo(int i) {
    while ((int)hilos.size() <= i) { hilos.emplace_back(new Hilo()); hilos.back()->limpiar(); }
    return *hilos[i];
}
static const std::vector<Move>* root_excluir = nullptr;
static bool excluida(Move m) {
    for (Move x : *root_excluir) if (x == m) return true;
    return false;
}
// extensiones singulares: jugada que no se mira en este ply (para ver si la de la tabla es la única buena)
// historial de corrección: cuánto se equivocó la evaluación estática en posiciones con la misma estructura
// de peones; se usa para corregir la evaluación de las próximas (como Stockfish)
static inline int corr_idx(const Position& pos) {
    U64 k = pos.pieces[make_piece(WHITE, PAWN)] * 0x9E3779B97F4A7C15ULL ^ pos.pieces[make_piece(BLACK, PAWN)] * 0xC2B2AE3D27D4EB4FULL;
    return int((k >> 40) & (CORR_N - 1));
}
static inline int corr_idx_piezas(const Position& pos, int color) {
    static const U64 K[5] = {0x9E3779B97F4A7C15ULL, 0xC2B2AE3D27D4EB4FULL, 0x165667B19E3779F9ULL, 0xD6E8FEB86659FD93ULL, 0xA0761D6478BD642FULL};
    U64 k = 0;
    for (int t = KNIGHT; t <= KING; t++) { k ^= pos.pieces[make_piece(color, t)] * K[t - 1]; k ^= k >> 29; }
    k *= 0xE7037ED1A0B428DBULL;
    return int(k >> 50);
}
static inline Hilo* th_corr() { return x_comp ? hilos[0].get() : th; }
static inline int* corr_de_jugadas(const Position& pos, int ply) {
    if (ply < 2 || th->ply_pt[ply - 1] < 0 || th->ply_pt[ply - 2] < 0) return nullptr;
    return &th_corr()->corr_cont[pos.side][th->ply_pt[ply - 2]][th->ply_pt[ply - 1]];
}
static inline int corregir(const Position& pos, int ev, int ply) {
    int c = th_corr()->corr_hist[pos.side][corr_idx(pos)];
    if (x_corr & 1) c += (th_corr()->corr_piezas[pos.side][0][corr_idx_piezas(pos, 0)] + th_corr()->corr_piezas[pos.side][1][corr_idx_piezas(pos, 1)]) * 2 / 3;
    if (x_corr & 2) if (int* p = corr_de_jugadas(pos, ply)) c += *p * 2 / 3;
    return std::clamp(ev + c / CORR_GRANO, -MATE_BOUND + 1, MATE_BOUND - 1);
}
static inline void sumar_corr(int& h, int depth, int diff) {
    int w = std::min(depth + 1, corr_peso);
    h = (h * (256 - w) + diff * CORR_GRANO * w) / 256;
    h = std::clamp(h, -CORR_MAX, CORR_MAX);
}
static inline void actualizar_corr(const Position& pos, int depth, int diff, int ply) {
    sumar_corr(th_corr()->corr_hist[pos.side][corr_idx(pos)], depth, diff);
    if (x_corr & 1) for (int c = 0; c < 2; c++) sumar_corr(th_corr()->corr_piezas[pos.side][c][corr_idx_piezas(pos, c)], depth, diff);
    if (x_corr & 2) if (int* p = corr_de_jugadas(pos, ply)) sumar_corr(*p, depth, diff);
}
// casillas que ataca el rival del que mueve
static U64 atacadas_por_rival(const Position& pos) {
    int o = pos.side ^ 1;
    U64 occ = pos.all(), a = 0, b;
    for (b = pos.bb(o, PAWN); b; b &= b - 1) a |= PawnAttacks[o][__builtin_ctzll(b)];
    for (b = pos.bb(o, KNIGHT); b; b &= b - 1) a |= KnightAttacks[__builtin_ctzll(b)];
    for (b = pos.bb(o, BISHOP) | pos.bb(o, QUEEN); b; b &= b - 1) a |= bishop_attacks(__builtin_ctzll(b), occ);
    for (b = pos.bb(o, ROOK) | pos.bb(o, QUEEN); b; b &= b - 1) a |= rook_attacks(__builtin_ctzll(b), occ);
    return a | KingAttacks[pos.king_sq(o)];
}

using Clock = std::chrono::steady_clock;
static Clock::time_point start_time;
static int64_t soft_ms, hard_ms;
// tablas vistas desde el lado que piensa: contra un rival más débil vale un poco menos que 0, así sigue
// jugando en vez de repetir (opción UCI "Desprecio"; 0 = tablas valen 0)
static int desprecio = 0, lado_raiz = WHITE;
static inline int tablas(const Position& pos) { return pos.side == lado_raiz ? -desprecio : desprecio; }
void set_desprecio(int cp) { desprecio = cp; }

static int64_t elapsed() {
    return std::chrono::duration_cast<std::chrono::milliseconds>(Clock::now() - start_time).count();
}

static void init_lmr() {
    for (int d = 0; d < 64; d++)
        for (int m = 0; m < 64; m++)
            LMR[d][m] = (d && m) ? int(lmr_base_x100 / 100.0 + std::log(double(d)) * std::log(double(m)) / (lmr_div_x100 / 100.0)) : 0,
            LMR_F[d][m] = (d && m) ? int(1024 * (lmr_base_x100 / 100.0 + std::log(double(d)) * std::log(double(m)) / (lmr_div_x100 / 100.0))) : 0;
}
void init_lmr_publico() { init_lmr(); }

void init() {
    init_lmr();
    set_hash(64);
}

void clear() {
    std::fill(tt.begin(), tt.end(), TTEntry{});
    hilo(0);
    for (auto& h : hilos) h->limpiar();
}

void set_threads(int n) { num_hilos = std::max(1, std::min(n, 256)); }

static void check_time() {
    if ((th->nodes & 2047) == 0) {
        // mientras piensa en el tiempo del rival el reloj propio no corre: no se corta por tiempo
        if (hard_ms > 0 && !pensando_rival && elapsed() >= hard_ms) stop = true;
    }
    if (node_limit && th->nodes >= node_limit) stop = true;
}

// ---------------------------------------------------------------- intercambio estatico (SEE)
// valores de las piezas para ordenar y filtrar capturas. No hay ninguna tabla escrita por nosotros: al cargar
// la red, valores_desde_red() los mide ella misma (cuánto baja su evaluación cuando falta cada pieza) y quedan en
// sus propias unidades. Si no hay red, todas las piezas valen lo mismo. Después el SPSA puede seguir ajustándolos.
AJUSTE(see_peon, 100, 1, 6000, 8);
AJUSTE(see_caballo, 100, 1, 6000, 15);
AJUSTE(see_alfil, 100, 1, 6000, 15);
AJUSTE(see_torre, 100, 1, 6000, 20);
AJUSTE(see_dama, 100, 1, 6000, 30);
static int* const SEE_PTR[6] = {&see_peon, &see_caballo, &see_alfil, &see_torre, &see_dama, nullptr};
static inline int SEE_V(int pt) { return pt == KING ? 20000 : *SEE_PTR[pt]; }

// Mide el valor de cada tipo de pieza con la red: en posiciones de partidas al azar desde la inicial, saca una
// pieza y mira cuánto cambia la evaluación de la red para el dueño de la pieza. Se queda con la mediana.
void valores_desde_red() {
    if (!NNUE::enabled) return;
    uint64_t rng = 0x9E3779B97F4A7C15ULL;
    auto next = [&]() { rng ^= rng << 13; rng ^= rng >> 7; rng ^= rng << 17; return rng; };
    std::vector<int> dif[5];
    for (int g = 0; g < 600; g++) {
        Position pos;
        int plies = 6 + int(next() % 40);
        bool ok = true;
        for (int i = 0; i < plies && ok; i++) {
            MoveList list;
            pos.legal_moves(list);
            if (list.size == 0) { ok = false; break; }
            pos.do_move(list.moves[next() % list.size]);
        }
        if (!ok || pos.in_check()) continue;
        std::string fen = pos.fen();
        int base = Eval::evaluate(pos);
        for (int sq = 0; sq < 64; sq++) {
            int pc = pos.board[sq];
            if (pc == NO_PIECE || ptype(pc) == KING) continue;
            // misma posición sin esa pieza
            Position q;
            q.set_fen(fen);
            std::string f2;
            {
                int b[64];
                for (int t = 0; t < 64; t++) b[t] = q.board[t];
                b[sq] = NO_PIECE;
                static const char* L = "PNBRQKpnbrqk";
                for (int r = 7; r >= 0; r--) {
                    int vac = 0;
                    for (int f = 0; f < 8; f++) {
                        int x = b[r * 8 + f];
                        if (x == NO_PIECE) { vac++; continue; }
                        if (vac) { f2 += char('0' + vac); vac = 0; }
                        f2 += L[x];
                    }
                    if (vac) f2 += char('0' + vac);
                    if (r) f2 += '/';
                }
                f2 += fen.substr(fen.find(' '));
            }
            if (!q.set_fen(f2)) continue;
            if (q.attacked(q.king_sq(q.side ^ 1), q.side)) continue;   // posición imposible
            int e = Eval::evaluate(q);
            int d = (pc / 6 == pos.side) ? base - e : e - base;
            dif[ptype(pc)].push_back(d);
        }
    }
    int* v[5] = {&see_peon, &see_caballo, &see_alfil, &see_torre, &see_dama};
    for (int t = 0; t < 5; t++) {
        if (dif[t].empty()) continue;
        std::nth_element(dif[t].begin(), dif[t].begin() + dif[t].size() / 2, dif[t].end());
        *v[t] = std::clamp(dif[t][dif[t].size() / 2], 1, 6000);
    }
}


static int see(const Position& pos, Move m) {
    int from = move_from(m), to = move_to(m), flag = move_flag(m);
    if (flag == KING_CASTLE || flag == QUEEN_CASTLE) return 0;
    int gain[32], d = 0;
    U64 occ = pos.all();
    gain[0] = flag == EP_CAPTURE ? SEE_V(PAWN) : (pos.board[to] == NO_PIECE ? 0 : SEE_V(ptype(pos.board[to])));
    if (flag == EP_CAPTURE) occ ^= bit(to ^ 8);
    int apt = ptype(pos.board[from]);
    U64 from_set = bit(from);
    int stm = pos.side;
    U64 diag = pos.pieces[2] | pos.pieces[8] | pos.pieces[4] | pos.pieces[10];
    U64 orth = pos.pieces[3] | pos.pieces[9] | pos.pieces[4] | pos.pieces[10];
    U64 attackers = pos.attackers_to(to, occ);
    do {
        d++;
        gain[d] = SEE_V(apt) - gain[d - 1];
        if (std::max(-gain[d - 1], gain[d]) < 0) break;
        attackers ^= from_set;
        occ ^= from_set;
        attackers |= (bishop_attacks(to, occ) & diag) | (rook_attacks(to, occ) & orth);
        attackers &= occ;
        stm ^= 1;
        from_set = 0;
        for (int pt = PAWN; pt <= KING; pt++) {
            U64 b = attackers & pos.bb(stm, pt);
            if (b) { from_set = b & (0 - b); apt = pt; break; }
        }
    } while (from_set && d < 31);
    while (--d) gain[d - 1] = -std::max(-gain[d - 1], gain[d]);
    return gain[0];
}

// ---------------------------------------------------------------- orden de jugadas
static inline int victima(const Position& pos, Move m) {
    return move_flag(m) == EP_CAPTURE ? PAWN : ptype(pos.board[move_to(m)]);
}
static inline int& capt_ref(const Position& pos, Move m) {
    return th->capt_hist[pos.board[move_from(m)]][move_to(m)][victima(pos, m)];
}
static void update_capt(const Position& pos, Move m, int bonus) {
    int& h = capt_ref(pos, m);
    h += bonus - h * std::abs(bonus) / 16384;
}
static inline int& hist_ref(int side, Move m, int ply) {
    int a = x_amen ? int((th->amenaza[ply] >> move_from(m)) & 1) * 2 + int((th->amenaza[ply] >> move_to(m)) & 1) : 0;
    return th->history_tbl[side][a][move_from(m)][move_to(m)];
}
static int quiet_stat(const Position& pos, Move m, int ply) {
    int pt = pieza_destino(pos, m), s = hist_ref(pos.side, m, ply);
    if (ply >= 1 && th->ply_pt[ply - 1] >= 0) s += th->cont_hist[0][th->ply_pt[ply - 1]][pt] * x_contra / 100;
    if (ply >= 2 && th->ply_pt[ply - 2] >= 0) s += th->cont_hist[1][th->ply_pt[ply - 2]][pt] * x_propia / 100;
    if (x_cont4 && ply >= 4 && th->ply_pt[ply - 4] >= 0) s += th->cont_hist[2][th->ply_pt[ply - 4]][pt] / 2;
    if (x_hpeon) s += th->hist_peon[th->idx_peon[ply]][pt] * x_peones / 100;
    if (x_raiz && ply < 4) s += th->hist_raiz[ply][move_from(m)][move_to(m)] * x_raiz / (1 + ply);
    return s;
}

// las tranquilas se puntúan recién cuando les toca: muchas veces la jugada de la tabla o una captura ya corta antes
constexpr int PENDIENTE = 80000000;
static void score_moves(const Position& pos, MoveList& list, Move tt_move, int ply) {
    Move counter = ply >= 1 && th->ply_pt[ply - 1] >= 0 ? th->countermove[th->ply_pt[ply - 1]] : NO_MOVE;
    for (int i = 0; i < list.size; i++) {
        Move m = list.moves[i];
        int s;
        if (m == tt_move) s = 1 << 30;
        else if (is_capture(m)) {
            int victim = victima(pos, m);
            int mvv = SEE_V(victim) * 16 + capt_ref(pos, m) / capt_div;
            s = (x_orden || see(pos, m) >= 0 ? 100000000 : -100000000) + mvv;
            if (is_promo(m)) s += 50000;
        } else if (is_promo(m)) s = promo_type(m) == QUEEN ? 95000000 : -110000000;
        else if (!x_killers) s = PENDIENTE;
        else if (m == th->killers[ply][0]) s = 90000000;
        else if (m == th->killers[ply][1]) s = 89000000;
        else if (m == counter) s = 88000000;
        else s = PENDIENTE;
        list.scores[i] = s;
    }
}

static Move pick(MoveList& list, int i) {
    int best = i;
    for (int j = i + 1; j < list.size; j++)
        if (list.scores[j] > list.scores[best]) best = j;
    std::swap(list.moves[i], list.moves[best]);
    std::swap(list.scores[i], list.scores[best]);
    return list.moves[i];
}

// como pick, pero las capturas que pierden material se descubren cuando les toca y pasan al final
static Move elegir(const Position& pos, MoveList& list, int i, Move tt_move, int ply) {
    Move m = pick(list, i);
    while (x_orden && m != tt_move && is_capture(m) && list.scores[i] >= 95000000 && see(pos, m) < 0) {
        list.scores[i] -= 200000000;
        m = pick(list, i);
    }
    if (list.scores[i] == PENDIENTE) {
        for (int j = i; j < list.size; j++)
            if (list.scores[j] == PENDIENTE) list.scores[j] = quiet_stat(pos, list.moves[j], ply);
        m = pick(list, i);
    }
    return m;
}

static void update_history(int side, Move m, int bonus, int ply) {
    int& h = hist_ref(side, m, ply);
    h += bonus - h * std::abs(bonus) / 16384;
    if (x_raiz && ply < 4) {
        int16_t& g = th->hist_raiz[ply][move_from(m)][move_to(m)];
        g = int16_t(g + bonus - g * std::abs(bonus) / 16384);
    }
}
static inline int premio(int depth) {
    return std::clamp(x_bono ? x_bono * depth - x_bono : depth * depth * hist_mult, 0, hist_max);
}
static void update_cont(int ply, int pt, int bonus) {
    if (x_hpeon) {
        int16_t& h = th->hist_peon[th->idx_peon[ply]][pt];
        h = int16_t(h + bonus - h * std::abs(bonus) / 16384);
    }
    static const int ATRAS[3] = {1, 2, 4};
    for (int k = 0; k < (x_cont4 ? 3 : 2); k++) {
        int q = ply - ATRAS[k];
        if (q < 0 || th->ply_pt[q] < 0) continue;
        int16_t& h = th->cont_hist[k][th->ply_pt[q]][pt];
        h = int16_t(h + bonus - h * std::abs(bonus) / 16384);
    }
}

// ---------------------------------------------------------------- quiescence
static int qsearch(Position& pos, int alpha, int beta, int ply) {
    th->nodes++;
    check_time();
    if (stop) return 0;
    if (ply > th->seldepth) th->seldepth = ply;
    if (pos.insufficient_material()) return tablas(pos);
    if (ply >= MAX_PLY) return Eval::evaluate(pos);

    bool in_check = pos.in_check();
    // tabla de transposicion tambien en la busqueda de capturas
    bool hit;
    TTEntry* e = tt_probe(pos.key, hit);
    bool pv = beta - alpha > 1;
    bool tt_pv = pv || (hit && e->pv);
    if (hit && !pv) {
        int s = from_tt(e->score, ply);
        if (e->flag == TT_EXACT || (e->flag == TT_LOWER && s >= beta) || (e->flag == TT_UPPER && s <= alpha)) return s;
    }
    int alpha0 = alpha;
    int best = -INF;
    int stand = -INF, cruda = 0;
    if (!in_check) {
        cruda = stand = hit ? e->eval : Eval::evaluate(pos);
        if (x_qcorr) {
            stand = corregir(pos, cruda, ply);
            if (hit) {
                int s = from_tt(e->score, ply);
                if (std::abs(s) < MATE_BOUND && ((e->flag == TT_LOWER && s > stand) || (e->flag == TT_UPPER && s < stand) || e->flag == TT_EXACT)) stand = s;
            }
        }
        if (stand >= beta) {
            if (!hit) tt_store(pos.key, NO_MOVE, stand, cruda, 0, TT_LOWER, ply);
            return x_qmedio && std::abs(beta) < MATE_BOUND ? (stand + beta) / 2 : stand;
        }
        if (stand > alpha) alpha = stand;
        best = stand;
    }
    Move best_move = NO_MOVE;
    MoveList list;
    pos.generate(list, !in_check);
    if (x_amen && in_check) th->amenaza[ply] = atacadas_por_rival(pos);
    if (x_hpeon && in_check) th->idx_peon[ply] = corr_idx(pos) & (HPEON_N - 1);
    int ultima = ply >= 1 && th->ply_pt[ply - 1] >= 0 ? th->ply_pt[ply - 1] & 63 : -1;
    Move tt_move = hit ? e->move : NO_MOVE;
    score_moves(pos, list, tt_move, ply);
    int legal = 0;
    for (int i = 0; i < list.size; i++) {
        Move m = elegir(pos, list, i, tt_move, ply);
        if (!in_check) {
            if (list.scores[i] < 0) continue;  // capturas perdedoras
            if (x_qs_hondo && m != tt_move && is_capture(m) && capt_ref(pos, m) < -4000 && see(pos, m) < see_peon) continue;
            int gain = move_flag(m) == EP_CAPTURE ? see_peon : (pos.board[move_to(m)] == NO_PIECE ? 0 : SEE_V(ptype(pos.board[move_to(m)])));
            if (is_promo(m)) gain += 800;
            if (stand + gain + qs_delta <= alpha) {          // poda delta
                // sin esto se devolvía "stand" como si la captura no existiera: la jugada anterior parecía
                // ganar una pieza que en realidad se recaptura, y ese valor falso quedaba en la tabla
                if (x_cota) best = std::max(best, stand + gain + qs_delta);
                continue;
            }
        }
        if (x_evas && in_check && legal > 0 && best > -MATE_BOUND && !is_capture(m)) continue;
        if (x_qmax && !in_check && legal >= x_qmax && move_to(m) != ultima) continue;
        if (x_qcorr) th->ply_pt[ply] = pieza_destino(pos, m);
        if (!pos.do_legal(m)) continue;
        tt_adelantar(pos.key);
        legal++;
        int score = -qsearch(pos, -beta, -alpha, ply + 1);
        pos.undo_move();
        if (stop) return 0;
        if (score > best) {
            best = score;
            if (score > alpha) {
                alpha = score;
                best_move = m;
                if (score >= beta) break;
            }
        }
    }
    if (in_check && legal == 0) return -MATE + ply;
    int flag = best >= beta ? TT_LOWER : best > alpha0 ? TT_EXACT : TT_UPPER;
    tt_store(pos.key, best_move, best, cruda, 0, flag, ply, tt_pv);
    return best;
}

// ¿el que mueve no tiene ninguna jugada legal?
static bool sin_jugadas(Position& pos) {
    MoveList list;
    pos.legal_moves(list);
    return list.size == 0;
}

// ---------------------------------------------------------------- busqueda principal
static int search(Position& pos, int alpha, int beta, int depth, int ply, bool allow_null, bool corte) {
    bool pv_node = beta - alpha > 1;
    bool root = ply == 0;
    th->pv_len[ply] = ply;

    if (!root) {
        if (pos.halfmove >= 100 || pos.insufficient_material() || pos.is_repetition(ply)) return tablas(pos);
        // poda por distancia al mate
        alpha = std::max(alpha, -MATE + ply);
        beta = std::min(beta, MATE - ply - 1);
        if (alpha >= beta) return alpha;
    }
    if (ply >= MAX_PLY - 1) return Eval::evaluate(pos);

    bool in_check = pos.in_check();
    if (in_check && (!x_jaque || depth <= 0)) depth++;
    if (depth <= 0) return qsearch(pos, alpha, beta, ply);

    th->nodes++;
    check_time();
    if (stop) return 0;
    if (ply > th->seldepth) th->seldepth = ply;

    Move excl = th->excluded[ply];
    bool hit;
    TTEntry* e = tt_probe(pos.key, hit);
    if (excl != NO_MOVE) hit = false;   // búsqueda de comprobación singular: no usar la tabla
    Move tt_move = hit ? e->move : NO_MOVE;
    int tt_score = hit ? from_tt(e->score, ply) : 0;
    int tt_depth = hit ? e->depth : 0;
    int tt_flag = hit ? int(e->flag) : int(TT_NONE);
    bool tt_pv = pv_node || (hit && e->pv);
    if (x_hpeon) th->idx_peon[ply] = corr_idx(pos) & (HPEON_N - 1);
    th->cortes[ply + 2] = 0;
    if (hit && !pv_node && e->depth >= depth && (!x_tt_corte || depth > 5 || corte == (tt_score >= beta))) {
        int s = from_tt(e->score, ply);
        if (e->flag == TT_EXACT || (e->flag == TT_LOWER && s >= beta) || (e->flag == TT_UPPER && s <= alpha)) {
            if (x_premio && s >= beta && tt_move != NO_MOVE && !is_capture(tt_move) && !is_promo(tt_move) && pos.board[move_from(tt_move)] != NO_PIECE) {
                if (x_amen) th->amenaza[ply] = atacadas_por_rival(pos);
                int bonus = premio(depth) / 2;
                update_history(pos.side, tt_move, bonus, ply);
                update_cont(ply, pieza_destino(pos, tt_move), bonus);
            }
            return s;
        }
    }

    int eval, raw_eval = 0, cruda = 0;
    if (in_check) eval = th->static_eval[ply] = -INF;
    else if (excl != NO_MOVE) eval = th->static_eval[ply];   // misma posición que antes: ya está calculada
    else {
        cruda = raw_eval = hit ? e->eval : Eval::evaluate(pos);
        eval = th->static_eval[ply] = corregir(pos, raw_eval, ply);
        if (hit) {
            int s = from_tt(e->score, ply);
            if ((e->flag == TT_LOWER && s > eval) || (e->flag == TT_UPPER && s < eval) || e->flag == TT_EXACT)
                eval = s;
        }
    }
    // el rival redujo su jugada: si la posición no le mejoró, mirarla más; si nos quedó muy bien, menos
    if (x_retro && !root && !in_check && excl == NO_MOVE && th->static_eval[ply - 1] != -INF) {
        int suma = th->static_eval[ply] + th->static_eval[ply - 1], red = th->reduccion[ply - 1];
        if (red >= 3 && suma <= 0) depth++;
        else if (red >= 1 && depth >= 2 && suma > 170) depth--;
    }
    // la jugada anterior del rival fue buena si nuestra evaluación bajó (y al revés)
    if (x_hist_ev && !in_check && excl == NO_MOVE && ply >= 1 && th->tranquila[ply - 1] != NO_MOVE && th->static_eval[ply - 1] != -INF) {
        int dif = std::clamp(-(th->static_eval[ply] + th->static_eval[ply - 1]) * x_hist_ev, -1500, 1500);
        update_history(pos.side ^ 1, th->tranquila[ply - 1], dif, ply - 1);
    }
    bool improving = !in_check && ply >= 2 && th->static_eval[ply] > th->static_eval[ply - 2];
    if (x_mejora4 && !in_check && ply >= 2 && th->static_eval[ply - 2] == -INF)
        improving = ply >= 4 && th->static_eval[ply - 4] != -INF && th->static_eval[ply] > th->static_eval[ply - 4];
    bool empeora_rival = !in_check && ply >= 1 && th->static_eval[ply - 1] != -INF && th->static_eval[ply] > -th->static_eval[ply - 1];
    bool empeora = x_empeora && !in_check && ply >= 1 && th->static_eval[ply - 1] != -INF && th->static_eval[ply] > -th->static_eval[ply - 1];
    th->killers[ply + 1][0] = th->killers[ply + 1][1] = NO_MOVE;

    if (!pv_node && !in_check && excl == NO_MOVE) {
        // poda de futilidad inversa
        if (depth <= rfp_prof && eval - (rfp_margen - rfp_mejora * (improving + empeora)) * depth - std::abs(th->static_eval[ply] - cruda) * x_corr_rfp / 100 >= beta &&
            (!x_rfp_tt || tt_move == NO_MOVE || is_capture(tt_move)) && std::abs(beta) < MATE_BOUND)
            return x_rfp_medio ? (eval + beta) / 2 : eval;
        // jugada nula
        if (allow_null && depth >= 3 && (!x_nula_corte || corte) && eval >= beta &&
            th->static_eval[ply] >= beta - (x_nula_margen ? x_nula_margen * (depth - 6) : 0)) {
            int R = nula_base + depth / nula_div_prof + std::min((eval - beta) / nula_div_eval, 3);
            th->ply_pt[ply] = -1;
            th->reduccion[ply] = 0;
            th->tranquila[ply] = NO_MOVE;
            pos.do_null();
            tt_adelantar(pos.key);
            int s = -search(pos, -beta, -beta + 1, depth - 1 - R, ply + 1, false, !corte);
            pos.undo_null();
            if (stop) return 0;
            if (s >= beta) return s >= MATE_BOUND ? beta : s;
            if (x_nula_hist && s <= -MATE_BOUND) depth++;   // el rival amenaza mate
        }
        // razoring
        if (depth <= x_razor_prof && eval + razor_margen * depth < alpha) {
            int s = qsearch(pos, alpha, beta, ply);
            if (s < alpha) return s;
        }
        if (x_pc_chico && tt_flag == TT_LOWER && tt_depth >= depth - 4 && tt_score >= beta + x_pc_chico &&
            std::abs(beta) < MATE_BOUND && std::abs(tt_score) < MATE_BOUND)
            return beta + x_pc_chico;
        // ProbCut: una captura buena que con una búsqueda corta supera beta por bastante casi seguro corta
        int rbeta = beta + probcut_margen;
        if (depth >= probcut_prof && std::abs(beta) < MATE_BOUND &&
            !(hit && tt_depth >= depth - 3 && tt_score < rbeta)) {
            MoveList caps;
            pos.generate(caps, true);
            score_moves(pos, caps, tt_move, ply);
            for (int i = 0; i < caps.size; i++) {
                Move m = pick(caps, i);
                if (!is_capture(m) && !is_promo(m)) continue;
                if (see(pos, m) < rbeta - eval) continue;
                th->ply_pt[ply] = pieza_destino(pos, m);
                if (!pos.do_legal(m)) continue;
                tt_adelantar(pos.key);
                int s = -qsearch(pos, -rbeta, -rbeta + 1, ply + 1);
                if (s >= rbeta) s = -search(pos, -rbeta, -rbeta + 1, depth - 4, ply + 1, true, !corte);
                pos.undo_move();
                if (stop) return 0;
                if (s >= rbeta) {
                    tt_store(pos.key, m, s, raw_eval, depth - 3, TT_LOWER, ply);
                    return s;
                }
            }
        }
    }
    // reduccion iterativa interna: sin jugada de la tabla, buscar menos
    if (depth >= 4 && tt_move == NO_MOVE && excl == NO_MOVE) depth -= 1 + (x_pv_menos && pv_node && depth >= 6);
    else if (x_iir && corte && depth >= 7 && excl == NO_MOVE && tt_depth + 4 <= depth) depth--;

    MoveList list;
    pos.generate(list, false);
    if (x_amen) th->amenaza[ply] = atacadas_por_rival(pos);
    score_moves(pos, list, tt_move, ply);

    int best = -INF, alpha0 = alpha;
    Move best_move = NO_MOVE;
    int flag = TT_UPPER;
    int legal = 0;
    Move quiets[256];
    int quiets_pt[256];
    int nquiets = 0;
    Move capts[64];
    int ncapts = 0;

    for (int i = 0; i < list.size; i++) {
        Move m = elegir(pos, list, i, tt_move, ply);
        if (root && root_excluir && excluida(m)) continue;
        if (m == excl) continue;
        bool quiet = !is_capture(m) && !is_promo(m);
        // historial de la jugada tranquila: es su puntaje, salvo las que se ordenan por otro motivo (tabla, killers)
        int puntaje = !quiet ? 0 : std::abs(list.scores[i]) < PENDIENTE ? list.scores[i] : quiet_stat(pos, m, ply);

        if (!root && best > -MATE_BOUND && !in_check) {
            if (quiet && !pv_node && (x_see_q || x_hist || x_fut)) {
                int st = puntaje;
                int dr = std::max(0, depth - 1 - LMR[std::min(depth, 63)][std::min(legal + 1, 63)] + st / lmr_hist_div);
                if (x_fut && dr <= x_fut && th->static_eval[ply] + fut_base + x_fut_m * dr + st * x_fut_hist / 16384 <= alpha) {
                    if (x_cota) best = std::max(best, th->static_eval[ply] + fut_base + x_fut_m * dr);
                    continue;
                }
                if (x_hist && depth <= 5 && st < -x_hist * depth) continue;
                if (x_see_q && dr <= 8 && see(pos, m) < -x_see_q * dr) continue;
            }
            if (quiet) {
                if (!pv_node && depth <= 8 && nquiets > lmp_base + depth * depth / (2 - (improving || (x_lmp_empeora && empeora_rival)))) {
                    // de acá en más se saltean todas las tranquilas: se sacan de la lista para no seguir ordenándolas
                    int q = i + 1;
                    for (int j = i + 1; j < list.size; j++)
                        if (is_capture(list.moves[j]) || is_promo(list.moves[j])) {
                            list.moves[q] = list.moves[j];
                            list.scores[q++] = list.scores[j];
                        }
                    list.size = q;
                    continue;
                }
                if (!pv_node && depth <= fut_prof && eval + fut_base + fut_mult * depth <= alpha) continue;
            } else if (depth <= 4 && list.scores[i] < 0 && see(pos, m) < -see_capt * depth - (x_hist_c && is_capture(m) ? capt_ref(pos, m) / 64 : 0)) {
                continue;
            } else if (x_fut_c && !pv_node && depth <= 6 && is_capture(m) && !is_promo(m)) {
                int tope = th->static_eval[ply] + SEE_V(victima(pos, m)) + x_fut_c + x_fut_m * depth;
                if (tope <= alpha) { best = std::max(best, tope); continue; }
            }
        }

        // extensión singular: si la jugada de la tabla es mucho mejor que todas las demás (buscadas
        // a media profundidad sin ella), se la mira una jugada más a fondo
        int ext = 0;
        if (!root && m == tt_move && excl == NO_MOVE && depth >= sing_prof && tt_depth >= depth - 3 &&
            (tt_flag == TT_LOWER || tt_flag == TT_EXACT) && std::abs(tt_score) < MATE_BOUND && ply < 2 * th->depth_root) {
            int sbeta = tt_score - sing_mult * depth;
            th->excluded[ply] = m;
            int ss = search(pos, sbeta - 1, sbeta, (depth - 1) * x_sing_mitad / 100, ply, false, corte);
            th->excluded[ply] = NO_MOVE;
            if (stop) return 0;
            if (ss < sbeta) ext = (!pv_node && ss < sbeta - sing_doble) ? (x_triple && quiet && ss < sbeta - x_triple ? 3 : 2) : 1;
            else if (sbeta >= beta) return sbeta;   // varias jugadas superan beta: corte seguro
            else if (tt_score >= beta) ext = -x_sing_neg;
            else if (x_sing_corte && corte) ext = -x_sing_corte;
        }

        int pt = pieza_destino(pos, m);
        int stat = puntaje;
        th->ply_pt[ply] = pt;
        th->tranquila[ply] = quiet ? m : NO_MOVE;
        uint64_t nodos_antes = th->nodes;
        if (!pos.do_legal(m)) continue;
        tt_adelantar(pos.key);
        legal++;
        bool gives_check = pos.in_check();
        th->reduccion[ply] = 0;
        int new_depth = depth - 1 + ext;
        int score;

        if (root && new_depth <= 0 && !gives_check && sin_jugadas(pos)) {
            // la búsqueda de capturas no se da cuenta de un rey ahogado (le parece que se va ganando): en la
            // primera vuelta se mira aparte, porque con poco tiempo o en los niveles bajos es la única que hay
            score = 0;
            th->pv_len[ply + 1] = ply + 1;
        } else if (legal == 1) {
            score = -search(pos, -beta, -alpha, new_depth, ply + 1, true, !pv_node && !corte);
        } else {
            int r = 0;
            if (depth >= 3 - x_lmr2 && quiet) {
                r = LMR[std::min(depth, 63)][std::min(legal, 63)];
                if (!pv_node) r += x_lmr_div_pv;
                if (!improving) r++;
                if (m == th->killers[ply][0] || m == th->killers[ply][1]) r--;
                if (gives_check) r--;
                if (corte) r += x_corte;
                if (x_pvtt && tt_flag == TT_EXACT) r -= x_pvtt;
                if (x_ttpv && tt_pv) r -= x_ttpv;
                if (x_ttcapt && tt_move != NO_MOVE && is_capture(tt_move)) r += x_ttcapt;
                if (x_cortes && th->cortes[ply + 1] > x_cortes) r++;
                if (x_frac) r += (LMR_F[std::min(depth, 63)][std::min(legal, 63)] - LMR[std::min(depth, 63)][std::min(legal, 63)] * 1024
                                  - stat * 1024 / lmr_hist_div) >> 10;
                else r -= stat / lmr_hist_div;
                if (x_corr_lmr && !in_check && excl == NO_MOVE && std::abs(th->static_eval[ply] - cruda) >= x_corr_lmr) r--;
                r = std::clamp(r, 0, std::max(0, new_depth - 1 + x_lmr2));
            } else if (x_lmr_c && depth >= 3 && !quiet && legal > 2 && (x_lmr_c == 1 || list.scores[i] < 0)) {
                r = LMR[std::min(depth, 63)][std::min(legal, 63)] - 1;
                if (list.scores[i] < 0) r++;
                if (corte) r++;
                if (pv_node) r--;
                if (gives_check) r--;
                r = std::clamp(r, 0, std::max(0, new_depth - 1));
            }
            th->reduccion[ply] = r;
            score = -search(pos, -alpha - 1, -alpha, new_depth - r, ply + 1, true, r > 0 || !corte);
            th->reduccion[ply] = 0;
            if (score > alpha && r > 0) {
                int nd = new_depth;
                if (x_hondo && !root) nd += (score > best + x_hondo && r > 1) - (score < best + 8);
                score = -search(pos, -alpha - 1, -alpha, nd, ply + 1, true, !corte);
                if (x_lmr_hist && quiet && !stop && (score <= alpha || score >= beta))
                    update_cont(ply, pt, score <= alpha ? -premio(nd) / 2 : premio(nd) / 2);
            }
            if (score > alpha && score < beta) score = -search(pos, -beta, -alpha, new_depth, ply + 1, true, false);
        }
        pos.undo_move();
        if (root) th->nodos_raiz[move_from(m) * 64 + move_to(m)] += th->nodes - nodos_antes;
        if (stop) return 0;

        if (score > best) {
            best = score;
            if (score > alpha) {
                alpha = score;
                best_move = m;
                flag = TT_EXACT;
                th->pv_table[ply][ply] = m;
                for (int j = ply + 1; j < th->pv_len[ply + 1]; j++) th->pv_table[ply][j] = th->pv_table[ply + 1][j];
                th->pv_len[ply] = std::max(th->pv_len[ply + 1], ply + 1);
                if (score >= beta) {
                    flag = TT_LOWER;
                    th->cortes[ply]++;
                    int bonus_c = premio(depth + (x_bono_ev && !in_check && th->static_eval[ply] <= alpha0));
                    if (!quiet) update_capt(pos, m, bonus_c);
                    for (int q = 0; q < ncapts; q++) update_capt(pos, capts[q], -bonus_c);
                    if (quiet) {
                        if (th->killers[ply][0] != m) {
                            th->killers[ply][1] = th->killers[ply][0];
                            th->killers[ply][0] = m;
                        }
                        int bonus = bonus_c;
                        update_history(pos.side, m, bonus, ply);
                        update_cont(ply, pt, bonus);
                        for (int q = 0; q < nquiets; q++) {
                            update_history(pos.side, quiets[q], -bonus * x_castigo / 100, ply);
                            update_cont(ply, quiets_pt[q], -bonus * x_castigo / 100);
                        }
                        if (ply >= 1 && th->ply_pt[ply - 1] >= 0) th->countermove[th->ply_pt[ply - 1]] = m;
                    }
                    break;
                }
                if (x_alfa && depth > 3 && depth < x_alfa_max && std::abs(score) < MATE_BOUND) depth -= x_alfa;
            }
        }
        if (quiet && nquiets < 256) { quiets_pt[nquiets] = pt; quiets[nquiets++] = m; }
        else if (!quiet && is_capture(m) && ncapts < 64) capts[ncapts++] = m;
    }

    if (legal == 0) return excl != NO_MOVE ? alpha : in_check ? -MATE + ply : tablas(pos);
    if (x_mezcla && flag == TT_LOWER && !root && std::abs(best) < MATE_BOUND && std::abs(beta) < MATE_BOUND)
        best = (best * depth + beta) / (depth + 1);
    if (excl != NO_MOVE) return best;
    if (x_fallo && best_move == NO_MOVE && !root && th->tranquila[ply - 1] != NO_MOVE) {
        int bonus = premio(depth) * x_fallo / 2;
        update_history(pos.side ^ 1, th->tranquila[ply - 1], bonus, ply - 1);
        update_cont(ply - 1, th->ply_pt[ply - 1], bonus);
    }
    if (root && root_excluir) return best;  // con jugadas excluidas el resultado no vale para la tabla
    // aprender cuánto se equivocó la evaluación estática (solo si el resultado es confiable en esa dirección)
    if (!in_check && (best_move == NO_MOVE || (!is_capture(best_move) && !is_promo(best_move))) &&
        !(flag == TT_LOWER && best <= th->static_eval[ply]) && !(flag == TT_UPPER && best >= th->static_eval[ply]) &&
        std::abs(best) < MATE_BOUND)
        actualizar_corr(pos, depth, best - th->static_eval[ply], ply);
    tt_store(pos.key, best_move, best, in_check ? 0 : raw_eval, depth, flag, ply, tt_pv);
    return best;
}

// ---------------------------------------------------------------- raiz
static void print_info(int depth, int score) {
    int64_t t = elapsed();
    printf("info depth %d seldepth %d score ", depth, th->seldepth);
    if (score >= MATE_BOUND) printf("mate %d", (MATE - score + 1) / 2);
    else if (score <= -MATE_BOUND) printf("mate %d", -(MATE + score) / 2);
    else printf("cp %d", score);
    uint64_t n = 0;
    for (int k = 0; k < num_hilos && k < (int)hilos.size(); k++) n += hilos[k]->nodes;
    printf(" nodes %llu nps %llu time %lld pv", (unsigned long long)n,
           (unsigned long long)(t > 0 ? n * 1000 / t : n), (long long)t);
    for (int i = 0; i < th->pv_len[0]; i++) printf(" %s", move_to_uci(th->pv_table[0][i]).c_str());
    printf("\n");
    fflush(stdout);
}

// Profundización iterativa de un hilo. El hilo 0 decide la jugada y el tiempo; los demás (ayudantes)
// buscan lo mismo con otro orden de profundidades y llenan la tabla compartida con lo que encuentran.
static void iterar(Position& pos, const SearchLimits& lim, bool verbose, int id, const MoveList& legal, SearchResult& res) {
    int score = 0;
    std::memset(th->nodos_raiz, 0, sizeof(th->nodos_raiz));
    // manejo inteligente del tiempo (solo el hilo principal): cuánto cambió la mejor jugada en las últimas
    // vueltas, cuánto bajó la evaluación y qué parte de la búsqueda se llevó la mejor jugada
    Move mejor_antes = NO_MOVE;
    double cambios = 0, media = 0;
    // los ayudantes se saltean algunas profundidades, cada uno con otro patrón: así no buscan todos lo mismo
    // al mismo tiempo y la tabla compartida se llena con resultados de profundidades distintas
    static const int SALTO_TAM[20] = {1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 3, 3, 4, 4, 4, 4, 4, 4, 4, 4};
    static const int SALTO_FASE[20] = {0, 1, 0, 1, 2, 3, 0, 1, 2, 3, 4, 5, 0, 1, 2, 3, 4, 5, 6, 7};
    for (int depth = 1; depth <= std::min(lim.depth, MAX_PLY - 1); depth++) {
        if (id > 0 && x_salto) {
            int k = (id - 1) % 20;
            if (((depth + SALTO_FASE[k]) / SALTO_TAM[k]) % 2) continue;
        }
        th->seldepth = 0;
        int alpha = -INF, beta = INF, delta = asp_delta * (100 + x_vent_hilos * id) / 100;
        if (depth >= 5) {
            alpha = std::max(score - delta, -INF);
            beta = std::min(score + delta, INF);
        }
        int s;
        th->depth_root = depth;
        int menos = 0;     // cuántas veces seguidas superó la ventana
        while (true) {
            s = search(pos, alpha, beta, std::max(1, depth - menos), 0, false, false);
            if (stop) break;
            if (s <= alpha) {
                beta = (alpha + beta) / 2;
                alpha = std::max(s - delta, -INF);
                menos = 0;
            } else if (s >= beta) {
                if (x_asp_alto && menos < 3) menos++;
                beta = std::min(s + delta, INF);
            } else break;
            delta += std::max(1, delta * x_asp_paso / 100);
        }
        if (th->pv_len[0] > 0 && th->pv_table[0][0] != NO_MOVE) {
            res.best = th->pv_table[0][0];
            res.ponder = th->pv_len[0] > 1 ? th->pv_table[0][1] : NO_MOVE;
        }
        if (stop) break;
        score = s;
        res.score = s;
        res.depth = depth;
        res.pv.assign(th->pv_table[0], th->pv_table[0] + th->pv_len[0]);
        if (verbose && id == 0) print_info(depth, s);
        if (id == 0 && soft_ms > 0 && !pensando_rival) {
            if (depth > 1 && res.best != mejor_antes) cambios += 1;
            mejor_antes = res.best;
            double factor = 1.0;
            if (depth >= 6 && !lim.movetime) {
                // la mejor jugada viene cambiando: la posición es delicada, pensar más
                double inestable = 1.0 + tiempo_cambio / 100.0 * cambios;
                // la evaluación cae respecto de las vueltas anteriores: buscar la defensa con más tiempo
                double caida = std::clamp(1.0 + (media - s) / double(tiempo_caida), 0.75, 1.6);
                // la mejor jugada se llevó casi toda la búsqueda: es obvia, jugar antes
                uint64_t total = th->nodes ? th->nodes : 1;
                double frac = double(th->nodos_raiz[move_from(res.best) * 64 + move_to(res.best)]) / double(total);
                double facil = std::clamp(1.65 - 1.15 * frac, 0.6, 1.3);
                factor = std::clamp(inestable * caida * facil, 0.4, 2.5);
            }
            cambios *= 0.5;
            media = depth == 1 ? s : (media + s) / 2;
            // no empezar una vuelta nueva si ya pasó el 60% del tiempo pensado para esta jugada; y nunca
            // empezarla pasada la mitad del límite duro (una vuelta nueva suele costar más que todas las anteriores)
            int64_t t = elapsed();
            if (t >= soft_ms * factor * tiempo_vuelta / 100 || (!lim.movetime && t >= hard_ms / 2)) break;
        }
        if (legal.size == 1 && soft_ms > 0 && depth >= 4) break;
        if (std::abs(s) >= MATE_BOUND && !lim.infinite && depth > 2 * (MATE - std::abs(s)) + 4) break;
    }
}

SearchResult think(Position& pos, const SearchLimits& lim, bool verbose) {
    start_time = Clock::now();
    th = &hilo(0);
    tt_gen = (tt_gen + 1) & 31;
    pos.nn_sync();
    lado_raiz = pos.side;
    stop = false;
    node_limit = lim.nodes;
    soft_ms = hard_ms = 0;
    int64_t mytime = pos.side == WHITE ? lim.wtime : lim.btime;
    // margen por la demora en enviar la jugada (opción UCI "Move Overhead")
    if (mytime > 0) mytime = std::max<int64_t>(1, mytime - margen_ms);
    int64_t myinc = pos.side == WHITE ? lim.winc : lim.binc;
    if (lim.movetime > 0) {
        soft_ms = hard_ms = std::max<int64_t>(1, lim.movetime - 20);
    } else if (mytime > 0 && !lim.infinite) {
        int mtg = lim.movestogo > 0 ? std::min(lim.movestogo, 40) : tiempo_jugadas;
        int64_t base = mytime / mtg + myinc * 3 / 4;
        int64_t cap = std::max<int64_t>(1, mytime - 50);
        soft_ms = std::min(base, cap);
        hard_ms = std::min(std::max<int64_t>(soft_ms, base * tiempo_duro), std::max<int64_t>(1, mytime / 3));
        hard_ms = std::max(hard_ms, soft_ms);
    }
    for (int k = 0; k < num_hilos; k++) {
        Hilo& hh = hilo(k);
        hh.nodes = 0;
        for (auto& row : hh.history_tbl)
            for (auto& r2 : row)
                for (auto& r3 : r2) for (auto& h : r3) h = h * x_memoria / 100;
    }

    SearchResult res;
    MoveList legal;
    pos.legal_moves(legal);
    if (legal.size == 0) return res;
    root_excluir = lim.excluir.empty() ? nullptr : &lim.excluir;
    res.best = NO_MOVE;
    for (int i = 0; i < legal.size && res.best == NO_MOVE; i++)
        if (!root_excluir || !excluida(legal.moves[i])) res.best = legal.moves[i];
    if (res.best == NO_MOVE) { root_excluir = nullptr; return res; }

#ifndef __wasm__
    std::vector<std::thread> ayudantes;
    std::vector<SearchResult> res_ayud(num_hilos);
    std::vector<Position> copias(num_hilos, pos);   // cada ayudante busca sobre su propia copia
    for (int k = 1; k < num_hilos; k++) {
        Hilo* hh = &hilo(k);
        ayudantes.emplace_back([&, hh, k]() {
            th = hh;
            iterar(copias[k], lim, false, k, legal, res_ayud[k]);
        });
    }
#endif
    iterar(pos, lim, verbose, 0, legal, res);
    // UCI: pensando en el tiempo del rival no se puede contestar antes del "ponderhit" o "stop"
#ifndef __wasm__
    while (pensando_rival && !stop) std::this_thread::sleep_for(std::chrono::milliseconds(1));
#endif
    stop = true;   // el hilo principal terminó: los ayudantes también paran
#ifndef __wasm__
    for (auto& t : ayudantes) t.join();
    if (x_voto && num_hilos > 1 && !root_excluir) {
        // cada hilo vota su jugada con más peso cuanto más hondo llegó y mejor la ve; gana la más votada
        res_ayud[0] = res;
        int peor = INF;
        for (auto& a : res_ayud) if (a.depth > 0) peor = std::min(peor, a.score);
        auto votos = [&](Move m) {
            int64_t v = 0;
            for (auto& a : res_ayud) if (a.depth > 0 && a.best == m) v += int64_t(a.score - peor + 15) * a.depth;
            return v;
        };
        int g = 0;
        if (std::abs(res.score) < MATE_BOUND)
            for (int k = 1; k < num_hilos; k++)
                if (res_ayud[k].depth > 0 && std::abs(res_ayud[k].score) < MATE_BOUND && res_ayud[k].best != NO_MOVE && votos(res_ayud[k].best) > votos(res_ayud[g].best)) g = k;
        if (g) { SearchResult x = res_ayud[g]; x.nodes = res.nodes; res = x; if (verbose) { th = &hilo(0); } }
    }
#endif
    res.nodes = 0;
    for (int k = 0; k < num_hilos; k++) res.nodes += hilo(k).nodes;
    root_excluir = nullptr;
    return res;
}

}  // namespace Search
