import Peer from "https://esm.sh/peerjs@1.5.4";
import QRCode from "https://esm.sh/qrcode@1.5.4";

/* Arquitectura: sin servidor propio.
   - El navegador del ADMIN es el anfitrión: guarda todas las partidas en IndexedDB (local).
   - Los JUGADORES se conectan directo a ese navegador (WebRTC vía PeerJS) usando el código/QR. */

const $app = document.getElementById("app");
const $who = document.getElementById("who");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const STATUS = { open: "Subiendo esferas", voting: "Votación", closed: "Finalizada" };
const IMG_OK = (s) => typeof s === "string" && s.startsWith("data:image/jpeg;base64,") && s.length < 400000;
const PID = (code) => "esfera-rooms-" + code;
const base = () => location.origin + location.pathname;
const uuid = () => crypto.randomUUID();

function toast(msg, err) {
  const t = document.getElementById("toast");
  t.textContent = msg; t.className = "show" + (err ? " err" : "");
  clearTimeout(toast.t); toast.t = setTimeout(() => (t.className = ""), 3500);
}

/* ================= Base de datos local (IndexedDB) ================= */
const dbp = new Promise((res, rej) => {
  const r = indexedDB.open("esfera-rooms", 1);
  r.onupgradeneeded = () => r.result.createObjectStore("rooms", { keyPath: "code" });
  r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
});
const tx = (mode, fn) => dbp.then((db) => new Promise((res, rej) => {
  const t = db.transaction("rooms", mode); const rq = fn(t.objectStore("rooms"));
  t.oncomplete = () => res(rq?.result); t.onerror = () => rej(t.error);
}));
const getRoom = (c) => tx("readonly", (s) => s.get(c));
const allRooms = () => tx("readonly", (s) => s.getAll());
const putRoom = (r) => tx("readwrite", (s) => s.put(r));
const delRoom = (c) => tx("readwrite", (s) => s.delete(c));

/* ================= Lógica de la partida (anfitrión) ================= */
const photoList = (room) => Object.entries(room.photos).map(([pid, p]) => ({ pid, id: p.id, img: p.img, name: room.players[pid]?.name }));

function top10(room) {
  return photoList(room).map((p) => {
    const sc = Object.values(room.votes).map((v) => v[p.id]).filter((x) => x);
    return { name: p.name, img: p.img, votes: sc.length, avg: sc.length ? Math.round((sc.reduce((a, b) => a + b, 0) / sc.length) * 100) / 100 : 0 };
  }).sort((a, b) => b.avg - a.avg || b.votes - a.votes).slice(0, 10);
}

function stateFor(room, pid) {
  const mine = room.photos[pid];
  return {
    t: "state", name: room.name, status: room.status, max: room.max,
    count: Object.keys(room.players).length, uploaded: Object.keys(room.photos).length,
    me: room.players[pid]?.name, mine: mine?.img || null,
    others: room.status === "voting" ? photoList(room).filter((p) => p.pid !== pid).map((p) => ({ id: p.id, img: p.img, score: room.votes[pid]?.[p.id] || 0 })) : null,
    results: room.status === "closed" ? top10(room) : null,
  };
}

const hosts = {};           // code -> { peer, conns:Set<{c,pid}> }
const queues = {};          // serializa cambios por sala
let onHostChange = null;    // la vista del admin se refresca

function startHost(code) {
  if (hosts[code]) return;
  const h = hosts[code] = { conns: new Set(), error: null };
  h.peer = new Peer(PID(code));
  h.peer.on("error", (e) => { h.error = e.type; if (e.type === "unavailable-id") toast("Esa sala ya está abierta en otra pestaña", true); onHostChange?.(); });
  h.peer.on("open", () => onHostChange?.());
  h.peer.on("connection", (c) => {
    const ref = { c, pid: null }; h.conns.add(ref);
    c.on("data", (m) => { queues[code] = (queues[code] || Promise.resolve()).then(() => handle(code, ref, m)).catch(() => {}); });
    c.on("close", () => h.conns.delete(ref));
  });
}
function stopHost(code) { hosts[code]?.peer.destroy(); delete hosts[code]; }

async function broadcast(code, room) {
  for (const r of hosts[code]?.conns || []) if (r.pid && r.c.open) r.c.send(stateFor(room, r.pid));
  onHostChange?.();
}

async function handle(code, ref, m) {
  const room = await getRoom(code);
  const send = (x) => ref.c.open && ref.c.send(x);
  const err = (msg) => send({ t: "err", msg });
  if (!room || !m || typeof m !== "object") return err("Sala no disponible");
  const pid = m.pid;
  if (typeof pid !== "string" || !/^[0-9a-f-]{36}$/.test(pid)) return err("Identificador no válido");
  ref.pid = pid;

  if (m.t === "join") {
    if (!room.players[pid]) {
      const name = String(m.name || "").trim().slice(0, 40);
      if (!name) return err("Pon tu nombre");
      if (room.status !== "open") return err("La sala ya no acepta jugadores");
      if (Object.keys(room.players).length >= room.max) return err("La sala está llena");
      room.players[pid] = { name };
      await putRoom(room); return broadcast(code, room);
    }
    return send(stateFor(room, pid));
  }
  if (!room.players[pid]) return err("No estás en esta sala");

  if (m.t === "photo") {
    if (room.status !== "open") return err("Ya no se pueden subir esferas");
    if (!IMG_OK(m.img)) return err("Imagen no válida");
    room.photos[pid] = { id: uuid(), img: m.img };
    await putRoom(room); return broadcast(code, room);
  }
  if (m.t === "vote") {
    const s = m.score;
    if (room.status !== "voting") return err("La votación no está abierta");
    const target = photoList(room).find((p) => p.id === m.photoId);
    if (!target || target.pid === pid) return err("No puedes votar esa foto");
    if (!Number.isInteger(s) || s < 1 || s > 10) return err("Calificación no válida");
    (room.votes[pid] ||= {})[target.id] = s;
    await putRoom(room); return send({ t: "voted", photoId: target.id, score: s });
  }
  if (m.t === "state") return send(stateFor(room, pid));
}

/* ================= Cliente (jugador) ================= */
let player = null;   // { pid, name, code } guardado en localStorage
let link = null;     // { peer, c }
let pstate = null;
let retry = null;

const loadPlayer = () => { try { return JSON.parse(localStorage.getItem("esfera-player")); } catch { return null; } };
const savePlayer = () => localStorage.setItem("esfera-player", JSON.stringify(player));

function disconnect() { clearTimeout(retry); link?.peer.destroy(); link = null; }

function connect() {
  disconnect();
  const peer = new Peer(); link = { peer, c: null };
  let opened = false;
  const fail = (msg) => {
    if (link?.peer !== peer) return;
    if (!opened) { viewPlayerMsg(msg); }
    peer.destroy(); link = null;
    retry = setTimeout(connect, 4000);
  };
  const timer = setTimeout(() => fail("No se encontró la sala. El administrador debe tener la página abierta. Reintentando…"), 12000);
  peer.on("error", () => { clearTimeout(timer); fail("Sin conexión con la sala. Reintentando…"); });
  peer.on("open", () => {
    const c = peer.connect(PID(player.code), { reliable: true }); link.c = c;
    c.on("open", () => { opened = true; clearTimeout(timer); c.send({ t: "join", pid: player.pid, name: player.name }); });
    c.on("data", onPlayerMsg);
    c.on("close", () => { if (link?.peer === peer) { viewPlayerMsg("Conexión perdida. Reconectando…"); fail("Conexión perdida. Reconectando…"); } });
  });
}
const sendHost = (m) => link?.c?.open ? link.c.send({ ...m, pid: player.pid }) : toast("Sin conexión con la sala", true);

function onPlayerMsg(m) {
  if (m.t === "err") {
    toast(m.msg, true);
    if (!pstate) { localStorage.removeItem("esfera-player"); player = null; disconnect(); viewJoin(); }
    return;
  }
  if (m.t === "voted") {
    const o = pstate?.others?.find((x) => x.id === m.photoId); if (o) o.score = m.score;
    document.querySelectorAll(`.score[data-p="${CSS.escape(m.photoId)}"] button`).forEach((b) => b.classList.toggle("on", +b.dataset.s === m.score));
    const el = document.getElementById("voted"); if (el) el.textContent = pstate.others.filter((x) => x.score).length;
    return;
  }
  if (m.t === "state") { pstate = m; viewPlayer(); }
}

function viewPlayerMsg(msg) {
  headerPlayer();
  if (pstate) return toast(msg, true);
  $app.innerHTML = `<div class="card"><h2>Conectando…</h2><p class="mut">${esc(msg)}</p><button class="ghost" id="leave">Salir</button></div>`;
  document.getElementById("leave").onclick = leave;
}
function leave() { localStorage.removeItem("esfera-player"); player = null; pstate = null; disconnect(); history.replaceState(null, "", base()); viewJoin(); }
function headerPlayer() { $who.innerHTML = player ? `${esc(player.name)} <button class="ghost" id="out">Salir</button>` : ""; document.getElementById("out")?.addEventListener("click", () => confirm("¿Salir de la sala? Perderás tu lugar en esta partida.") && leave()); }

function viewPlayer() {
  headerPlayer(); const s = pstate;
  let h = `<div class="card"><h2>${esc(s.name)} <span class="badge ${s.status}">${STATUS[s.status]}</span></h2><div class="mut">${s.count}/${s.max} jugadores · ${s.uploaded} esferas subidas</div></div>`;
  if (s.status === "open") {
    h += `<div class="card"><h2>Tu esfera</h2>${IMG_OK(s.mine) ? `<div class="photo" style="max-width:260px"><img src="${s.mine}" alt=""></div><p class="mut">Puedes reemplazarla mientras la sala esté abierta.</p>` : `<p class="mut">Sube la foto de tu esfera.</p>`}
      <input type="file" id="file" accept="image/*"></div><p class="mut">Esperando a que el administrador abra la votación…</p>`;
  } else if (s.status === "voting") {
    const o = s.others || [];
    h += `<div class="card"><h2>Califica del 1 al 10</h2><p class="mut">Calificadas: <span id="voted">${o.filter((x) => x.score).length}</span>/${o.length}</p><div class="grid">${o.filter((x) => IMG_OK(x.img)).map((p) => `
      <div class="photo"><img loading="lazy" src="${p.img}" alt=""><div class="b"><div class="score" data-p="${esc(p.id)}">${[1,2,3,4,5,6,7,8,9,10].map((n) => `<button class="${p.score === n ? "on" : ""}" data-s="${n}">${n}</button>`).join("")}</div></div></div>`).join("")}</div></div>`;
  } else h += resultsHtml(s.results);
  $app.innerHTML = h;
  document.getElementById("file")?.addEventListener("change", async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try { sendHost({ t: "photo", img: await shrink(f) }); toast("Subiendo esfera…"); } catch (x) { toast(x.message, true); }
  });
  $app.querySelectorAll(".score").forEach((box) => box.addEventListener("click", (e) => {
    const sc = parseInt(e.target.dataset.s, 10); if (sc) sendHost({ t: "vote", photoId: box.dataset.p, score: sc });
  }));
}

const resultsHtml = (top) => `<div class="card"><h2>🏆 Top 10</h2>${(top || []).map((r, i) => `
  <div class="rank"><div class="n">${i + 1}</div>${IMG_OK(r.img) ? `<img src="${r.img}" alt="">` : ""}<div><b>${esc(r.name)}</b><div class="mut">${r.avg || "—"} promedio · ${r.votes} votos</div></div></div>`).join("") || `<p class="mut">Sin votos.</p>`}</div>`;

function shrink(file, max = 640) {
  return new Promise((res, rej) => {
    if (!file.type.startsWith("image/")) return rej(new Error("Debe ser una imagen"));
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement("canvas"); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(img.src);
      const out = c.toDataURL("image/jpeg", 0.72);
      IMG_OK(out) ? res(out) : rej(new Error("Imagen demasiado grande"));
    };
    img.onerror = () => rej(new Error("Imagen no válida"));
    img.src = URL.createObjectURL(file);
  });
}

/* ================= Entrada ================= */
function viewJoin() {
  onHostChange = null; $who.innerHTML = "";
  const pre = (new URLSearchParams(location.search).get("room") || "").toUpperCase();
  $app.innerHTML = `<div class="card"><h2>Entrar a una sala</h2>
    <p class="mut">Sin contraseña: escribe tu nombre y el código (o escanea el QR del administrador).</p>
    <input id="name" placeholder="Tu nombre" maxlength="40" autocomplete="nickname">
    <input id="code" placeholder="Código de sala" maxlength="8" value="${esc(pre)}" style="text-transform:uppercase">
    <button id="go">Entrar</button>
    <p class="mut"><a class="link" id="adm">Soy administrador</a></p></div>`;
  document.getElementById("adm").onclick = viewAdminLogin;
  document.getElementById("go").onclick = () => {
    const name = document.getElementById("name").value.trim(), code = document.getElementById("code").value.trim().toUpperCase();
    if (!name || !code) return toast("Pon tu nombre y el código", true);
    player = { pid: uuid(), name, code }; savePlayer(); pstate = null;
    viewPlayerMsg("Buscando la sala…"); connect();
  };
}

/* ================= Administrador ================= */
const sha = async (s) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, "0")).join("");
const adminRec = () => { try { return JSON.parse(localStorage.getItem("esfera-admin")); } catch { return null; } };

function viewAdminLogin() {
  const rec = adminRec();
  $app.innerHTML = `<div class="card"><h2>Administrador</h2>
    <p class="mut">${rec ? "Escribe tu contraseña." : "Primera vez: crea una contraseña de administrador (se guarda solo en este navegador)."}</p>
    <input id="pw" type="password" placeholder="Contraseña" autocomplete="${rec ? "current-password" : "new-password"}">
    <button id="go">${rec ? "Entrar" : "Crear y entrar"}</button>
    <p class="mut"><a class="link" id="back">← Volver</a></p></div>`;
  document.getElementById("back").onclick = viewJoin;
  document.getElementById("go").onclick = async () => {
    const pw = document.getElementById("pw").value;
    if (pw.length < 4) return toast("Mínimo 4 caracteres", true);
    if (rec) { if ((await sha(rec.salt + pw)) !== rec.hash) return toast("Contraseña incorrecta", true); }
    else { const salt = uuid(); localStorage.setItem("esfera-admin", JSON.stringify({ salt, hash: await sha(salt + pw) })); }
    sessionStorage.setItem("esfera-admin-on", "1");
    navigator.storage?.persist?.();
    viewAdmin();
  };
}

function headerAdmin() { $who.innerHTML = `Administrador <button class="ghost" id="out">Salir</button>`; document.getElementById("out").onclick = () => { sessionStorage.removeItem("esfera-admin-on"); Object.keys(hosts).forEach(stopHost); viewJoin(); }; }

async function viewAdmin() {
  headerAdmin();
  const render = async () => {
    const rooms = (await allRooms()).sort((a, b) => b.created - a.created);
    rooms.filter((r) => r.status !== "closed").forEach((r) => startHost(r.code));
    $app.innerHTML = `<div class="card"><h2>Crear sala</h2><div class="row"><input id="rn" placeholder="Nombre de la sala" maxlength="60"><input id="mp" type="number" min="2" max="200" value="10" title="Número de jugadores"><button id="mk">Crear</button></div></div>
      <div class="card"><h2>Salas</h2>${rooms.map((r) => `<div class="row"><div><b>${esc(r.name)}</b> <span class="badge ${r.status}">${STATUS[r.status]}</span><div class="mut">Código <span class="code">${esc(r.code)}</span> · ${Object.keys(r.players).length}/${r.max} jugadores</div></div><button data-r="${r.code}">Administrar</button></div>`).join("") || `<p class="mut">Crea la primera sala.</p>`}
      <p class="mut">Las partidas se guardan en este navegador. Mantén esta página abierta mientras se juega.</p></div>`;
    $app.querySelectorAll("[data-r]").forEach((b) => (b.onclick = () => viewHostRoom(b.dataset.r)));
    document.getElementById("mk").onclick = async () => {
      const name = document.getElementById("rn").value.trim(), n = parseInt(document.getElementById("mp").value, 10);
      if (!name || !(n >= 2 && n <= 200)) return toast("Nombre y jugadores (2–200)", true);
      const code = Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => "ABCDEFGHJKMNPQRSTUVWXYZ23456789"[b % 31]).join("");
      await putRoom({ code, name, max: n, status: "open", created: Date.now(), players: {}, photos: {}, votes: {} });
      viewHostRoom(code);
    };
  };
  onHostChange = null; await render();
}

async function viewHostRoom(code) {
  headerAdmin(); startHost(code);
  const url = `${base()}?room=${code}`;
  const render = async () => {
    const room = await getRoom(code); if (!room) return viewAdmin();
    const next = { open: ["voting", "Abrir votación"], voting: ["closed", "Cerrar y mostrar ganadores"] }[room.status];
    const online = hosts[code]?.peer?.open, h = hosts[code];
    const photos = photoList(room);
    $app.innerHTML = `<div class="card"><div class="row"><div><h2>${esc(room.name)} <span class="badge ${room.status}">${STATUS[room.status]}</span></h2>
        <div class="mut">${Object.keys(room.players).length}/${room.max} jugadores · ${photos.length} esferas · ${online ? "🟢 en línea" : h?.error ? "🔴 " + esc(h.error) : "🟡 conectando…"}</div></div><button class="ghost" id="home">← Salas</button></div></div>
      ${room.status !== "closed" ? `<div class="card"><h2>Invitar jugadores</h2><div class="row"><canvas id="qr" style="flex:0 0 auto"></canvas><div><div>Código <span class="code">${esc(code)}</span></div><p class="mut" style="word-break:break-all">${esc(url)}</p><button class="ghost" id="cp">Copiar enlace</button></div></div></div>` : ""}
      <div class="card"><div class="row">${next ? `<button id="adv">${next[1]}</button>` : `<span class="mut">Sala finalizada</span>`}<button class="ghost" id="del">Eliminar sala</button></div></div>
      ${room.status !== "open" ? resultsHtml(top10(room)).replace("Top 10", room.status === "closed" ? "Top 10" : "Top 10 (parcial)") : ""}
      <div class="card"><h2>Jugadores</h2>${Object.entries(room.players).map(([pid, p]) => `<div class="row"><span>${esc(p.name)}</span><span class="mut">${room.photos[pid] ? "✅ esfera subida" : "⏳ sin esfera"}</span></div>`).join("") || `<p class="mut">Nadie ha entrado aún.</p>`}</div>
      ${photos.length ? `<div class="card"><h2>Esferas</h2><div class="grid">${photos.map((p) => `<div class="photo"><img loading="lazy" src="${p.img}" alt=""><div class="b">${esc(p.name)}</div></div>`).join("")}</div></div>` : ""}`;
    document.getElementById("home").onclick = viewAdmin;
    const qr = document.getElementById("qr"); if (qr) QRCode.toCanvas(qr, url, { width: 180, margin: 1 });
    document.getElementById("cp")?.addEventListener("click", () => navigator.clipboard.writeText(url).then(() => toast("Enlace copiado")));
    document.getElementById("adv")?.addEventListener("click", async () => {
      if (room.status === "voting" && !confirm("¿Cerrar la votación y mostrar ganadores?")) return;
      room.status = next[0]; await putRoom(room);
      await broadcast(code, room); if (room.status === "closed") stopHost(code), setTimeout(render, 0);
    });
    document.getElementById("del").onclick = async () => {
      if (!confirm("¿Eliminar la sala y todo su contenido? No se puede deshacer.")) return;
      for (const r of hosts[code]?.conns || []) r.c.close();
      stopHost(code); await delRoom(code); viewAdmin();
    };
  };
  onHostChange = render; await render();
}

/* ================= Arranque ================= */
(async () => {
  const saved = loadPlayer();
  const roomParam = (new URLSearchParams(location.search).get("room") || "").toUpperCase();
  if (sessionStorage.getItem("esfera-admin-on") && adminRec() && !roomParam) return viewAdmin();
  if (saved && (!roomParam || roomParam === saved.code)) { player = saved; viewPlayerMsg("Reconectando…"); return connect(); }
  viewJoin();
})();
