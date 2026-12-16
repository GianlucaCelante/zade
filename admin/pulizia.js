/* File da togliere alla pubblicazione: quelli che le pagine usavano e che ora nessuna usa piu'.
   Un file che il CMS non ha mai visto nelle pagine non viene toccato. */
(function () {
  const MEDIA = /assets\/(?:img|vid)\/[\w-]+\.(?:webp|jpg|mp4)/g;
  const usati = (pagine) => new Set(pagine.join("\n").match(MEDIA) || []);
  window.fileDaEliminare = function (prima, dopo) {
    const restano = usati(dopo);
    return [...usati(prima)].filter((f) => !restano.has(f));
  };
})();
