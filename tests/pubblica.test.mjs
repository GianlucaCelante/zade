import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const finestra = {};
for (const f of ["pulizia.js", "pubblica.js"]) vm.runInNewContext(readFileSync(new URL("../admin/" + f, import.meta.url), "utf8"), { window: finestra });

const PAGINE = ["index.html", "privacy-policy.html"];
// servizio finto: ogni blob ha per sha il suo contenuto, "remoto" sono le pagine sul repository
function servizio({ remoto = {}, conflitti = 0 } = {}) {
  const chiamate = [];
  const api = async (p, o = {}) => {
    const corpo = o.body ? JSON.parse(o.body) : null;
    chiamate.push([p.split("?")[0], corpo]);
    if (p === "/blob") return { sha: "sha:" + corpo.content };
    if (p === "/stato") return { sha: "nuovabase" };
    if (p.startsWith("/file")) return remoto[new URLSearchParams(p.slice(6)).get("path")];
    if (p === "/pubblica") {
      if (conflitti-- > 0) throw Object.assign(new Error("conflitto"), { stato: 409 });
      return { sha: "commit" };
    }
  };
  return { api, chiamate, di: (p) => chiamate.filter((c) => c[0] === p).map((c) => c[1]) };
}
const lancia = (s, extra) => finestra.pubblicaBozza({
  api: s.api, base: "base", pagine: PAGINE, normalizza: (t) => t, inBase64: async (b) => b,
  prima: { "index.html": "src=assets/img/a.webp", "privacy-policy.html": "p" },
  dopo: { "index.html": "src=assets/img/b.webp", "privacy-policy.html": "p" },
  nuovi: new Map([["assets/img/b.webp", { blob: "B" }]]), ...extra
});

test("carica solo le pagine cambiate e i file nuovi, ed elimina quelli lasciati", async () => {
  const s = servizio();
  const r = await lancia(s);
  assert.equal(r.sha, "commit");
  assert.deepEqual(s.di("/pubblica")[0].files.map((f) => [f.path, f.sha]), [
    ["assets/img/b.webp", "sha:B"], ["index.html", "sha:src=assets/img/b.webp"], ["assets/img/a.webp", null]
  ]);
});
test("un file gia' pubblicato non si ricarica", async () => {
  const s = servizio();
  await lancia(s, { nuovi: new Map([["assets/img/b.webp", { blob: "B", pubblicato: true }]]) });
  assert.equal(s.di("/blob").length, 1);
});
test("modifiche fatte durante la pubblicazione non cambiano cio' che parte", async () => {
  const s = servizio();
  const dopo = { "index.html": "src=assets/img/b.webp", "privacy-policy.html": "p" };
  const nuovi = new Map([["assets/img/b.webp", { blob: "B" }]]);
  const corsa = lancia(s, { dopo, nuovi });
  dopo["index.html"] = "src=assets/img/c.webp";
  nuovi.set("assets/img/c.webp", { blob: "C" });
  const r = await corsa;
  assert.equal(r.pagine["index.html"], "src=assets/img/b.webp");
  assert.ok(!s.di("/pubblica")[0].files.some((f) => f.path.includes("c.webp")));
});
test("conflitto senza modifiche alle pagine: riprova sulla nuova base", async () => {
  const s = servizio({ conflitti: 1, remoto: { "index.html": "src=assets/img/a.webp", "privacy-policy.html": "p" } });
  assert.equal((await lancia(s)).sha, "commit");
  assert.equal(s.di("/pubblica")[1].base, "nuovabase");
});
test("conflitto perche' era gia' arrivata (risposta persa): e' un successo", async () => {
  const s = servizio({ conflitti: 1, remoto: { "index.html": "src=assets/img/b.webp", "privacy-policy.html": "p" } });
  assert.equal((await lancia(s)).sha, "nuovabase");
  assert.equal(s.di("/pubblica").length, 1);
});
test("conflitto vero: errore, senza sovrascrivere", async () => {
  const s = servizio({ conflitti: 1, remoto: { "index.html": "altro", "privacy-policy.html": "p" } });
  await assert.rejects(lancia(s), /modificato/);
  assert.equal(s.di("/pubblica").length, 1);
});
