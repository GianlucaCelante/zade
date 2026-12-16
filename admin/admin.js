/* Gestione del sito ZADE.
   L'HTML pubblicato e' la fonte dei contenuti: si legge da GitHub, si modifica il DOM
   ("docs") e si ripubblica. L'anteprima e' una copia di quel DOM in un iframe: ogni
   elemento porta data-cms-i, l'indice del suo gemello nel DOM di partenza. */
(function () {
  "use strict";

  const PAGINE = ["index.html", "privacy-policy.html", "cookie-policy.html"];
  const SITO = new URL("../", location.href).href;
  const FORME = [["doghe", "Doghe orizzontali larghe 15"], ["simil", "Doghe orizzontali larghe 20"], ["standard", "Pannello dogato verticale"],
    ["energy", "Lastre in gres"], ["style", "Bugne sagomate"], ["legno", "Legno con finestrature"], ["grecato", "Lamiera grecata"], ["libera", "Solo telaio"]];
  const SEZIONI = [["Allestimento furgoni", ["#furgoni", ".dettagli"], "furgoni"], ["Porte basculanti", ["#basculanti"], "basculanti"],
    ["Garanzie “Su tutti i modelli”", ["#sicurezza"], "sicurezza"], ["Cancelli e ringhiere", ["#cancelli"], "cancelli"], ["Dal 1980", [".anni"], ""]];
  // zone scritte dal JavaScript del sito: non si modificano cliccando, ma dal pannello
  const DA_PANNELLO = ".modelli-lista, #colori, .scheda, #riassunto, #coloreNome, #notaColore, #modelloScelto, #l-misure, #conferma";

  const $ = (s, r = document) => r.querySelector(s);
  const frame = $("#anteprima");
  let token = sessionStorage.getItem("zade-token") || "";
  let base = "";              // commit da cui si e' partiti
  let docs = {}, iniziali = {}, dati = null;
  const nuovi = new Map();    // percorso -> { blob, url } dei file non ancora pubblicati
  const stretto = matchMedia("(max-width: 800px)");
  let pagina = "index.html", vista = stretto.matches ? "tel" : "pc", prova = false, pannello = "aiuto";
  let nodi = [];              // elementi del DOM di partenza, nell'ordine di data-cms-i
  let occupato = false;
  let storia = [], ultimo = null, quando = 0; // per "Annulla ultima modifica"
  let bozzaPronta = false, bozzaMia = false, bozzaAttesa = 0;
  let origine = {}; // vedi bozza.crea; vale fino a pubblicazione o scarto

  /* ---------- Servizio ---------- */
  async function api(percorso, opzioni = {}) {
    const r = await fetch(window.ZADE_API + percorso, {
      ...opzioni,
      headers: { ...(token ? { Authorization: "Bearer " + token } : {}), ...(opzioni.body ? { "Content-Type": "application/json" } : {}) }
    }).catch(() => { throw new Error("Il servizio di pubblicazione non risponde. Controllate la connessione."); });
    if (r.status === 401 && percorso !== "/login") { esci(); throw new Error("Sessione scaduta: inserite di nuovo la password."); }
    const tipo = r.headers.get("Content-Type") || "";
    const corpo = tipo.includes("json") ? await r.json() : await r.text();
    if (!r.ok) throw Object.assign(new Error(corpo.errore || "Errore " + r.status), { stato: r.status });
    return corpo;
  }
  function esci() {
    token = ""; sessionStorage.removeItem("zade-token");
    $("#app").hidden = true; $("#accesso").hidden = false;
  }
  $("#accesso").addEventListener("submit", async (e) => {
    e.preventDefault();
    $("#accessoErrore").textContent = "";
    try {
      token = (await api("/login", { method: "POST", body: JSON.stringify({ password: $("#password").value }) })).token;
      sessionStorage.setItem("zade-token", token);
      $("#password").value = "";
      // dopo una sessione scaduta le modifiche sono ancora in pagina: non ricaricare
      if (base) { $("#accesso").hidden = true; $("#app").hidden = false; adatta(); } else await carica();
    } catch (err) { $("#accessoErrore").textContent = err.message; }
  });

  const analizza = (html) => new DOMParser().parseFromString(html, "text/html");
  const scrivi = (d) => "<!doctype html>\n" + d.documentElement.outerHTML + "\n";

  // mentre si carica, si prepara un file o si pubblica non si puo' toccare altro
  async function conBlocco(messaggio, fn) {
    if (occupato) return;
    occupato = true; document.body.classList.add("occupato"); aggiornaStato(messaggio);
    try { return await fn(); }
    finally { occupato = false; document.body.classList.remove("occupato"); aggiornaStato(); }
  }
  const carica = () => conBlocco("Caricamento\u2026", async () => {
    bozzaPronta = false; clearTimeout(bozzaAttesa); origine = {};
    const nuovaBase = (await api("/stato")).sha;
    const testi = await Promise.all(PAGINE.map((p) => api("/file?path=" + p + "&ref=" + nuovaBase)));
    const letti = testi.map(analizza);
    base = nuovaBase;
    PAGINE.forEach((p, i) => { docs[p] = letti[i]; iniziali[p] = scrivi(letti[i]); });
    dati = JSON.parse($("#dati-sito", docs["index.html"]).textContent);
    nuovi.forEach((n) => URL.revokeObjectURL(n.url)); nuovi.clear();
    storia = []; ultimo = fotografia();
    $("#accesso").hidden = true; $("#app").hidden = false;
    disegna(); mostraPannello(pannello);
  }).then(proponiBozza);

  /* ---------- Bozza: le modifiche non pubblicate sopravvivono alla chiusura della scheda ---------- */
  async function salvaBozza() {
    clearTimeout(bozzaAttesa);
    if (!bozzaPronta) return;
    const b = bozza.crea(iniziali, Object.fromEntries(PAGINE.map((p) => [p, scrivi(docs[p])])), nuovi, origine);
    // si cancella solo la bozza scritta da questa scheda: una seconda scheda pulita non tocca quella altrui
    try {
      if (b) { bozzaMia = true; await bozza.salva(b); }
      else if (bozzaMia) { bozzaMia = false; await bozza.elimina(); }
    } catch (e) { console.warn("Bozza non salvata", e); }
  }
  async function proponiBozza() {
    if (!base) return;
    const salvata = await bozza.leggi().catch(() => null);
    const esito = bozza.valuta(salvata, iniziali);
    if (esito && await chiediBozza(esito.conflitto)) {
      salvata.file.forEach(([percorso, blob]) => aggiungiFile(percorso, blob));
      Object.entries(esito.pagine).forEach(([p, html]) => { docs[p] = analizza(html); });
      dati = JSON.parse($("#dati-sito", docs["index.html"]).textContent);
      bozzaMia = true; quando = 0; origine = salvata.prima;
      disegna(); mostraPannello(pannello);
    } else if (salvata) { // scartata, oppure gia' pubblicata
      await bozza.elimina().catch(() => {});
    }
    bozzaPronta = true; aggiornaStato();
  }
  function chiediBozza(conflitto) {
    const d = $("#ripresa");
    $("#ripresaAvviso").hidden = !conflitto;
    return new Promise((ok) => {
      // solo i due pulsanti decidono: Esc non deve buttare via il lavoro (Chrome al secondo Esc chiude comunque)
      d.oncancel = (e) => e.preventDefault();
      d.onclose = () => d.returnValue ? ok(d.returnValue === "si") : d.showModal();
      d.returnValue = "";
      d.showModal();
    });
  }
  window.addEventListener("pagehide", salvaBozza);
  document.addEventListener("visibilitychange", () => { if (document.hidden) salvaBozza(); });

  /* ---------- Stato ---------- */
  const paginaCambiata = (p) => scrivi(docs[p]) !== iniziali[p];
  const cambiato = () => PAGINE.some(paginaCambiata);
  const fotografia = () => PAGINE.map((p) => scrivi(docs[p]));
  // ogni cambiamento lascia un passo indietro; la battitura continua vale un passo solo
  function ricorda() {
    if (!base || !ultimo) return;
    const ora = fotografia();
    if (ora.every((t, i) => t === ultimo[i])) return;
    if (Date.now() - quando > 1500) { storia.push(ultimo); if (storia.length > 40) storia.shift(); }
    quando = Date.now(); ultimo = ora;
  }
  function indietro() {
    const prima = storia.pop();
    if (!prima) return;
    PAGINE.forEach((p, i) => { docs[p] = analizza(prima[i]); });
    dati = JSON.parse($("#dati-sito", docs["index.html"]).textContent);
    ultimo = prima; quando = 0;
    rifai();
  }
  function aggiornaStato(messaggio) {
    if (!base) return;
    ricorda();
    if (bozzaPronta) { clearTimeout(bozzaAttesa); bozzaAttesa = setTimeout(salvaBozza, 400); }
    const si = cambiato();
    $("#pubblica").disabled = !si || occupato;
    $("#annulla").disabled = !si || occupato;
    $("#indietro").disabled = !storia.length || occupato;
    $("#stato").textContent = typeof messaggio === "string" ? messaggio : si ? "Modifiche non pubblicate" : "Tutto pubblicato";
  }
  window.addEventListener("beforeunload", (e) => { if (base && cambiato()) e.preventDefault(); });
  function salvaDati() {
    $("#dati-sito", docs["index.html"]).textContent = "\n" + JSON.stringify(dati, null, 1).replace(/</g, "\\u003c") + "\n";
  }

  /* ---------- Anteprima ---------- */
  function disegna() {
    const src = docs[pagina];
    nodi = Array.from(src.documentElement.querySelectorAll("*"));
    const copia = src.documentElement.cloneNode(true);
    Array.from(copia.querySelectorAll("*")).forEach((el, i) => el.setAttribute("data-cms-i", i));
    const testa = copia.querySelector("head");
    const crea = (tag) => src.createElement(tag);
    // niente animazioni mentre si modifica: il sito si comporta come con "movimento ridotto"
    const fermo = crea("script");
    fermo.textContent = prova ? "" : "(function(){var m=window.matchMedia.bind(window);window.matchMedia=function(q){var r=m(q);return /reduced-motion/.test(q)?{matches:true,media:q,addEventListener:function(){},removeEventListener:function(){}}:r}})();";
    const stile = crea("style");
    stile.textContent = prova ? "" : "[data-cms-hover]{outline:2px dashed #e8632b!important;outline-offset:2px;cursor:pointer}[data-cms-edit]{outline:2px solid #e8632b!important;outline-offset:3px;cursor:text}.ln:has([data-cms-edit]){overflow:visible!important}@media (max-width:860px){.visore-palco-wrap{position:static!important}}";
    const radice = crea("base"); radice.href = SITO;
    testa.prepend(radice, fermo);
    testa.append(stile);
    let html = "<!doctype html>\n" + copia.outerHTML;
    nuovi.forEach((n, percorso) => { html = html.split(percorso).join(n.url); });
    const y = frame.contentWindow && frame.contentWindow.scrollY || 0;
    frame.onload = () => {
      const w = frame.contentWindow;
      if (y) setTimeout(() => w.scrollTo({ top: y, behavior: "instant" }), 80);
      collega(frame.contentDocument);
    };
    frame.srcdoc = html;
    adatta();
  }
  function adatta() {
    const s = $("#scena"), w = s.clientWidth, h = s.clientHeight;
    if (!w) return;
    const larga = vista === "tel" ? 390 : Math.max(1280, w);
    const k = Math.min(1, w / larga);
    const alta = vista === "tel" ? Math.min(844, h / k) : h / k;
    frame.style.width = larga + "px"; frame.style.height = alta + "px";
    frame.style.transform = "translateX(" + Math.max(0, (w - larga * k) / 2) + "px) scale(" + k + ")";
  }
  window.addEventListener("resize", adatta);

  const testiDi = (el) => Array.from(el.childNodes).filter((n) => n.nodeType === 3 && n.nodeValue.trim());
  const gemello = (el) => el && el.dataset.cmsI !== undefined ? nodi[+el.dataset.cmsI] : null;
  const vivo = (sorgente) => frame.contentDocument && frame.contentDocument.querySelector('[data-cms-i="' + nodi.indexOf(sorgente) + '"]');

  function testoSotto(d, x, y) {
    let nodo = null;
    if (d.caretPositionFromPoint) { const p = d.caretPositionFromPoint(x, y); nodo = p && p.offsetNode; }
    else if (d.caretRangeFromPoint) { const r = d.caretRangeFromPoint(x, y); nodo = r && r.startContainer; }
    if (!nodo || nodo.nodeType !== 3 || !nodo.nodeValue.trim()) return null;
    const r = d.createRange(); r.selectNodeContents(nodo);
    const dentro = Array.from(r.getClientRects()).some((q) => x >= q.left - 2 && x <= q.right + 2 && y >= q.top - 2 && y <= q.bottom + 2);
    return dentro && gemello(nodo.parentElement) && !nodo.parentElement.closest("script, style, svg") ? nodo : null;
  }
  const mediaSotto = (d, x, y) => d.elementsFromPoint(x, y).find((el) => (el.tagName === "IMG" || el.tagName === "VIDEO") && gemello(el));

  function collega(d) {
    if (prova) {
      // si prova il sito, ma senza uscire dall'anteprima
      d.addEventListener("click", (e) => {
        const a = e.target.closest("a[href]");
        if (!a || a.getAttribute("href").startsWith("#")) return;
        e.preventDefault();
        const meta = a.getAttribute("href").split("#")[0];
        if (PAGINE.includes(meta)) vaiPagina(meta);
      }, true);
      d.addEventListener("submit", (e) => { e.preventDefault(); e.stopPropagation(); }, true);
      return;
    }
    // il CSS "movimento ridotto" vale anche qui, qualunque sia l'impostazione del computer
    let fermo = "";
    Array.from(d.styleSheets).forEach((foglio) => {
      try {
        Array.from(foglio.cssRules).forEach((r) => {
          if (r.media && /reduced-motion:\s*reduce/.test(r.media.mediaText)) fermo += Array.from(r.cssRules).map((x) => x.cssText).join("");
        });
      } catch (err) { /* foglio non leggibile */ }
    });
    if (fermo) { const s = d.createElement("style"); s.textContent = fermo; d.head.append(s); }
    let acceso = null;
    d.addEventListener("pointermove", (e) => {
      const t = testoSotto(d, e.clientX, e.clientY);
      const el = t ? t.parentElement : mediaSotto(d, e.clientX, e.clientY);
      if (el === acceso) return;
      if (acceso) acceso.removeAttribute("data-cms-hover");
      acceso = el || null;
      if (acceso) acceso.setAttribute("data-cms-hover", "");
    });
    // in modifica nessun click deve arrivare al sito (link, invio del modulo, visore)
    ["click", "change", "submit"].forEach((tipo) => d.addEventListener(tipo, (e) => {
      if (tipo === "change") return;
      if (e.target.closest("[data-cms-edit]")) { e.preventDefault(); e.stopPropagation(); return; }
      if (tipo === "click" && !e.isTrusted) return; // click generati dal pannello
      e.preventDefault(); e.stopPropagation();
      if (tipo !== "click") return;
      if (e.target.closest("#menuBtn")) { d.documentElement.classList.toggle("menu-open"); return; }
      if (e.target.closest(DA_PANNELLO)) { mostraPannello("modelli"); return; }
      let t = testoSotto(d, e.clientX, e.clientY);
      // tocco accanto alle lettere: se l'elemento ha un solo testo, e' quello
      if (!t && gemello(e.target) && testiDi(e.target).length === 1 && !e.target.closest("svg")) t = testiDi(e.target)[0];
      const recapito = campoRecapito(t ? t.parentElement : e.target.closest("a, address"), t);
      if (recapito) return apriAzienda(recapito);
      if (t) return modificaTesto(t);
      const m = mediaSotto(d, e.clientX, e.clientY);
      if (m) mostraMedia(gemello(m));
    }, true));
  }

  function modificaTesto(nodo) {
    const d = nodo.ownerDocument, el = nodo.parentElement;
    const n = testiDi(el).indexOf(nodo);
    const sorgente = testiDi(gemello(el))[n];
    if (!sorgente) return;
    const originale = sorgente.nodeValue;
    const prima = originale.match(/^\s*/)[0], dopo = originale.match(/\s*$/)[0];
    const span = d.createElement("span");
    span.setAttribute("data-cms-edit", "");
    span.contentEditable = "plaintext-only";
    span.textContent = originale.trim();
    nodo.replaceWith(span);
    span.focus();
    d.getSelection().selectAllChildren(span);
    d.getSelection().collapseToEnd();
    const scrivi = () => {
      const v = span.textContent.replace(/\s*\n\s*/g, " ").trim();
      sorgente.nodeValue = v ? prima + v + dopo : originale; // un testo vuoto non si salva
      aggiornaStato();
    };
    span.addEventListener("input", scrivi);
    span.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Escape") { e.preventDefault(); span.textContent = originale.trim(); span.blur(); }
      if (e.key === "Enter") { e.preventDefault(); span.blur(); }
    });
    span.addEventListener("blur", () => { scrivi(); span.replaceWith(d.createTextNode(sorgente.nodeValue)); }, { once: true });
  }

  /* ---------- File: foto e video ---------- */
  function scegliFile(tipi) {
    return new Promise((risolvi) => {
      const f = $("#file");
      f.accept = tipi; f.value = "";
      f.onchange = () => risolvi(f.files[0]);
      f.oncancel = () => risolvi(null);
      f.click();
    });
  }
  const nomeNuovo = (cartella, vecchio, est) => {
    const radice = (vecchio || "foto").split("/").pop().replace(/\.\w+$/, "").replace(/(-v[0-9a-z]{6,})+$/, "");
    return "assets/" + cartella + "/" + radice + "-v" + Date.now().toString(36) + Math.floor(Math.random() * 1296).toString(36) + "." + est;
  };
  function aggiungiFile(percorso, blob) { nuovi.set(percorso, { blob, url: URL.createObjectURL(blob) }); return percorso; }
  const indirizzo = (percorso) => (nuovi.get(percorso) || {}).url || SITO + percorso;

  const tela = (sorgente, sw, sh, w, h, tipo) => new Promise((ok) => {
    const c = document.createElement("canvas"); c.width = w; c.height = h;
    const k = Math.max(w / sw, h / sh);
    c.getContext("2d").drawImage(sorgente, (w - sw * k) / 2, (h - sh * k) / 2, sw * k, sh * k);
    c.toBlob(ok, tipo, 0.84);
  });
  /* ritaglia al centro nelle proporzioni del posto, cosi' l'impaginazione non cambia; non ingrandisce */
  async function preparaFoto(file, w, h, vecchio) {
    const img = await createImageBitmap(file).catch(() => { throw new Error("Questo file non è una foto leggibile (usate JPG, PNG o WebP)."); });
    const k = Math.min(1, img.width / w, img.height / h);
    const blob = await tela(img, img.width, img.height, Math.round(w * k), Math.round(h * k), "image/webp");
    return aggiungiFile(nomeNuovo("img", vecchio, "webp"), blob);
  }
  async function cambiaFoto(img) {
    const file = await scegliFile("image/jpeg,image/png,image/webp");
    if (file) await conBlocco("Preparo la foto\u2026", () => metti(img, file));
  }
  async function metti(img, file) {
    const w = +img.getAttribute("width") || 1200, h = +img.getAttribute("height") || 900;
    const vecchio = img.getAttribute("src");
    if (img.hasAttribute("srcset")) {
      const voci = [];
      for (const voce of img.getAttribute("srcset").split(",")) {
        const [p, largo] = voce.trim().split(/\s+/);
        const l = parseInt(largo, 10);
        voci.push({ l, p: await preparaFoto(file, l, Math.round(l * h / w), p) });
      }
      img.setAttribute("srcset", voci.map((v) => v.p + " " + v.l + "w").join(", "));
      img.setAttribute("src", voci[0].p);
    } else {
      img.setAttribute("src", await preparaFoto(file, w, h, vecchio));
    }
  }
  async function cambiaVideo(video, chiavi) {
    const file = await scegliFile("video/mp4");
    if (!file) return;
    if (file.size > 12 * 1024 * 1024) throw new Error("Il video pesa " + Math.round(file.size / 1048576) + " MB: il limite \u00e8 12 MB. Accorciatelo o comprimetelo.");
    await conBlocco("Preparo il video\u2026", async () => {
      const v = document.createElement("video");
      v.muted = true; v.playsInline = true; v.preload = "auto"; v.src = URL.createObjectURL(file);
      await new Promise((ok, no) => { v.onloadeddata = ok; v.onerror = () => no(new Error("Il video non si legge: serve un MP4 (H.264).")); });
      await new Promise((ok) => { v.onseeked = ok; v.currentTime = Math.min(0.1, v.duration / 2); });
      const copertina = await tela(v, v.videoWidth, v.videoHeight, v.videoWidth, v.videoHeight, "image/jpeg");
      URL.revokeObjectURL(v.src);
      const percorso = aggiungiFile(nomeNuovo("vid", video.getAttribute(chiavi[0]), "mp4"), file);
      const figura = aggiungiFile(nomeNuovo("vid", video.getAttribute("poster"), "jpg"), copertina);
      chiavi.forEach((k) => {
        video.setAttribute(k, percorso);
        video.setAttribute(k === "data-src-tel" ? "data-poster-tel" : "poster", figura);
      });
    });
  }

  /* ---------- Mattoni del pannello ---------- */
  function el(tag, attr = {}, ...figli) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attr)) {
      if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
      else if (v === true) n.setAttribute(k, "");
      else if (v !== false && v != null) n.setAttribute(k, v);
    }
    n.append(...figli.flat().filter((f) => f != null && f !== false));
    return n;
  }
  function campo(nome, valore, quando, attr = {}) {
    const lungo = attr.righe;
    const i = el(lungo ? "textarea" : "input", lungo ? { rows: lungo } : { type: "text", ...attr });
    i.value = valore;
    i.addEventListener("input", () => { quando(i.value); aggiornaStato(); });
    return el("label", { class: "campo" }, el("span", {}, nome), i);
  }
  function spunta(nome, valore, quando) {
    const i = el("input", { type: "checkbox" });
    i.checked = valore;
    i.addEventListener("change", () => { quando(i.checked); aggiornaStato(); });
    return el("label", { class: "riga" }, i, nome);
  }
  // ogni pulsante e' un passo a se' per "Annulla ultima modifica"
  const quandoFine = () => { quando = 0; };
  const bottone = (testo, quando, attr = {}) => el("button", {
    type: "button", ...attr,
    onclick: async (e) => {
      e.preventDefault();
      try { quandoFine(); await quando(); aggiornaStato(); } catch (err) { alert(err.message); }
    }
  }, testo);
  // dopo una modifica di struttura: ridisegna pannello e anteprima
  function rifai() { disegna(); mostraPannello(pannello); aggiornaStato(); }
  function sposta(lista, i, d) {
    const j = i + d;
    if (j < 0 || j >= lista.length) return false;
    [lista[i], lista[j]] = [lista[j], lista[i]];
    return true;
  }
  function vaiPagina(p) { pagina = p; $("#pagina").value = p; frame.contentWindow.scrollTo(0, 0); disegna(); }
  // porta in vista il punto che si sta modificando
  function inVista(selettore, blocco = "center") {
    const t = frame.contentDocument && frame.contentDocument.querySelector(selettore);
    if (t) t.scrollIntoView({ behavior: "instant", block: blocco });
  }
  function vaiA(selettore) {
    if (pagina !== "index.html") vaiPagina("index.html");
    setTimeout(() => {
      const t = frame.contentDocument && frame.contentDocument.querySelector(selettore);
      if (t) t.scrollIntoView({ behavior: "instant", block: "start" });
    }, 60);
  }

  /* ---------- Contatti e dati aziendali ---------- */
  function forme(a) {
    const piu = "+39" + a.telefono.replace(/\D/g, "").replace(/^39(?=0)/, "");
    const comune = a.comune + " (" + a.provincia + ")";
    const cerca = encodeURIComponent(a.via + ", " + a.cap + " " + a.comune + " " + a.provincia);
    // prima le forme lunghe, cosi' quelle corte non le spezzano
    return [cerca, piu, a.telefono, a.ragioneSociale, a.piva, a.via, a.cap + " " + comune, comune];
  }
  const NOMI_DATI = { telefono: "Telefono", emailFurgoni: "Email allestimento furgoni", emailLavorazioni: "Email lavorazioni metalliche", via: "Via e numero", cap: "CAP", comune: "Comune", provincia: "Provincia (sigla)", ragioneSociale: "Ragione sociale", piva: "Partita IVA" };
  const EMAIL = { furgoni: "emailFurgoni", lavorazioni: "emailLavorazioni" };
  // il testo toccato e' un recapito? allora si cambia dal pannello, cosi' cambia ovunque
  function campoRecapito(nodo, testo) {
    if (!nodo || !nodo.closest) return "";
    const mail = nodo.closest("[data-email]");
    if (mail) return EMAIL[mail.dataset.email];
    if (nodo.closest('a[href^="tel:"]') && nodo.textContent.includes(dati.azienda.telefono)) return "telefono";
    if (nodo.closest("address")) return "via";
    // solo scritte brevi: un paragrafo che cita la ditta resta modificabile come testo
    const t = testo ? testo.nodeValue.trim() : "";
    return ["telefono", "piva", "ragioneSociale", "via"].find((k) => t.includes(dati.azienda[k]) && t.length <= dati.azienda[k].length + 25) || "";
  }
  function apriAzienda(k) {
    mostraPannello("azienda");
    const i = $('#pannello input[name="' + k + '"]');
    if (i) { i.scrollIntoView({ block: "center" }); i.focus(); }
  }
  function cambiaAzienda(nuova) {
    const prima = forme(dati.azienda), dopo = forme(nuova);
    const coppie = prima.map((v, i) => [v, dopo[i]]).filter(([v, n]) => v !== n);
    const tradotto = (s) => {
      // due passaggi con segnaposto: un valore nuovo non viene riscritto da una regola successiva
      coppie.forEach(([v], i) => { s = s.split(v).join("\u0001" + i + "\u0001"); });
      return s.replace(/\u0001(\d+)\u0001/g, (_, i) => coppie[i][1]);
    };
    PAGINE.forEach((p) => {
      const d = docs[p];
      const giro = d.createTreeWalker(d.documentElement, NodeFilter.SHOW_TEXT);
      let n;
      while ((n = giro.nextNode())) {
        if (n.parentElement.closest("script, style")) continue;
        const t = tradotto(n.nodeValue);
        if (t !== n.nodeValue) n.nodeValue = t;
      }
      d.querySelectorAll("[href], [content], [aria-label]").forEach((e) => {
        ["href", "content", "aria-label"].forEach((k) => {
          const v = e.getAttribute(k);
          if (v && tradotto(v) !== v) e.setAttribute(k, tradotto(v));
        });
      });
    });
    // le email si riconoscono dal segno data-email, non dal testo: le due possono essere uguali
    PAGINE.forEach((p) => docs[p].querySelectorAll("a[data-email]").forEach((a) => {
      const k = EMAIL[a.dataset.email], vecchia = dati.azienda[k];
      if (vecchia === nuova[k]) return;
      a.setAttribute("href", a.getAttribute("href").replace(vecchia, nuova[k]));
      a.childNodes.forEach((n) => { if (n.nodeType === 3 && n.nodeValue.includes(vecchia)) n.nodeValue = n.nodeValue.replace(vecchia, nuova[k]); });
    }));
    dati.azienda = nuova;
    salvaDati();
  }
  function controllo(k, v) {
    if (v.length < 2) return "Questo campo non pu\u00f2 restare vuoto.";
    if (k.startsWith("email") && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return "Controllate l'indirizzo email.";
    if (k === "telefono" && v.replace(/\D/g, "").length < 6) return "Il telefono sembra incompleto.";
    return "";
  }
  function pannelloAzienda(box) {
    box.append(el("h2", {}, "Contatti e dati aziendali"), el("p", {}, "Scrivete e passate al campo seguente: si aggiorna ovunque (home, pi\u00e8 di pagina, privacy, modulo)."));
    Object.entries(NOMI_DATI).forEach(([k, nome]) => {
      const esito = el("small", { class: "errore", role: "alert" });
      const i = el("input", { type: "text", name: k });
      i.value = dati.azienda[k];
      i.addEventListener("change", () => {
        const v = i.value.trim();
        esito.textContent = controllo(k, v);
        if (esito.textContent || v === dati.azienda[k]) return;
        quandoFine();
        cambiaAzienda({ ...dati.azienda, [k]: v });
        disegna(); aggiornaStato();
      });
      box.append(el("label", { class: "campo" }, el("span", {}, nome), i, esito));
    });
  }

  /* ---------- Basculanti ---------- */
  /* la parte statica del visore (elenco, prima scheda) si rigenera dai dati */
  function allineaModelli() {
    const d = docs["index.html"];
    const lista = $(".modelli-lista", d);
    const visibili = dati.modelli.filter((m) => m.visibile);
    lista.textContent = "";
    visibili.forEach((m, i) => {
      const l = d.createElement("label"); l.className = "mod";
      const r = d.createElement("input"); r.type = "radio"; r.name = "modello"; r.value = m.id; if (!i) r.setAttribute("checked", "");
      const img = d.createElement("img"); img.className = "mod-img";
      for (const [k, v] of Object.entries({ src: m.foto, width: "760", height: "950", loading: "lazy", decoding: "async", alt: "" })) img.setAttribute(k, v);
      const n = d.createElement("span"); n.className = "mod-n"; n.textContent = m.nome;
      const s = d.createElement("span"); s.className = "mod-s"; s.textContent = m.etichetta;
      if (m.breve) n.textContent = m.breve;
      l.append(r, img, n, s);
      lista.append("\n              ", l);
    });
    const m = visibili[0];
    const foto = $("#fotoModello", d); foto.setAttribute("src", m.foto); foto.setAttribute("alt", m.alt);
    const spec = $("#schedaSpec", d); spec.textContent = "";
    m.spec.forEach((s) => {
      const sp = d.createElement("span"); sp.textContent = s.t;
      if (s.v) { const b = d.createElement("b"); b.textContent = s.v; sp.append(" ", b); }
      spec.append(sp);
    });
    $("#schedaTesto", d).textContent = m.testo;
    const c = dati.colori[m.colore];
    const nome = c.nome.charAt(0).toUpperCase() + c.nome.slice(1);
    $("#riassunto", d).textContent = m.nome + ", " + c.nome + (m.pedonale ? ", con porta pedonale" : "");
    $("#modelloScelto-testo", d).textContent = "";
    $("#notaColore", d).textContent = m.nota;
    $("#coloreNome", d).textContent = nome;
    salvaDati();
  }
  function mostraModello(id) {
    if (pagina !== "index.html") return;
    const r = frame.contentDocument.querySelector('input[name="modello"][value="' + id + '"]');
    if (!r) return;
    r.checked = true;
    r.dispatchEvent(new Event("change", { bubbles: true }));
  }
  // passa i dati nuovi al sito nell'anteprima, senza ricaricarlo
  function vivi(id, colore) {
    allineaModelli();
    const w = frame.contentWindow;
    if (pagina !== "index.html" || !w.ZADE || !w.ZADE.aggiorna) return disegna();
    let testo = JSON.stringify(dati);
    nuovi.forEach((n, percorso) => { testo = testo.split(percorso).join(n.url); });
    const lista = w.document.querySelector(".modelli-lista");
    let elenco = $(".modelli-lista", docs["index.html"]).innerHTML;
    nuovi.forEach((n, percorso) => { elenco = elenco.split(percorso).join(n.url); });
    lista.innerHTML = elenco;
    w.ZADE.aggiorna(JSON.parse(testo), id, colore);
  }
  let aperto = "";
  function pannelloModelli(box) {
    const subito = (id, punto) => { vivi(id); if (punto) inVista(punto); };
    box.append(el("h2", {}, "Porte basculanti"), el("p", {}, "Aprite un modello per modificarlo: l'anteprima lo seleziona."));
    dati.modelli.forEach((m, i) => {
      const scheda = el("details", { class: "scheda", name: "modello", open: aperto === m.id });
      const mod = (k, punto) => (v) => {
        m[k] = v;
        if (k === "nome") { delete m.breve; scheda.querySelector("summary").textContent = v; }
        subito(m.id, punto);
      };
      const forma = el("select", { onchange: (e) => { quandoFine(); m.forma = e.target.value; subito(m.id, "#palcoVisore"); aggiornaStato(); } },
        FORME.map(([v, n]) => el("option", { value: v, selected: v === m.forma }, n)));
      const principale = el("select", { onchange: (e) => { quandoFine(); m.colore = e.target.value; subito(m.id, "#palcoVisore"); aggiornaStato(); } },
        m.colori.map((c) => el("option", { value: c, selected: c === m.colore }, dati.colori[c].nome)));
      scheda.append(
        el("summary", {}, m.nome + (m.visibile ? "" : " (nascosto)")),
        campo("Nome", m.nome, mod("nome", "#sceltaModello label:has(input:checked)")),
        campo("Etichetta sotto il nome", m.etichetta, mod("etichetta", "#sceltaModello label:has(input:checked)")),
        ...[0, 1].map((n) => {
          const s = m.spec[n] || { t: "", v: "" };
          return el("div", { class: "riga" },
            el("div", { class: "cresce" }, campo("Caratteristica " + (n + 1), s.t, (v) => { s.t = v; m.spec[n] = s; subito(m.id, "#schedaSpec"); })),
            el("div", { class: "cresce" }, campo("Valore in grassetto", s.v, (v) => { s.v = v; m.spec[n] = s; subito(m.id, "#schedaSpec"); })));
        }),
        campo("Descrizione", m.testo, mod("testo", "#schedaTesto"), { righe: 3 }),
        el("div", { class: "riga" }, el("img", { class: "mini", src: indirizzo(m.foto), alt: "" }),
          bottone("Cambia foto", async () => {
            const file = await scegliFile("image/jpeg,image/png,image/webp");
            if (!file) return;
            await conBlocco("Preparo la foto\u2026", async () => { m.foto = await preparaFoto(file, 760, 950, m.foto); });
            vivi(m.id); mostraPannello("modelli");
          })),
        campo("Descrizione della foto (per chi non la vede)", m.alt, mod("alt")),
        el("label", { class: "campo" }, el("span", {}, "Forma nel disegno 3D"), forma),
        el("div", { class: "campo" }, el("span", {}, "Colori disponibili"),
          Object.entries(dati.colori).map(([id, c]) => spunta(c.nome, m.colori.includes(id), (si) => {
            if (!si && m.colori.length === 1) { alert("Ogni modello ha almeno un colore."); return rifai(); }
            m.colori = si ? [...m.colori, id] : m.colori.filter((k) => k !== id);
            if (!m.colori.includes(m.colore)) m.colore = m.colori[0];
            vivi(m.id); mostraPannello("modelli");
          }))),
        el("label", { class: "campo" }, el("span", {}, "Colore mostrato all'inizio"), principale),
        campo("Nota accanto a “Colore”", m.nota, mod("nota", "#notaColore")),
        spunta("Porta pedonale disponibile", m.pedonale, mod("pedonale", "#palcoVisore")),
        spunta("Visibile sul sito", m.visibile, (si) => {
          if (!si && dati.modelli.filter((x) => x.visibile).length === 1) { alert("Almeno un modello deve restare visibile."); return rifai(); }
          m.visibile = si; allineaModelli(); rifai();
        }),
        el("div", { class: "riga" },
          bottone("Sposta su", () => { if (sposta(dati.modelli, i, -1)) { allineaModelli(); rifai(); } }),
          bottone("Sposta giù", () => { if (sposta(dati.modelli, i, 1)) { allineaModelli(); rifai(); } }),
          bottone("Elimina", () => {
            if (dati.modelli.filter((x) => x.visibile && x !== m).length === 0) throw new Error("Almeno un modello deve restare visibile.");
            if (!confirm("Eliminare il modello “" + m.nome + "”?")) return;
            dati.modelli.splice(i, 1); allineaModelli(); rifai();
          })));
      scheda.addEventListener("toggle", () => {
        if (scheda.open) { aperto = m.id; vaiA("#basculanti"); setTimeout(() => mostraModello(m.id), 400); }
        else if (aperto === m.id) aperto = "";
      });
      box.append(scheda);
    });
    box.append(bottone("Aggiungi un modello", () => {
      const copia = JSON.parse(JSON.stringify(dati.modelli[0]));
      Object.assign(copia, { id: "m" + Date.now().toString(36), nome: "Nuovo modello", testo: "Descrizione del modello.", alt: "Basculante", visibile: true });
      dati.modelli.push(copia); aperto = copia.id; allineaModelli(); rifai();
      const s = $("#pannello details[open]"); if (s) s.scrollIntoView({ block: "start" });
    }, { class: "primario" }));
  }
  function pannelloColori(box) {
    // mostra il colore sul visore, con il primo modello che lo usa
    const dopo = (id) => {
      salvaDati();
      const m = dati.modelli.find((x) => x.visibile && x.colori.includes(id));
      vivi(m && m.id, id);
      inVista("#palcoVisore");
    };
    box.append(el("h2", {}, "Colori"), el("p", {}, "La tavolozza da cui ogni modello sceglie i suoi colori."));
    Object.entries(dati.colori).forEach(([id, c]) => {
      box.append(el("div", { class: "scheda" }, el("b", {}, c.nome),
        campo("Nome completo", c.nome, (v) => { c.nome = v; dopo(id); }),
        campo("Nome breve (sotto la tessera)", c.corto, (v) => { c.corto = v; dopo(id); }),
        campo("Tinta", c.c, (v) => { c.c = v; dopo(id); }, { type: "color" }),
        bottone("Elimina", () => {
          const usato = dati.modelli.filter((m) => m.colori.includes(id));
          if (usato.length) throw new Error("Colore usato da: " + usato.map((m) => m.nome).join(", "));
          delete dati.colori[id]; salvaDati(); rifai();
        })));
    });
    box.append(bottone("Aggiungi un colore", () => {
      dati.colori["c" + Date.now().toString(36)] = { corto: "Nuovo", nome: "nuovo colore", c: "#666666" };
      salvaDati(); mostraPannello("colori");
    }, { class: "primario" }));
  }

  /* ---------- Gallerie (allestimenti e cancelli) ---------- */
  const POSTI = { dettagli: ["f-a", "f-b", "f-c", "f-d"], cancelli: ["c-a", "c-b", "c-c"] };
  // la posizione nell'impaginazione dipende dall'ordine, non dalla foto
  function ripiazza(gruppo, tipo) {
    gruppo.querySelectorAll(":scope > figure").forEach((f, i) => { f.className = "fig " + (POSTI[tipo][i] || tipo === "dettagli" && "f-x" || "c-x"); });
  }
  function nuovaFigura(d, modello, tipo) {
    const f = modello.cloneNode(true);
    f.querySelector("figcaption").innerHTML = "<b>Nuovo lavoro</b>Descrivete il lavoro.";
    f.querySelector("img").setAttribute("alt", "Lavoro di ZADE");
    return f;
  }
  // titolo e testo della didascalia si scrivono anche dal pannello
  function campiDidascalia(f, intestazione) {
    const cap = f.querySelector("figcaption");
    // il <b> si aggiunge solo scrivendo: aprire il pannello non modifica la pagina
    const b = cap.querySelector("b") || cap.ownerDocument.createElement("b");
    const resto = () => Array.from(cap.childNodes).filter((n) => n !== b).map((n) => n.textContent).join("").trim();
    const scrivi = (t, x) => {
      b.textContent = t;
      intestazione.textContent = t;
      cap.replaceChildren(b, x);
      const qui = vivo(f) && vivo(f).querySelector("figcaption");
      if (qui) { const vb = frame.contentDocument.createElement("b"); vb.textContent = t; qui.replaceChildren(vb, x); qui.scrollIntoView({ behavior: "instant", block: "center" }); }
    };
    return [campo("Titolo", b.textContent, (v) => scrivi(v, resto())), campo("Testo", resto(), (v) => scrivi(b.textContent, v))];
  }
  function schedeFigure(box, gruppo, tipo) {
    const figure = Array.from(gruppo.querySelectorAll(":scope > figure"));
    const muovi = (i, verso) => {
      const j = i + verso;
      if (j < 0 || j >= figure.length) return;
      const a = figure[i], b = figure[j];
      if (verso < 0) b.before(a); else b.after(a);
      ripiazza(gruppo, tipo); rifai();
    };
    figure.forEach((f, i) => {
      const img = f.querySelector("img");
      const intestazione = el("span", { class: "cresce" }, f.querySelector("figcaption b")?.textContent || "");
      box.append(el("div", { class: "scheda" },
        el("div", { class: "riga" }, el("img", { class: "mini", src: indirizzo(img.getAttribute("src")), alt: "" }),
          intestazione),
        el("div", { class: "riga" },
          bottone("Cambia foto", async () => { await cambiaFoto(img); rifai(); }),
          bottone("Su", () => muovi(i, -1)), bottone("Giù", () => muovi(i, 1)),
          bottone("Elimina", () => {
            if (figure.length === 1) throw new Error("Serve almeno una foto. Per togliere tutto, nascondete la sezione.");
            if (!confirm("Eliminare questa foto?")) return;
            f.remove(); ripiazza(gruppo, tipo); rifai();
          })),
        ...campiDidascalia(f, intestazione),
        campo("Descrizione della foto (per chi non la vede)", img.getAttribute("alt"), (v) => img.setAttribute("alt", v))));
    });
    box.append(bottone("Aggiungi una foto", async () => {
      const f = nuovaFigura(docs["index.html"], figure[figure.length - 1], tipo);
      const img = f.querySelector("img");
      const prima = img.getAttribute("src");
      await cambiaFoto(img);
      if (img.getAttribute("src") === prima) return;
      figure[figure.length - 1].after("\n      ", f);
      ripiazza(gruppo, tipo); rifai();
      setTimeout(() => { const q = vivo(f); if (q) q.scrollIntoView({ behavior: "instant", block: "center" }); }, 600);
    }, { class: "primario" }));
  }
  function pannelloAllestimenti(box) {
    const d = docs["index.html"];
    const tipi = Array.from(d.querySelectorAll(".dettagli .specialita"));
    box.append(el("h2", {}, "Allestimento furgoni"), el("p", {}, "Titoli e didascalie si modificano cliccandoli nell'anteprima."));
    tipi.forEach((art, i) => {
      box.append(el("h2", {}, art.querySelector("h2").textContent));
      schedeFigure(box, art, "dettagli");
      if (tipi.length > 1) box.append(bottone("Elimina questo tipo di allestimento", () => {
        if (!confirm("Eliminare l'intero blocco “" + art.querySelector("h2").textContent + "”?")) return;
        art.remove(); rifai();
      }));
    });
    box.append(bottone("Aggiungi un tipo di allestimento", () => {
      const ultimo = tipi[tipi.length - 1];
      const art = ultimo.cloneNode(true);
      const id = "tipo-" + Date.now().toString(36);
      art.id = id;
      art.setAttribute("aria-labelledby", id + "-t");
      art.querySelector("h2").id = id + "-t";
      art.querySelector("h2").textContent = "Nuovo allestimento";
      art.querySelector(".dettagli-head p").textContent = "Descrivete questo tipo di allestimento.";
      art.querySelector(".spec-label").textContent = "Un altro allestimento";
      const figure = art.querySelectorAll("figure");
      figure.forEach((f, n) => { if (n) f.remove(); });
      figure[0].querySelector("figcaption").innerHTML = "<b>Nuovo lavoro</b>Descrivete il lavoro.";
      ultimo.after("\n    ", art);
      rifai(); setTimeout(() => vaiA("#" + id), 500);
    }));
  }
  function pannelloCancelli(box) {
    box.append(el("h2", {}, "Cancelli, ringhiere, recinzioni"), el("p", {}, "Le didascalie si modificano cliccandole nell'anteprima."));
    schedeFigure(box, $("#cancelli", docs["index.html"]), "cancelli");
  }

  /* ---------- Garanzie, sezioni, Google ---------- */
  function pannelloGaranzie(box) {
    const lista = $(".sic-lista", docs["index.html"]);
    const voci = Array.from(lista.children);
    box.append(el("h2", {}, "Su tutti i modelli"));
    voci.forEach((v, i) => {
      box.append(el("div", { class: "scheda" },
        campo("Titolo", v.querySelector("dt").textContent, (t) => { v.querySelector("dt").textContent = t; const x = vivo(v.querySelector("dt")); if (x) x.textContent = t; }),
        campo("Testo", v.querySelector("dd").textContent, (t) => { v.querySelector("dd").textContent = t; const x = vivo(v.querySelector("dd")); if (x) x.textContent = t; }, { righe: 2 }),
        el("div", { class: "riga" },
          bottone("Su", () => { if (i) { voci[i - 1].before(v); rifai(); } }),
          bottone("Giù", () => { if (i < voci.length - 1) { voci[i + 1].after(v); rifai(); } }),
          bottone("Elimina", () => { if (confirm("Eliminare questa garanzia?")) { v.remove(); rifai(); } }))));
    });
    box.append(bottone("Aggiungi una garanzia", () => {
      const d = docs["index.html"], div = d.createElement("div"), dt = d.createElement("dt"), dd = d.createElement("dd");
      dt.textContent = "Nuova garanzia"; dd.textContent = "Descrizione.";
      div.append(dt, dd); lista.append(div); rifai(); setTimeout(() => vaiA("#sicurezza"), 500);
    }, { class: "primario" }));
  }
  function pannelloSezioni(box) {
    const d = docs["index.html"];
    box.append(el("h2", {}, "Sezioni visibili"), el("p", {}, "Nascondendo una sezione spariscono anche i collegamenti che la puntano."));
    SEZIONI.forEach(([nome, selettori, ancora]) => {
      box.append(spunta(nome, !$(selettori[0], d).hidden, (si) => {
        selettori.forEach((s) => d.querySelectorAll(s).forEach((n) => { n.hidden = !si; }));
        if (ancora) d.querySelectorAll('a[href="#' + ancora + '"]').forEach((a) => { a.hidden = !si; });
        quandoFine(); rifai(); setTimeout(() => vaiA(selettori[0]), 500);
      }));
    });
  }
  function pannelloGoogle(box) {
    const d = docs[pagina];
    const desc = $('meta[name="description"]', d);
    box.append(el("h2", {}, "Come appare su Google"),
      campo("Titolo della pagina", d.title, (v) => { d.title = v; }),
      desc && campo("Descrizione", desc.getAttribute("content"), (v) => desc.setAttribute("content", v), { righe: 4 }));
  }

  /* ---------- Foto o video cliccato ---------- */
  function mostraMedia(nodo) {
    const box = $("#pannello");
    segnaVoce("");
    box.textContent = "";
    const fatto = () => { disegna(); mostraMedia(nodo); aggiornaStato(); };
    if (nodo.id === "fotoModello") return mostraPannello("modelli");
    if (nodo.tagName === "VIDEO") {
      box.append(el("h2", {}, "Video"), el("p", {}, "MP4, al massimo 12 MB, senza audio. La copertina si crea da sola."),
        el("img", { src: indirizzo(nodo.getAttribute("poster")), alt: "", style: "width:100%" }),
        bottone("Cambia video", async () => { await cambiaVideo(nodo, ["data-src-pc", "data-src-tel"]); fatto(); }, { class: "primario" }),
        bottone("Video diverso solo per telefono", async () => { await cambiaVideo(nodo, ["data-src-tel"]); fatto(); }));
    } else {
      box.append(el("h2", {}, "Foto"), el("p", {}, "La foto nuova viene ritagliata al centro nelle stesse proporzioni."),
        el("img", { src: indirizzo(nodo.getAttribute("src")), alt: "", style: "width:100%" }),
        bottone("Cambia foto", async () => { await cambiaFoto(nodo); fatto(); }, { class: "primario" }),
        campo("Descrizione della foto (per chi non la vede)", nodo.getAttribute("alt") || "", (v) => nodo.setAttribute("alt", v)));
    }
  }

  function pannelloPassword(box) {
    const v = { attuale: "", nuova: "", ripeti: "" };
    const uno = (k, nome, auto) => campo(nome, "", (x) => { v[k] = x; }, { type: "password", autocomplete: auto });
    const esito = el("p", { role: "status" });
    box.append(el("h2", {}, "Cambia password"), el("p", {}, "Almeno 12 caratteri. Entro un minuto vale ovunque e gli altri dispositivi collegati dovranno rientrare."),
      uno("attuale", "Password attuale", "current-password"), uno("nuova", "Nuova password", "new-password"), uno("ripeti", "Ripetete la nuova password", "new-password"),
      bottone("Cambia password", async () => {
        if (v.nuova.length < 12) throw new Error("La nuova password deve avere almeno 12 caratteri.");
        if (v.nuova !== v.ripeti) throw new Error("Le due nuove password non coincidono.");
        token = (await api("/password", { method: "POST", body: JSON.stringify({ attuale: v.attuale, nuova: v.nuova }) })).token;
        sessionStorage.setItem("zade-token", token);
        box.querySelectorAll("input").forEach((i) => { i.value = ""; });
        esito.textContent = "Password cambiata.";
      }, { class: "primario" }), esito);
  }

  const PANNELLI = {
    password: pannelloPassword,
    aiuto: (box) => box.append(el("h2", {}, "Come funziona"),
      el("p", {}, "1. Cliccate un testo nell'anteprima e scrivete. Invio per confermare."),
      el("p", {}, "2. Cliccate una foto o un video per cambiarlo."),
      el("p", {}, "3. Con i pulsanti qui sopra gestite contatti, basculanti, gallerie e sezioni."),
      el("p", {}, "4. “Prova” mostra animazioni e pulsanti come li vede il visitatore."),
      el("p", {}, "5. Avete sbagliato? “↶ Annulla” torna indietro di un passo. Mentre scrivete, Esc annulla."),
      el("p", {}, "6. Nulla va online finché non premete “Pubblica”.")),
    azienda: pannelloAzienda, modelli: pannelloModelli, colori: pannelloColori, allestimenti: pannelloAllestimenti,
    cancelli: pannelloCancelli, garanzie: pannelloGaranzie, sezioni: pannelloSezioni, google: pannelloGoogle
  };
  const DOVE = { azienda: "#contatti", modelli: "#basculanti", colori: "#basculanti", allestimenti: ".dettagli", cancelli: "#cancelli", garanzie: "#sicurezza" };
  function segnaVoce(nome) {
    document.querySelectorAll("#voci button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.pannello === nome)));
  }
  function mostraPannello(nome) {
    pannello = nome;
    segnaVoce(nome);
    const box = $("#pannello"), scorri = box.scrollTop;
    box.textContent = "";
    PANNELLI[nome](box);
    box.scrollTop = scorri;
  }
  $("#voci").addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    $("#pannello").scrollTop = 0;
    mostraPannello(b.dataset.pannello);
    if (DOVE[pannello]) vaiA(DOVE[pannello]);
  });

  /* ---------- Barra ---------- */
  $("#pagina").addEventListener("change", (e) => {
    vaiPagina(e.target.value); mostraPannello(pannello === "google" ? "google" : "aiuto");
  });
  $("#indietro").addEventListener("click", indietro);
  document.querySelectorAll("[data-vista]").forEach((b) => b.addEventListener("click", () => {
    vista = b.dataset.vista;
    document.querySelectorAll("[data-vista]").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
    adatta(); disegna();
  }));
  $("#prova").addEventListener("change", (e) => { prova = e.target.checked; disegna(); });
  $("#annulla").addEventListener("click", async () => {
    if (!confirm("Annullare tutte le modifiche non pubblicate?")) return;
    bozzaPronta = false; clearTimeout(bozzaAttesa);
    try { await bozza.elimina().catch(() => {}); bozzaMia = false; await carica(); } catch (err) { bozzaPronta = true; alert(err.message); }
  });

  /* ---------- Pubblicazione ---------- */
  const inBase64 = (blob) => new Promise((ok) => {
    const r = new FileReader();
    r.onload = () => ok(r.result.slice(r.result.indexOf(",") + 1));
    r.readAsDataURL(blob);
  });
  /* aspetta che GitHub Pages serva davvero la pagina nuova */
  let attesaOnline = 0;
  async function quandoOnline(path, testo, sha) {
    const giro = ++attesaOnline;
    for (let i = 0; i < 40 && giro === attesaOnline; i++) {
      await new Promise((ok) => setTimeout(ok, i ? 8000 : 2000));
      const r = await fetch(SITO + path + "?v=" + sha, { cache: "no-store" }).catch(() => null);
      if (r && r.ok && (await r.text()).replace(/\r\n/g, "\n") === testo && giro === attesaOnline) {
        $("#online").href = SITO + (path === "index.html" ? "" : path) + "?v=" + sha;
        $("#online").hidden = false;
        if (!cambiato()) $("#stato").textContent = "Online adesso";
        return;
      }
    }
  }
  $("#pubblica").addEventListener("click", async () => {
    const cambiate = PAGINE.filter(paginaCambiata).map((p) => $('#pagina option[value="' + p + '"]').textContent);
    if (!confirm("Pubblicare le modifiche a: " + cambiate.join(", ") + "?")) return;
    let fatto = null;
    await conBlocco("Pubblicazione in corso\u2026", async () => {
      try {
        const dopo = {};
        PAGINE.forEach((p) => { dopo[p] = scrivi(docs[p]); });
        fatto = await pubblicaBozza({ api, base, pagine: PAGINE, prima: { ...iniziali }, dopo, nuovi, normalizza: (t) => scrivi(analizza(t)), inBase64 });
        base = fatto.sha;
        fatto.caricati.forEach((p) => { nuovi.get(p).pubblicato = true; });
        fatto.eliminati.forEach((p) => { if (nuovi.has(p)) nuovi.get(p).pubblicato = false; });
        const prima = PAGINE.find((p) => fatto.pagine[p] !== iniziali[p]) || "index.html";
        PAGINE.forEach((p) => { iniziali[p] = fatto.pagine[p]; });
        origine = {};
        storia = []; // tornare indietro oltre una pubblicazione richiamerebbe file gia' eliminati
        $("#online").hidden = true;
        quandoOnline(prima, fatto.pagine[prima], fatto.sha);
      } catch (err) {
        alert("Pubblicazione non riuscita. " + err.message);
      }
    });
    if (fatto) aggiornaStato("Pubblicato, in arrivo online\u2026");
  });

  new ResizeObserver(adatta).observe($("#scena"));
  if (token) carica().catch((err) => { esci(); $("#accessoErrore").textContent = err.message; });
})();
