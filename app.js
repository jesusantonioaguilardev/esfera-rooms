/* Cliente de Esfera Rooms. Habla con server.js (servidor local del administrador). */
const $app = document.getElementById("app");
const $who = document.getElementById("who");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const STATUS = { open: "Subiendo esferas", voting: "Votación", closed: "Finalizada" };
const IMG_OK = (s) => typeof s === "string" && s.startsWith("data:image/jpeg;base64,") && s.length < 400000;
const byId = (id) => document.getElementById(id);

function toast(msg, err) {
  const t = byId("toast");
  t.textContent = msg; t.className = "show" + (err ? " err" : "");
  clearTimeout(toast.t); toast.t = setTimeout(() => (t.className = ""), 3500);
}

let timer = null;
const stopPoll = () => { clearInterval(timer); timer = null; };
const poll = (fn, ms = 3000) => { stopPoll(); fn(); timer = setInterval(() => { if (!document.hidden) fn(); }, ms); };

async function api(path, { method = "GET", body, headers = {} } = {}) {
  const r = await fetch(path, { method, headers: { "content-type": "application/json", ...headers }, body: body ? JSON.stringify(body) : undefined });
  let data = null; try { data = await r.json(); } catch {}
  if (!r.ok) { const e = new Error(data?.error || "Error " + r.status); e.status = r.status; throw e; }
  return data;
}

let server = null; // { ips, port } del ping

/* ================= Jugador ================= */
let player = (() => { try { return JSON.parse(localStorage.getItem("esfera-player")); } catch { return null; } })();
let pstate = null;
const pApi = (p, o = {}) => api(`api/rooms/${player.code}/${p}`, { ...o, headers: { "x-pid": player.pid } });

function leave(ask) {
  if (ask && !confirm("¿Salir de la sala? Perderás tu lugar en esta partida.")) return;
  stopPoll(); localStorage.removeItem("esfera-player"); player = null; pstate = null;
  history.replaceState(null, "", location.pathname); viewJoin();
}

function viewJoin() {
  stopPoll(); $who.innerHTML = "";
  const pre = (new URLSearchParams(location.search).get("room") || "").toUpperCase();
  $app.innerHTML = `<div class="card"><h2>Entrar a una sala</h2>
    <p class="mut">Sin contraseña: escribe tu nombre y el código (o escanea el QR del administrador).</p>
    <input id="name" placeholder="Tu nombre" maxlength="40" autocomplete="nickname">
    <input id="code" placeholder="Código de sala" maxlength="6" value="${esc(pre)}" style="text-transform:uppercase">
    <button id="go">Entrar</button>
    <p class="mut"><a class="link" id="adm">Soy administrador</a></p></div>`;
  byId("adm").onclick = viewAdminLogin;
  byId("go").onclick = async (e) => {
    const name = byId("name").value.trim(), code = byId("code").value.trim().toUpperCase();
    if (!name || !code) return toast("Pon tu nombre y el código", true);
    e.target.disabled = true;
    try {
      const r = await api("api/join", { method: "POST", body: { name, code } });
      player = { pid: r.pid, code: r.code, name }; localStorage.setItem("esfera-player", JSON.stringify(player));
      startPlayer();
    } catch (x) { e.target.disabled = false; toast(x.message, true); }
  };
}

function startPlayer() {
  $who.innerHTML = `${esc(player.name)} <button class="ghost" id="out">Salir</button>`;
  byId("out").onclick = () => leave(true);
  pstate = null;
  poll(async () => {
    try {
      const s = await pApi(`state${pstate ? "?rev=" + pstate.rev : ""}`);
      if (s.same) return;
      pstate = s; viewPlayer();
    } catch (x) {
      if (x.status === 403 || x.status === 404) { toast("La sala ya no existe", true); return leave(false); }
      if (!pstate) $app.innerHTML = `<div class="card"><h2>Conectando…</h2><p class="mut">Sin conexión con el servidor del administrador. Reintentando…</p></div>`;
    }
  });
}

function viewPlayer() {
  const s = pstate;
  if (byId("file")?.files?.length) return;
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

  byId("file")?.addEventListener("change", async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try {
      toast("Subiendo esfera…");
      pstate = await pApi("photo", { method: "POST", body: { img: await shrink(f) } });
      viewPlayer(); toast("¡Esfera subida!");
    } catch (x) { toast(x.message, true); e.target.value = ""; }
  });
  $app.querySelectorAll(".score").forEach((box) => box.addEventListener("click", async (e) => {
    const sc = parseInt(e.target.dataset.s, 10); if (!sc) return;
    try {
      const r = await pApi("vote", { method: "POST", body: { photoId: box.dataset.p, score: sc } });
      const o = pstate.others.find((x) => x.id === r.photoId); if (o) o.score = r.score;
      box.querySelectorAll("button").forEach((b) => b.classList.toggle("on", +b.dataset.s === r.score));
      byId("voted").textContent = pstate.others.filter((x) => x.score).length;
    } catch (x) { toast(x.message, true); }
  }));
}

const resultsHtml = (top, title = "🏆 Top 10") => `<div class="card"><h2>${title}</h2>${(top || []).map((r, i) => `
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

/* ================= Administrador ================= */
const aApi = (p, o = {}) => api(p, { ...o, headers: { "x-admin": sessionStorage.getItem("esfera-admin") || "" } });

function viewAdminLogin() {
  stopPoll();
  $app.innerHTML = `<div class="card"><h2>Administrador</h2>
    <p class="mut">Usa la contraseña que aparece en la consola donde iniciaste el servidor.</p>
    <input id="pw" type="password" placeholder="Contraseña" autocomplete="current-password">
    <button id="go">Entrar</button>
    <p class="mut"><a class="link" id="back">← Volver</a></p></div>`;
  byId("back").onclick = viewJoin;
  byId("go").onclick = async () => {
    try {
      const r = await api("api/admin/login", { method: "POST", body: { password: byId("pw").value } });
      sessionStorage.setItem("esfera-admin", r.token); viewAdmin();
    } catch (x) { toast(x.message, true); }
  };
}

function adminHeader() {
  $who.innerHTML = `Administrador <button class="ghost" id="out">Salir</button>`;
  byId("out").onclick = () => { sessionStorage.removeItem("esfera-admin"); viewJoin(); };
}
const onAuthFail = (x) => { if (x.status === 401) { sessionStorage.removeItem("esfera-admin"); viewAdminLogin(); } else toast(x.message, true); };

function viewAdmin() {
  adminHeader();
  $app.innerHTML = `<div class="card"><h2>Crear sala</h2><div class="row"><input id="rn" placeholder="Nombre de la sala" maxlength="60"><input id="mp" type="number" min="2" max="200" value="10" title="Número de jugadores"><button id="mk">Crear</button></div></div>
    <div class="card"><h2>Salas</h2><div id="list"></div><p class="mut">Las partidas se guardan en la carpeta <code>data/</code> de esta computadora.</p></div>`;
  byId("mk").onclick = async () => {
    try { const r = await aApi("api/admin/rooms", { method: "POST", body: { name: byId("rn").value, max: byId("mp").value } }); viewHostRoom(r.code); } catch (x) { onAuthFail(x); }
  };
  poll(async () => {
    try {
      const rooms = await aApi("api/admin/rooms");
      byId("list").innerHTML = rooms.map((r) => `<div class="row"><div><b>${esc(r.name)}</b> <span class="badge ${r.status}">${STATUS[r.status]}</span><div class="mut">Código <span class="code">${esc(r.code)}</span> · ${r.count}/${r.max} jugadores</div></div><button data-r="${r.code}">Administrar</button></div>`).join("") || `<p class="mut">Crea la primera sala.</p>`;
      byId("list").querySelectorAll("[data-r]").forEach((b) => (b.onclick = () => viewHostRoom(b.dataset.r)));
    } catch (x) { onAuthFail(x); }
  });
}

function viewHostRoom(code) {
  adminHeader();
  let chosenIp = null, lastSig = "";
  const joinUrl = () => `http://${chosenIp || server.ips[0] || location.hostname}:${server.port}/?room=${code}`;
  poll(async () => {
    let r; try { r = await aApi(`api/admin/rooms/${code}`); } catch (x) { return x.status === 404 ? viewAdmin() : onAuthFail(x); }
    const url = joinUrl();
    const sig = JSON.stringify([r, url]); if (sig === lastSig) return; lastSig = sig;
    const next = { open: "Abrir votación", voting: "Cerrar y mostrar ganadores" }[r.status];
    let qrImg = ""; if (r.status !== "closed" && window.qrcode) { const q = window.qrcode(0, "M"); q.addData(url); q.make(); qrImg = q.createDataURL(6, 2); }
    $app.innerHTML = `<div class="card"><div class="row"><div><h2>${esc(r.name)} <span class="badge ${r.status}">${STATUS[r.status]}</span></h2>
        <div class="mut">${r.count}/${r.max} jugadores · ${r.uploaded} esferas</div></div><button class="ghost" id="home">← Salas</button></div></div>
      ${r.status !== "closed" ? `<div class="card"><h2>Invitar jugadores</h2><div class="row"><img src="${qrImg}" alt="QR" width="180" height="180" style="flex:0 0 auto;background:#fff;border-radius:8px"><div><div>Código <span class="code">${esc(code)}</span></div>
        <p class="mut" style="word-break:break-all">${esc(url)}</p>
        ${server.ips.length > 1 ? `<select id="ip">${server.ips.map((i) => `<option ${i === (chosenIp || server.ips[0]) ? "selected" : ""}>${esc(i)}</option>`).join("")}</select>` : ""}
        <p class="mut">Los jugadores deben estar en la misma red Wi‑Fi que esta computadora.</p>
        <button class="ghost" id="cp">Copiar enlace</button></div></div></div>` : ""}
      <div class="card"><div class="row">${next ? `<button id="adv">${next}</button>` : `<span class="mut">Sala finalizada</span>`}<button class="ghost" id="del">Eliminar sala</button></div></div>
      ${r.status !== "open" ? resultsHtml(r.top, r.status === "closed" ? "🏆 Top 10" : "Top 10 (parcial)") : ""}
      <div class="card"><h2>Jugadores</h2>${r.players.map((p) => `<div class="row"><span>${esc(p.name)}</span><span class="mut">${p.hasPhoto ? "✅ esfera subida" : "⏳ sin esfera"}</span></div>`).join("") || `<p class="mut">Nadie ha entrado aún.</p>`}</div>
      ${r.photos.length ? `<div class="card"><h2>Esferas</h2><div class="grid">${r.photos.filter((p) => IMG_OK(p.img)).map((p) => `<div class="photo"><img loading="lazy" src="${p.img}" alt=""><div class="b">${esc(p.name)}</div></div>`).join("")}</div></div>` : ""}`;
    byId("home").onclick = viewAdmin;
    byId("ip")?.addEventListener("change", (e) => { chosenIp = e.target.value; lastSig = ""; });
    byId("cp")?.addEventListener("click", () => navigator.clipboard?.writeText(url).then(() => toast("Enlace copiado"), () => toast("Copia el enlace a mano", true)));
    byId("adv")?.addEventListener("click", async () => {
      if (r.status === "voting" && !confirm("¿Cerrar la votación y mostrar ganadores?")) return;
      try { await aApi(`api/admin/rooms/${code}/advance`, { method: "POST" }); lastSig = ""; } catch (x) { onAuthFail(x); }
    });
    byId("del").onclick = async () => {
      if (!confirm("¿Eliminar la sala y todo su contenido? No se puede deshacer.")) return;
      try { await aApi(`api/admin/rooms/${code}`, { method: "DELETE" }); viewAdmin(); } catch (x) { onAuthFail(x); }
    };
  });
}

/* ================= Arranque ================= */
function viewNoServer() {
  $app.innerHTML = `<div class="card"><h2>Esfera Rooms funciona en red local</h2>
    <p>Esta página (GitHub Pages) solo es la vitrina del proyecto. Para jugar:</p>
    <ol>
      <li>El administrador instala <a class="link" href="https://nodejs.org" rel="noopener">Node.js</a> y descarga el proyecto del repositorio (<b>Code → Download ZIP</b>).</li>
      <li>En la carpeta, ejecuta <code>node server.js</code> (o doble clic en <code>iniciar.bat</code>).</li>
      <li>La consola muestra la <b>contraseña de admin</b> y la <b>dirección de red</b> (ej. <code>http://192.168.1.20:3000</code>).</li>
      <li>El admin abre <code>http://localhost:3000</code>, crea la sala y muestra el QR. Los jugadores, en el mismo Wi‑Fi, escanean y entran con su nombre.</li>
    </ol></div>`;
}

(async () => {
  try { server = await api("api/ping"); if (!server?.ok) throw 0; } catch { return viewNoServer(); }
  const roomParam = (new URLSearchParams(location.search).get("room") || "").toUpperCase();
  if (sessionStorage.getItem("esfera-admin") && !roomParam) return viewAdmin();
  if (player && (!roomParam || roomParam === player.code)) return startPlayer();
  viewJoin();
})();
