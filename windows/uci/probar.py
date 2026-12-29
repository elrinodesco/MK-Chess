# Prueba el motor UCI en Windows como lo usa un programa de ajedrez (python-chess hace de programa).
# Uso: probar.py <exe> <nodos que tiene que dar bench>
import subprocess, sys, time, chess, chess.engine
exe, nodos = sys.argv[1], sys.argv[2]
r = subprocess.run([exe], input="bench\nquit\n", capture_output=True, text=True, timeout=60)
print(r.stdout.strip().splitlines()[-1])
assert r.returncode == 0 and f"Nodos: {nodos} " in r.stdout, "no juega igual que la versión de Linux (¿red distinta?)"
with chess.engine.SimpleEngine.popen_uci(exe) as m:
    print(m.id)
    m.configure({"Hash": 128, "Threads": 2})
    i = m.analyse(chess.Board("6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1"), chess.engine.Limit(depth=6))
    assert i["score"].white().mate() == 1, i
    t = chess.Board(); reloj = [10.0, 10.0]
    while not t.is_game_over(claim_draw=True) and t.ply() < 160:
        t0 = time.time()
        j = m.play(t, chess.engine.Limit(white_clock=reloj[0], black_clock=reloj[1], white_inc=.1, black_inc=.1)).move
        k = 0 if t.turn else 1; reloj[k] += .1 - (time.time() - t0)
        assert reloj[k] > 0, "perdió por tiempo"
        t.push(j)
    print("partida:", t.ply(), "jugadas,", t.result(claim_draw=True), "relojes", reloj)
print("OK: UCI en Windows")
