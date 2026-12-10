// MK Chess - reconoce la foto en segundo plano, asi la pagina no se traba mientras tanto
importScripts("foto.js?v=" + (new URLSearchParams(self.location.search).get("v") || ""));
onmessage = async (e) => {
  const { id, ancho, alto, pix } = e.data;
  try {
    const c = new OffscreenCanvas(ancho, alto);
    c.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(pix), ancho, alto), 0, 0);
    const res = await reconocerFoto(c);
    postMessage({ id, res });
  } catch (err) {
    postMessage({ id, error: String((err && err.message) || err) });
  }
};
