// Esfera Rooms · servidor local (sin dependencias). Uso: node server.js
// El administrador ejecuta esto en su computadora; los demás entran por la IP que se muestra (misma red).
const http = require("http");
const fs = require("fs");
const path = require("path");
const os = require("os");
const crypto = require("crypto");

const PORT = parseInt(process.env.PORT, 10) || 3000;
const DATA = path.join(__dirname, "data");
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || String(crypto.randomInt(100000, 1000000));
fs.mkdirSync(DATA, { recursive: true });

/* ---------- Base de datos: un archivo JSON por partida ---------- */
const rooms = new Map();
for (const f of fs.readdirSync(DATA)) {
  if (!/^[A-Z0-9]{6}\.json$/.test(f)) continue;
  try { const r = JSON.parse(fs.readFileSync(path.join(DATA, f), "utf8")); rooms.set(r.code, r); } catch { console.warn("Archivo dañado, se omite:", f); }
}
function save(room) {
  const file = path.join(DATA, room.code + ".json");
  fs.writeFileSync(file + ".tmp", JSON.stringify(room));
  fs.renameSync(file + ".tmp", file);
}

/* ---------- Lógica ---------- */
const IMG_OK = (s) => typeof s === "string" && s.startsWith("data:image/jpeg;base64,") && s.length < 400000 && /^[A-Za-z0-9+/=]+$/.test(s.slice(23));
const photoList = (room) => Object.entries(room.photos).map(([pid, p]) => ({ pid, id: p.id, img: p.img, name: room.players[pid]?.name }));

function top10(room) {
  return photoList(room).map((p) => {
    const sc = Object.values(room.votes).map((v) => v[p.id]).filter(Boolean);
    return { name: p.name, img: p.img, votes: sc.length, avg: sc.length ? Math.round((sc.reduce((a, b) => a + b, 0) / sc.length) * 100) / 100 : 0 };
  }).sort((a, b) => b.avg - a.avg || b.votes - a.votes).slice(0, 10);
}
function stateFor(room, pid) {
  return {
    rev: room.rev, name: room.name, status: room.status, max: room.max,
    count: Object.keys(room.players).length, uploaded: Object.keys(room.photos).length,
    me: room.players[pid]?.name, mine: room.photos[pid]?.img || null,
    others: room.status === "voting" ? photoList(room).filter((p) => p.pid !== pid).map((p) => ({ id: p.id, img: p.img, score: room.votes[pid]?.[p.id] || 0 })) : null,
    results: room.status === "closed" ? top10(room) : null,
  };
}
const summary = (r) => ({ code: r.code, name: r.name, max: r.max, status: r.status, created: r.created, count: Object.keys(r.players).length, uploaded: Object.keys(r.photos).length });
const adminView = (r) => ({
  ...summary(r), top: r.status === "open" ? [] : top10(r),
  players: Object.entries(r.players).map(([pid, p]) => ({ name: p.name, hasPhoto: !!r.photos[pid] })),
  photos: photoList(r).map((p) => ({ img: p.img, name: p.name })),
});

/* ---------- HTTP ---------- */
class HttpError extends Error { constructor(code, msg) { super(msg); this.code = code; } }
const send = (res, code, obj) => { const b = JSON.stringify(obj); res.writeHead(code, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }); res.end(b); };
const body = (req) => new Promise((resolve, reject) => {
  let n = 0; const chunks = [];
  req.on("data", (c) => { n += c.length; if (n > 600_000) { reject(new HttpError(413, "Demasiado grande")); req.destroy(); } else chunks.push(c); });
  req.on("end", () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks)) : {}); } catch { reject(new HttpError(400, "JSON inválido")); } });
});

const tokens = new Set();
const fails = new Map(); // ip -> [timestamps]
const eq = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const newCode = () => { for (;;) { const c = Array.from(crypto.randomBytes(6), (b) => "ABCDEFGHJKMNPQRSTUVWXYZ23456789"[b % 31]).join(""); if (!rooms.has(c)) return c; } };
const isPid = (s) => typeof s === "string" && /^[0-9a-f-]{36}$/.test(s);

const FILES = { "/": ["index.html", "text/html; charset=utf-8"], "/index.html": ["index.html", "text/html; charset=utf-8"], "/style.css": ["style.css", "text/css; charset=utf-8"], "/app.js": ["app.js", "text/javascript; charset=utf-8"], "/vendor/qrcode.js": ["vendor/qrcode.js", "text/javascript; charset=utf-8"] };

function lanIps() {
  // Prioriza redes domésticas (192.168.x.y, 10.x, 172.16-31) y deja al final VPN/adaptadores virtuales (terminan en .1 o rangos públicos).
  const rank = (ip) => {
    const [a, b, , d] = ip.split(".").map(Number);
    const priv = a === 192 && b === 168 ? 0 : a === 10 ? 1 : a === 172 && b >= 16 && b <= 31 ? 2 : 3;
    return priv + (d === 1 ? 4 : 0);
  };
  let found = [];
  try { // en Termux/Android os.networkInterfaces() puede lanzar un error
    found = Object.values(os.networkInterfaces()).flat().filter((i) => i && i.family === "IPv4" && !i.internal).map((i) => i.address).sort((x, y) => rank(x) - rank(y));
  } catch {}
  const manual = (process.env.HOST_IP || "").split(",").map((s) => s.trim()).filter((s) => /^\d{1,3}(\.\d{1,3}){3}$/.test(s));
  // Si no se detecta nada (típico en el celular con punto de acceso), se ofrecen las IP habituales del hotspot.
  const hotspot = found.length ? [] : ["192.168.43.1", "172.20.10.1", "192.168.137.1"];
  return [...new Set([...manual, ...found, ...hotspot])];
}

async function api(req, res, url) {
  const p = url.pathname, m = req.method;
  const ip = req.socket.remoteAddress;
  if (p === "/api/ping") return send(res, 200, { ok: true, ips: lanIps(), port: PORT });

  if (p === "/api/admin/login" && m === "POST") {
    const now = Date.now(), recent = (fails.get(ip) || []).filter((t) => now - t < 60_000);
    if (recent.length >= 5) throw new HttpError(429, "Demasiados intentos, espera un minuto");
    const { password } = await body(req);
    if (!eq(password ?? "", ADMIN_PASSWORD)) { recent.push(now); fails.set(ip, recent); throw new HttpError(401, "Contraseña incorrecta"); }
    const token = crypto.randomUUID(); tokens.add(token);
    return send(res, 200, { token });
  }

  if (p.startsWith("/api/admin/")) {
    if (!tokens.has(req.headers["x-admin"])) throw new HttpError(401, "No autorizado");
    let mt;
    if (p === "/api/admin/rooms" && m === "GET") return send(res, 200, [...rooms.values()].sort((a, b) => b.created - a.created).map(summary));
    if (p === "/api/admin/rooms" && m === "POST") {
      const { name, max } = await body(req);
      const n = parseInt(max, 10), nm = String(name || "").trim().slice(0, 60);
      if (!nm || !(n >= 2 && n <= 200)) throw new HttpError(400, "Nombre y jugadores (2–200)");
      const room = { code: newCode(), name: nm, max: n, status: "open", created: Date.now(), rev: 1, players: {}, photos: {}, votes: {} };
      rooms.set(room.code, room); save(room);
      return send(res, 200, adminView(room));
    }
    if ((mt = p.match(/^\/api\/admin\/rooms\/([A-Z0-9]{6})(\/advance)?$/))) {
      const room = rooms.get(mt[1]); if (!room) throw new HttpError(404, "Sala no encontrada");
      if (!mt[2] && m === "GET") return send(res, 200, adminView(room));
      if (mt[2] && m === "POST") {
        const next = { open: "voting", voting: "closed" }[room.status];
        if (!next) throw new HttpError(400, "La sala ya terminó");
        room.status = next; room.rev++; save(room);
        return send(res, 200, adminView(room));
      }
      if (!mt[2] && m === "DELETE") { rooms.delete(room.code); fs.rmSync(path.join(DATA, room.code + ".json"), { force: true }); return send(res, 200, { ok: true }); }
    }
    throw new HttpError(404, "No existe");
  }

  if (p === "/api/join" && m === "POST") {
    const { code, name } = await body(req);
    const room = rooms.get(String(code || "").toUpperCase());
    if (!room) throw new HttpError(404, "Sala no encontrada");
    const nm = String(name || "").trim().slice(0, 40);
    if (!nm) throw new HttpError(400, "Pon tu nombre");
    if (room.status !== "open") throw new HttpError(409, "La sala ya no acepta jugadores");
    if (Object.keys(room.players).length >= room.max) throw new HttpError(409, "La sala está llena");
    const pid = crypto.randomUUID();
    room.players[pid] = { name: nm }; room.rev++; save(room);
    return send(res, 200, { pid, code: room.code });
  }

  const mt = p.match(/^\/api\/rooms\/([A-Z0-9]{6})\/(state|photo|vote)$/);
  if (mt) {
    const room = rooms.get(mt[1]), pid = req.headers["x-pid"];
    if (!room || !isPid(pid) || !room.players[pid]) throw new HttpError(403, "No estás en esta sala");
    if (mt[2] === "state" && m === "GET") {
      if (url.searchParams.get("rev") === String(room.rev)) return send(res, 200, { same: true });
      return send(res, 200, stateFor(room, pid));
    }
    if (mt[2] === "photo" && m === "POST") {
      const { img } = await body(req);
      if (room.status !== "open") throw new HttpError(409, "Ya no se pueden subir esferas");
      if (!IMG_OK(img)) throw new HttpError(400, "Imagen no válida");
      room.photos[pid] = { id: crypto.randomUUID(), img }; room.rev++; save(room);
      return send(res, 200, stateFor(room, pid));
    }
    if (mt[2] === "vote" && m === "POST") {
      const { photoId, score } = await body(req);
      if (room.status !== "voting") throw new HttpError(409, "La votación no está abierta");
      const target = photoList(room).find((x) => x.id === photoId);
      if (!target || target.pid === pid) throw new HttpError(400, "No puedes votar esa foto");
      if (!Number.isInteger(score) || score < 1 || score > 10) throw new HttpError(400, "Calificación no válida");
      (room.votes[pid] ||= {})[target.id] = score; save(room);
      return send(res, 200, { ok: true, photoId: target.id, score });
    }
  }
  throw new HttpError(404, "No existe");
}

http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://x");
    if (url.pathname.startsWith("/api/")) return await api(req, res, url);
    const f = FILES[url.pathname];
    if (!f || req.method !== "GET") throw new HttpError(404, "No existe");
    res.writeHead(200, { "content-type": f[1], "cache-control": "no-cache", "x-content-type-options": "nosniff" });
    fs.createReadStream(path.join(__dirname, f[0])).pipe(res);
  } catch (e) {
    if (e instanceof HttpError) return send(res, e.code, { error: e.message });
    console.error(e); send(res, 500, { error: "Error interno" });
  }
}).listen(PORT, "0.0.0.0", () => {
  console.log("\n🔮 Esfera Rooms listo");
  console.log("   Administrador (en esta PC):  http://localhost:" + PORT);
  for (const ip of lanIps()) console.log("   Jugadores (misma red):       http://" + ip + ":" + PORT);
  console.log("   Contraseña de administrador: " + ADMIN_PASSWORD);
  console.log("   Partidas guardadas en:       " + DATA + "\n");
});
