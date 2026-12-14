"""Banco fijo de errores graves: cuántas posiciones resuelve un motor con un tiempo fijo por jugada.

uso: banco_errores.py <motor> <ms por posición> <hilos> <banco.txt> [más bancos...]

Cada línea de un banco: FEN;evitar=<uci> (no debe jugar esa jugada) o FEN;buscar=<uci> (debe jugarla),
y después un texto libre con el origen. Las líneas con # son comentarios. Las posiciones repetidas se
cuentan una sola vez. Imprime una línea "BANCO resueltas/total" y el detalle de las que falla.
"""
import sys, os
import chess, chess.engine

motor, ms, hilos = os.path.abspath(sys.argv[1]), int(sys.argv[2]), int(sys.argv[3])
pos, vistas = [], set()
for ruta in sys.argv[4:]:
    if not os.path.exists(ruta): continue
    for linea in open(ruta):
        linea = linea.strip()
        if not linea or linea.startswith("#"): continue
        partes = linea.split(";")
        if len(partes) < 2 or "=" not in partes[1]: continue
        clave = (partes[0], partes[1])
        if clave in vistas: continue
        vistas.add(clave)
        tipo, uci = partes[1].split("=", 1)
        pos.append((partes[0], tipo.strip(), uci.strip(), ";".join(partes[2:]).strip()))

eng = chess.engine.SimpleEngine.popen_uci(motor, cwd=os.path.dirname(os.path.abspath(motor)))
eng.configure({"Threads": hilos, "Hash": 256})
bien, fallas = 0, []
for fen, tipo, uci, origen in pos:
    b = chess.Board(fen)
    eng.protocol.send_line("ucinewgame")
    r = eng.play(b, chess.engine.Limit(time=ms / 1000))
    jugo = r.move.uci() if r.move else "-"
    ok = (jugo != uci) if tipo == "evitar" else (jugo == uci)
    bien += ok
    if not ok: fallas.append(f"  falla: {origen or fen} ({tipo} {uci}, jugó {jugo})")
eng.quit()
print(f"BANCO {bien}/{len(pos)}")
for f in fallas: print(f)
