# TV Italia Complete — addon legacy

**Stato al 3 dicembre 2026: non è il Worker canonico e non va mantenuto come seconda installazione in Nuvio.**

Il catalogo da utilizzare è **TV Italia + Puglia 5.2.0**, già pubblicato e verificato in produzione con 75 canali visibili e TGR Puglia al primo posto.

Manifest canonico:

`https://tv-italia-puglia.annalisazotti11.workers.dev/manifest.json`

## Perché questo modulo è in archivio

Il Worker separato `tv-italia-complete` è stato caricato su Cloudflare il 3 dicembre. I test offline del codice hanno superato i controlli e hanno prodotto 75 schede; tuttavia, la verifica successiva del manifest e del catalogo ha ricevuto HTTP 403 da GitHub Actions per tutti i 12 tentativi. Il caricamento Cloudflare è riuscito, ma l'accessibilità del servizio non è stata verificata. Non va quindi considerato un rilascio di produzione confermato.

Il modulo ha un ID addon distinto, un token privato e un namespace KV separato. Mantenerlo insieme al Worker canonico duplicherebbe la manutenzione senza aggiungere una playlist generale diversa.

## Modalità del codice conservato

Il codice rimane nel repository per riferimento e recupero. La versione 1.8.1 legge una sola playlist generale IPTV-org Italia e i fallback per canale già revisionati nei file `data/`. Non importa playlist private, non esegue proxy, non aggira DRM o restrizioni geografiche. La configurazione generata non ha cron trigger: gli aggiornamenti di selezione e guida arrivano dai file pubblicati dal workflow notturno del repository.

Il workflow `.github/workflows/deploy-complete.yml` è manuale e non distribuisce più automaticamente questo secondo Worker a ogni modifica del repository. Non condividere il token privato o il vecchio URL del manifest.

## Cosa fare in Nuvio

Mantieni un solo addon: **TV Italia + Puglia**. Se è installato anche **TV Italia Complete**, rimuovilo dopo aver verificato il manifest canonico e le dirette su Fire TV.

