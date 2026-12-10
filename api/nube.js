// Guarda y recupera archivos pequeños (imágenes del juego y notas de voz) en Digi Storage por WebDAV.
// Las credenciales de Digi viven solo en las variables de Vercel; la app nunca las ve.
const { err, need, usuario, fallo } = require("./_util");

const MAX = 4000000; // caracteres por archivo (el límite de Vercel es 4,5 MB por petición)
const listos = new Set();

function base() {
  const raiz = need("DIGI_WEBDAV_URL").replace(/\/+$/, "");
  const carpeta = (process.env.DIGI_CARPETA || "Sensei").replace(/[^\w .\-]/g, "");
  return raiz + "/" + encodeURIComponent(carpeta);
}
function cab(extra) {
  const k = Buffer.from(need("DIGI_USER") + ":" + need("DIGI_PASS")).toString("base64");
  return { Authorization: "Basic " + k, ...extra };
}
async function mkcol(url) {
  if (listos.has(url)) return;
  const r = await fetch(url, { method: "MKCOL", headers: cab() });
  // 201 creada; 405 (o 301/409 según el servidor) si ya existe
  if (r.status === 401 || r.status === 403) throw err(502, "digi_acceso", "Digi Storage rechazó las credenciales. Revisa DIGI_USER y DIGI_PASS en Vercel.");
  if (r.status >= 500) throw err(502, "digi", "Digi Storage no responde ahora mismo.");
  listos.add(url);
}
function nombreOk(n) {
  return typeof n === "string" && /^[A-Za-z0-9_.\-]{3,120}$/.test(n) && !n.includes("..");
}

module.exports = async (req, res) => {
  try {
    const uid = await usuario(req);
    const dir = base() + "/" + encodeURIComponent(uid);
    if (req.method === "GET") {
      const nombre = req.query && req.query.nombre;
      if (!nombreOk(nombre)) throw err(400, "nombre", "Nombre de archivo no válido.");
      const r = await fetch(dir + "/" + nombre, { headers: cab() });
      if (r.status === 404) throw err(404, "no_existe", "El archivo no está en la nube.");
      if (r.status === 401 || r.status === 403) throw err(502, "digi_acceso", "Digi Storage rechazó las credenciales.");
      if (!r.ok) throw err(502, "digi", "Digi Storage no respondió bien.");
      return res.status(200).json({ datos: await r.text() });
    }
    if (req.method !== "POST") {
      res.setHeader("Allow", "GET, POST");
      return res.status(405).json({ mensaje: "Método no permitido." });
    }
    const b = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};
    if (!nombreOk(b.nombre)) throw err(400, "nombre", "Nombre de archivo no válido.");
    if (b.op === "del") {
      const r = await fetch(dir + "/" + b.nombre, { method: "DELETE", headers: cab() });
      if (!r.ok && r.status !== 404) throw err(502, "digi", "No se pudo borrar en Digi Storage.");
      return res.status(200).json({ ok: true });
    }
    if (b.op !== "put") throw err(400, "op", "Operación no válida.");
    if (typeof b.datos !== "string" || !b.datos.startsWith("data:")) throw err(400, "datos", "Contenido no válido.");
    if (b.datos.length > MAX) throw err(413, "grande", "El archivo es demasiado grande para la nube.");
    await mkcol(base());
    await mkcol(dir);
    const r = await fetch(dir + "/" + b.nombre, { method: "PUT", headers: cab({ "Content-Type": "text/plain" }), body: b.datos });
    if (r.status === 401 || r.status === 403) throw err(502, "digi_acceso", "Digi Storage rechazó las credenciales.");
    if (!r.ok) throw err(502, "digi", "Digi Storage no guardó el archivo.");
    res.status(200).json({ ok: true });
  } catch (e) {
    fallo(res, e);
  }
};
