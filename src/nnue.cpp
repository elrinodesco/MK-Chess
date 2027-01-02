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

void usar(const Net* n) { cur = n ? n : &red_principal; }
const Net* principal() { return &red_principal; }

// Formato 4: "MKNN" + version(4) + H(4) + KB(4) + activacion(4) + mapa(32 bytes)
//            + W1 (KB*768*H int16) + B1 (H int16) + W2 (NB*2*H int16) + B2 (NB int32), little endian.
// Formato 3 (red vieja, 768 entradas, sin cubos de rey): "MKNN" + 3 + H + W1 (768*H) + B1 + W2 (8*2*H) + B2 (8)
// (formato 1: igual pero con una sola salida). Se lee como una red de formato 4 con un solo cubo y sin espejo.
static bool leer_vieja(const unsigned char* d, size_t n, Net& net, uint32_t ver, uint32_t h) {
    if (h > uint32_t(H) || h % 16) return false;
    int nb = ver == 3 ? NB : 1;
    size_t need = 12 + size_t(768) * h * 2 + h * 2 + size_t(nb) * 2 * h * 2 + nb * 4;
    if (n < need) return false;
    const unsigned char* p = d + 12;
    net.h = int(h);
    net.w1.resize(size_t(768) * h);
    std::memcpy(net.w1.data(), p, size_t(768) * h * 2); p += size_t(768) * h * 2;
    std::memcpy(net.b1, p, h * 2); p += h * 2;
    for (int b = 0; b < nb; b++)
        for (int k = 0; k < 2; k++) { std::memcpy(net.w2[b][k], p, h * 2); p += h * 2; }
    int32_t b2[NB];
    std::memcpy(b2, p, nb * 4);
    for (int b = 0; b < NB; b++) {
        net.b2[b] = b2[nb == 1 ? 0 : b];
        if (nb == 1 && b) for (int k = 0; k < 2; k++) std::memcpy(net.w2[b][k], net.w2[0][k], h * 2);
    }
    net.kb = 1;
    net.act = 0;
    net.capas = false;
    net.espejo = false;
    std::memset(net.mapa, 0, sizeof(net.mapa));
    return true;
}

// Formato 4: "MKNN" + version(4) + H(4) + KB(4) + activacion(4) + mapa(32 bytes)
//            + W1 (KB*768*H int16) + B1 (H int16) + W2 (NB*2*H int16) + B2 (NB int32), little endian.
// Formato 5: lo mismo que el 4 + N1(4) + N2(4) + las capas de más: C1 (NB*N1*H int16) + D1 (NB*N1 int32)
//            + C2 (NB*N2*2N1 int16) + D2 (NB*N2 int32) + C3 (NB*N2 int16) + D3 (NB int32)
bool leer_red(const unsigned char* d, size_t n, Net& net) {
    static uint64_t cargadas = 0;
    net.id = ++cargadas;
    if (n < 16 || std::memcmp(d, "MKNN", 4) != 0) return false;
    uint32_t ver, h, kb, act;
    std::memcpy(&ver, d + 4, 4);
    std::memcpy(&h, d + 8, 4);
    if (ver == 1 || ver == 3) return leer_vieja(d, n, net, ver, h);
    if ((ver != 4 && ver != 5) || h > uint32_t(H) || h % 16 || n < 52) return false;
    std::memcpy(&kb, d + 12, 4);
    std::memcpy(&act, d + 16, 4);
    if (kb < 1 || kb > KBMAX || act > 1) return false;
    if (ver == 5 && (act != 0 || h == 0)) return false;
    size_t filas = size_t(kb) * 768;
    size_t need = 52 + filas * h * 2 + h * 2 + size_t(NB) * 2 * h * 2 + NB * 4;
    const size_t base = need;
    if (ver == 5) need += 8 + size_t(NB) * (N1 * h * 2 + N1 * 4 + N2 * 2 * N1 * 2 + N2 * 4 + N2 * 2 + 4);
    if (n < need) return false;
    if (ver == 5) {
        uint32_t n1, n2;
        std::memcpy(&n1, d + base, 4);
        std::memcpy(&n2, d + base + 4, 4);
        if (n1 != uint32_t(N1) || n2 != uint32_t(N2)) return false;
    }
    std::memcpy(net.mapa, d + 20, 32);
    for (int i = 0; i < 32; i++) if (net.mapa[i] >= kb) return false;
    const unsigned char* p = d + 52;
    net.h = int(h);
    net.w1.resize(filas * h);
    std::memcpy(net.w1.data(), p, filas * h * 2); p += filas * h * 2;
    std::memcpy(net.b1, p, h * 2); p += h * 2;
    for (int b = 0; b < NB; b++)
        for (int k = 0; k < 2; k++) { std::memcpy(net.w2[b][k], p, h * 2); p += h * 2; }
    std::memcpy(net.b2, p, NB * 4);
    net.capas = ver == 5;
    if (net.capas) {
        p = d + base + 8;
        auto traer = [&p](void* a, size_t bytes) { std::memcpy(a, p, bytes); p += bytes; };
        for (int b = 0; b < NB; b++)
            for (int k = 0; k < N1; k++) {
                int16_t f[H];
                traer(f, size_t(h) * 2);
                for (uint32_t i = 0; i < h; i++) net.c1[b][i][k] = f[i];
            }
        traer(net.d1, sizeof(net.d1));
        for (int b = 0; b < NB; b++)
            for (int k = 0; k < N2; k++)
                for (int i = 0; i < 2 * N1; i++) traer(&net.c2[b][i / 2][k][i % 2], 2);
        traer(net.d2, sizeof(net.d2));
        traer(net.c3, sizeof(net.c3));
        traer(net.d3, sizeof(net.d3));
    }
    net.kb = int(kb);
    net.act = int(act);
    net.w2_ancho = false;
    for (int b = 0; b < NB; b++)
        for (int k = 0; k < 2; k++)
            for (uint32_t i = 0; i < h; i++) if (net.w2[b][k][i] > 127 || net.w2[b][k][i] < -127) net.w2_ancho = true;
    net.espejo = true;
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

void cubo_rey(int persp, int ksq, int& kb, int& mir) {
    int k = persp ? ksq ^ 56 : ksq;
    int f = k & 7;
    mir = cur->espejo && f >= 4;
    if (f >= 4 && cur->espejo) f = 7 - f;
    kb = cur->mapa[(k >> 3) * 4 + f];
}

static inline const int16_t* fila(const Acc& a, int persp, int piece, int sq) {
    int c = piece / 6, pt = piece % 6;
    int s = sq;
    if (persp) s ^= 56;
    if (a.mir[persp]) s ^= 7;
    return &cur->w1[(size_t(a.kb[persp]) * 768 + ((c != persp) * 6 + pt) * 64 + s) * cur->h];
}

// Memoria de cada hilo: para cada bando, cubo de rey y reflejo, la última mitad calculada y el tablero que tenía.
// Rehacer una mitad desde cero (el rey cambió de cubo) es sumar unas 30 filas; desde acá son solo las piezas que
// cambiaron, que casi siempre son pocas. El resultado es exactamente el mismo: son sumas de enteros.
struct Recuerdo {
    uint64_t red = 0;        // con qué red se calculó (0 = vacío)
    int8_t board[64];
    alignas(64) int16_t v[H];
};
void refresh_lado(const int board[64], Acc& a, int persp) {
#ifdef __wasm__
    static std::vector<Recuerdo>& memoria = *new std::vector<Recuerdo>(2 * KBMAX * 2);   // el navegador usa un solo hilo
#else
    static thread_local std::vector<Recuerdo> memoria(2 * KBMAX * 2);
#endif
    const int h = cur->h;
    int ksq = 0;
    for (int sq = 0; sq < 64; sq++)
        if (board[sq] == (persp ? 11 : 5)) { ksq = sq; break; }
    int kb, mir;
    cubo_rey(persp, ksq, kb, mir);
    a.kb[persp] = uint8_t(kb);
    a.mir[persp] = uint8_t(mir);
    Recuerdo& r = memoria[(size_t(kb) * 2 + mir) * 2 + persp];
    if (r.red != cur->id) {
        r.red = cur->id;
        std::memset(r.board, 12, sizeof(r.board));
        std::memcpy(r.v, cur->b1, h * 2);
    }
    const int16_t *mas[64], *menos[64];
    int nm = 0, nn = 0;
    for (int sq = 0; sq < 64; sq++) {
        int antes = r.board[sq], ahora = board[sq];
        if (antes == ahora) continue;
        if (antes != 12) menos[nn++] = fila(a, persp, antes, sq);
        if (ahora != 12) mas[nm++] = fila(a, persp, ahora, sq);
        r.board[sq] = int8_t(ahora);
    }
    int16_t* v = r.v;
    int k = 0;
    for (; k < nm && k < nn; k++)
        for (int i = 0; i < h; i++) v[i] += mas[k][i] - menos[k][i];
    for (int q = k; q < nm; q++) for (int i = 0; i < h; i++) v[i] += mas[q][i];
    for (int q = k; q < nn; q++) for (int i = 0; i < h; i++) v[i] -= menos[q][i];
    std::memcpy(a.v[persp], v, h * 2);
}

void refresh(const int board[64], Acc& a) {
    refresh_lado(board, a, 0);
    refresh_lado(board, a, 1);
    a.ok[0] = a.ok[1] = true;
}

void aplicar(const Acc& padre, Acc& hijo, int persp) {
    const int h = cur->h;
    hijo.kb[persp] = padre.kb[persp];
    hijo.mir[persp] = padre.mir[persp];
    const int16_t* src = padre.v[persp];
    int16_t* dst = hijo.v[persp];
    if (hijo.n == 0) { std::memcpy(dst, src, cur->h * 2); return; }
    // jugada común: una pieza se va de una casilla y aparece en otra (y quizás una captura)
    const int16_t* w[6];
    for (int k = 0; k < hijo.n; k++) w[k] = fila(hijo, persp, hijo.c[k].pieza, hijo.c[k].casilla);
    if (hijo.n == 2 && hijo.c[0].signo < 0 && hijo.c[1].signo > 0) {
        for (int i = 0; i < h; i++) dst[i] = src[i] - w[0][i] + w[1][i];
    } else if (hijo.n == 3 && hijo.c[0].signo < 0 && hijo.c[1].signo < 0 && hijo.c[2].signo > 0) {
        for (int i = 0; i < h; i++) dst[i] = src[i] - w[0][i] - w[1][i] + w[2][i];
    } else {
        std::memcpy(dst, src, cur->h * 2);
        for (int k = 0; k < hijo.n; k++) {
            if (hijo.c[k].signo > 0) for (int i = 0; i < h; i++) dst[i] += w[k][i];
            else for (int i = 0; i < h; i++) dst[i] -= w[k][i];
        }
    }
}

void add(Acc& a, int piece, int sq) {
    const int h = cur->h;
    const int16_t* w0 = fila(a, 0, piece, sq);
    const int16_t* w1 = fila(a, 1, piece, sq);
    for (int i = 0; i < h; i++) a.v[0][i] += w0[i];
    for (int i = 0; i < h; i++) a.v[1][i] += w1[i];
}

void sub(Acc& a, int piece, int sq) {
    const int h = cur->h;
    const int16_t* w0 = fila(a, 0, piece, sq);
    const int16_t* w1 = fila(a, 1, piece, sq);
    for (int i = 0; i < h; i++) a.v[0][i] -= w0[i];
    for (int i = 0; i < h; i++) a.v[1][i] -= w1[i];
}

#if defined(__AVX2__)
#include <immintrin.h>
static inline int32_t crelu_dot(const int16_t* x, const int16_t* w) {
    const int h = cur->h;
    const __m256i cero = _mm256_setzero_si256(), tope = _mm256_set1_epi16(QA);
    __m256i s = _mm256_setzero_si256();
    for (int i = 0; i < h; i += 16) {
        __m256i v = _mm256_min_epi16(_mm256_max_epi16(_mm256_loadu_si256((const __m256i*)(x + i)), cero), tope);
        s = _mm256_add_epi32(s, _mm256_madd_epi16(v, _mm256_loadu_si256((const __m256i*)(w + i))));
    }
    __m128i r = _mm_add_epi32(_mm256_castsi256_si128(s), _mm256_extracti128_si256(s, 1));
    r = _mm_add_epi32(r, _mm_shuffle_epi32(r, 0x4E));
    r = _mm_add_epi32(r, _mm_shuffle_epi32(r, 0xB1));
    return _mm_cvtsi128_si32(r);
}
#elif defined(__SSE4_1__) || defined(__SSSE3__) || defined(__SSE2__)
#include <emmintrin.h>
static inline int32_t crelu_dot(const int16_t* x, const int16_t* w) {
    const int h = cur->h;
    const __m128i cero = _mm_setzero_si128(), tope = _mm_set1_epi16(QA);
    __m128i s = _mm_setzero_si128();
    for (int i = 0; i < h; i += 8) {
        __m128i v = _mm_min_epi16(_mm_max_epi16(_mm_loadu_si128((const __m128i*)(x + i)), cero), tope);
        s = _mm_add_epi32(s, _mm_madd_epi16(v, _mm_loadu_si128((const __m128i*)(w + i))));
    }
    s = _mm_add_epi32(s, _mm_shuffle_epi32(s, 0x4E));
    s = _mm_add_epi32(s, _mm_shuffle_epi32(s, 0xB1));
    return _mm_cvtsi128_si32(s);
}
#elif defined(__wasm_simd128__)
#include <wasm_simd128.h>
static inline int32_t crelu_dot(const int16_t* x, const int16_t* w) {
    const int h = cur->h;
    const v128_t cero = wasm_i16x8_splat(0), tope = wasm_i16x8_splat(QA);
    v128_t s = wasm_i32x4_splat(0);
    for (int i = 0; i < h; i += 8) {
        v128_t v = wasm_i16x8_min(wasm_i16x8_max(wasm_v128_load(x + i), cero), tope);
        s = wasm_i32x4_add(s, wasm_i32x4_dot_i16x8(v, wasm_v128_load(w + i)));
    }
    return wasm_i32x4_extract_lane(s, 0) + wasm_i32x4_extract_lane(s, 1) + wasm_i32x4_extract_lane(s, 2) +
           wasm_i32x4_extract_lane(s, 3);
}
#else
static inline int32_t crelu_dot(const int16_t* x, const int16_t* w) {
    const int h = cur->h;
    int32_t s = 0;
    for (int i = 0; i < h; i++) {
        int v = x[i] < 0 ? 0 : x[i] > QA ? QA : x[i];
        s += v * w[i];
    }
    return s;
}
#endif

// SCReLU: (recorte entre 0 y QA)^2; el resultado queda en escala QA*QA*QB.
// Con pesos de hasta ±127, peso * neurona entra en 16 bits, y se multiplica otra vez por la neurona de a pares.
static inline int64_t screlu_dot(const int16_t* x, const int16_t* w) {
    const int h = cur->h;
#if defined(__AVX2__)
    if (!cur->w2_ancho) {
        const __m256i cero = _mm256_setzero_si256(), tope = _mm256_set1_epi16(QA);
        __m256i s = _mm256_setzero_si256();
        for (int i = 0; i < h; i += 16) {
            __m256i v = _mm256_min_epi16(_mm256_max_epi16(_mm256_loadu_si256((const __m256i*)(x + i)), cero), tope);
            __m256i p = _mm256_mullo_epi16(v, _mm256_loadu_si256((const __m256i*)(w + i)));
            s = _mm256_add_epi32(s, _mm256_madd_epi16(p, v));
        }
        __m128i r = _mm_add_epi32(_mm256_castsi256_si128(s), _mm256_extracti128_si256(s, 1));
        r = _mm_add_epi32(r, _mm_shuffle_epi32(r, 0x4E));
        r = _mm_add_epi32(r, _mm_shuffle_epi32(r, 0xB1));
        return _mm_cvtsi128_si32(r);
    }
#elif defined(__SSE2__)
    if (!cur->w2_ancho) {
        const __m128i cero = _mm_setzero_si128(), tope = _mm_set1_epi16(QA);
        __m128i s = _mm_setzero_si128();
        for (int i = 0; i < h; i += 8) {
            __m128i v = _mm_min_epi16(_mm_max_epi16(_mm_loadu_si128((const __m128i*)(x + i)), cero), tope);
            __m128i p = _mm_mullo_epi16(v, _mm_loadu_si128((const __m128i*)(w + i)));
            s = _mm_add_epi32(s, _mm_madd_epi16(p, v));
        }
        s = _mm_add_epi32(s, _mm_shuffle_epi32(s, 0x4E));
        s = _mm_add_epi32(s, _mm_shuffle_epi32(s, 0xB1));
        return _mm_cvtsi128_si32(s);
    }
#elif defined(__wasm_simd128__)
    if (!cur->w2_ancho) {
        const v128_t cero = wasm_i16x8_splat(0), tope = wasm_i16x8_splat(QA);
        v128_t s = wasm_i32x4_splat(0);
        for (int i = 0; i < h; i += 8) {
            v128_t v = wasm_i16x8_min(wasm_i16x8_max(wasm_v128_load(x + i), cero), tope);
            s = wasm_i32x4_add(s, wasm_i32x4_dot_i16x8(wasm_i16x8_mul(v, wasm_v128_load(w + i)), v));
        }
        return wasm_i32x4_extract_lane(s, 0) + wasm_i32x4_extract_lane(s, 1) + wasm_i32x4_extract_lane(s, 2) +
               wasm_i32x4_extract_lane(s, 3);
    }
#endif
    int64_t s = 0;
    for (int i = 0; i < h; i++) {
        int v = x[i] < 0 ? 0 : x[i] > QA ? QA : x[i];
        s += int32_t(v * w[i]) * v;
    }
    return s;
}

static inline int32_t punto(const int16_t* x, const int16_t* w, int n) {
    int32_t s = 0;
    for (int i = 0; i < n; i++) s += int32_t(x[i]) * w[i];
    return s;
}

// x = producto de a dos de las h neuronas de v ya recortadas, en escala QA*QA/256 (h/2 valores)
#if defined(__SSE2__)
static inline void productos(const int16_t* v, int m, int16_t* x) {
    const __m128i cero = _mm_setzero_si128(), tope = _mm_set1_epi16(QA);
    for (int i = 0; i < m; i += 8) {
        __m128i p = _mm_min_epi16(_mm_max_epi16(_mm_loadu_si128((const __m128i*)(v + i)), cero), tope);
        __m128i q = _mm_min_epi16(_mm_max_epi16(_mm_loadu_si128((const __m128i*)(v + m + i)), cero), tope);
        _mm_storeu_si128((__m128i*)(x + i), _mm_srli_epi16(_mm_mullo_epi16(p, q), 8));
    }
}
#else
static inline void productos(const int16_t* v, int m, int16_t* x) {
    for (int i = 0; i < m; i++) {
        int p = v[i] < 0 ? 0 : v[i] > QA ? QA : v[i], q = v[m + i] < 0 ? 0 : v[m + i] > QA ? QA : v[m + i];
        x[i] = int16_t((p * q) >> 8);
    }
}
#endif

// s += pesos * y, con las entradas de a pares
#if defined(__SSE2__)
static inline void segunda(const int16_t y[2 * N1], const int16_t w[N1][N2][2], int32_t s[N2]) {
    __m128i r[N2 / 4];
    for (int k = 0; k < N2 / 4; k++) r[k] = _mm_loadu_si128((const __m128i*)(s + 4 * k));
    for (int i = 0; i < N1; i++) {
        int32_t par;
        std::memcpy(&par, y + 2 * i, 4);
        const __m128i p = _mm_set1_epi32(par);
        for (int k = 0; k < N2 / 4; k++)
            r[k] = _mm_add_epi32(r[k], _mm_madd_epi16(p, _mm_loadu_si128((const __m128i*)w[i][4 * k])));
    }
    for (int k = 0; k < N2 / 4; k++) _mm_storeu_si128((__m128i*)(s + 4 * k), r[k]);
}
#else
static inline void segunda(const int16_t y[2 * N1], const int16_t w[N1][N2][2], int32_t s[N2]) {
    for (int i = 0; i < N1; i++)
        for (int k = 0; k < N2; k++) s[k] += y[2 * i] * w[i][k][0] + y[2 * i + 1] * w[i][k][1];
}
#endif

static inline int recorte(int v, int lo, int hi) { return v < lo ? lo : v > hi ? hi : v; }

// Las capas de más (formato 5). Cada neurona de la primera sale dos veces: recortada entre 0 y 1, y al cuadrado
// (así también cuenta cuando es negativa). Devuelve en escala QO*QC.
static int64_t capas_de_mas(const Acc& a, int stm, int b) {
    const int h = cur->h, m = h / 2;
    alignas(64) int16_t x[H], y[2 * N1], z[N2];
    productos(a.v[stm], m, x);
    productos(a.v[stm ^ 1], m, x + m);
    constexpr int R1 = QA * QC / QO;   // 64 (los pesos de esta capa ya traen la corrección de escala QA -> QA*QA/256)
    int32_t t[N1];
    std::memcpy(t, cur->d1[b], sizeof(t));
    for (int j = 0; j < h; j += 4) {
        uint64_t cuatro;
        std::memcpy(&cuatro, x + j, 8);
        if (!cuatro) continue;
        for (int i = j; i < j + 4; i++)
            if (x[i]) for (int k = 0; k < N1; k++) t[k] += int32_t(x[i]) * cur->c1[b][i][k];
    }
    for (int i = 0; i < N1; i++) {
        int s = recorte(t[i] / R1, -QO, QO);
        y[i] = int16_t(s < 0 ? 0 : s);
        y[N1 + i] = int16_t(s * s / QO);
    }
    int32_t u[N2];
    std::memcpy(u, cur->d2[b], sizeof(u));
    segunda(y, cur->c2[b], u);
    for (int i = 0; i < N2; i++) z[i] = int16_t(recorte(u[i] / QC, 0, QO));
    return int64_t(punto(z, cur->c3[b], N2)) + cur->d3[b];
}

int evaluate(const Acc& a, int stm, int piezas) {
    int b = (piezas - 2) / 4;
    b = b < 0 ? 0 : b >= NB ? NB - 1 : b;
    int64_t s;
    if (cur->act == 1)
        s = (screlu_dot(a.v[stm], cur->w2[b][0]) + screlu_dot(a.v[stm ^ 1], cur->w2[b][1])) / QA + cur->b2[b];
    else
        s = int64_t(crelu_dot(a.v[stm], cur->w2[b][0])) + crelu_dot(a.v[stm ^ 1], cur->w2[b][1]) + cur->b2[b];
    if (cur->capas)   // las dos partes a la misma escala antes de redondear: QO*QC = 256*QA*QB
        return int((s * (QO * QC / (QA * QB)) + capas_de_mas(a, stm, b)) * SCALE / (int64_t(QO) * QC));
    return int(s * SCALE / (QA * QB));
}

}  // namespace NNUE
