import sys, chess, chess.pgn, chess.engine
f = open(sys.argv[1]); eng = chess.engine.SimpleEngine.popen_uci("./mkchess"); eng.configure({"Threads": 4, "Hash": 512})
while (g := chess.pgn.read_game(f)) is not None:
    h = g.headers; yo = chess.WHITE if h["White"] == "MK_CHESS_BOT" else chess.BLACK
    perdi = h["Result"] == ("0-1" if yo == chess.WHITE else "1-0")
    if not perdi: continue
    print("=====", h["Site"], h["White"], h["Black"], h["Result"], h.get("Termination"))
    b = g.board(); node = g
    while node.variations:
        nxt = node.variations[0]; mv = nxt.move
        info = eng.analyse(b, chess.engine.Limit(time=1.5))
        ev = info["score"].pov(yo).score(mate_score=10000)
        best = info.get("pv", [None])[0]
        quien = "BOT " if b.turn == yo else "riv "
        print(f"{b.fullmove_number}{'.' if b.turn else '...'} {quien}{b.san(mv):7s} mejor {b.san(best) if best else '-':7s} eval_bot {ev:+6d} reloj {nxt.clock()}")
        b.push(mv); node = nxt
eng.quit()
