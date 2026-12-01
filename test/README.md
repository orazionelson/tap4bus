# Test di Tap4Bus

Le prove non usano la rete: feed GTFS-Realtime, orari GTFS, Leaflet, Nominatim e Photon sono sostituiti da dati e moduli di prova.

## Requisiti

- Node.js 20 o successivo
- per le prove end-to-end, Playwright con Chromium: `npm install` e `npx playwright install chromium` in questa cartella
- solo per rigenerare i file di riferimento del decoder: Python 3 con `pip install protobuf`

## Esecuzione

```
cd test
npm test            # test unitari (solo Node)
npm run test:e2e    # test end-to-end in Chromium
npm run test:all    # tutti
```

Con un Chrome già installato si può evitare il download di Chromium: `CHROME_PATH=/percorso/di/chrome npm run test:e2e`.
`PLAYWRIGHT_MODULE` permette di indicare un'installazione di Playwright diversa da quella locale.

## Contenuto

| File | Cosa verifica o fornisce |
|---|---|
| `unit.test.mjs` | decoder GTFS-Realtime, lettura dello zip, CSV, modello GTFS statico, distanza, ritaglio dei percorsi (`shapeSlice`) |
| `e2e.test.mjs` | mappa (direzione dedotta, numero sopra la goccia), dettaglio e focus, schede da tastiera, più linee, elenchi ridotti, viaggio (errori sui campi, fermate, arrivo entro, inverti), completamento automatico, mezzi nel senso giusto, telefono |
| `fixtures/*.pb` | feed di riferimento prodotti con la libreria protobuf ufficiale da `fixtures/gen_pb.py`, con timestamp fissi |
| `lib/server.mjs` | server di prova: serve `index.html` e, sotto `/tep/`, i feed al posto del bucket S3 di TEP; `setStep(1)` fa avanzare i mezzi |
| `lib/encode.mjs` | encoder GTFS-Realtime minimo per i feed delle prove end-to-end, con orari relativi al momento della prova |
| `lib/gtfs.mjs` | rete GTFS sintetica (linee 7 andata e ritorno, 21, 9, 13 senza mezzi) e scrittura dello zip |
| `lib/leaflet-stub.js`, `lib/leaflet-sub.css` | sostituto di Leaflet e le regole di `leaflet.css` che influiscono sugli indicatori |

I mezzi di prova riproducono le particolarità del feed TEP: `vehicle.id` cambia a ogni lettura e la matricola stabile è `label`, `trip_id` e spesso `current_status` mancano, un mezzo non ha `route_id`, un altro ha `bearing` 0.
