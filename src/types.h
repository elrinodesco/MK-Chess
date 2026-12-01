// MK Chess - tipos basicos
#pragma once
#include <cstdint>
#include <string>

using U64 = uint64_t;
using Move = uint16_t;

enum Color { WHITE = 0, BLACK = 1 };
enum PieceType { PAWN = 0, KNIGHT, BISHOP, ROOK, QUEEN, KING, NO_PT };

constexpr int NO_PIECE = 12;
constexpr int NO_SQ = 64;
constexpr Move NO_MOVE = 0;

inline int make_piece(int c, int pt) { return c * 6 + pt; }
inline int ptype(int p) { return p % 6; }
inline int pcolor(int p) { return p / 6; }

// Casillas: 0 = a1 ... 63 = h8
inline int file_of(int sq) { return sq & 7; }
inline int rank_of(int sq) { return sq >> 3; }
inline int relative_rank(int c, int sq) { return c == WHITE ? rank_of(sq) : 7 - rank_of(sq); }

// Codificacion de jugadas en 16 bits: origen(6) destino(6) flags(4)
enum MoveFlag {
    QUIET = 0, DOUBLE_PUSH = 1, KING_CASTLE = 2, QUEEN_CASTLE = 3,
    CAPTURE = 4, EP_CAPTURE = 5,
    PR_N = 8, PR_B = 9, PR_R = 10, PR_Q = 11,
    PC_N = 12, PC_B = 13, PC_R = 14, PC_Q = 15
};

inline Move make_move(int from, int to, int flag) { return Move(from | (to << 6) | (flag << 12)); }
inline int move_from(Move m) { return m & 63; }
inline int move_to(Move m) { return (m >> 6) & 63; }
inline int move_flag(Move m) { return m >> 12; }
inline bool is_capture(Move m) { return (m >> 12) & 4; }
inline bool is_promo(Move m) { return (m >> 12) & 8; }
inline int promo_type(Move m) { return ((m >> 12) & 3) + KNIGHT; }

inline std::string sq_name(int sq) {
    return std::string{char('a' + file_of(sq)), char('1' + rank_of(sq))};
}

inline std::string move_to_uci(Move m) {
    if (m == NO_MOVE) return "0000";
    std::string s = sq_name(move_from(m)) + sq_name(move_to(m));
    if (is_promo(m)) s += "nbrq"[promo_type(m) - KNIGHT];
    return s;
}

constexpr int MAX_PLY = 128;
constexpr int INF = 32001;
constexpr int MATE = 32000;
constexpr int MATE_BOUND = MATE - MAX_PLY;
