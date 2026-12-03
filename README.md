# TV Italia + Puglia — addon Nuvio

## Configurazione di produzione · 3 dicembre 2026

Il Worker canonico è **TV Italia + Puglia 5.2.1**. Il deployment Cloudflare e la verifica in produzione sono riusciti.

- **75 canali visibili** nel catalogo di produzione: 71 dirette configurate, 3 aperture ufficiali esterne e il TGR Puglia mantenuto in catalogo anche quando la diretta regionale non è disponibile.
- **TGR Puglia** è il primo canale.
- **109 canali monitorati**; 25 sono candidati discovery-only e non vengono mostrati come dirette.
- Una sola sorgente viene esposta per canale.

Manifest da installare in Nuvio:

`https://tv-italia-puglia.annalisazotti11.workers.dev/manifest.json`

## Playlist e sorgenti: una sola configurazione attiva

La sola playlist generale usata in produzione è **IPTV-org Italia**:

`https://raw.githubusercontent.com/iptv-org/iptv/master/streams/it.m3u`

La selezione aggiornata contiene 369 voci distinte e 31 corrispondenze approvate per i canali del catalogo. Per gli altri canali il Worker usa il collegamento specifico già registrato e revisionato in `data/simple-playlist.json`. La configurazione contiene 75 canali e i relativi fallback. Per Canale 5, Rete 4 e Italia 1, gli endpoint diretti non sono stati confermati: Nuvio apre quindi le rispettive pagine ufficiali Mediaset Infinity nel browser, anziché inviare al player collegamenti che falliscono. Gli altri canali usano una sola sorgente diretta.

Le altre raccolte presenti negli archivi e nei file di ricerca non vengono importate nel catalogo di produzione. `data/playlist-sources.json` e `complete/playlist-candidates.json` restano riferimenti per ricerche manuali, non sorgenti operative. Non aggiungere mirror, playlist mondiali o raccolte casuali al ciclo quotidiano.

L'identità dei collegamenti è controllata da `data/source-identity-review.json`; `data/source-quarantine.json` impedisce di riutilizzare host o URL bloccati. La presenza di un indirizzo in una playlist non dimostra da sola che la sorgente sia corretta, stabile o autorizzata.

## Aggiornamenti automatici

### Ogni notte

Il workflow `.github/workflows/nightly-tv-check.yml` parte ogni giorno alle **02:17 UTC** (03:17 in Italia durante l'ora solare, 04:17 durante l'ora legale).

1. Scarica una sola volta IPTV-org Italia e aggiorna `data/primary-selection.json`.
2. Se la playlist è incompleta o scende sotto l'80% della dimensione precedente, conserva l'ultima selezione valida.
3. Controlla con ffprobe i nuovi collegamenti candidati; non ripete ogni notte il test completo di tutti i flussi invariati.
4. Aggiorna separatamente `data/epg-guide.json` usando i feed XMLTV TvIt/SuperGuidaTV e IPTV-EPG Italia.
5. Se una delle due fonti fallisce, l'altra può comunque essere pubblicata; l'esito complessivo segnala l'aggiornamento incompleto.

Ultimo aggiornamento registrato il 3 dicembre 2026: 369 voci M3U, 31 selezioni primarie, guida con programmi per 41 dei 75 canali configurati (982 programmi). La copertura EPG è parziale e non deve mai nascondere un canale riproducibile.

### Ogni settimana

L'automazione **Fonti TV Italia e Puglia** controlla i canali mancanti o instabili ogni lunedì alle 09:34, fuso `Europe/Rome`. Parte da TV8, Rai Premium, Canale 7 Puglia, TGR Puglia e dai problemi segnalati dalla famiglia. Cerca prima pagine e dirette pubblicate dalle emittenti o dai distributori; non importa automaticamente nuove playlist e non modifica il repository.

### Test audio/video

Non serve verificare ogni stream ogni notte. Il controllo completo audio/video si esegue quando cambia un collegamento o viene segnalato un problema. Per il TGR Puglia la prova va fatta durante un'edizione regionale. Un timeout isolato richiede una seconda prova; un feed che trasmette un'altra emittente va ritirato.

## Stato del rilascio

- Pull request [#1 — Unifica i cataloghi Nuvio e ripristina tre dirette](https://github.com/annalisazotti11/tv-italia-puglia/pull/1) unita a `main`.
- Commit di merge: `0542b81c69e520f128bbb394b0299bd6f8e61889`.
- Worker 5.2.1 verificato in produzione: **75 canali visibili**, TGR Puglia primo.
- Stato registrato in `data/deployment-status.json`.

Il Worker separato **TV Italia Complete** è stato caricato su Cloudflare, ma la verifica successiva da GitHub Actions ha ricevuto HTTP 403 per tutti i 12 tentativi. Il suo runtime non è quindi considerato verificato e non è il catalogo canonico. Il workflow di deployment separato è stato lasciato manuale per evitare rilasci automatici di un secondo addon.

## Installazione consigliata su Nuvio

Mantieni un solo addon: **TV Italia + Puglia**, usando il manifest indicato sopra. Se è presente anche **TV Italia Complete**, rimuovilo dopo aver aggiunto e verificato il catalogo canonico. Non è possibile sostituire da remoto l'addon già installato sulla Fire TV.

Dopo l'aggiornamento, controlla almeno:
- Rai 1, per una diretta nazionale;
- Telenorba, per una diretta pugliese;
- TV8, Rai Premium e Canale 7 Puglia;
- TGR Puglia durante il telegiornale regionale.

## File principali

| File | Funzione |
|---|---|
| `cloudflare/worker-tv-v5.2.0.js` | Worker di produzione (release 5.2.1) |
| `data/simple-playlist.json` | Catalogo e fallback specifici per canale |
| `data/primary-selection.json` | Abbinamenti giornalieri alla playlist IPTV-org Italia |
| `data/source-identity-review.json` | Registro degli abbinamenti approvati |
| `data/source-quarantine.json` | Quarantena di host e URL |
| `data/epg-guide.json` | Guida TV XMLTV |
| `.github/workflows/audited-tv.yml` | Test e deployment del Worker canonico |
| `.github/workflows/nightly-tv-check.yml` | Aggiornamento giornaliero di playlist ed EPG |

