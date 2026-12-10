// Servicio del bot de Telegram de Sensei.
//  - POST (desde la app): guarda la copia de horario, avisos y exámenes. Con "probar": manda un mensaje de prueba.
//  - GET  (desde un programador, p. ej. cron-job.org cada 5 minutos): envía los avisos que toquen ahora.
// Ambas peticiones llevan la cabecera  Authorization: Bearer <BOT_KEY>.
// El token de Telegram vive solo en las variables de Vercel; la app nunca lo ve.
const crypto = require("crypto");
const { err, need, claveServicio, fallo } = require("./_util");

const VENTANA = 180; // minutos de margen para enviar un aviso si el programador se retrasa
const CLAVE = "principal";

function cors(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Cache-Control", "no-store");
}
function autorizar(req) {
  const cab = req.headers.authorization || "";
  const tok = cab.startsWith("Bearer ") ? cab.slice(7) : "";
  const a = Buffer.from(tok), b = Buffer.from(need("BOT_KEY"));
  if (!tok || a.length !== b.length || !crypto.timingSafeEqual(a, b)) throw err(401, "clave", "La clave no coincide con BOT_KEY.");
}
function rest(ruta) {
  return need("SUPABASE_URL").replace(/\/+$/, "") + "/rest/v1/" + ruta;
}
async function leer() {
  const r = await fetch(rest("bot_datos?clave=eq." + CLAVE + "&select=datos,avisos"), { headers: claveServicio() });
  if (!r.ok) throw err(502, "bd", "No se pudo leer la base de datos. ¿Has ejecutado supabase.sql?");
  const f = await r.json();
  return f[0] || null;
}
async function escribir(campos) {
  const r = await fetch(rest("bot_datos?on_conflict=clave"), {
    method: "POST",
    headers: { ...claveServicio(), "Content-Type": "application/json", Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify({ clave: CLAVE, ...campos }),
  });
  if (!r.ok) throw err(502, "bd", "No se pudo guardar en la base de datos. ¿Has ejecutado supabase.sql?");
}
async function telegram(texto) {
  const r = await fetch("https://api.telegram.org/bot" + need("TELEGRAM_TOKEN") + "/sendMessage", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: need("TELEGRAM_CHAT_ID"), text: texto }),
  });
  if (!r.ok) {
    const j = await r.json().catch(() => ({}));
    throw err(502, "telegram", "Telegram rechazó el mensaje: " + (j.description || r.status));
  }
}
// Fecha y hora actuales en Madrid
function ahora() {
  const p = {};
  new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Madrid", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", weekday: "short", hourCycle: "h23" })
    .formatToParts(new Date()).forEach((x) => (p[x.type] = x.value));
  const sem = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 }[p.weekday];
  return { fecha: p.year + "-" + p.month + "-" + p.day, min: +p.hour * 60 + +p.minute, sem };
}
function minutos(hhmm) {
  const m = /^(\d{1,2}):(\d{2})/.exec(hhmm || "");
  return m ? +m[1] * 60 + +m[2] : null;
}
function toca(ya, hora) {
  const h = minutos(hora);
  return h !== null && ya.min >= h && ya.min <= h + VENTANA;
}
function dias(desde, hasta) {
  return Math.round((Date.parse(hasta + "T00:00:00Z") - Date.parse(desde + "T00:00:00Z")) / 86400000);
}
const MES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
function corta(f) { return +f.slice(8) + " " + MES[+f.slice(5, 7) - 1]; }

function textoExamenes(datos, ya) {
  const semanal = ya.sem === (+(datos.aviso_examen && datos.aviso_examen.dia_semana) || 1);
  const tope = semanal ? 14 : 7; // el día del aviso semanal, hasta 14 días; el resto de días, solo la última semana
  const lista = (datos.examenes || [])
    .filter((e) => e && /^\d{4}-\d{2}-\d{2}$/.test(e.fecha || ""))
    .map((e) => ({ ...e, d: dias(ya.fecha, e.fecha) }))
    .filter((e) => e.d >= 0 && e.d <= tope)
    .sort((a, b) => a.d - b.d);
  if (!lista.length) return "";
  return "📚 Próximos exámenes\n" + lista.map((e) => "• " + corta(e.fecha) + " · " + e.asignatura + (e.tipo ? " (" + e.tipo + ")" : "") + " — " + (e.d === 0 ? "hoy" : e.d === 1 ? "mañana" : "en " + e.d + " días")).join("\n");
}

async function avisar() {
  const fila = await leer();
  if (!fila || !fila.datos) return { enviados: [], nota: "Aún no hay datos: abre la app y pulsa «Enviar al bot ahora»." };
  const datos = fila.datos, avisos = { ...(fila.avisos || {}) }, ya = ahora(), enviados = [];

  // Aviso diario (horario del día; el texto lo prepara la app y cubre 21 días)
  const ad = datos.aviso_diario || {}, kd = "d:" + ya.fecha;
  if (ad.activo && !avisos[kd] && toca(ya, ad.hora) && datos.diarios && ya.fecha in datos.diarios) {
    const t = datos.diarios[ya.fecha];
    if (t) { await telegram(t); enviados.push("diario"); }
    avisos[kd] = 1; // también si es festivo (null): no se envía nada y no se vuelve a comprobar
  }
  // Avisos de transporte
  for (const a of datos.avisos || []) {
    const k = "t:" + a.id + ":" + a.fecha;
    if (a.fecha === ya.fecha && !avisos[k] && toca(ya, a.hora) && a.texto) {
      await telegram("🚌 " + a.texto); enviados.push("transporte:" + a.id); avisos[k] = 1;
    }
  }
  // Exámenes
  const ke = "e:" + ya.fecha;
  if (!avisos[ke] && toca(ya, (datos.aviso_examen || {}).hora || "08:00")) {
    const t = textoExamenes(datos, ya);
    if (t) { await telegram(t); enviados.push("examenes"); }
    avisos[ke] = 1;
  }
  // Limpieza de marcas antiguas
  for (const k of Object.keys(avisos)) {
    const f = (/\d{4}-\d{2}-\d{2}/.exec(k) || [])[0];
    if (f && dias(f, ya.fecha) > 40) delete avisos[k];
  }
  await escribir({ avisos });
  return { enviados };
}

module.exports = async (req, res) => {
  cors(res);
  if (req.method === "OPTIONS") return res.status(204).end();
  try {
    autorizar(req);
    if (req.method === "GET") return res.status(200).json({ ok: true, ...(await avisar()) });
    if (req.method !== "POST") throw err(405, "metodo", "Método no permitido.");
    const d = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};
    if (!d || typeof d !== "object" || !d.aviso_diario) throw err(400, "datos", "Los datos recibidos no son válidos.");
    const probar = !!d.probar;
    delete d.probar;
    await escribir({ datos: d, actualizado: new Date().toISOString() });
    let telegramEstado = "";
    if (probar) {
      const n = Object.values(d.diarios || {}).filter(Boolean).length;
      await telegram("✅ Sensei está conectado con este chat.\nAviso diario " + (d.aviso_diario.activo ? "a las " + d.aviso_diario.hora : "desactivado") + ". Mensajes preparados: " + n + ".");
      telegramEstado = "mensaje de prueba enviado a Telegram";
    }
    return res.status(200).json({ ok: true, telegram: telegramEstado });
  } catch (e) {
    if (e instanceof SyntaxError) e = err(400, "datos", "Los datos recibidos no son válidos.");
    return fallo(res, e);
  }
};
