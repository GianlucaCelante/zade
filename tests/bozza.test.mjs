import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const finestra = {};
vm.runInNewContext(readFileSync(new URL("../admin/bozza.js", import.meta.url), "utf8"), { window: finestra });
// gli oggetti creati nel contesto di prova si confrontano come JSON
const semplice = (x) => x === null ? null : JSON.parse(JSON.stringify(x));
const { crea, valuta } = finestra.bozza;

const prima = { "index.html": "<img src=assets/img/a.webp>", "privacy-policy.html": "p" };
const nuovi = new Map([
  ["assets/img/b.webp", { blob: "B" }],
  ["assets/img/scartata.webp", { blob: "S" }],
  ["assets/img/gia.webp", { blob: "G", pubblicato: true }]
]);

test("senza modifiche non c'e' bozza", () => {
  assert.equal(crea(prima, { ...prima }, nuovi), null);
});
test("si salvano solo le pagine cambiate e i file nuovi ancora usati", () => {
  const b = semplice(crea(prima, { "index.html": "<img src=assets/img/b.webp><img src=assets/img/gia.webp>", "privacy-policy.html": "p" }, nuovi));
  assert.deepEqual(Object.keys(b.dopo), ["index.html"]);
  assert.deepEqual(b.prima, { "index.html": prima["index.html"] });
  assert.deepEqual(b.file, [["assets/img/b.webp", "B"]]);
});

const bozza = { prima: { "index.html": "vecchia" }, dopo: { "index.html": "mia" }, file: [] };
test("sito invariato: si riprende senza avvisi", () => {
  assert.deepEqual(semplice(valuta(bozza, { "index.html": "vecchia" })), { pagine: { "index.html": "mia" }, conflitto: false });
});
test("sito cambiato nel frattempo: si segnala", () => {
  assert.equal(valuta(bozza, { "index.html": "di un altro" }).conflitto, true);
});
test("bozza gia' pubblicata o assente: niente da riprendere", () => {
  assert.equal(valuta(bozza, { "index.html": "mia" }), null);
  assert.equal(valuta(undefined, { "index.html": "vecchia" }), null);
});

test("una bozza ripresa con conflitto lo ricorda anche dopo un altro salvataggio", () => {
  const origine = { "index.html": "com'era quando ho iniziato" };
  const b = crea({ "index.html": "di un altro" }, { "index.html": "mia" }, new Map(), origine);
  assert.equal(valuta(semplice(b), { "index.html": "di un altro" }).conflitto, true);
});
