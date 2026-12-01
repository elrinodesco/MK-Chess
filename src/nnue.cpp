// MK Chess - red neuronal de evaluacion
#include "nnue.h"
#include <cstring>
#include <vector>
#ifndef __wasi__
#include <fstream>
#endif

namespace NNUE {

bool enabled = false;

static Net red_principal;
static const Net* cur = &red_principal;
#define W1 (cur->w1)
#define B1 (cur->b1)
#define W2 (cur->w2)
#define B2 (cur->b2)

void usar(const Net* n) { cur = n ? n : &red_principal; }
const Net* principal() { return &red_principal; }

// Formato del archivo: "MKNN" + version(4) + H(4) + W1 + B1 + W2 + B2 (little endian)
bool leer_red(const unsigned char* d, size_t n, Net& net) {
    size_t need = 12 + sizeof(net.w1) + sizeof(net.b1) + sizeof(net.w2) + sizeof(net.b2);
    if (n < need || std::memcmp(d, "MKNN", 4) != 0) return false;
    uint32_t ver, h;
    std::memcpy(&ver, d + 4, 4);
    std::memcpy(&h, d + 8, 4);
    if ((ver != 1 && ver != 2) || h != H) return false;
    net.activacion = (int)ver;
    const unsigned char* p = d + 12;
    std::memcpy(net.w1, p, sizeof(net.w1)); p += sizeof(net.w1);
    std::memcpy(net.b1, p, sizeof(net.b1)); p += sizeof(net.b1);
    std::memcpy(net.w2, p, sizeof(net.w2)); p += sizeof(net.w2);
    std::memcpy(&net.b2, p, sizeof(net.b2));
    return true;
}

bool load_from_memory(const unsigned char* d, size_t n) {
    if (!leer_red(d, n, red_principal)) return false;
    enabled = true;
    return true;
}

bool load_file(const std::string& path, Net& net) {
#ifdef __wasi__
    (void)path; (void)net;
    return false;
#else
    std::ifstream f(path, std::ios::binary);
    if (!f) return false;
    std::vector<unsigned char> buf((std::istreambuf_iterator<char>(f)), std::istreambuf_iterator<char>());
    return leer_red(buf.data(), buf.size(), net);
#endif
}

bool load(const std::string& path) {
    if (!load_file(path, red_principal)) return false;
    enabled = true;
    return true;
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

// SCReLU: cada neurona aporta (recortada)^2 * peso; se suma en 64 bits y se vuelve a la escala QA*QB
static inline int64_t screlu_dot(const int16_t* x, const int16_t* w) {
    int64_t s = 0;
    for (int i = 0; i < H; i++) {
        int v = x[i] < 0 ? 0 : x[i] > QA ? QA : x[i];
        s += (int64_t)(v * w[i]) * v;
    }
    return s;
}

int evaluate(const Acc& a, int stm) {
    if (cur->activacion == 2) {
        int64_t s = (screlu_dot(a.v[stm], W2[0]) + screlu_dot(a.v[stm ^ 1], W2[1])) / QA + B2;
        return int(s * SCALE / (QA * QB));
    }
    int32_t s = crelu_dot(a.v[stm], W2[0]) + crelu_dot(a.v[stm ^ 1], W2[1]) + B2;
    return int((int64_t)s * SCALE / (QA * QB));
}

}  // namespace NNUE
