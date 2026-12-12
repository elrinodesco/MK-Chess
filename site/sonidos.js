// Sonidos del tablero, hechos acá mismo con el navegador (Web Audio): no se usa ningún archivo de audio de otra página.
// Imitan el estilo de chess.com: un "toc" de madera al apoyar la pieza, un "clac" más seco al comer,
// un toque agudo en el jaque, dos golpes en el enroque y un acorde corto al empezar y terminar la partida.
// Se puede apagar con el botón del parlante (se guarda en este navegador).
const Sonido = (() => {
  const CLAVE = "mkchess_sonido";
  let ctx = null, salida = null;  // salida: volumen general → parlante
  const activo = () => { try { return localStorage.getItem(CLAVE) !== "0"; } catch (e) { return true; } };

  function contexto() {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
      // volumen general (medido: el golpe más fuerte, comer, llega a 0,9 sin saturar)
      salida = ctx.createGain(); salida.gain.value = 0.8; salida.connect(ctx.destination);
    }
    if (ctx.state === "suspended") ctx.resume().catch(() => {});
    return ctx;
  }
  // el iPhone solo deja sonar audio después de que la persona toca la pantalla
  function destrabar() {
    const c = contexto(); if (!c) return;
    const b = c.createBuffer(1, 1, 22050), s = c.createBufferSource(); s.buffer = b; s.connect(c.destination); s.start(0);
  }
  if (typeof window !== "undefined") ["pointerdown", "touchend", "keydown"].forEach((ev) => window.addEventListener(ev, destrabar, { passive: true }));

  let ruidoBuf = null;
  function ruido(c) {
    if (!ruidoBuf) {
      ruidoBuf = c.createBuffer(1, Math.floor(c.sampleRate * 0.25), c.sampleRate);
      const d = ruidoBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    return ruidoBuf;
  }

  // Un golpe de madera: un chasquido corto de ruido filtrado (el contacto) más varias resonancias
  // que se apagan rápido (el cuerpo de la pieza y del tablero).
  //   modos: [[frecuencia Hz, volumen, duración s], ...]   chasquido: { f, q, vol, dur }
  function golpe(c, t, { modos, chasquido, vol = 1 }) {
    const g = c.createGain(); g.gain.value = vol; g.connect(salida);
    for (const [f, a, d] of modos) {
      const o = c.createOscillator(), e = c.createGain();
      o.type = "sine"; o.frequency.setValueAtTime(f * 1.04, t); o.frequency.exponentialRampToValueAtTime(f, t + 0.02);
      e.gain.setValueAtTime(0.0001, t); e.gain.exponentialRampToValueAtTime(a, t + 0.0015); e.gain.exponentialRampToValueAtTime(0.0001, t + d);
      o.connect(e); e.connect(g); o.start(t); o.stop(t + d + 0.02);
    }
    if (chasquido) {
      const s = c.createBufferSource(), bp = c.createBiquadFilter(), e = c.createGain();
      s.buffer = ruido(c); bp.type = "bandpass"; bp.frequency.value = chasquido.f; bp.Q.value = chasquido.q;
      e.gain.setValueAtTime(chasquido.vol, t); e.gain.exponentialRampToValueAtTime(0.0001, t + chasquido.dur);
      s.connect(bp); bp.connect(e); e.connect(g); s.start(t, Math.random() * 0.1); s.stop(t + chasquido.dur + 0.01);
    }
  }
  // una nota suave tipo marimba, para el principio y el final de la partida
  function nota(c, t, f, vol, dur) {
    const g = c.createGain(); g.connect(salida);
    for (const [m, a] of [[1, 1], [4, 0.18], [10, 0.05]]) {
      const o = c.createOscillator(), e = c.createGain(); o.type = "sine"; o.frequency.value = f * m;
      e.gain.setValueAtTime(0.0001, t); e.gain.exponentialRampToValueAtTime(vol * a, t + 0.006); e.gain.exponentialRampToValueAtTime(0.0001, t + dur / m ** 0.5);
      o.connect(e); e.connect(g); o.start(t); o.stop(t + dur + 0.05);
    }
  }

  const TOC = (tono) => ({ vol: 0.9, modos: [[170 * tono, 0.55, 0.05], [610 * tono, 0.5, 0.07], [1380 * tono, 0.22, 0.045], [2650 * tono, 0.08, 0.025]],
    chasquido: { f: 3200 * tono, q: 0.9, vol: 0.35, dur: 0.012 } });
  const CLAC = { vol: 1, modos: [[230, 0.5, 0.045], [880, 0.55, 0.08], [1720, 0.4, 0.06], [3300, 0.18, 0.04]],
    chasquido: { f: 4200, q: 0.7, vol: 0.75, dur: 0.022 } };

  const sonidos = {
    mover(c, t, propia) { golpe(c, t, TOC(propia ? 1 : 0.9)); },
    comer(c, t) { golpe(c, t, CLAC); golpe(c, t + 0.028, { ...TOC(1.1), vol: 0.45 }); },
    jaque(c, t) {
      golpe(c, t, TOC(1));
      golpe(c, t + 0.012, { vol: 0.6, modos: [[1568, 0.4, 0.22], [3136, 0.12, 0.1], [4700, 0.05, 0.05]], chasquido: { f: 5000, q: 1.2, vol: 0.25, dur: 0.01 } });
    },
    enroque(c, t) { golpe(c, t, TOC(1)); golpe(c, t + 0.11, TOC(0.94)); },
    coronar(c, t) {
      golpe(c, t, TOC(1));
      nota(c, t + 0.07, 784, 0.4, 0.35); nota(c, t + 0.15, 1175, 0.36, 0.45);
    },
    empezar(c, t) { nota(c, t, 659, 0.6, 0.6); nota(c, t + 0.13, 988, 0.55, 0.8); },
    terminar(c, t) { nota(c, t, 988, 0.55, 0.6); nota(c, t + 0.15, 784, 0.55, 0.6); nota(c, t + 0.3, 523, 0.6, 1.0); },
    ilegal(c, t) { golpe(c, t, { vol: 1.1, modos: [[140, 0.5, 0.09], [300, 0.25, 0.07]] }); golpe(c, t + 0.1, { vol: 1.1, modos: [[140, 0.5, 0.09], [300, 0.25, 0.07]] }); },
  };

  function tocar(nombre, ...extra) {
    if (!activo()) return;
    try { const c = contexto(); if (c && salida) sonidos[nombre](c, c.currentTime + 0.005, ...extra); } catch (e) {}
  }
  // el sonido que corresponde a una jugada, según su notación (SAN): Cxe5, O-O, e8=D+, Tf7#…
  function jugada(san, propia = true) {
    if (!san) return;
    if (/[+#]/.test(san)) tocar("jaque");
    else if (/=/.test(san)) tocar("coronar");
    else if (/^O-O|^0-0/.test(san)) tocar("enroque");
    else if (/x/.test(san)) tocar("comer");
    else tocar("mover", propia);
  }
  function encender(si) { try { localStorage.setItem(CLAVE, si ? "1" : "0"); } catch (e) {} if (si) tocar("mover", true); }
  return { tocar, jugada, activo, encender, _sonidos: sonidos };
})();
if (typeof module !== "undefined") module.exports = Sonido;
