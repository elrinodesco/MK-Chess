// MK Chess - red neuronal de evaluacion
#include "nnue.h"
#include <cstring>
#include <vector>
#ifndef __wasi__
#include <fstream>
#endif

namespace NNUE {

bool enabled = false;

alignas(64) static int16_t W1[IN][H];
alignas(64) static int16_t B1[H];
alignas(64) static int16_t W2[2][H];
static int32_t B2;

// Formato del archivo: "MKNN" + version(4) + H(4) + W1 + B1 + W2 + B2 (little endian)
bool load_from_memory(const unsigned char* d, size_t n) {
    size_t need = 12 + sizeof(W1) + sizeof(B1) + sizeof(W2) + sizeof(B2);
    if (n < need || std::memcmp(d, "MKNN", 4) != 0) return false;
    uint32_t ver, h;
    std::memcpy(&ver, d + 4, 4);
    std::memcpy(&h, d + 8, 4);
    if (ver != 1 || h != H) return false;
    const unsigned char* p = d + 12;
    std::memcpy(W1, p, sizeof(W1)); p += sizeof(W1);
    std::memcpy(B1, p, sizeof(B1)); p += sizeof(B1);
    std::memcpy(W2, p, sizeof(W2)); p += sizeof(W2);
    std::memcpy(&B2, p, sizeof(B2));
    enabled = true;
    return true;
}

bool load(const std::string& path) {
#ifdef __wasi__
    (void)path;
    return false;
#else
    std::ifstream f(path, std::ios::binary);
    if (!f) return false;
    std::vector<unsigned char> buf((std::istreambuf_iterator<char>(f)), std::istreambuf_iterator<char>());
    return load_from_memory(buf.data(), buf.size());
#endif
}

void refresh(const int board[64], Acc& a) {
    for (int c = 0; c < 2; c++) std::memcpy(a.v[c], B1, sizeof(B1));
    for (int sq = 0; sq < 64; sq++)
        if (board[sq] != 12) add(a, board[sq], sq);
}

void add(Acc& a, int piece, int sq) {
    const int16_t* w0 = W1[feature(0, piece, sq)];
    const int16_t* w1 = W1[feature(1, piece, sq)];
    for (int i = 0; i < H; i++) a.v[0][i] += w0[i];
    for (int i = 0; i < H; i++) a.v[1][i] += w1[i];
}

void sub(Acc& a, int piece, int sq) {
    const int16_t* w0 = W1[feature(0, piece, sq)];
    const int16_t* w1 = W1[feature(1, piece, sq)];
    for (int i = 0; i < H; i++) a.v[0][i] -= w0[i];
    for (int i = 0; i < H; i++) a.v[1][i] -= w1[i];
}

static inline int32_t crelu_dot(const int16_t* x, const int16_t* w) {
    int32_t s = 0;
    for (int i = 0; i < H; i++) {
        int v = x[i] < 0 ? 0 : x[i] > QA ? QA : x[i];
        s += v * w[i];
    }
    return s;
}

int evaluate(const Acc& a, int stm) {
    int32_t s = crelu_dot(a.v[stm], W2[0]) + crelu_dot(a.v[stm ^ 1], W2[1]) + B2;
    return int((int64_t)s * SCALE / (QA * QB));
}

}  // namespace NNUE
