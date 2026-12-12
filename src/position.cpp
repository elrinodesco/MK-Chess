// MK Chess - posicion, FEN, hacer/deshacer jugadas y generador de movimientos
#include "position.h"
#include <algorithm>
#include <cctype>
#include <cstdio>
#include <sstream>

const char* Position::START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

namespace Zobrist {
U64 psq[12][64];
U64 side;
U64 castling[16];
U64 ep[8];
void init() {
    U64 s = 0x1234567890ABCDEFULL;
    auto next = [&]() {
        s += 0x9E3779B97F4A7C15ULL;
        U64 z = s;
        z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ULL;
        z = (z ^ (z >> 27)) * 0x94D049BB133111EBULL;
        return z ^ (z >> 31);
    };
    for (auto& p : psq)
        for (auto& x : p) x = next();
    side = next();
    for (auto& c : castling) c = next();
    for (auto& e : ep) e = next();
}
}  // namespace Zobrist

// Mascara de derechos de enroque que se conservan al tocar cada casilla
static int CastleMask[64];
static struct CastleMaskInit {
    CastleMaskInit() {
        for (int i = 0; i < 64; i++) CastleMask[i] = 15;
        CastleMask[0] = 15 & ~WQ_CASTLE;
        CastleMask[7] = 15 & ~WK_CASTLE;
        CastleMask[4] = 15 & ~(WK_CASTLE | WQ_CASTLE);
        CastleMask[56] = 15 & ~BQ_CASTLE;
        CastleMask[63] = 15 & ~BK_CASTLE;
        CastleMask[60] = 15 & ~(BK_CASTLE | BQ_CASTLE);
    }
} castle_mask_init;

void Position::put_piece(int p, int sq) {
    board[sq] = p;
    if (acc_track) cambio(p, sq, +1);
    pieces[p] |= bit(sq);
    occ[pcolor(p)] |= bit(sq);
    key ^= Zobrist::psq[p][sq];
}

void Position::remove_piece(int sq) {
    int p = board[sq];
    if (acc_track) cambio(p, sq, -1);
    board[sq] = NO_PIECE;
    pieces[p] &= ~bit(sq);
    occ[pcolor(p)] &= ~bit(sq);
    key ^= Zobrist::psq[p][sq];
}

void Position::move_piece(int from, int to) {
    int p = board[from];
    U64 ft = bit(from) | bit(to);
    if (acc_track) { cambio(p, from, -1); cambio(p, to, +1); }
    board[to] = p;
    board[from] = NO_PIECE;
    pieces[p] ^= ft;
    occ[pcolor(p)] ^= ft;
    key ^= Zobrist::psq[p][from] ^ Zobrist::psq[p][to];
}

U64 Position::compute_key() const {
    U64 k = 0;
    for (int sq = 0; sq < 64; sq++)
        if (board[sq] != NO_PIECE) k ^= Zobrist::psq[board[sq]][sq];
    if (side == BLACK) k ^= Zobrist::side;
    k ^= Zobrist::castling[castling];
    if (ep != NO_SQ) k ^= Zobrist::ep[file_of(ep)];
    return k;
}

bool Position::set_fen(const std::string& fen) {
    for (int i = 0; i < 64; i++) board[i] = NO_PIECE;
    for (auto& p : pieces) p = 0;
    occ[0] = occ[1] = 0;
    key = 0;
    history.clear();
    acc_track = false;
    acc_i = 0;
    std::istringstream ss(fen);
    std::string placement, stm, cast, eps;
    int hm = 0, fm = 1;
    if (!(ss >> placement >> stm)) return false;
    if (!(ss >> cast)) cast = "-";
    if (!(ss >> eps)) eps = "-";
    if (!(ss >> hm)) hm = 0;
    if (!(ss >> fm)) fm = 1;
    int r = 7, f = 0;
    const std::string pc = "PNBRQKpnbrqk";
    for (char ch : placement) {
        if (ch == '/') { r--; f = 0; continue; }
        if (isdigit((unsigned char)ch)) { f += ch - '0'; continue; }
        size_t idx = pc.find(ch);
        if (idx == std::string::npos || r < 0 || f > 7) return false;
        put_piece(int(idx), r * 8 + f);
        f++;
    }
    if (popcount(pieces[make_piece(WHITE, KING)]) != 1 || popcount(pieces[make_piece(BLACK, KING)]) != 1)
        return false;
    side = (stm == "b") ? BLACK : WHITE;
    castling = 0;
    for (char ch : cast) {
        if (ch == 'K') castling |= WK_CASTLE;
        if (ch == 'Q') castling |= WQ_CASTLE;
        if (ch == 'k') castling |= BK_CASTLE;
        if (ch == 'q') castling |= BQ_CASTLE;
    }
    // descartar derechos de enroque imposibles
    if (board[4] != make_piece(WHITE, KING)) castling &= ~(WK_CASTLE | WQ_CASTLE);
    if (board[7] != make_piece(WHITE, ROOK)) castling &= ~WK_CASTLE;
    if (board[0] != make_piece(WHITE, ROOK)) castling &= ~WQ_CASTLE;
    if (board[60] != make_piece(BLACK, KING)) castling &= ~(BK_CASTLE | BQ_CASTLE);
    if (board[63] != make_piece(BLACK, ROOK)) castling &= ~BK_CASTLE;
    if (board[56] != make_piece(BLACK, ROOK)) castling &= ~BQ_CASTLE;
    ep = NO_SQ;
    if (eps.size() == 2 && eps[0] >= 'a' && eps[0] <= 'h' && eps[1] >= '1' && eps[1] <= '8') {
        int sq = (eps[1] - '1') * 8 + (eps[0] - 'a');
        // solo se registra si de verdad se puede capturar al paso
        if (PawnAttacks[side ^ 1][sq] & bb(side, PAWN)) ep = sq;
    }
    halfmove = hm;
    fullmove = fm;
    key = compute_key();
    nn_sync();
    // el bando que no mueve no puede estar en jaque (posicion imposible)
    if (attacked(king_sq(side ^ 1), side)) return false;
    return true;
}

std::string Position::fen() const {
    std::string s;
    const char* pc = "PNBRQKpnbrqk";
    for (int r = 7; r >= 0; r--) {
        int empty = 0;
        for (int f = 0; f < 8; f++) {
            int p = board[r * 8 + f];
            if (p == NO_PIECE) { empty++; continue; }
            if (empty) { s += char('0' + empty); empty = 0; }
            s += pc[p];
        }
        if (empty) s += char('0' + empty);
        if (r) s += '/';
    }
    s += side == WHITE ? " w " : " b ";
    std::string c;
    if (castling & WK_CASTLE) c += 'K';
    if (castling & WQ_CASTLE) c += 'Q';
    if (castling & BK_CASTLE) c += 'k';
    if (castling & BQ_CASTLE) c += 'q';
    s += c.empty() ? "-" : c;
    s += " ";
    s += ep == NO_SQ ? "-" : sq_name(ep);
    s += " " + std::to_string(halfmove) + " " + std::to_string(fullmove);
    return s;
}

void Position::print() const {
    const char* pc = "PNBRQKpnbrqk";
    for (int r = 7; r >= 0; r--) {
        printf(" +---+---+---+---+---+---+---+---+\n");
        for (int f = 0; f < 8; f++) {
            int p = board[r * 8 + f];
            printf(" | %c", p == NO_PIECE ? ' ' : pc[p]);
        }
        printf(" | %d\n", r + 1);
    }
    printf(" +---+---+---+---+---+---+---+---+\n");
    printf("   a   b   c   d   e   f   g   h\n\nFen: %s\nKey: %016llx\n", fen().c_str(),
           (unsigned long long)key);
}

U64 Position::attackers_to(int sq, U64 o) const {
    return (PawnAttacks[BLACK][sq] & pieces[make_piece(WHITE, PAWN)]) |
           (PawnAttacks[WHITE][sq] & pieces[make_piece(BLACK, PAWN)]) |
           (KnightAttacks[sq] & (pieces[1] | pieces[7])) |
           (KingAttacks[sq] & (pieces[5] | pieces[11])) |
           (bishop_attacks(sq, o) & (pieces[2] | pieces[8] | pieces[4] | pieces[10])) |
           (rook_attacks(sq, o) & (pieces[3] | pieces[9] | pieces[4] | pieces[10]));
}

bool Position::attacked(int sq, int by) const {
    U64 o = all();
    if (PawnAttacks[by ^ 1][sq] & bb(by, PAWN)) return true;
    if (KnightAttacks[sq] & bb(by, KNIGHT)) return true;
    if (KingAttacks[sq] & bb(by, KING)) return true;
    if (bishop_attacks(sq, o) & (bb(by, BISHOP) | bb(by, QUEEN))) return true;
    if (rook_attacks(sq, o) & (bb(by, ROOK) | bb(by, QUEEN))) return true;
    return false;
}

void Position::do_move(Move m) {
    StateInfo st{key, castling, ep, halfmove, NO_PIECE, m};
    int us = side, them = us ^ 1;
    int from = move_from(m), to = move_to(m), flag = move_flag(m);
    int p = board[from];
    if (acc_ready) {
        if ((int)accs.size() <= acc_i + 1) accs.resize(acc_i + 65);
        acc_i++;
        NNUE::Acc& h = accs[acc_i];
        h.n = 0;
        h.ok[0] = h.ok[1] = false;
        h.recalcular[0] = h.recalcular[1] = false;
        acc_track = true;
    }

    halfmove++;
    if (ep != NO_SQ) key ^= Zobrist::ep[file_of(ep)];
    ep = NO_SQ;

    if (flag == EP_CAPTURE) {
        int capsq = to ^ 8;
        st.captured = board[capsq];
        remove_piece(capsq);
        halfmove = 0;
    } else if (is_capture(m)) {
        st.captured = board[to];
        remove_piece(to);
        halfmove = 0;
    }
    move_piece(from, to);
    if (ptype(p) == PAWN) {
        halfmove = 0;
        if (is_promo(m)) {
            remove_piece(to);
            put_piece(make_piece(us, promo_type(m)), to);
        } else if (flag == DOUBLE_PUSH) {
            int epsq = (from + to) / 2;
            if (PawnAttacks[us][epsq] & bb(them, PAWN)) {
                ep = epsq;
                key ^= Zobrist::ep[file_of(ep)];
            }
        }
    } else if (flag == KING_CASTLE) {
        move_piece(to + 1, to - 1);
    } else if (flag == QUEEN_CASTLE) {
        move_piece(to - 2, to + 1);
    }
    key ^= Zobrist::castling[castling];
    castling &= CastleMask[from] & CastleMask[to];
    key ^= Zobrist::castling[castling];

    if (us == BLACK) fullmove++;
    side = them;
    key ^= Zobrist::side;
    history.push_back(st);
    acc_track = false;
    // si el rey cambió de cubo (o de lado del tablero), esa mitad de la red se recalcula desde cero
    if (acc_ready && ptype(p) == KING) {
        int kb0, mir0, kb1, mir1;
        NNUE::cubo_rey(us, from, kb0, mir0);
        NNUE::cubo_rey(us, to, kb1, mir1);
        if (kb0 != kb1 || mir0 != mir1) accs[acc_i].recalcular[us] = true;
    }
}

void Position::undo_move() {
    StateInfo st = history.back();
    history.pop_back();
    if (acc_ready) {
        if (acc_i > 0) acc_i--;
        else acc_ready = false;
    }
    Move m = st.move;
    side ^= 1;
    int us = side;
    if (us == BLACK) fullmove--;
    int from = move_from(m), to = move_to(m), flag = move_flag(m);

    if (is_promo(m)) {
        remove_piece(to);
        put_piece(make_piece(us, PAWN), to);
    }
    if (flag == KING_CASTLE) move_piece(to - 1, to + 1);
    else if (flag == QUEEN_CASTLE) move_piece(to + 1, to - 2);
    move_piece(to, from);
    if (flag == EP_CAPTURE) put_piece(st.captured, to ^ 8);
    else if (st.captured != NO_PIECE) put_piece(st.captured, to);

    castling = st.castling;
    ep = st.ep;
    halfmove = st.halfmove;
    key = st.key;
}

void Position::do_null() {
    StateInfo st{key, castling, ep, halfmove, NO_PIECE, NO_MOVE};
    history.push_back(st);
    if (ep != NO_SQ) key ^= Zobrist::ep[file_of(ep)];
    ep = NO_SQ;
    halfmove++;
    side ^= 1;
    key ^= Zobrist::side;
}

void Position::undo_null() {
    StateInfo st = history.back();
    history.pop_back();
    side ^= 1;
    ep = st.ep;
    halfmove = st.halfmove;
    key = st.key;
}

bool Position::is_repetition(int ply) const {
    // busca la misma clave entre las posiciones desde la ultima jugada irreversible
    int n = int(history.size());
    int limit = std::min(halfmove, n);
    int count = 0;
    for (int i = 2; i <= limit; i += 2) {
        if (history[n - i].key == key) {
            // dentro del arbol de busqueda basta una repeticion; antes de la raiz hacen falta dos
            if (i <= ply) return true;
            if (++count >= 2) return true;
        }
    }
    return false;
}

bool Position::insufficient_material() const {
    if (pieces[0] | pieces[6] | pieces[3] | pieces[9] | pieces[4] | pieces[10]) return false;
    int minors = popcount(pieces[1] | pieces[7] | pieces[2] | pieces[8]);
    return minors <= 1;
}

static inline void add_promos(MoveList& list, int from, int to, bool cap, bool captures_only) {
    int base = cap ? PC_N : PR_N;
    list.add(make_move(from, to, base + 3));  // dama
    if (captures_only) return;
    list.add(make_move(from, to, base + 0));
    list.add(make_move(from, to, base + 1));
    list.add(make_move(from, to, base + 2));
}

void Position::generate(MoveList& list, bool captures_only) const {
    int us = side, them = us ^ 1;
    U64 own = occ[us], enemy = occ[them], o = all(), empty = ~o;
    U64 pawns = bb(us, PAWN);
    int up = us == WHITE ? 8 : -8;
    U64 promo_rank = us == WHITE ? (RANK_1 << 56) : RANK_1;
    U64 third_rank = us == WHITE ? (RANK_1 << 16) : (RANK_1 << 40);

    // peones
    U64 push1 = us == WHITE ? (pawns << 8) & empty : (pawns >> 8) & empty;
    U64 push2 = us == WHITE ? ((push1 & third_rank) << 8) & empty : ((push1 & third_rank) >> 8) & empty;
    U64 b = push1 & promo_rank;
    while (b) { int to = pop_lsb(b); add_promos(list, to - up, to, false, captures_only); }
    if (!captures_only) {
        b = push1 & ~promo_rank;
        while (b) { int to = pop_lsb(b); list.add(make_move(to - up, to, QUIET)); }
        b = push2;
        while (b) { int to = pop_lsb(b); list.add(make_move(to - 2 * up, to, DOUBLE_PUSH)); }
    }
    b = pawns;
    while (b) {
        int from = pop_lsb(b);
        U64 att = PawnAttacks[us][from] & enemy;
        while (att) {
            int to = pop_lsb(att);
            if (bit(to) & promo_rank) add_promos(list, from, to, true, captures_only);
            else list.add(make_move(from, to, CAPTURE));
        }
        if (ep != NO_SQ && (PawnAttacks[us][from] & bit(ep))) list.add(make_move(from, ep, EP_CAPTURE));
    }

    // piezas
    U64 targets = captures_only ? enemy : ~own;
    for (int pt = KNIGHT; pt <= KING; pt++) {
        U64 pcs = bb(us, pt);
        while (pcs) {
            int from = pop_lsb(pcs);
            U64 att;
            switch (pt) {
                case KNIGHT: att = KnightAttacks[from]; break;
                case BISHOP: att = bishop_attacks(from, o); break;
                case ROOK: att = rook_attacks(from, o); break;
                case QUEEN: att = queen_attacks(from, o); break;
                default: att = KingAttacks[from]; break;
            }
            att &= targets;
            while (att) {
                int to = pop_lsb(att);
                list.add(make_move(from, to, (enemy & bit(to)) ? CAPTURE : QUIET));
            }
        }
    }

    // enroques
    if (!captures_only) {
        if (us == WHITE) {
            if ((castling & WK_CASTLE) && !(o & (bit(5) | bit(6))) && !attacked(4, them) && !attacked(5, them) &&
                !attacked(6, them))
                list.add(make_move(4, 6, KING_CASTLE));
            if ((castling & WQ_CASTLE) && !(o & (bit(1) | bit(2) | bit(3))) && !attacked(4, them) &&
                !attacked(3, them) && !attacked(2, them))
                list.add(make_move(4, 2, QUEEN_CASTLE));
        } else {
            if ((castling & BK_CASTLE) && !(o & (bit(61) | bit(62))) && !attacked(60, them) &&
                !attacked(61, them) && !attacked(62, them))
                list.add(make_move(60, 62, KING_CASTLE));
            if ((castling & BQ_CASTLE) && !(o & (bit(57) | bit(58) | bit(59))) && !attacked(60, them) &&
                !attacked(59, them) && !attacked(58, them))
                list.add(make_move(60, 58, QUEEN_CASTLE));
        }
    }
}

void Position::legal_moves(MoveList& out) {
    MoveList pl;
    generate(pl, false);
    out.size = 0;
    for (int i = 0; i < pl.size; i++) {
        if (do_legal(pl.moves[i])) {
            undo_move();
            out.add(pl.moves[i]);
        }
    }
}

Move Position::parse_uci(const std::string& s) {
    MoveList list;
    legal_moves(list);
    for (int i = 0; i < list.size; i++)
        if (move_to_uci(list.moves[i]) == s) return list.moves[i];
    return NO_MOVE;
}

U64 perft(Position& pos, int depth) {
    MoveList list;
    pos.generate(list, false);
    U64 n = 0;
    for (int i = 0; i < list.size; i++) {
        if (!pos.do_legal(list.moves[i])) continue;
        n += depth <= 1 ? 1 : perft(pos, depth - 1);
        pos.undo_move();
    }
    return n;
}

std::string Position::san(Move m) {
    int from = move_from(m), to = move_to(m), flag = move_flag(m);
    std::string s;
    if (flag == KING_CASTLE) s = "O-O";
    else if (flag == QUEEN_CASTLE) s = "O-O-O";
    else {
        int pt = ptype(board[from]);
        if (pt == PAWN) {
            if (is_capture(m)) { s += char('a' + file_of(from)); s += 'x'; }
            s += sq_name(to);
            if (is_promo(m)) { s += '='; s += "NBRQ"[promo_type(m) - KNIGHT]; }
        } else {
            s += "PNBRQK"[pt];
            // desambiguacion: otra pieza igual que tambien puede ir a la misma casilla
            MoveList list;
            legal_moves(list);
            bool otra = false, misma_col = false, misma_fila = false;
            for (int i = 0; i < list.size; i++) {
                Move o = list.moves[i];
                int of = move_from(o);
                if (o == m || move_to(o) != to || of == from || board[of] != board[from]) continue;
                otra = true;
                if (file_of(of) == file_of(from)) misma_col = true;
                if (rank_of(of) == rank_of(from)) misma_fila = true;
            }
            if (otra) {
                if (!misma_col) s += char('a' + file_of(from));
                else if (!misma_fila) s += char('1' + rank_of(from));
                else s += sq_name(from);
            }
            if (is_capture(m)) s += 'x';
            s += sq_name(to);
        }
    }
    do_move(m);
    if (in_check()) {
        MoveList list;
        legal_moves(list);
        s += list.size == 0 ? '#' : '+';
    }
    undo_move();
    return s;
}

void Position::calcular_acc(int p) const {
    int j = acc_i;
    while (j > 0 && !accs[j].ok[p] && !accs[j].recalcular[p]) j--;
    if (accs[j].ok[p]) {
        for (int k = j + 1; k <= acc_i; k++) {
            NNUE::aplicar(accs[k - 1], accs[k], p);
            accs[k].ok[p] = true;
        }
    } else {
        NNUE::refresh_lado(board, accs[acc_i], p);
        accs[acc_i].ok[p] = true;
    }
}
