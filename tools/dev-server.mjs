// Prova locale del CMS: serve il sito e fa girare worker/worker.js con un GitHub finto.
// "Pubblica" riscrive i file nella cartella indicata: usate una copia del progetto.
//   node tools/dev-server.mjs [cartella] [porta]     password di prova: prova-locale
import http from "node:http";
import { readFile, writeFile, unlink, readdir } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import { Readable } from "node:stream";
import { pathToFileURL } from "node:url";

const radice = path.resolve(process.argv[2] || ".");
const porta = +process.argv[3] || 8787;
const { default: worker } = await import(pathToFileURL(path.join(radice, "worker/worker.js")));
const env = { PASSWORD: "prova-locale", CHIAVE: "chiave-di-prova", GITHUB_TOKEN: "finto", REPO: "locale/zade", BRANCH: "main", ORIGINE: "http://localhost:" + porta };
const kv = new Map();
env.DATI = { get: async (k, tipo) => kv.has(k) ? (tipo === "json" ? JSON.parse(kv.get(k)) : kv.get(k)) : null, put: async (k, v) => { kv.set(k, v); } };

const sha = (x) => createHash("sha1").update(x).digest("hex");
let testa = sha("inizio");
const blob = new Map(), alberi = new Map(), commit = new Map([[testa, { tree: sha("albero") }]]);
const json = (o, status = 200) => Response.json(o, { status });
globalThis.fetch = async (indirizzo, o = {}) => {
  const u = new URL(indirizzo), p = u.pathname.replace("/repos/locale/zade", "");
  const corpo = o.body ? JSON.parse(typeof o.body === "string" ? o.body : await new Response(o.body).text()) : null;
  if (p === "/git/ref/heads/main") return json({ object: { sha: testa } });
  if (p.startsWith("/contents/")) return new Response(await readFile(path.join(radice, p.slice(10))));
  if (p === "/git/blobs") { const b = Buffer.from(corpo.content, corpo.encoding === "base64" ? "base64" : "utf8"); blob.set(sha(b), b); return json({ sha: sha(b) }); }
  if (p.startsWith("/git/commits/")) return json({ tree: { sha: commit.get(p.slice(13)).tree } });
  if (p.startsWith("/git/trees/")) return json({ tree: (await readdir(radice, { recursive: true })).map((f) => ({ path: f.replaceAll("\\", "/") })) });
  if (p === "/git/trees") { const id = sha(JSON.stringify(corpo)); alberi.set(id, corpo.tree); return json({ sha: id }); }
  if (p === "/git/commits") { const id = sha(JSON.stringify(corpo) + Date.now()); commit.set(id, { tree: corpo.tree, padre: corpo.parents[0] }); return json({ sha: id }); }
  if (p === "/git/refs/heads/main") {
    const c = commit.get(corpo.sha);
    if (c.padre !== testa) return json({}, 422);
    for (const f of alberi.get(c.tree)) {
      const dove = path.join(radice, f.path);
      if (f.sha === null) await unlink(dove); else await writeFile(dove, blob.get(f.sha));
      console.log(f.sha === null ? "eliminato" : "scritto", f.path);
    }
    testa = corpo.sha;
    return json({});
  }
  return json({}, 404);
};

const TIPI = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".webp": "image/webp", ".jpg": "image/jpeg", ".png": "image/png", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".mp4": "video/mp4", ".woff2": "font/woff2" };

http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url, "http://localhost:" + porta);
    if (u.pathname.startsWith("/api/")) {
      const r = await worker.fetch(new Request(u, { method: req.method, headers: req.headers, ...(req.method === "POST" ? { body: Readable.toWeb(req), duplex: "half" } : {}) }), env);
      res.writeHead(r.status, Object.fromEntries(r.headers));
      return res.end(Buffer.from(await r.arrayBuffer()));
    }
    let f = path.join(radice, decodeURIComponent(u.pathname));
    if (!f.startsWith(radice)) throw new Error("fuori");
    if (u.pathname.endsWith("/")) f = path.join(f, "index.html");
    const dati = await readFile(f);
    res.writeHead(200, { "Content-Type": TIPI[path.extname(f).toLowerCase()] || "application/octet-stream", "Cache-Control": "no-store" });
    res.end(dati);
  } catch {
    res.writeHead(404); res.end("non trovato");
  }
}).listen(porta, "127.0.0.1", () => console.log("http://localhost:" + porta + "/admin/  (password: prova-locale)"));
