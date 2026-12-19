const { spawn } = require("child_process");
const path = require("path").resolve(__dirname, "..");

const srv = spawn("node", ["server.js"], { cwd: path, env: { ...process.env, PORT: "3457", ADMIN_PASSWORD: "test1234" } });
const B = "http://127.0.0.1:3457/";
const J = (p, o = {}) => fetch(B + p, { ...o, headers: { "content-type": "application/json", ...(o.h || {}) }, body: o.b ? JSON.stringify(o.b) : undefined }).then(async (r) => ({ s: r.status, j: await r.json().catch(() => null) }));
const ok = (n, c) => console.log(c ? "PASS" : "FAIL", n);
const img = "data:image/jpeg;base64,/9j/4AAQSkZJRg==";
setTimeout(async () => {
  try {
    ok("ping", (await J("api/ping")).j.ok);
    ok("login mala 401", (await J("api/admin/login", { method: "POST", b: { password: "x" } })).s === 401);
    ok("sin token 401", (await J("api/admin/rooms")).s === 401);
    const t = (await J("api/admin/login", { method: "POST", b: { password: "test1234" } })).j.token;
    const A = { "x-admin": t };
    const room = (await J("api/admin/rooms", { method: "POST", h: A, b: { name: "Prueba", max: 3 } })).j;
    ok("sala creada", /^[A-Z0-9]{6}$/.test(room.code));
    const p = []; for (const n of ["Ana", "Beto", "Cleo"]) p.push((await J("api/join", { method: "POST", b: { code: room.code, name: n } })).j.pid);
    ok("cupo lleno 409", (await J("api/join", { method: "POST", b: { code: room.code, name: "Dani" } })).s === 409);
    const H = (i) => ({ "x-pid": p[i] });
    for (let i = 0; i < 3; i++) ok("foto " + i, (await J(`api/rooms/${room.code}/photo`, { method: "POST", h: H(i), b: { img } })).s === 200);
    ok("foto no jpeg 400", (await J(`api/rooms/${room.code}/photo`, { method: "POST", h: H(0), b: { img: "data:text/html;base64,AAAA" } })).s === 400);
    ok("voto fuera de fase 409", (await J(`api/rooms/${room.code}/vote`, { method: "POST", h: H(0), b: { photoId: "x", score: 5 } })).s === 409);
    await J(`api/admin/rooms/${room.code}/advance`, { method: "POST", h: A });
    const st = (i) => J(`api/rooms/${room.code}/state`, { h: H(i) }).then((r) => r.j);
    const s0 = await st(0), s1 = await st(1), s2 = await st(2);
    ok("ve solo ajenas", s0.others.length === 2);
    const vote = (i, ph, sc) => J(`api/rooms/${room.code}/vote`, { method: "POST", h: H(i), b: { photoId: ph, score: sc } });
    ok("voto propio imposible", s0.others.every((o) => o.id !== s0.mine));
    // Ana(0) vota a Beto/Cleo; identificar fotos por estado de otros
    const idOf = async (i) => (await J(`api/rooms/${room.code}/state`, { h: H(i) })).j;
    const ids = (await J(`api/admin/rooms/${room.code}`, { h: A })).j;
    ok("voto 11 inválido", (await vote(0, s0.others[0].id, 11)).s === 400);
    ok("voto válido", (await vote(0, s0.others[0].id, 8)).s === 200);
    ok("voto con pid ajeno 403", (await J(`api/rooms/${room.code}/state`, { h: { "x-pid": "00000000-0000-0000-0000-000000000000" } })).s === 403);
    await vote(0, s0.others[1].id, 4); await vote(1, s1.others[0].id, 9); await vote(1, s1.others[1].id, 2); await vote(2, s2.others[0].id, 7); await vote(2, s2.others[1].id, 6);
    ok("sin cambios: same", (await J(`api/rooms/${room.code}/state?rev=${s0.rev}`, { h: H(0) })).j.same === true);
    await J(`api/admin/rooms/${room.code}/advance`, { method: "POST", h: A });
    const fin = await st(0);
    ok("top10 al cerrar", fin.status === "closed" && fin.results.length === 3 && fin.results[0].avg >= fin.results[1].avg);
    console.log(fin.results.map((r) => r.name + ":" + r.avg + "/" + r.votes).join(" "));
    ok("archivo por partida", require("fs").existsSync(path + "/data/" + room.code + ".json"));
    ok("borrar", (await J(`api/admin/rooms/${room.code}`, { method: "DELETE", h: A })).s === 200 && !require("fs").existsSync(path + "/data/" + room.code + ".json"));
    ok("traversal 404", (await fetch(B + "..%2fserver.js")).status === 404);
  } catch (e) { console.log("ERR", e); }
  srv.kill();
}, 1500);
