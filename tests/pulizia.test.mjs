// node --test tests/
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import worker from "../worker/worker.js";

const finestra = {};
vm.runInNewContext(readFileSync(new URL("../admin/pulizia.js", import.meta.url), "utf8"), { window: finestra });
const daEliminare = (prima, dopo) => [...finestra.fileDaEliminare(prima, dopo)];

test("una foto sostituita si elimina", () => {
  assert.deepEqual(daEliminare(['<img src="assets/img/a.webp">'], ['<img src="assets/img/a-v1.webp">']), ["assets/img/a.webp"]);
});
test("un file ancora usato da un'altra pagina o nel blocco dati resta", () => {
  const prima = ['<img src="assets/img/a.webp"> <video poster="assets/vid/p.jpg">', ""];
  const dopo = ['<script>{"foto":"assets/img/a.webp"}</script>', '<video poster="assets/vid/p.jpg">'];
  assert.deepEqual(daEliminare(prima, dopo), []);
});
test("srcset e video: ogni variante non piu' usata, una volta sola", () => {
  const prima = ['srcset="assets/img/v-1100.webp 1100w, assets/img/v-2000.webp 2000w" src="assets/img/v-1100.webp" data-src-pc="assets/vid/x.mp4"'];
  assert.deepEqual(daEliminare(prima, [""]).sort(), ["assets/img/v-1100.webp", "assets/img/v-2000.webp", "assets/vid/x.mp4"]);
});
test("font, script e file mai usati dalle pagine non si toccano", () => {
  assert.deepEqual(daEliminare(['assets/js/main.js assets/font/a.woff2'], [""]), []);
});

/* ---------- Worker ---------- */
const SHA = "a".repeat(40);
const env = { PASSWORD: "password-di-prova", CHIAVE: "k", GITHUB_TOKEN: "x", ORIGINE: "http://a", REPO: "r/r", DATI: { get: async () => null, put: async () => {} } };
async function pubblica(files) {
  let albero;
  globalThis.fetch = async (u, o = {}) => {
    if (u.includes("?recursive=1")) return Response.json({ tree: [{ path: "assets/img/a.webp" }, { path: "index.html" }] });
    if (u.endsWith("/git/trees")) albero = JSON.parse(o.body).tree;
    return Response.json({ sha: SHA, tree: { sha: SHA } });
  };
  const chiama = (p, body, token) => worker.fetch(new Request("http://a" + p, { method: "POST", headers: token ? { Authorization: "Bearer " + token } : {}, body: JSON.stringify(body) }), env);
  const { token } = await (await chiama("/login", { password: env.PASSWORD })).json();
  const r = await chiama("/pubblica", { base: SHA, files }, token);
  return { stato: r.status, albero };
}

test("il worker elimina un file in assets (sha null)", async () => {
  const r = await pubblica([{ path: "assets/img/a.webp", sha: null }]);
  assert.equal(r.stato, 200);
  assert.equal(r.albero[0].sha, null);
});
test("eliminare un file che non c'e' gia' piu' non blocca la pubblicazione", async () => {
  const r = await pubblica([{ path: "assets/img/sparito.webp", sha: null }, { path: "index.html", sha: SHA }]);
  assert.equal(r.stato, 200);
  assert.deepEqual(r.albero.map((f) => f.path), ["index.html"]);
});
test("il worker rifiuta di eliminare pagine e altri file", async () => {
  for (const path of ["index.html", "assets/js/main.js", "admin/admin.js", "assets/img/../../index.html"]) {
    assert.equal((await pubblica([{ path, sha: null }])).stato, 400, path);
  }
});
