#!/usr/bin/env bash
# Arma windows/uci/MK-Chess-UCI.exe: el motor UCI en un solo archivo, con la red adentro.
# Necesita g++-mingw-w64-x86-64-posix. Uso: armar.sh
# x86-64-v2: anda en cualquier computadora de 64 bits desde 2009 (con AVX2 no dio más velocidad).
set -euo pipefail
cd "$(dirname "$0")/../.."
x86_64-w64-mingw32-g++-posix -O3 -march=x86-64-v2 -std=c++17 -DNDEBUG -DRED_ADENTRO -static -s -pthread \
  -o windows/uci/MK-Chess-UCI.exe src/{bitboard,position,eval,search,nnue,juego,humano,nivel,learn,main}.cpp windows/uci/datos.S
ls -l windows/uci/MK-Chess-UCI.exe
