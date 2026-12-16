// MK Chess - partidas de entrenamiento
#pragma once
#include <cstdint>
#include <string>
#include <vector>
#include "position.h"
#include "nnue.h"

namespace Learn {
using WeightSet = std::vector<int>;
struct Sample {
    std::string fen;
    int score_white;
};
WeightSet current_weights();
void apply_weights(const WeightSet& w);
uint64_t rng_next(uint64_t& s);
std::vector<Move> random_opening(uint64_t& rng, int plies);
// Devuelve 1 (ganan blancas), 0 (tablas) o -1 (ganan negras)
// red_blancas/red_negras: red neuronal de cada bando (nullptr = la principal)
int play_game(const std::vector<Move>& opening, uint64_t nodes, const WeightSet* white,
              const WeightSet* black, std::vector<Sample>* samples,
              const NNUE::Net* red_blancas = nullptr, const NNUE::Net* red_negras = nullptr,
              const std::string& fen_inicio = "");
// Una partida de voluntario en texto: "#P <semilla> <resultado>" y las posiciones elegidas
std::string partida_voluntario(uint64_t seed, uint64_t nodes);
}  // namespace Learn
