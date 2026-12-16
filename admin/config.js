// Indirizzo del servizio di pubblicazione (worker/). In locale lo fa tools/dev-server.mjs.
window.ZADE_API = ["localhost", "127.0.0.1"].includes(location.hostname)
  ? "/api"
  : "https://zade-cms.gianluca-celante.workers.dev";
