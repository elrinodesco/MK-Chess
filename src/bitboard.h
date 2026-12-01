// MK Chess - bitboards y tablas de ataque (magic bitboards)
#pragma once
#include "types.h"

inline int popcount(U64 b) { return __builtin_popcountll(b); }
inline int lsb(U64 b) { return __builtin_ctzll(b); }
inline int pop_lsb(U64& b) { int s = lsb(b); b &= b - 1; return s; }
inline U64 bit(int sq) { return 1ULL << sq; }

constexpr U64 FILE_A = 0x0101010101010101ULL;
constexpr U64 RANK_1 = 0xFFULL;

extern U64 PawnAttacks[2][64];
extern U64 KnightAttacks[64];
extern U64 KingAttacks[64];
extern U64 FileMask[8];
extern U64 AdjacentFiles[8];
extern U64 PassedMask[2][64];   // casillas delante (misma columna y adyacentes)
extern U64 ForwardFile[2][64];

struct Magic {
    U64 mask;
    U64 magic;
    U64* attacks;
    int shift;
    unsigned index(U64 occ) const { return unsigned(((occ & mask) * magic) >> shift); }
};
extern Magic RookMagics[64];
extern Magic BishopMagics[64];

inline U64 rook_attacks(int sq, U64 occ) { return RookMagics[sq].attacks[RookMagics[sq].index(occ)]; }
inline U64 bishop_attacks(int sq, U64 occ) { return BishopMagics[sq].attacks[BishopMagics[sq].index(occ)]; }
inline U64 queen_attacks(int sq, U64 occ) { return rook_attacks(sq, occ) | bishop_attacks(sq, occ); }

void init_bitboards();
