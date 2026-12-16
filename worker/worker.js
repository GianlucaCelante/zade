/* Servizio di pubblicazione del CMS ZADE (Cloudflare Worker).
   Controlla la password e scrive sul repository: il token GitHub resta qui.
   Segreti: PASSWORD, CHIAVE (stringa casuale lunga), GITHUB_TOKEN.
   Variabili: REPO, BRANCH, ORIGINE. Vedi wrangler.toml. */

const PERCORSI = /^(index\.html|privacy-policy\.html|cookie-policy\.html|assets\/(img|vid)\/[\w-]+\.(webp|jpg|mp4))$/;
const DURATA = 8 * 3600 * 1000;
const testo = new TextEncoder();

const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
async function firma(env, messaggio) {
  const chiave = await crypto.subtle.importKey("raw", testo.encode(env.CHIAVE + "|" + env.PASSWORD), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64(await crypto.subtle.sign("HMAC", chiave, testo.encode(messaggio)));
}
// confronto a tempo costante
function uguali(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
async function autorizzato(req, env) {
  const [scadenza, f] = (req.headers.get("Authorization") || "").replace(/^Bearer /, "").split(".");
  return !!f && +scadenza > Date.now() && uguali(f, await firma(env, scadenza));
}

class Errore extends Error {
  constructor(stato, messaggio) { super(messaggio); this.stato = stato; }
}
async function github(env, percorso, opzioni = {}) {
  const r = await fetch("https://api.github.com/repos/" + env.REPO + percorso, {
    ...opzioni,
    headers: {
      Authorization: "Bearer " + env.GITHUB_TOKEN,
      Accept: opzioni.accept || "application/vnd.github+json",
      "User-Agent": "zade-cms",
      "X-GitHub-Api-Version": "2022-11-28"
    }
  });
  if (!r.ok) throw new Errore(r.status === 422 ? 409 : 502, r.status === 422
    ? "Il sito è stato modificato nel frattempo: ricaricate la pagina."
    : "GitHub ha risposto " + r.status + ". Riprovate tra poco.");
  return r;
}
const gh = async (env, percorso, corpo, metodo = "POST") =>
  (await github(env, percorso, corpo ? { method: metodo, body: typeof corpo === "string" ? corpo : JSON.stringify(corpo) } : {})).json();

async function gestisci(req, env) {
  const url = new URL(req.url);
  const rotta = req.method + " " + url.pathname.replace(/^\/api/, "");

  if (rotta === "POST /login") {
    if (env.LIMITE) {
      const { success } = await env.LIMITE.limit({ key: req.headers.get("CF-Connecting-IP") || "?" });
      if (!success) throw new Errore(429, "Troppi tentativi: aspettate un minuto.");
    }
    const { password = "" } = await req.json().catch(() => ({}));
    if (!uguali(await firma(env, "p:" + password), await firma(env, "p:" + env.PASSWORD))) throw new Errore(401, "Password errata.");
    const scadenza = String(Date.now() + DURATA);
    return Response.json({ token: scadenza + "." + await firma(env, scadenza) });
  }

  if (!await autorizzato(req, env)) throw new Errore(401, "Accesso richiesto.");
  const ramo = env.BRANCH || "main";

  if (rotta === "GET /stato") return Response.json({ sha: (await gh(env, "/git/ref/heads/" + ramo)).object.sha });

  if (rotta === "GET /file") {
    const path = url.searchParams.get("path") || "", ref = url.searchParams.get("ref") || ramo;
    if (!PERCORSI.test(path) || !/^[\w-]+$/.test(ref)) throw new Errore(400, "File non ammesso.");
    const r = await github(env, "/contents/" + path + "?ref=" + ref, { accept: "application/vnd.github.raw+json" });
    return new Response(r.body, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
  }

  // il corpo passa a GitHub cosi' com'e', senza leggerlo: anche un video non consuma tempo di calcolo
  if (rotta === "POST /blob") {
    const r = await github(env, "/git/blobs", { method: "POST", body: req.body, duplex: "half" });
    return Response.json({ sha: (await r.json()).sha });
  }

  if (rotta === "POST /pubblica") {
    const { base, files } = await req.json();
    if (!/^[0-9a-f]{40}$/.test(base) || !Array.isArray(files) || !files.length || files.some((f) => !PERCORSI.test(f.path) || !/^[0-9a-f]{40}$/.test(f.sha))) {
      throw new Errore(400, "Richiesta non valida.");
    }
    const commit = await gh(env, "/git/commits/" + base);
    const albero = await gh(env, "/git/trees", { base_tree: commit.tree.sha, tree: files.map((f) => ({ path: f.path, mode: "100644", type: "blob", sha: f.sha })) });
    const nuovo = await gh(env, "/git/commits", { message: "Aggiornamento dei contenuti dal CMS", tree: albero.sha, parents: [base] });
    // senza force: se qualcuno ha pubblicato nel frattempo, GitHub rifiuta
    await gh(env, "/git/refs/heads/" + ramo, { sha: nuovo.sha }, "PATCH");
    return Response.json({ sha: nuovo.sha });
  }

  throw new Errore(404, "Non trovato.");
}

export default {
  async fetch(req, env) {
    const cors = {
      "Access-Control-Allow-Origin": env.ORIGINE,
      "Access-Control-Allow-Headers": "Authorization, Content-Type",
      "Access-Control-Allow-Methods": "GET, POST",
      "Access-Control-Max-Age": "86400",
      Vary: "Origin"
    };
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    let res;
    try {
      if (!env.PASSWORD || !env.CHIAVE || !env.GITHUB_TOKEN) throw new Errore(500, "Servizio non configurato.");
      res = await gestisci(req, env);
    } catch (e) {
      res = Response.json({ errore: e.stato ? e.message : "Errore del servizio." }, { status: e.stato || 500 });
    }
    res = new Response(res.body, res);
    Object.entries(cors).forEach(([k, v]) => res.headers.set(k, v));
    return res;
  }
};
