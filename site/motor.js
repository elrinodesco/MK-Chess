// MK Chess - carga el motor WebAssembly (sirve en navegador, Web Worker y Node)
async function cargarMotor(bytes) {
  let memoria;
  const wasi = {
    environ_get: () => 0,
    environ_sizes_get: (cnt, size) => {
      const v = new DataView(memoria.buffer);
      v.setUint32(cnt, 0, true);
      v.setUint32(size, 0, true);
      return 0;
    },
    clock_time_get: (id, prec, out) => {
      const ns = BigInt(Math.round(performance.now() * 1e6));
      new DataView(memoria.buffer).setBigUint64(out, ns, true);
      return 0;
    },
    fd_close: () => 0,
    fd_fdstat_get: () => 0,
    fd_seek: () => 0,
    fd_write: (fd, iovs, n, written) => {
      const v = new DataView(memoria.buffer);
      let total = 0;
      for (let i = 0; i < n; i++) total += v.getUint32(iovs + i * 8 + 4, true);
      v.setUint32(written, total, true);
      return 0;
    },
    proc_exit: (c) => { throw new Error("proc_exit " + c); },
  };
  const { instance } = await WebAssembly.instantiate(bytes, { wasi_snapshot_preview1: wasi });
  const e = instance.exports;
  memoria = e.memory;
  if (e._initialize) e._initialize();
  e.engine_init();
  const enc = new TextEncoder(), dec = new TextDecoder();
  const escribir = (s) => {
    const b = enc.encode(s + "\0");
    new Uint8Array(memoria.buffer, e.buffer(), b.length).set(b);
  };
  const leer = (ptr) => {
    const m = new Uint8Array(memoria.buffer);
    let fin = ptr;
    while (m[fin]) fin++;
    return dec.decode(m.subarray(ptr, fin));
  };
  return {
    cargarPesos: (txt) => { escribir(txt); return e.load_weights() === 1; },
    // red neuronal (bytes de red.nnue): con ella, la evaluación la hace la red
    cargarRed: (bytes) => {
      const b = new Uint8Array(bytes), p = e.net_buffer(b.length);
      new Uint8Array(memoria.buffer, p, b.length).set(b);
      return e.load_net(b.length) === 1;
    },
    ponerFen: (fen) => { escribir(fen); return e.set_fen() === 1; },
    fen: () => leer(e.get_fen()),
    jugar: (uci) => { escribir(uci); return e.play_move() === 1; },
    deshacer: () => e.undo(),
    // ¿esa jugada deja al rival ahogado? (no cambia la posición)
    ahoga: (uci) => {
      escribir(uci);
      if (e.play_move() !== 1) return false;
      const si = e.status() === 2;
      e.undo();
      return si;
    },
    san: (uci) => { escribir(uci); return leer(e.san()); },
    legales: () => leer(e.legal_moves()).trim().split(" ").filter(Boolean),
    estado: () => e.status(),
    enJaque: () => e.in_check() === 1,
    partidaVoluntario: (hi, lo, nodos) => leer(e.volunteer_game(hi >>> 0, lo >>> 0, nodos)),
    // varias líneas: [{ puntos, profundidad, uci: [...], san: [...] }] (puntos desde el lado que mueve)
    analizar: (ms, lineas = 3) => leer(e.analyze(ms, lineas)).split("\n").filter(Boolean).map((t) => {
      const [p, d, u, ...sn] = t.split(" ");
      return { puntos: +p, profundidad: +d, uci: u.split(","), san: sn };
    }),
    // modo humano: { jugada, puntos, profundidad, mejor (la del modo IA), candidatas }
    pensarHumano: (ms) => {
      const sem = crypto.getRandomValues(new Uint32Array(2));
      const jugada = leer(e.think_human(ms, sem[0], sem[1] | 1));
      return { jugada, puntos: e.last_score(), profundidad: e.last_depth(), mejor: leer(e.human_best()), candidatas: e.human_candidates() };
    },
    // nivel de fuerza limitado (0 a 19): { jugada, puntos, profundidad }
    pensarNivel: (nivel) => {
      const sem = crypto.getRandomValues(new Uint32Array(2));
      return { jugada: leer(e.think_level(nivel, sem[0], sem[1] | 1)), puntos: e.last_score(), profundidad: e.last_depth() };
    },
    pensar: (ms, prof = 0) => ({ jugada: leer(e.think(ms, prof)), puntos: e.last_score(), profundidad: e.last_depth() }),
  };
}
if (typeof module !== "undefined") module.exports = { cargarMotor };
