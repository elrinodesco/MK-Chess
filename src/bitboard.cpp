// MK Chess - inicializacion de tablas de ataque
#include "bitboard.h"
#include <cstdlib>

U64 PawnAttacks[2][64];
U64 KnightAttacks[64];
U64 KingAttacks[64];
U64 FileMask[8];
U64 AdjacentFiles[8];
U64 PassedMask[2][64];
U64 ForwardFile[2][64];
Magic RookMagics[64];
Magic BishopMagics[64];

static U64 RookTable[0x19000];
static U64 BishopTable[0x1480];

static U64 sliding_attacks(int sq, U64 occ, const int dirs[4][2]) {
    U64 att = 0;
    for (int d = 0; d < 4; d++) {
        int f = file_of(sq), r = rank_of(sq);
        while (true) {
            f += dirs[d][0];
            r += dirs[d][1];
            if (f < 0 || f > 7 || r < 0 || r > 7) break;
            int s = r * 8 + f;
            att |= bit(s);
            if (occ & bit(s)) break;
        }
    }
    return att;
}

static const int RookDirs[4][2] = {{1, 0}, {-1, 0}, {0, 1}, {0, -1}};
static const int BishopDirs[4][2] = {{1, 1}, {1, -1}, {-1, 1}, {-1, -1}};

static U64 rng_state = 0x9E3779B97F4A7C15ULL;
static U64 rng() {
    rng_state ^= rng_state >> 12;
    rng_state ^= rng_state << 25;
    rng_state ^= rng_state >> 27;
    return rng_state * 2685821657736338717ULL;
}
static U64 sparse_rand() { return rng() & rng() & rng(); }

static void init_magics(Magic* magics, U64* table, const int dirs[4][2]) {
    static U64 occs[4096], refs[4096];
    static int epoch[4096];
    int cur_epoch = 0;
    U64* ptr = table;
    for (int sq = 0; sq < 64; sq++) {
        // mascara sin bordes
        U64 edges = ((RANK_1 | (RANK_1 << 56)) & ~(RANK_1 << (8 * rank_of(sq)))) |
                    ((FILE_A | (FILE_A << 7)) & ~(FILE_A << file_of(sq)));
        Magic& m = magics[sq];
        m.mask = sliding_attacks(sq, 0, dirs) & ~edges;
        int bits = popcount(m.mask);
        m.shift = 64 - bits;
        m.attacks = ptr;
        int size = 0;
        U64 b = 0;
        do {
            occs[size] = b;
            refs[size] = sliding_attacks(sq, b, dirs);
            size++;
            b = (b - m.mask) & m.mask;
        } while (b);
        for (int i = 0; i < 4096; i++) epoch[i] = 0;
        while (true) {
            m.magic = sparse_rand();
            if (popcount((m.mask * m.magic) >> 56) < 6) continue;
            cur_epoch++;
            bool ok = true;
            for (int i = 0; i < size && ok; i++) {
                unsigned idx = m.index(occs[i]);
                if (epoch[idx] < cur_epoch) {
                    epoch[idx] = cur_epoch;
                    m.attacks[idx] = refs[i];
                } else if (m.attacks[idx] != refs[i]) {
                    ok = false;
                }
            }
            if (ok) break;
        }
        ptr += size;
    }
}

void init_bitboards() {
    for (int f = 0; f < 8; f++) {
        FileMask[f] = FILE_A << f;
        AdjacentFiles[f] = (f > 0 ? FILE_A << (f - 1) : 0) | (f < 7 ? FILE_A << (f + 1) : 0);
    }
    for (int sq = 0; sq < 64; sq++) {
        int f = file_of(sq), r = rank_of(sq);
        auto add = [&](U64& bb, int df, int dr) {
            int nf = f + df, nr = r + dr;
            if (nf >= 0 && nf < 8 && nr >= 0 && nr < 8) bb |= bit(nr * 8 + nf);
        };
        PawnAttacks[WHITE][sq] = PawnAttacks[BLACK][sq] = KnightAttacks[sq] = KingAttacks[sq] = 0;
        add(PawnAttacks[WHITE][sq], -1, 1);
        add(PawnAttacks[WHITE][sq], 1, 1);
        add(PawnAttacks[BLACK][sq], -1, -1);
        add(PawnAttacks[BLACK][sq], 1, -1);
        const int kn[8][2] = {{1, 2}, {2, 1}, {2, -1}, {1, -2}, {-1, -2}, {-2, -1}, {-2, 1}, {-1, 2}};
        for (auto& d : kn) add(KnightAttacks[sq], d[0], d[1]);
        for (int df = -1; df <= 1; df++)
            for (int dr = -1; dr <= 1; dr++)
                if (df || dr) add(KingAttacks[sq], df, dr);

        U64 fw = 0, bw = 0;
        for (int rr = r + 1; rr < 8; rr++) fw |= bit(rr * 8 + f);
        for (int rr = r - 1; rr >= 0; rr--) bw |= bit(rr * 8 + f);
        ForwardFile[WHITE][sq] = fw;
        ForwardFile[BLACK][sq] = bw;
        U64 fwAdj = 0, bwAdj = 0;
        for (int rr = r + 1; rr < 8; rr++) fwAdj |= (RANK_1 << (8 * rr));
        for (int rr = r - 1; rr >= 0; rr--) bwAdj |= (RANK_1 << (8 * rr));
        U64 cols = FileMask[f] | AdjacentFiles[f];
        PassedMask[WHITE][sq] = fwAdj & cols;
        PassedMask[BLACK][sq] = bwAdj & cols;
    }
    init_magics(RookMagics, RookTable, RookDirs);
    init_magics(BishopMagics, BishopTable, BishopDirs);
}
