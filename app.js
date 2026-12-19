import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import QRCode from "https://esm.sh/qrcode@1.5.4";

const $app = document.getElementById("app");
const $who = document.getElementById("who");
const { SUPABASE_URL, SUPABASE_ANON_KEY } = window.CONFIG || {};

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const STATUS = { open: "Subiendo esferas", voting: "Votación", closed: "Finalizada" };

function toast(msg, err) {
  const t = document.getElementById("toast");
  t.textContent = msg; t.className = "show" + (err ? " err" : "");
  clearTimeout(toast.t); toast.t = setTimeout(() => (t.className = ""), 3500);
}

if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
  $app.innerHTML = `<div class="card"><h2>Falta configurar</h2><p>Rellena <code>config.js</code> con la URL y la anon key de Supabase (ver README).</p></div>`;
  throw new Error("config vacío");
}
const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

let me = null;       // { id, display_name, is_admin }
let pendingCode = new URLSearchParams(location.search).get("room")?.toUpperCase() || "";
let poll = null;

const base = () => location.origin + location.pathname;
const photoUrl = (path) => sb.storage.from("spheres").getPublicUrl(path).data.publicUrl;
const go = (view) => { clearInterval(poll); view(); };

async function loadMe() {
  const { data: { session } } = await sb.auth.getSession();
  if (!session) { me = null; return; }
  const { data } = await sb.from("profiles").select("*").eq("id", session.user.id).maybeSingle();
  me = data;
}

function header() {
  $who.innerHTML = me ? `${esc(me.display_name)}${me.is_admin ? " · admin" : ""} <button class="ghost" id="out">Salir</button>` : "";
  document.getElementById("out")?.addEventListener("click", async () => { await sb.auth.signOut(); me = null; history.replaceState(null, "", base()); go(route); });
}

/* ---------- Entrada ---------- */
function viewJoin() {
  $app.innerHTML = `
  <div class="card">
    <h2>Entrar a una sala</h2>
    <p class="mut">Sin contraseña: escribe tu nombre y el código (o escanea el QR del administrador).</p>
    <input id="name" placeholder="Tu nombre" maxlength="40" autocomplete="nickname">
    <input id="code" placeholder="Código de sala" maxlength="8" value="${esc(pendingCode)}" style="text-transform:uppercase">
    <button id="go">Entrar</button>
    <p class="mut"><a class="link" id="adm">Soy administrador</a></p>
  </div>`;
  document.getElementById("adm").onclick = () => go(viewAdminLogin);
  document.getElementById("go").onclick = async (e) => {
    const name = document.getElementById("name").value.trim();
    const code = document.getElementById("code").value.trim().toUpperCase();
    if (!name || !code) return toast("Pon tu nombre y el código", true);
    e.target.disabled = true;
    const { error } = await sb.auth.signInAnonymously({ options: { data: { display_name: name } } });
    if (error) { e.target.disabled = false; return toast("No se pudo entrar: " + error.message, true); }
    await loadMe();
    await joinByCode(code);
  };
}

async function joinByCode(code) {
  const { data, error } = await sb.rpc("join_room", { p_code: code });
  if (error) { toast(error.message, true); return go(route); }
  pendingCode = ""; history.replaceState(null, "", base());
  go(() => viewRoom(data));
}

function viewAdminLogin() {
  $app.innerHTML = `
  <div class="card">
    <h2>Administrador</h2>
    <input id="em" type="email" placeholder="Correo" autocomplete="username">
    <input id="pw" type="password" placeholder="Contraseña" autocomplete="current-password">
    <button id="go">Entrar</button>
    <p class="mut"><a class="link" id="back">← Volver</a></p>
  </div>`;
  document.getElementById("back").onclick = () => go(viewJoin);
  document.getElementById("go").onclick = async () => {
    const { error } = await sb.auth.signInWithPassword({ email: em.value.trim(), password: pw.value });
    if (error) return toast("Credenciales incorrectas", true);
    await loadMe();
    if (!me?.is_admin) { await sb.auth.signOut(); me = null; return toast("Esa cuenta no es de administrador", true); }
    go(route);
  };
}

/* ---------- Inicio (jugador / admin) ---------- */
async function viewHome() {
  header();
  if (me.is_admin) return viewAdmin();
  const { data: rooms } = await sb.from("rooms").select("*").order("created_at", { ascending: false });
  $app.innerHTML = `<div class="card"><h2>Mis salas</h2>
    ${(rooms || []).map((r) => `<div class="row"><div><b>${esc(r.name)}</b> <span class="badge ${r.status}">${STATUS[r.status]}</span></div><button data-r="${r.id}">Abrir</button></div>`).join("") || `<p class="mut">Aún no estás en ninguna sala.</p>`}
  </div>
  <div class="card"><h2>Unirme a otra sala</h2><div class="row"><input id="code" placeholder="Código" maxlength="8" style="text-transform:uppercase"><button id="j">Unirme</button></div></div>`;
  $app.querySelectorAll("[data-r]").forEach((b) => (b.onclick = () => go(() => viewRoom(b.dataset.r))));
  document.getElementById("j").onclick = () => joinByCode(document.getElementById("code").value.trim().toUpperCase());
}

async function viewAdmin() {
  const { data: rooms } = await sb.from("rooms").select("*, room_members(count)").order("created_at", { ascending: false });
  $app.innerHTML = `
  <div class="card"><h2>Crear sala</h2>
    <div class="row"><input id="rn" placeholder="Nombre de la sala" maxlength="60"><input id="mp" type="number" min="2" max="500" value="10" title="Número de jugadores"><button id="mk">Crear</button></div>
  </div>
  <div class="card"><h2>Salas</h2>
    ${(rooms || []).map((r) => `<div class="row"><div><b>${esc(r.name)}</b> <span class="badge ${r.status}">${STATUS[r.status]}</span><div class="mut">Código <span class="code">${esc(r.code)}</span> · ${r.room_members?.[0]?.count ?? 0}/${r.max_players} jugadores</div></div><button data-r="${r.id}">Administrar</button></div>`).join("") || `<p class="mut">Crea la primera sala.</p>`}
  </div>`;
  $app.querySelectorAll("[data-r]").forEach((b) => (b.onclick = () => go(() => viewRoom(b.dataset.r))));
  document.getElementById("mk").onclick = async () => {
    const name = rn.value.trim(), n = parseInt(mp.value, 10);
    if (!name || !(n >= 2 && n <= 500)) return toast("Nombre y jugadores (2–500)", true);
    const code = Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => "ABCDEFGHJKMNPQRSTUVWXYZ23456789"[b % 31]).join("");
    const { data, error } = await sb.from("rooms").insert({ name, max_players: n, code, created_by: me.id }).select().single();
    if (error) return toast(error.message, true);
    go(() => viewRoom(data.id));
  };
}

/* ---------- Sala ---------- */
async function viewRoom(id) {
  header();
  const render = async () => {
    const { data: room } = await sb.from("rooms").select("*").eq("id", id).maybeSingle();
    if (!room) { toast("Sala no disponible", true); return go(route); }
    const [{ data: photos }, { data: members }, { data: votes }] = await Promise.all([
      sb.from("photos").select("*, profiles(display_name)").eq("room_id", id),
      sb.from("room_members").select("user_id, profiles(display_name)").eq("room_id", id),
      sb.from("votes").select("photo_id, score").eq("voter_id", me.id),
    ]);
    const mine = (photos || []).find((p) => p.user_id === me.id);
    const myVotes = Object.fromEntries((votes || []).map((v) => [v.photo_id, v.score]));
    const url = `${base()}?room=${room.code}`;
    let html = `<div class="card"><div class="row"><div><h2>${esc(room.name)} <span class="badge ${room.status}">${STATUS[room.status]}</span></h2>
      <div class="mut">${(members || []).length}/${room.max_players} jugadores · ${(photos || []).length} esferas subidas</div></div>
      <button class="ghost" id="home">← Salas</button></div></div>`;

    if (me.is_admin) {
      const next = { open: ["voting", "Abrir votación"], voting: ["closed", "Cerrar y mostrar ganadores"] }[room.status];
      html += `<div class="card"><h2>Invitar jugadores</h2><div class="row"><canvas id="qr"></canvas><div><div>Código <span class="code">${esc(room.code)}</span></div><p class="mut" style="word-break:break-all">${esc(url)}</p><button class="ghost" id="cp">Copiar enlace</button></div></div></div>
        <div class="card"><div class="row">${next ? `<button id="adv">${next[1]}</button>` : `<span class="mut">Sala finalizada</span>`}<button class="ghost" id="del">Eliminar sala</button></div></div>`;
    }

    if (room.status === "open" && !me.is_admin) {
      html += `<div class="card"><h2>Tu esfera</h2>${mine ? `<div class="photo" style="max-width:260px"><img src="${photoUrl(mine.path)}" alt=""></div><p class="mut">Ya subiste tu esfera. Puedes reemplazarla mientras la sala esté abierta.</p>` : ""}
        <input type="file" id="file" accept="image/*"><button id="up" style="margin-top:8px">${mine ? "Reemplazar" : "Subir esfera"}</button></div>`;
    }

    if (room.status === "voting" && !me.is_admin) {
      const others = (photos || []).filter((p) => p.user_id !== me.id);
      html += `<div class="card"><h2>Califica del 1 al 10</h2><p class="mut">Calificadas: ${Object.keys(myVotes).length}/${others.length}</p><div class="grid">${others.map((p) => `
        <div class="photo"><img loading="lazy" src="${photoUrl(p.path)}" alt=""><div class="b"><div class="score" data-p="${p.id}">${[1,2,3,4,5,6,7,8,9,10].map((n) => `<button class="${myVotes[p.id] === n ? "on" : ""}" data-s="${n}">${n}</button>`).join("")}</div></div></div>`).join("")}</div></div>`;
    }

    if (room.status === "voting" && me.is_admin) {
      html += `<div class="card"><h2>Esferas</h2><div class="grid">${(photos || []).map((p) => `<div class="photo"><img loading="lazy" src="${photoUrl(p.path)}" alt=""><div class="b">${esc(p.profiles?.display_name)}</div></div>`).join("")}</div></div>`;
    }

    if (room.status === "closed" || (me.is_admin && room.status !== "open")) {
      const { data: top } = await sb.rpc("room_results", { p_room: id });
      html += `<div class="card"><h2>🏆 Top 10${room.status !== "closed" ? " (parcial)" : ""}</h2>${(top || []).map((r, i) => `
        <div class="rank"><div class="n">${i + 1}</div><img src="${photoUrl(r.path)}" alt=""><div><b>${esc(r.player)}</b><div class="mut">${r.avg_score ?? "—"} promedio · ${r.votes} votos</div></div></div>`).join("") || `<p class="mut">Sin votos aún.</p>`}</div>`;
    }

    // evita repintar mientras se está eligiendo archivo
    if (document.getElementById("file")?.files?.length) return;
    $app.innerHTML = html;
    wire(room, mine, url);
  };

  const wire = (room, mine, url) => {
    document.getElementById("home").onclick = () => go(route);
    const qr = document.getElementById("qr");
    if (qr) QRCode.toCanvas(qr, url, { width: 180, margin: 1 });
    document.getElementById("cp")?.addEventListener("click", () => navigator.clipboard.writeText(url).then(() => toast("Enlace copiado")));
    document.getElementById("adv")?.addEventListener("click", async () => {
      const to = room.status === "open" ? "voting" : "closed";
      if (to === "closed" && !confirm("¿Cerrar la votación y mostrar ganadores?")) return;
      const { error } = await sb.from("rooms").update({ status: to }).eq("id", room.id);
      error ? toast(error.message, true) : render();
    });
    document.getElementById("del")?.addEventListener("click", async () => {
      if (!confirm("¿Eliminar la sala y todo su contenido? No se puede deshacer.")) return;
      const { error } = await sb.from("rooms").delete().eq("id", room.id);
      error ? toast(error.message, true) : go(route);
    });
    document.getElementById("up")?.addEventListener("click", (e) => upload(room, mine, e.target));
    $app.querySelectorAll(".score").forEach((box) => box.addEventListener("click", async (e) => {
      const s = parseInt(e.target.dataset.s, 10); if (!s) return;
      const { error } = await sb.from("votes").upsert({ photo_id: box.dataset.p, voter_id: me.id, score: s });
      if (error) return toast(error.message, true);
      box.querySelectorAll("button").forEach((b) => b.classList.toggle("on", parseInt(b.dataset.s, 10) === s));
    }));
  };

  await render();
  poll = setInterval(() => { if (!document.hidden) render(); }, 8000);
}

async function upload(room, mine, btn) {
  const f = document.getElementById("file").files[0];
  if (!f) return toast("Elige una imagen", true);
  if (!f.type.startsWith("image/")) return toast("Debe ser una imagen", true);
  btn.disabled = true;
  try {
    const blob = await shrink(f);
    const path = `${me.id}/${room.id}-${Date.now()}.jpg`;
    const up = await sb.storage.from("spheres").upload(path, blob, { contentType: "image/jpeg" });
    if (up.error) throw up.error;
    if (mine) {
      await sb.from("photos").delete().eq("id", mine.id);
      await sb.storage.from("spheres").remove([mine.path]);
    }
    const { error } = await sb.from("photos").insert({ room_id: room.id, user_id: me.id, path });
    if (error) { await sb.storage.from("spheres").remove([path]); throw error; }
    toast("¡Esfera subida!");
    go(() => viewRoom(room.id));
  } catch (e) { btn.disabled = false; toast(e.message || "Error al subir", true); }
}

function shrink(file, max = 1280) {
  return new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      c.toBlob((b) => (b ? res(b) : rej(new Error("Imagen no válida"))), "image/jpeg", 0.85);
      URL.revokeObjectURL(img.src);
    };
    img.onerror = () => rej(new Error("Imagen no válida"));
    img.src = URL.createObjectURL(file);
  });
}

/* ---------- Ruteo ---------- */
async function route() {
  await loadMe(); header();
  if (!me) return viewJoin();
  if (pendingCode && !me.is_admin) return joinByCode(pendingCode);
  viewHome();
}
route();
