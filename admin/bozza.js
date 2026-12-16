/* Bozza delle modifiche non pubblicate, tenuta nel browser (IndexedDB: conserva anche foto e video). */
(function () {
  // solo le pagine cambiate e i file nuovi che usano; null se non c'e' niente da salvare
  // origine: per una bozza ripresa, le pagine da cui era partita (cosi' il conflitto non si dimentica)
  function crea(prima, dopo, nuovi, origine = {}) {
    const cambiate = Object.keys(dopo).filter((p) => dopo[p] !== prima[p]);
    if (!cambiate.length) return null;
    const solo = (o) => Object.fromEntries(cambiate.map((p) => [p, o[p]]));
    const testo = cambiate.map((p) => dopo[p]).join("\n");
    const file = [...nuovi].filter(([path, n]) => !n.pubblicato && testo.includes(path)).map(([path, n]) => [path, n.blob]);
    return { prima: solo({ ...prima, ...origine }), dopo: solo(dopo), file };
  }
  // cosa riprendere rispetto alle pagine online; conflitto se online sono cambiate dopo il salvataggio
  function valuta(bozza, online) {
    if (!bozza) return null;
    const diverse = Object.keys(bozza.dopo).filter((p) => bozza.dopo[p] !== online[p]);
    if (!diverse.length) return null;
    return {
      pagine: Object.fromEntries(diverse.map((p) => [p, bozza.dopo[p]])),
      conflitto: diverse.some((p) => bozza.prima[p] !== online[p])
    };
  }

  function archivio(modo, fn) {
    return new Promise((ok, no) => {
      const apri = indexedDB.open("zade-cms", 1);
      apri.onupgradeneeded = () => apri.result.createObjectStore("bozza");
      apri.onerror = () => no(apri.error);
      apri.onsuccess = () => {
        const db = apri.result, t = db.transaction("bozza", modo);
        const r = fn(t.objectStore("bozza"));
        t.oncomplete = () => { db.close(); ok(r.result); };
        t.onabort = () => { db.close(); no(t.error); };
      };
    });
  }

  window.bozza = {
    crea, valuta,
    leggi: () => archivio("readonly", (s) => s.get("attuale")),
    salva: (b) => archivio("readwrite", (s) => s.put(b, "attuale")),
    elimina: () => archivio("readwrite", (s) => s.delete("attuale"))
  };
})();
