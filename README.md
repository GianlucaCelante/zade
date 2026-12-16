# ZADE

Sito di ZADE (allestimento furgoni e lavorazioni metalliche), statico, pubblicato con GitHub Pages.

## Contenuti
I contenuti stanno in `index.html`, `privacy-policy.html` e `cookie-policy.html`. Modelli, colori e recapiti
usati dal JavaScript sono nel blocco `#dati-sito` di `index.html`.

Il cliente li modifica da `/admin/`. Ogni pubblicazione è un commit: fate `git pull` prima di lavorare al codice.

Alla pubblicazione, foto e video non più usati da nessuna pagina vengono tolti da `assets/`
(restano recuperabili dalla storia di git).

## Test

    node --test tests/*.test.mjs

## Prova in locale
"Pubblica" riscrive i file della cartella indicata, quindi usate una copia del progetto.

    node tools/dev-server.mjs <copia-del-progetto>

Poi aprite http://localhost:8787/admin/ (password di prova: `prova-locale`).

## Messa in funzione del servizio di pubblicazione (una volta sola)
1. Creare su GitHub un token *fine-grained*, limitato a questo repository, con il permesso **Contents: Read and write**.
2. Dalla cartella `worker/`:

        npx wrangler login
        npx wrangler deploy
        npx wrangler secret put GITHUB_TOKEN
        npx wrangler secret put PASSWORD     # lunga, almeno 16 caratteri
        npx wrangler secret put CHIAVE       # stringa casuale lunga

3. Scrivere in `admin/config.js` l'indirizzo restituito da `deploy`, poi commit e push.

Se il sito cambia dominio, aggiornare `ORIGINE` in `worker/wrangler.toml` e rifare `deploy`.
Il cliente cambia la password da `/admin`. Se la dimentica:
`npx wrangler kv key delete password --binding DATI --remote`, e torna valida quella del segreto `PASSWORD`.

Il token GitHub scade: quando succede, la pubblicazione dà errore e va sostituito.
