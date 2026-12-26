// Activa el modo sin conexión (ver sw.js) y avisa en qué estado está. Lo que se muestra se comprueba archivo por archivo.
(() => {
  const VER = document.currentScript.dataset.version || "", caja = document.getElementById("offInfo");
  const decir = (t) => { if (caja) caja.textContent = t; };
  // franja arriba de todo cuando no hay internet (no tapa nada)
  const cartel = document.createElement("div");
  cartel.id = "sinInternet"; cartel.setAttribute("role", "status"); cartel.hidden = true;
  cartel.textContent = "Sin internet: podés seguir jugando";
  cartel.style.cssText = "background:#f3c34d;color:#2a1f00;font:700 13px system-ui,sans-serif;padding:4px 12px;text-align:center";
  document.body.prepend(cartel);

  if (!("serviceWorker" in navigator) || !VER || VER.startsWith("__")) { decir("Este navegador no permite guardar la página para usarla sin internet."); return; }
  const sw = navigator.serviceWorker;
  let lista = false, turno = 0;
  const pintar = () => { cartel.hidden = navigator.onLine || !lista; };
  async function revisar() {
    const reg = await sw.getRegistration(), activo = reg && reg.active, mio = ++turno;
    if (!activo) return;
    const canal = new MessageChannel();
    canal.port1.onmessage = (e) => {
      if (mio !== turno) return;
      lista = e.data.lista; pintar();
      decir(lista ? "✓ Lista: MK Chess y todos los rivales están guardados en este aparato. Podés jugar sin internet."
        : `Todavía faltan guardar ${e.data.faltan} archivos. Se completa solo cuando hay internet.`);
    };
    activo.postMessage("estado", [canal.port2]);
  }
  addEventListener("online", () => { pintar(); revisar().catch(() => {}); });
  addEventListener("offline", pintar);
  sw.addEventListener("controllerchange", () => revisar().catch(() => {}));
  decir("Guardando MK Chess en este aparato… (la primera vez tarda un poco)");
  sw.register("sw.js", { updateViaCache: "none" }).then((reg) => {
    const nuevo = reg.installing;
    if (nuevo && !reg.active) nuevo.addEventListener("statechange", () => {
      if (nuevo.state === "redundant" && !reg.active) decir("No se pudo terminar de guardar. Se vuelve a intentar la próxima vez que abras la página con internet.");
    });
    // pide que el navegador no borre lo guardado cuando falta espacio
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  }).catch(() => { if (navigator.onLine) decir("No se pudo guardar la página para usarla sin internet."); });
  revisar().catch(() => {});
})();
