// MK Chess - receptor de partidas de voluntarios (Cloudflare Worker + base de datos D1)
//
// Se pega tal cual en el editor de Cloudflare. Necesita una base D1 conectada con el nombre DB.
//   POST /lote          un navegador voluntario manda partidas jugadas
//   GET  /lotes?desde=N el entrenamiento descarga los lotes nuevos (texto)
//   GET  /estado        cuántas partidas llegaron en las últimas 24 horas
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
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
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
      for (const r of results) out += `#LOTE ${r.id} ${r.version}\n${r.datos.endsWith("\n") ? r.datos : r.datos + "\n"}`;
      return resp(out, 200, "text/plain");
    }

    if (req.method === "GET" && url.pathname === "/estado") {
      const r = await env.DB.prepare("SELECT COALESCE(SUM(partidas), 0) AS p, COUNT(*) AS n FROM lotes WHERE fecha > ?")
        .bind(Date.now() - 86400000).first();
      return resp({ partidas_24h: r.p, lotes_24h: r.n });
    }

    return resp({ ok: true, servicio: "MK Chess voluntarios" });
  },
};
