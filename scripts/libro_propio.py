#!/usr/bin/env python3
"""Libro de aperturas propio de MK Chess, hecho SOLO con su propia búsqueda (nada de libros humanos).

Toma las partidas del bot en Lichess, busca las posiciones de apertura en las que le tocó jugar más seguido y
las piensa a fondo (mucho más tiempo que en la partida). La jugada que elige su búsqueda queda guardada en
data/libro_propio.txt y, al empezar cada tanda de Lichess, se arma un libro polyglot (libro.bin) que el bot
juega al instante. Así no gasta reloj en la apertura y lo guarda para el medio juego.

Las jugadas del rival salen de lo que de verdad le jugaron en Lichess; las del bot salen de su búsqueda.
Si en una partida el bot jugó otra cosa que la del libro, esa partida deja de contar desde ahí (esas
posiciones ya no van a volver a salir).

Uso:
  libro_propio.py pensar <partidas.pgn> <usuario> <motor> <segundos por posición> <minutos en total> [libro.txt]
  libro_propio.py armar <libro.txt> <libro.bin>
"""
import hashlib, os, struct, sys, time
import chess, chess.engine, chess.pgn, chess.polyglot

JUGADAS_MAX = 24      # medias jugadas desde el principio que puede cubrir el libro
VECES_MIN = 2         # una posición entra si le tocó jugarla al menos estas veces
LIBRO = os.path.join(os.path.dirname(__file__), "..", "data", "libro_propio.txt")


def leer(path):
    """clave polyglot (hex) -> [fen, jugada uci, ms pensados, versión de la red, fecha]"""
    libro = {}
    if os.path.exists(path):
        for linea in open(path):
            if linea.startswith("#") or not linea.strip():
                continue
            clave, fen, jugada, ms, version, fecha = linea.rstrip("\n").split(";")
            libro[clave] = [fen, jugada, int(ms), version, fecha]
    return libro


def guardar(path, libro):
    with open(path + ".tmp", "w") as f:
        f.write("# Libro de aperturas propio: jugadas elegidas por la búsqueda de MK Chess (scripts/libro_propio.py)\n")
        f.write("# clave;fen;jugada;ms;version_red;fecha\n")
        for clave in sorted(libro):
            f.write(";".join([clave] + [str(x) for x in libro[clave]]) + "\n")
    os.replace(path + ".tmp", path)


def version_red(motor):
    p = os.path.join(os.path.dirname(os.path.abspath(motor)), "red.nnue")
    return hashlib.sha1(open(p, "rb").read()).hexdigest()[:10] if os.path.exists(p) else "sin-red"


def partidas(pgn, usuario):
    """lista de (color del bot, jugadas) de cada partida estándar"""
    out = []
    with open(pgn) as f:
        while (g := chess.pgn.read_game(f)) is not None:
            if g.headers.get("Variant", "Standard") != "Standard" or g.headers.get("FEN"):
                continue
            if g.headers.get("White", "").lower() == usuario.lower():
                color = chess.WHITE
            elif g.headers.get("Black", "").lower() == usuario.lower():
                color = chess.BLACK
            else:
                continue
            out.append((color, list(g.mainline_moves())[:JUGADAS_MAX]))
    return out


def contar(lista, libro):
    """cuántas veces le tocó jugar cada posición, siguiendo solo las partidas que respetan el libro"""
    veces, info = {}, {}
    for color, jugadas in lista:
        b = chess.Board()
        for j in jugadas:
            if b.turn == color:
                clave = "%016x" % chess.polyglot.zobrist_hash(b)
                veces[clave] = veces.get(clave, 0) + 1
                info.setdefault(clave, (b.fen(), b.ply()))
                if clave in libro and libro[clave][1] != j.uci():
                    break   # el bot jugó otra cosa: con el libro esta posición ya no sigue así
            b.push(j)
    return veces, info


def pensar(pgn, usuario, motor, segundos, minutos, path):
    libro = leer(path)
    lista = partidas(pgn, usuario)
    version = version_red(motor)
    print(f"{len(lista)} partidas, {len(libro)} posiciones en el libro, red {version}")
    fin = time.time() + minutos * 60
    eng = chess.engine.SimpleEngine.popen_uci(os.path.abspath(motor), cwd=os.path.dirname(os.path.abspath(motor)))
    eng.configure({"Threads": os.cpu_count() or 1, "Hash": 2048})
    nuevas = rehechas = 0
    while time.time() + segundos + 5 < fin:
        veces, info = contar(lista, libro)
        # primero las que faltan (las más jugadas y más cerca del principio); después las pensadas con otra red
        faltan = [c for c in veces if veces[c] >= VECES_MIN and c not in libro]
        viejas = [c for c in veces if veces[c] >= VECES_MIN and c in libro and libro[c][3] != version]
        # si sobra tiempo, también las que le tocaron una sola vez (pueden volver a salir)
        una = [c for c in veces if c not in libro and info[c][1] <= JUGADAS_MAX - 8]
        cola = faltan or viejas or una
        if not cola:
            break
        clave = min(cola, key=lambda c: (-veces[c], info[c][1]))
        fen = info[clave][0]
        b = chess.Board(fen)
        r = eng.play(b, chess.engine.Limit(time=segundos), info=chess.engine.INFO_SCORE)
        if r.move is None:
            continue
        antes = libro.get(clave)
        libro[clave] = [fen, r.move.uci(), int(segundos * 1000), version, time.strftime("%Y-%m-%d")]
        if antes:
            rehechas += 1
        else:
            nuevas += 1
        print(f"{veces[clave]:4d}x  {fen}  ->  {b.san(r.move)}  ({r.info.get('score')})"
              + (f"  [antes {antes[1]}]" if antes else ""), flush=True)
        guardar(path, libro)
    eng.quit()
    print(f"listo: {nuevas} posiciones nuevas, {rehechas} repensadas con la red nueva; libro con {len(libro)}")


def armar(path, salida):
    """escribe el libro en formato polyglot (lo lee lichess-bot)"""
    entradas = []
    for clave, (fen, jugada, *_r) in leer(path).items():
        b = chess.Board(fen)
        m = chess.Move.from_uci(jugada)
        if m not in b.legal_moves or "%016x" % chess.polyglot.zobrist_hash(b) != clave:
            print("salteo una entrada que no cuadra:", fen, jugada)
            continue
        hasta = m.to_square
        if b.is_castling(m):   # en polyglot el enroque es "rey a la casilla de la torre"
            hasta = chess.square(7 if chess.square_file(m.to_square) == 6 else 0, chess.square_rank(m.from_square))
        promo = {None: 0, chess.KNIGHT: 1, chess.BISHOP: 2, chess.ROOK: 3, chess.QUEEN: 4}[m.promotion]
        codigo = hasta | (m.from_square << 6) | (promo << 12)
        entradas.append(struct.pack(">QHHI", int(clave, 16), codigo, 1, 0))
    entradas.sort()
    with open(salida, "wb") as f:
        f.write(b"".join(entradas))
    print(f"libro polyglot con {len(entradas)} posiciones")


if __name__ == "__main__":
    if len(sys.argv) >= 7 and sys.argv[1] == "pensar":
        pensar(sys.argv[2], sys.argv[3], sys.argv[4], float(sys.argv[5]), float(sys.argv[6]),
               sys.argv[7] if len(sys.argv) > 7 else LIBRO)
    elif len(sys.argv) == 4 and sys.argv[1] == "armar":
        armar(sys.argv[2], sys.argv[3])
    else:
        sys.exit(__doc__)
