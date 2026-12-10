// Datos públicos que necesita la app para conectar con Supabase (la clave anon/publishable es pública por diseño).
module.exports = (req, res) => {
  const url = process.env.SUPABASE_URL, key = process.env.SUPABASE_ANON_KEY;
  if (!url || !key) return res.status(500).json({ mensaje: "Faltan SUPABASE_URL o SUPABASE_ANON_KEY en Vercel." });
  res.setHeader("Cache-Control", "no-store");
  res.status(200).json({ url, key, iaMax: parseInt(process.env.IA_MAX_DIA || "40", 10) || 40,
    nube: !!(process.env.DIGI_WEBDAV_URL && process.env.DIGI_USER && process.env.DIGI_PASS) });
};
