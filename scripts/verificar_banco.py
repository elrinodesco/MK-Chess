#!/usr/bin/env python3
"""Deja en el banco de errores solo los errores de verdad.

uso: verificar_banco.py <stockfish> <hilos> <salida.txt> <banco.txt> [más bancos...]

Los errores del bot en Lichess los marca MK Chess mirándose a sí mismo: compara su evaluación antes y
después de la jugada. Cuando ya estaba perdiendo sin darse cuenta, la evaluación se cae igual aunque la
jugada haya sido la mejor, y esa jugada quedaba como "error grave". Acá Stockfish hace de árbitro (solo
para medir, el motor no aprende nada de esto): una posición "evitar" se queda si la jugada pierde 10% o
más de probabilidad de ganar frente a la mejor. Las demás líneas ("buscar", comentarios) pasan igual.
"""
import os
import sys
from concurrent.futures import ThreadPoolExecutor

import chess
import chess.engine

NODOS = 500_000
MINIMO = 0.10


def prob(cp):
    return 1 / (1 + 10 ** (-cp / 400))


def revisar(stockfish, lineas):
    """Devuelve las líneas "evitar" cuya jugada es un error según Stockfish."""
    quedan = []
    with chess.engine.SimpleEngine.popen_uci(stockfish) as sf:
        for linea in lineas:
            fen, regla = linea.split(";")[:2]
            tablero, jugada = chess.Board(fen), chess.Move.from_uci(regla.split("=")[1].strip())
            limite = chess.engine.Limit(nodes=NODOS)
            mejor, jugo = (sf.analyse(tablero, limite, game=object(), root_moves=r)["score"].relative.score(mate_score=10000)
                           for r in (None, [jugada]))
            if prob(mejor) - prob(jugo) >= MINIMO:
                quedan.append(linea)
    return quedan


def main():
    stockfish, hilos, salida = sys.argv[1], int(sys.argv[2]), sys.argv[3]
    lineas = []
    for ruta in sys.argv[4:]:
        if os.path.exists(ruta):
            with open(ruta) as f:
                lineas += [l.strip() for l in f if l.strip()]
    lineas = list(dict.fromkeys(lineas))
    dudosas = [l for l in lineas if not l.startswith("#") and l.split(";")[1].startswith("evitar=")]
    with ThreadPoolExecutor(hilos) as ex:
        reales = set(sum(ex.map(lambda k: revisar(stockfish, dudosas[k::hilos]), range(hilos)), []))
    with open(salida, "w") as f:
        for l in lineas:
            if l not in dudosas or l in reales:
                f.write(l + "\n")
    print(f"Errores marcados por el motor: {len(dudosas)}; confirmados por Stockfish: {len(reales)}")


if __name__ == "__main__":
    main()
