/* Servizio di pubblicazione del CMS ZADE (Cloudflare Worker).
   Controlla la password e scrive sul repository: il token GitHub resta qui.
   Segreti: PASSWORD, CHIAVE (stringa casuale lunga), GITHUB_TOKEN.
   Variabili: REPO, BRANCH, ORIGINE. KV: DATI. Vedi wrangler.toml. */

const PERCORSI = /^(index\.html|privacy-policy\.html|cookie-policy\.html|assets\/(img|vid)\/[\w-]+\.(webp|jpg|mp4))$/;
const DURATA = 8 * 3600 * 1000;
const testo = new TextEncoder();

const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
async function firma(segreto, messaggio) {
  const chiave = await crypto.subtle.importKey("raw", testo.encode(segreto), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64(await crypto.subtle.sign("HMAC", chiave, testo.encode(messaggio)));
}
// confronto a tempo costante
function uguali(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
/* La password scelta dal cliente sta in KV come impronta (HMAC con CHIAVE e un sale).
   Finche' non la cambia vale il segreto PASSWORD; cancellando la voce "password" da KV si torna a quello. */
async function accesso(env) {
  const salvata = await env.DATI.get("password", "json");
  return salvata || { sale: "", h: await firma(env.CHIAVE, "|" + env.PASSWORD) };
}
const giusta = async (env, a, password) => uguali(await firma(env.CHIAVE, a.sale + "|" + password), a.h);
// la firma dei token dipende dalla password: cambiandola, le sessioni aperte decadono
async function nuovoToken(env, a) {
  const scadenza = String(Date.now() + DURATA);
  return scadenza + "." + await firma(env.CHIAVE + "|" + a.h, scadenza);
}
async function limita(req, env) {
  if (!env.LIMITE) return;
  const { success } = await env.LIMITE.limit({ key: req.headers.get("CF-Connecting-IP") || "?" });
  if (!success) throw new Errore(429, "Troppi tentativi: aspettate un minuto.");
}
async function autorizzato(req, env, a) {
  const [scadenza, f] = (req.headers.get("Authorization") || "").replace(/^Bearer /, "").split(".");
  return !!f && +scadenza > Date.now() && uguali(f, await firma(env.CHIAVE + "|" + a.h, scadenza));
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

  const a = await accesso(env);
  if (rotta === "POST /login") {
    await limita(req, env);
    const { password = "" } = await req.json().catch(() => ({}));
    if (!await giusta(env, a, password)) throw new Errore(401, "Password errata.");
    return Response.json({ token: await nuovoToken(env, a) });
  }

  if (!await autorizzato(req, env, a)) throw new Errore(401, "Accesso richiesto.");

  if (rotta === "POST /password") {
    await limita(req, env);
    const { attuale = "", nuova = "" } = await req.json().catch(() => ({}));
    // 403 e non 401: la sessione resta valida
    if (!await giusta(env, a, attuale)) throw new Errore(403, "La password attuale non \u00e8 corretta.");
    if (typeof nuova !== "string" || nuova.length < 12 || nuova.length > 200) throw new Errore(400, "La nuova password deve avere almeno 12 caratteri.");
    const sale = crypto.randomUUID();
    const salvata = { sale, h: await firma(env.CHIAVE, sale + "|" + nuova) };
    await env.DATI.put("password", JSON.stringify(salvata));
    return Response.json({ token: await nuovoToken(env, salvata) });
  }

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
    if (!/^[0-9a-f]{40}$/.test(base) || !Array.isArray(files) || !files.length || files.some((f) => !PERCORSI.test(f.path) || !(f.sha === null ? f.path.startsWith("assets/") : /^[0-9a-f]{40}$/.test(f.sha)))) {
      throw new Errore(400, "Richiesta non valida.");
    }
    const commit = await gh(env, "/git/commits/" + base);
    let modifiche = files;
    if (files.some((f) => f.sha === null)) {
      // GitHub rifiuta di eliminare un percorso che non esiste
      const presenti = new Set((await gh(env, "/git/trees/" + commit.tree.sha + "?recursive=1")).tree.map((f) => f.path));
      modifiche = files.filter((f) => f.sha !== null || presenti.has(f.path));
    }
    const albero = await gh(env, "/git/trees", { base_tree: commit.tree.sha, tree: modifiche.map((f) => ({ path: f.path, mode: "100644", type: "blob", sha: f.sha })) });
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
      if (!env.PASSWORD || !env.CHIAVE || !env.GITHUB_TOKEN || !env.DATI) throw new Errore(500, "Servizio non configurato.");
      res = await gestisci(req, env);
    } catch (e) {
      res = Response.json({ errore: e.stato ? e.message : "Errore del servizio." }, { status: e.stato || 500 });
    }
    res = new Response(res.body, res);
    Object.entries(cors).forEach(([k, v]) => res.headers.set(k, v));
    return res;
  }
};
