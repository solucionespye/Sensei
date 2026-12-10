// Guarda y recupera archivos pequeños (imágenes del juego y notas de voz) en Digi Storage por WebDAV.
// Las credenciales de Digi viven solo en las variables de Vercel; la app nunca las ve.
const { err, need, usuario, fallo } = require("./_util");

const MAX = 4000000; // caracteres por archivo (el límite de Vercel es 4,5 MB por petición)
const listos = new Set();

// Digi Storage guarda tus archivos dentro de /dav/DIGIstorage. Si DIGI_WEBDAV_URL termina en /dav, se añade solo.
function raizDigi() {
  let raiz = need("DIGI_WEBDAV_URL").replace(/\/+$/, "");
  if (/^https?:\/\/digistorage\.es\/dav$/i.test(raiz)) raiz += "/DIGIstorage";
  return raiz;
}
function base() {
  const raiz = raizDigi();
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
  if (![200, 201, 204, 301, 302, 405].includes(r.status)) {
    console.error("Digi MKCOL", url, r.status);
    throw err(502, "digi_ruta", `Digi Storage no deja crear la carpeta (código ${r.status}). Revisa DIGI_WEBDAV_URL.`);
  }
  listos.add(url);
}
function nombreOk(n) {
  return typeof n === "string" && /^[A-Za-z0-9_.\-]{3,120}$/.test(n) && !n.includes("..");
}


// Diagnóstico: abre /api/nube?probar=1 en el navegador. Solo devuelve códigos HTTP y nombres de carpetas del servidor, nunca claves.
async function probar() {
  const hosts = ["https://digistorage.es/dav", raizDigi()]
    .map((h) => h.replace(/\/+$/, "")).filter((h, i, a) => a.indexOf(h) === i);
  const out = [];
  for (const h of hosts) {
    try {
      const r = await fetch(h + "/", { method: "PROPFIND", headers: cab({ Depth: "1" }), signal: AbortSignal.timeout(8000) });
      const t = (await r.text()).slice(0, 20000);
      const hrefs = [...t.matchAll(/<[^>]*href[^>]*>([^<]+)</gi)].map((m) => decodeURIComponent(m[1])).slice(0, 8);
      out.push({ url: h, codigo: r.status, contenido: hrefs });
    } catch (e) {
      out.push({ url: h, error: String((e && e.message) || e) });
    }
  }
  return out;
}

module.exports = async (req, res) => {
  if (req.method === "GET" && req.query && req.query.probar) {
    try { return res.status(200).json({ configurada: raizDigi(), pruebas: await probar() }); }
    catch (e) { return fallo(res, e); }
  }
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
    if (!r.ok) {
      console.error("Digi PUT", dir, r.status);
      throw err(502, "digi", `Digi Storage no guardó el archivo (código ${r.status}).`);
    }
    res.status(200).json({ ok: true });
  } catch (e) {
    fallo(res, e);
  }
};
