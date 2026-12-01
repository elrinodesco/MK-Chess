#!/usr/bin/env bash
# Cuenta todas las jugadas posibles hasta cierta profundidad y compara con valores conocidos.
set -e
cd "$(dirname "$0")/.."
fallas=0
probar() {
  local res
  res=$(printf "position fen %s\nperft %s\nquit\n" "$1" "$2" | ./mkchess | grep -o 'perft [0-9]*: [0-9]*' | awk '{print $3}')
  if [ "$res" = "$3" ]; then echo "OK    $3  $1"; else echo "FALLA $res != $3  $1"; fallas=$((fallas+1)); fi
}
probar "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1" 5 4865609
probar "r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1" 4 4085603
probar "8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1" 6 11030083
probar "r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1" 5 15833292
probar "rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8" 4 2103487
probar "r4rk1/1pp1qppp/p1np1n2/2b1p1B1/2B1P1b1/P1NP1N2/1PP1QPPP/R4RK1 w - - 0 10" 4 3894594
exit $fallas
