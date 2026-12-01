// MK Chess - busqueda
#pragma once
#include <atomic>
#include <cstdint>
#include <functional>
#include "position.h"

struct SearchLimits {
    int depth = MAX_PLY - 1;
    int64_t movetime = 0;
    int64_t wtime = 0, btime = 0, winc = 0, binc = 0;
    int movestogo = 0;
    uint64_t nodes = 0;
    bool infinite = false;
};

struct SearchResult {
    Move best = NO_MOVE;
    Move ponder = NO_MOVE;
    int score = 0;
    int depth = 0;
    uint64_t nodes = 0;
};

namespace Search {
extern std::atomic<bool> stop;
void init();
void set_hash(int mb);
void clear();
// verbose: imprime lineas "info" estilo UCI
SearchResult think(Position& pos, const SearchLimits& limits, bool verbose);
}  // namespace Search
