// MK Chess - representacion de la posicion
#pragma once
#include <string>
#include <vector>
#include "bitboard.h"
#include "nnue.h"

enum CastleRight { WK_CASTLE = 1, WQ_CASTLE = 2, BK_CASTLE = 4, BQ_CASTLE = 8 };

struct StateInfo {
    U64 key;
    int castling;
    int ep;
    int halfmove;
    int captured;
    Move move;
};

struct MoveList {
    Move moves[256];
    int scores[256];
    int size = 0;
    void add(Move m) { moves[size++] = m; }
};

namespace Zobrist {
extern U64 psq[12][64];
extern U64 side;
extern U64 castling[16];
extern U64 ep[8];
void init();
}

class Position {
public:
    int board[64];
    U64 pieces[12];
    U64 occ[2];
    int side;
    int castling;
    int ep;
    int halfmove;
    int fullmove;
    U64 key;
    std::vector<StateInfo> history;

    // acumuladores de la red neuronal: uno por jugada hecha (se copian y se actualizan de a poco)
    mutable std::vector<NNUE::Acc> accs;
    int acc_i = 0;
    bool acc_ready = false;
    bool acc_track = false;
    void nn_sync() {  // recalcula el acumulador actual desde cero
        if (!NNUE::enabled) { acc_ready = false; return; }
        if ((int)accs.size() <= acc_i) accs.resize(acc_i + 64);
        NNUE::refresh(board, accs[acc_i]);
        acc_ready = true;
    }
    // acumulador de la posición actual: se calcula recién ahora (muchas posiciones nunca se evalúan)
    const NNUE::Acc& acc() const {
        for (int p = 0; p < 2; p++)
            if (!accs[acc_i].ok[p]) calcular_acc(p);
        return accs[acc_i];
    }
    void calcular_acc(int p) const;
    void cambio(int pieza, int sq, int signo) {
        NNUE::Acc& a = accs[acc_i];
        a.c[a.n++] = NNUE::Cambio{int8_t(pieza), int8_t(sq), int8_t(signo)};
    }

    Position() { set_fen(START_FEN); }
    static const char* START_FEN;

    bool set_fen(const std::string& fen);
    std::string fen() const;
    void print() const;

    U64 all() const { return occ[0] | occ[1]; }
    U64 bb(int c, int pt) const { return pieces[make_piece(c, pt)]; }
    int king_sq(int c) const { return lsb(pieces[make_piece(c, KING)]); }

    U64 attackers_to(int sq, U64 occupancy) const;
    bool attacked(int sq, int by) const;
    bool in_check() const { return attacked(king_sq(side), side ^ 1); }

    void do_move(Move m);
    void undo_move();
    void do_null();
    void undo_null();
    bool do_legal(Move m) {  // hace la jugada; si es ilegal la deshace y devuelve false
        do_move(m);
        if (attacked(king_sq(side ^ 1), side)) { undo_move(); return false; }
        return true;
    }

    void generate(MoveList& list, bool captures_only) const;
    void legal_moves(MoveList& list);
    Move parse_uci(const std::string& s);
    std::string san(Move m);  // notacion algebraica (ej. Nxe5+)
    bool is_repetition(int ply) const;
    bool insufficient_material() const;
    bool non_pawn_material(int c) const {
        return bb(c, KNIGHT) | bb(c, BISHOP) | bb(c, ROOK) | bb(c, QUEEN);
    }
    U64 compute_key() const;

private:
    void put_piece(int p, int sq);
    void remove_piece(int sq);
    void move_piece(int from, int to);
};

U64 perft(Position& pos, int depth);
