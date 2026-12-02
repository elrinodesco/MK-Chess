// MK Chess - evaluacion
#include "eval.h"
#include <algorithm>
#include <cstdlib>
#ifndef __wasi__
#include <fstream>
#endif
#include <sstream>

namespace Eval {

int W[NUM_PARAMS][2];

static void set(int idx, int mg, int eg) { W[idx][0] = mg; W[idx][1] = eg; }

void init_defaults() {
    for (auto& w : W) w[0] = w[1] = 0;
    // Material inicial (valores clasicos de manual)
    set(P_MATERIAL + PAWN, 100, 110);
    set(P_MATERIAL + KNIGHT, 320, 300);
    set(P_MATERIAL + BISHOP, 330, 320);
    set(P_MATERIAL + ROOK, 480, 530);
    set(P_MATERIAL + QUEEN, 950, 980);

    // Tablas de casillas generadas con reglas simples (centralizacion, avance)
    for (int sq = 0; sq < 64; sq++) {
        int f = file_of(sq), r = rank_of(sq);
        int cd = (std::abs(2 * f - 7) + std::abs(2 * r - 7)) / 2;  // 1 (centro) .. 7 (esquina)
        int p;
        p = P_PST + PAWN * 64 + sq;
        if (r >= 1 && r <= 6) {
            int center = (f == 3 || f == 4) ? 1 : (f == 2 || f == 5) ? 0 : -1;
            set(p, (r - 1) * 3 + center * (r >= 3 && r <= 4 ? 12 : 4), (r - 1) * 10);
        }
        set(P_PST + KNIGHT * 64 + sq, 20 - cd * 8, 15 - cd * 6);
        set(P_PST + BISHOP * 64 + sq, 8 - cd * 3, 8 - cd * 3);
        set(P_PST + ROOK * 64 + sq, r == 6 ? 15 : 0, 0);
        set(P_PST + QUEEN * 64 + sq, 6 - cd * 2, 10 - cd * 3);
        int kmg = r == 0 ? 20 : r == 1 ? 0 : -20 * r;
        if (r == 0 && (f == 1 || f == 2 || f == 6)) kmg += 15;
        set(P_PST + KING * 64 + sq, kmg, 30 - cd * 8);
    }
    // Movilidad (casillas disponibles, centrada en un valor tipico)
    for (int i = 0; i < 9; i++) set(P_MOB_N + i, (i - 4) * 4, (i - 4) * 4);
    for (int i = 0; i < 14; i++) set(P_MOB_B + i, (i - 6) * 5, (i - 6) * 5);
    for (int i = 0; i < 15; i++) set(P_MOB_R + i, (i - 7) * 2, (i - 7) * 4);
    for (int i = 0; i < 28; i++) set(P_MOB_Q + i, (i - 13) * 1, (i - 13) * 2);
    const int passed_mg[8] = {0, 5, 10, 15, 30, 50, 80, 0};
    const int passed_eg[8] = {0, 10, 20, 35, 60, 100, 150, 0};
    for (int i = 0; i < 8; i++) set(P_PASSED + i, passed_mg[i], passed_eg[i]);
    set(P_DOUBLED, -10, -20);
    set(P_ISOLATED, -10, -12);
    set(P_BISHOP_PAIR, 30, 50);
    set(P_ROOK_OPEN, 25, 10);
    set(P_ROOK_SEMI, 12, 6);
    set(P_KING_SHIELD, 12, 0);
    set(P_KING_ATTACK + 0, 8, 0);
    set(P_KING_ATTACK + 1, 8, 0);
    set(P_KING_ATTACK + 2, 12, 0);
    set(P_KING_ATTACK + 3, 15, 0);
    set(P_TEMPO, 15, 5);
}

static bool load_stream(std::istream& in) {
    int tmp[NUM_PARAMS][2];
    for (int i = 0; i < NUM_PARAMS; i++)
        if (!(in >> tmp[i][0] >> tmp[i][1])) return false;
    for (int i = 0; i < NUM_PARAMS; i++) W[i][0] = tmp[i][0], W[i][1] = tmp[i][1];
    return true;
}

bool load_from_string(const std::string& text) {
    std::istringstream in(text);
    return load_stream(in);
}

#ifdef __wasi__
bool load(const std::string&) { return false; }
bool save(const std::string&) { return false; }
#else
bool load(const std::string& path) {
    std::ifstream in(path);
    if (!in) return false;
    return load_stream(in);
}

bool save(const std::string& path) {
    std::ofstream out(path);
    if (!out) return false;
    for (int i = 0; i < NUM_PARAMS; i++) out << W[i][0] << ' ' << W[i][1] << '\n';
    return true;
}
#endif

struct ScoreAcc {
    int mg = 0, eg = 0;
    void add(int idx, int n) { mg += W[idx][0] * n; eg += W[idx][1] * n; }
};
struct TraceAcc {
    int c[NUM_PARAMS] = {0};
    void add(int idx, int n) { c[idx] += n; }
};

template <typename Acc>
static void eval_side(const Position& pos, int us, Acc& acc) {
    const int s = us == WHITE ? 1 : -1;
    const int them = us ^ 1;
    U64 o = pos.all();
    U64 ourPawns = pos.bb(us, PAWN), theirPawns = pos.bb(them, PAWN);

    U64 theirPawnAtt = 0;
    for (U64 b = theirPawns; b;) theirPawnAtt |= PawnAttacks[them][pop_lsb(b)];
    U64 mobArea = ~pos.occ[us] & ~theirPawnAtt;
    int eksq = pos.king_sq(them);
    U64 kingZone = KingAttacks[eksq] | bit(eksq);

    for (int pt = PAWN; pt <= KING; pt++) {
        U64 b = pos.bb(us, pt);
        while (b) {
            int sq = pop_lsb(b);
            int rsq = us == WHITE ? sq : sq ^ 56;
            if (pt != KING) acc.add(P_MATERIAL + pt, s);
            acc.add(P_PST + pt * 64 + rsq, s);
            U64 att = 0;
            switch (pt) {
                case PAWN: {
                    int f = file_of(sq);
                    if (!(AdjacentFiles[f] & ourPawns)) acc.add(P_ISOLATED, s);
                    if (!(PassedMask[us][sq] & theirPawns) && !(ForwardFile[us][sq] & ourPawns))
                        acc.add(P_PASSED + relative_rank(us, sq), s);
                    break;
                }
                case KNIGHT:
                    att = KnightAttacks[sq];
                    acc.add(P_MOB_N + popcount(att & mobArea), s);
                    break;
                case BISHOP:
                    att = bishop_attacks(sq, o);
                    acc.add(P_MOB_B + popcount(att & mobArea), s);
                    break;
                case ROOK: {
                    att = rook_attacks(sq, o);
                    acc.add(P_MOB_R + popcount(att & mobArea), s);
                    U64 fm = FileMask[file_of(sq)];
                    if (!(fm & (ourPawns | theirPawns))) acc.add(P_ROOK_OPEN, s);
                    else if (!(fm & ourPawns)) acc.add(P_ROOK_SEMI, s);
                    break;
                }
                case QUEEN:
                    att = queen_attacks(sq, o);
                    acc.add(P_MOB_Q + popcount(att & mobArea), s);
                    break;
                default: break;
            }
            if (pt >= KNIGHT && pt <= QUEEN) {
                int n = popcount(att & kingZone);
                if (n) acc.add(P_KING_ATTACK + pt - KNIGHT, s * n);
            }
        }
    }
    for (int f = 0; f < 8; f++) {
        int n = popcount(ourPawns & FileMask[f]);
        if (n > 1) acc.add(P_DOUBLED, s * (n - 1));
    }
    if (popcount(pos.bb(us, BISHOP)) >= 2) acc.add(P_BISHOP_PAIR, s);

    int ksq = pos.king_sq(us);
    int krr = relative_rank(us, ksq);
    if (krr <= 1) {
        U64 shield = PassedMask[us][ksq] & ourPawns;
        int n = 0;
        while (shield) {
            int p = pop_lsb(shield);
            if (relative_rank(us, p) <= krr + 2) n++;
        }
        if (n) acc.add(P_KING_SHIELD, s * std::min(n, 3));
    }
}

static int game_phase(const Position& pos) {
    int ph = popcount(pos.pieces[1] | pos.pieces[7] | pos.pieces[2] | pos.pieces[8]) +
             2 * popcount(pos.pieces[3] | pos.pieces[9]) + 4 * popcount(pos.pieces[4] | pos.pieces[10]);
    return std::min(ph, 24);
}

int evaluate(const Position& pos) {
    if (NNUE::enabled) {
        int piezas = popcount(pos.all());
        if (pos.acc_ready) return NNUE::evaluate(pos.acc(), pos.side, piezas);
        NNUE::Acc a;
        NNUE::refresh(pos.board, a);
        return NNUE::evaluate(a, pos.side, piezas);
    }
    ScoreAcc acc;
    eval_side(pos, WHITE, acc);
    eval_side(pos, BLACK, acc);
    acc.add(P_TEMPO, pos.side == WHITE ? 1 : -1);
    int ph = game_phase(pos);
    int score = (acc.mg * ph + acc.eg * (24 - ph)) / 24;
    // finales sin peones con poca ventaja tienden a tablas
    int strong = score > 0 ? WHITE : BLACK;
    if (!pos.bb(strong, PAWN)) {
        int diff = 0;
        const int v[5] = {0, 3, 3, 5, 9};
        for (int pt = KNIGHT; pt <= QUEEN; pt++)
            diff += v[pt] * (popcount(pos.bb(strong, pt)) - popcount(pos.bb(strong ^ 1, pt)));
        if (diff <= 3) score /= 8;
    }
    return pos.side == WHITE ? score : -score;
}

void trace(const Position& pos, Trace& t) {
    TraceAcc acc;
    eval_side(pos, WHITE, acc);
    eval_side(pos, BLACK, acc);
    acc.add(P_TEMPO, pos.side == WHITE ? 1 : -1);
    t.coefs.clear();
    for (int i = 0; i < NUM_PARAMS; i++)
        if (acc.c[i]) t.coefs.push_back({i, acc.c[i]});
    t.phase = game_phase(pos);
}

}  // namespace Eval
