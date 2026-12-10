// Utilidades compartidas por las funciones de /api (el guion bajo evita que Vercel lo publique como función).
function err(status, code, mensaje) {
  return Object.assign(new Error(mensaje), { status, code, mensaje });
}
function need(nombre) {
  const v = process.env[nombre];
  if (!v) throw err(500, "config", "Falta la variable " + nombre + " en Vercel.");
  return v;
}
// Las claves nuevas de Supabase (sb_secret_...) van solo en apikey; las antiguas (JWT) también en Authorization.
function claveServicio() {
  const k = need("SUPABASE_SERVICE_KEY");
  const h = { apikey: k };
  if (k.startsWith("eyJ")) h.Authorization = "Bearer " + k;
  return h;
}
// Comprueba el token de sesión que manda la app y devuelve el id del usuario.
async function usuario(req) {
  const cab = req.headers.authorization || "";
  const tok = cab.startsWith("Bearer ") ? cab.slice(7) : "";
  if (!tok) throw err(401, "sin_sesion", "Inicia sesión para continuar.");
  const r = await fetch(need("SUPABASE_URL").replace(/\/+$/, "") + "/auth/v1/user", {
    headers: { apikey: need("SUPABASE_ANON_KEY"), Authorization: "Bearer " + tok },
  });
  if (!r.ok) throw err(401, "sesion_invalida", "Tu sesión ha caducado. Vuelve a iniciar sesión.");
  const u = await r.json();
  if (!u || !u.id) throw err(401, "sesion_invalida", "Tu sesión ha caducado. Vuelve a iniciar sesión.");
  return u.id;
}
function fallo(res, e) {
  const status = e && e.status ? e.status : 500;
  if (!e || !e.status) console.error(e);
  res.status(status).json({ codigo: (e && e.code) || "error", mensaje: (e && e.mensaje) || "Ha ocurrido un error. Inténtalo de nuevo." });
}
module.exports = { err, need, claveServicio, usuario, fallo };
