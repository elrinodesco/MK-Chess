// MK Chess - busqueda
#pragma once
#include <atomic>
#include <cstdint>
#include <functional>
#include <vector>
#include "position.h"

struct SearchLimits {
    int depth = MAX_PLY - 1;
    int64_t movetime = 0;
    int64_t wtime = 0, btime = 0, winc = 0, binc = 0;
    int movestogo = 0;
    uint64_t nodes = 0;
    bool infinite = false;
    bool ponder = false;   // "go ponder": piensa en el tiempo del rival hasta "ponderhit" o "stop"
    // jugadas que no se miran en la raíz (para mostrar varias líneas en el análisis)
    std::vector<Move> excluir;
};

struct SearchResult {
    Move best = NO_MOVE;
    Move ponder = NO_MOVE;
    int score = 0;
    int depth = 0;
    uint64_t nodes = 0;
    std::vector<Move> pv;  // línea principal de la última iteración completa
};

namespace Search {
extern std::atomic<bool> stop;
extern std::atomic<bool> pensando_rival;   // true mientras se busca con "go ponder" (hasta el ponderhit)
void init();
void init_lmr_publico();   // recalcula la tabla de reducciones (después de cambiar un ajuste)
void set_hash(int mb);
void set_threads(int n);
void set_desprecio(int cp);  // cuánto menos que 0 valen las tablas para el que piensa
void set_margen(int ms);   // milisegundos que se descuentan del reloj por la demora en enviar la jugada   // hilos que buscan a la vez (Lazy SMP); 1 = como antes
void clear();
// valores de las piezas para ordenar y filtrar capturas, medidos por la red cargada (ver search.cpp)
void valores_desde_red();
// verbose: imprime lineas "info" estilo UCI
SearchResult think(Position& pos, const SearchLimits& limits, bool verbose);
}  // namespace Search
