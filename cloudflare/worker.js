// MK Chess - receptor de partidas de voluntarios (Cloudflare Worker + base de datos D1)
//
// Se pega tal cual en el editor de Cloudflare. Necesita una base D1 conectada con el nombre DB.
//   POST /lote          un navegador voluntario manda partidas jugadas
//   GET  /lotes?desde=N el entrenamiento descarga los lotes nuevos (texto)
//   GET  /estado        partidas de las últimas 24 horas, y cuántas personas y núcleos están ayudando ahora
//   POST /latido        la página de ayudar avisa cada minuto que sigue ayudando y con cuántos núcleos
//   POST /guardada      copia en la nube de una partida guardada por una persona (máximo 5, no se borran)
//   GET  /guardadas?clave=...  las partidas guardadas de esa persona (para recuperarlas en otro navegador)
//   POST /humana        una partida jugada por una persona contra el motor (solo jugadas, para aprender)
//   GET  /humanas?desde=N  el entrenamiento baja esas partidas (texto)
//   GET  /chesscom?ruta=player/USUARIO/games/...  pasa las partidas públicas de chess.com a la página de revisar
// (sin comillas invertidas a propósito: al copiar y pegar a veces se pierden y el código deja de andar)
// Nada de esto se usa sin verificar: el entrenamiento vuelve a jugar partidas al azar de cada lote
// y descarta el lote si alguna no coincide.

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};
const MAX_BYTES = 250000;     // un lote no puede pesar más de 250 KB
const DIAS_GUARDADO = 3;      // los lotes viejos se borran solos

function resp(cuerpo, estado = 200, tipo = "application/json") {
  return new Response(typeof cuerpo === "string" ? cuerpo : JSON.stringify(cuerpo), {
    status: estado, headers: { ...CORS, "Content-Type": tipo + "; charset=utf-8" },
  });
}

async function preparar(env) {
  await env.DB.prepare(
    "CREATE TABLE IF NOT EXISTS lotes (id INTEGER PRIMARY KEY AUTOINCREMENT, fecha INTEGER NOT NULL, " +
    "version INTEGER NOT NULL, partidas INTEGER NOT NULL, datos TEXT NOT NULL)").run();
  await env.DB.prepare(
    "CREATE TABLE IF NOT EXISTS guardadas (clave TEXT NOT NULL, id TEXT NOT NULL, fecha INTEGER NOT NULL, " +
    "partida TEXT NOT NULL, PRIMARY KEY (clave, id))").run();
  await env.DB.prepare(
    "CREATE TABLE IF NOT EXISTS activos (id TEXT PRIMARY KEY, nucleos INTEGER NOT NULL, visto INTEGER NOT NULL)").run();
  await env.DB.prepare(
    "CREATE TABLE IF NOT EXISTS humanas (id INTEGER PRIMARY KEY AUTOINCREMENT, fecha INTEGER NOT NULL, " +
    "fen TEXT NOT NULL, jugadas TEXT NOT NULL)").run();
}
const MAX_GUARDADAS = 5;
const claveOk = (c) => typeof c === "string" && /^[a-z0-9]{16,40}$/.test(c);

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
    // partidas públicas de chess.com (para la página de revisar, si el navegador no deja pedirlas directo)
    if (req.method === "GET" && url.pathname === "/chesscom") {
      const ruta = url.searchParams.get("ruta") || "";
      if (!/^player\/[a-z0-9_-]{2,40}\/games\/(archives|\d{4}\/\d{2})$/.test(ruta)) return resp({ error: "ruta inválida" }, 400);
      const r = await fetch("https://api.chess.com/pub/" + ruta, { headers: { "User-Agent": "MK Chess (revisar partidas)" } });
      return resp(await r.text(), r.status);
    }
    if (!env.DB) return resp({ error: "Falta conectar la base de datos D1 con el nombre DB" }, 500);
    await preparar(env);

    if (req.method === "POST" && url.pathname === "/lote") {
      const texto = await req.text();
      if (texto.length > MAX_BYTES) return resp({ error: "lote demasiado grande" }, 413);
      let d;
      try { d = JSON.parse(texto); } catch { return resp({ error: "JSON inválido" }, 400); }
      const version = Number(d.version), datos = String(d.datos || "");
      const partidas = (datos.match(/^#P \d+ (1\.0|0\.5|0\.0)$/gm) || []).length;
      // formato: lineas "#P semilla resultado" seguidas de "fen;puntos;resultado"
      const formatoOk = datos.split("\n").every((l) => l === "" || /^#P \d+ (1\.0|0\.5|0\.0)$/.test(l) ||
        /^[1-8pnbrqkPNBRQK\/]+ [wb] [KQkq-]+ [a-h1-8-]+ \d+ \d+;-?\d+;(1\.0|0\.5|0\.0)$/.test(l));
      if (!Number.isInteger(version) || version < 0 || !partidas || partidas > 500 || !formatoOk)
        return resp({ error: "lote con formato inválido" }, 400);
      await env.DB.prepare("INSERT INTO lotes (fecha, version, partidas, datos) VALUES (?, ?, ?, ?)")
        .bind(Date.now(), version, partidas, datos).run();
      if (Math.random() < 0.05)
        await env.DB.prepare("DELETE FROM lotes WHERE fecha < ?").bind(Date.now() - DIAS_GUARDADO * 86400000).run();
      return resp({ ok: true, partidas });
    }

    if (req.method === "GET" && url.pathname === "/lotes") {
      const desde = Math.max(0, parseInt(url.searchParams.get("desde") || "0", 10) || 0);
      const { results } = await env.DB.prepare(
        "SELECT id, version, datos FROM lotes WHERE id > ? ORDER BY id LIMIT 100").bind(desde).all();
      let out = "";
      for (const r of results) out += "#LOTE " + r.id + " " + r.version + "\n" + (r.datos.endsWith("\n") ? r.datos : r.datos + "\n");
      return resp(out, 200, "text/plain");
    }

    if (req.method === "POST" && url.pathname === "/guardada") {
      const texto = await req.text();
      if (texto.length > 20000) return resp({ error: "partida demasiado grande" }, 413);
      let d;
      try { d = JSON.parse(texto); } catch { return resp({ error: "JSON inválido" }, 400); }
      if (!claveOk(d.clave) || typeof d.id !== "string" || !/^[a-z0-9]{4,30}$/.test(d.id) ||
          typeof d.partida !== "string" || !/^[A-Za-z0-9_-]{10,19000}$/.test(d.partida))
        return resp({ error: "datos inválidos" }, 400);
      const ya = await env.DB.prepare("SELECT COUNT(*) AS n FROM guardadas WHERE clave = ?").bind(d.clave).first();
      const existe = await env.DB.prepare("SELECT 1 AS x FROM guardadas WHERE clave = ? AND id = ?").bind(d.clave, d.id).first();
      if (existe) return resp({ ok: true, ya: true });
      if (ya.n >= MAX_GUARDADAS) return resp({ error: "ya hay 5 partidas guardadas" }, 409);
      // nunca se reemplaza ni se borra una partida guardada
      await env.DB.prepare("INSERT OR IGNORE INTO guardadas (clave, id, fecha, partida) VALUES (?, ?, ?, ?)")
        .bind(d.clave, d.id, Date.now(), d.partida).run();
      return resp({ ok: true });
    }

    if (req.method === "GET" && url.pathname === "/guardadas") {
      const clave = url.searchParams.get("clave");
      if (!claveOk(clave)) return resp({ error: "clave inválida" }, 400);
      const { results } = await env.DB.prepare("SELECT id, fecha, partida FROM guardadas WHERE clave = ? ORDER BY fecha LIMIT 5").bind(clave).all();
      return resp({ guardadas: results });
    }

    if (req.method === "POST" && url.pathname === "/humana") {
      const texto = await req.text();
      if (texto.length > 8000) return resp({ error: "partida demasiado grande" }, 413);
      let d;
      try { d = JSON.parse(texto); } catch { return resp({ error: "JSON inválido" }, 400); }
      const fen = String(d.fen || ""), jugadas = String(d.jugadas || "");
      if (!/^[1-8pnbrqkPNBRQK\/]+ [wb] [KQkq-]+ [a-h1-8-]+ \d+ \d+$/.test(fen) ||
          !/^([a-h][1-8][a-h][1-8][qrbn]?)( [a-h][1-8][a-h][1-8][qrbn]?){9,599}$/.test(jugadas))
        return resp({ error: "partida inválida" }, 400);
      await env.DB.prepare("INSERT INTO humanas (fecha, fen, jugadas) VALUES (?, ?, ?)").bind(Date.now(), fen, jugadas).run();
      if (Math.random() < 0.05)
        await env.DB.prepare("DELETE FROM humanas WHERE fecha < ?").bind(Date.now() - DIAS_GUARDADO * 86400000).run();
      return resp({ ok: true });
    }

    if (req.method === "GET" && url.pathname === "/humanas") {
      const desde = Math.max(0, parseInt(url.searchParams.get("desde") || "0", 10) || 0);
      const { results } = await env.DB.prepare("SELECT id, fen, jugadas FROM humanas WHERE id > ? ORDER BY id LIMIT 300").bind(desde).all();
      let out = "";
      for (const r of results) out += "#ID " + r.id + "\n#H " + r.fen + "\n" + r.jugadas + "\n";
      return resp(out, 200, "text/plain");
    }

    if (req.method === "POST" && url.pathname === "/latido") {
      let d;
      try { d = JSON.parse(await req.text()); } catch { return resp({ error: "JSON inválido" }, 400); }
      const id = String(d.id || ""), nucleos = Number(d.nucleos);
      if (!/^[a-z0-9]{12,40}$/.test(id) || !Number.isInteger(nucleos) || nucleos < 1 || nucleos > 256)
        return resp({ error: "datos inválidos" }, 400);
      if (d.activo) {
        await env.DB.prepare("INSERT INTO activos (id, nucleos, visto) VALUES (?, ?, ?) " +
          "ON CONFLICT(id) DO UPDATE SET nucleos = excluded.nucleos, visto = excluded.visto").bind(id, nucleos, Date.now()).run();
      } else {
        await env.DB.prepare("DELETE FROM activos WHERE id = ?").bind(id).run();
      }
      if (Math.random() < 0.05)
        await env.DB.prepare("DELETE FROM activos WHERE visto < ?").bind(Date.now() - 3600000).run();
      return resp({ ok: true });
    }

    if (req.method === "GET" && url.pathname === "/estado") {
      const r = await env.DB.prepare("SELECT COALESCE(SUM(partidas), 0) AS p, COUNT(*) AS n FROM lotes WHERE fecha > ?")
        .bind(Date.now() - 86400000).first();
      // cuenta como ayudando ahora quien avisó en los últimos 2 minutos y medio
      const a = await env.DB.prepare("SELECT COUNT(*) AS personas, COALESCE(SUM(nucleos), 0) AS nucleos FROM activos WHERE visto > ?")
        .bind(Date.now() - 150000).first();
      return resp({ partidas_24h: r.p, lotes_24h: r.n, personas_ahora: a.personas, nucleos_ahora: a.nucleos });
    }

    return resp({ ok: true, servicio: "MK Chess voluntarios" });
  },
};
