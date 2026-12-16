/* Pubblicazione di una fotografia delle pagine: cio' che si modifica nel frattempo resta da pubblicare. */
(function () {
  window.pubblicaBozza = async function ({ api, base, pagine, prima, dopo, nuovi, normalizza, inBase64 }) {
    const scatto = {};
    pagine.forEach((p) => { scatto[p] = dopo[p]; });
    const elenco = [...nuovi];
    const manda = async (content, encoding) => (await api("/blob", { method: "POST", body: JSON.stringify({ content, encoding }) })).sha;
    const tutto = pagine.map((p) => scatto[p]).join("\n");
    const files = [], caricati = [];
    for (const [path, n] of elenco) {
      if (n.pubblicato || !tutto.includes(path)) continue;
      files.push({ path, sha: await manda(await inBase64(n.blob), "base64") });
      caricati.push(path);
    }
    for (const p of pagine) if (scatto[p] !== prima[p]) files.push({ path: p, sha: await manda(scatto[p], "utf-8") });
    // foto e video sostituiti o tolti escono dal sito (restano nella storia del repository)
    const eliminati = window.fileDaEliminare(pagine.map((p) => prima[p]), pagine.map((p) => scatto[p]));
    eliminati.forEach((path) => files.push({ path, sha: null }));
    const invia = async (su) => (await api("/pubblica", { method: "POST", body: JSON.stringify({ base: su, files }) })).sha;
    const fatto = (sha) => ({ sha, pagine: scatto, caricati, eliminati });
    try {
      return fatto(await invia(base));
    } catch (e) {
      if (e.stato !== 409) throw e;
      const ora = (await api("/stato")).sha;
      const remoto = await Promise.all(pagine.map(async (p) => normalizza(await api("/file?path=" + p + "&ref=" + ora))));
      if (pagine.every((p, i) => remoto[i] === scatto[p])) return fatto(ora); // era arrivata, si era persa la risposta
      if (pagine.every((p, i) => remoto[i] === prima[p])) return fatto(await invia(ora));
      throw new Error("Il sito è stato modificato da un altro dispositivo. Aprite /admin in una nuova scheda e riportate lì le modifiche: in questa restano visibili.");
    }
  };
})();
