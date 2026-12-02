// Server di prova: serve index.html e, sotto /tep/, i feed sintetici al posto del bucket S3 di TEP.
// La pagina aperta su localhost legge da /tep/, come con TepServer. setStep(1) fa avanzare i mezzi,
// setShift(s) sposta in avanti di s secondi l'orario del feed, setStale(true) aggiunge un mezzo con la posizione vecchia.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { vehicleFeed, tripFeed } from './encode.mjs';
import { network, zip, STOPS } from './gtfs.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const near = (s, dLat = 0, dLon = 0) => ({ lat: STOPS[s].lat + dLat, lon: STOPS[s].lon + dLon });

/** mezzi per passo: label = matricola stabile; id = numero d'ordine che cambia a ogni lettura, come nel feed TEP */
function vehicles(step, ts, stale) {
  const v = [
    { label: '5110', route: '7', ...near(step ? 'S2' : 'S1', 0.0003), bearing: 150, speed: 6.5, status: 2, stop: step ? 'S2' : 'S1' },
    { label: '1753', ...near('S2', -0.0004), stop: 'S2' },
    { label: '1586', route: '7', ...near('S1', step ? 0.002 : 0, step ? 0.001 : 0), bearing: 0, speed: 0, stop: 'S1' },
    { label: '4404', route: '7', ...near(step ? 'S2' : 'S3', -0.0003), bearing: 100, speed: 5, stop: step ? 'S2' : 'S3' },
  ];
  // mezzo che compare solo dalla seconda lettura, per la verifica delle segnalazioni
  if (step) v.push({ label: '7777', route: '21', ...near('S4', 0.0005), bearing: 10, stop: 'S4' });
  // mezzo con il localizzatore bloccato: posizione di 400 s più vecchia dell'orario del feed
  if (stale) v.push({ label: '8888', route: '21', lat: 44.782, lon: 10.322, ts: ts - 400, stop: 'S2' });
  for (let k = 0; k < 12; k++) v.push({ label: String(300 + k), route: '21', lat: 44.79 - k * 0.002, lon: 10.33 - k * 0.0005, bearing: 200, stop: 'S2' });
  return v.map((x, i) => ({ ...x, id: String(1000001 + (i + step) % v.length) }));
}

export async function startServer() {
  const t0 = Math.floor(Date.now() / 1000);
  const gtfs = zip(network());
  let step = 0, shift = 0, stale = false;
  const feeds = () => {
    const ts = Math.floor(Date.now() / 1000) - 20 + shift;
    return {
      'vehicle_positions.pb': vehicleFeed(ts, vehicles(step, ts, stale)),
      'trip_updates.pb': tripFeed(ts, [
        { label: '5110', stops: ['S1', 'S2', 'S3'].map((s, i) => ({ seq: i + 1, stop: s, delay: 150, time: t0 + 120 + i * 240 + 150 })) },
        { label: '1753', stops: ['S2', 'S3'].map((s, i) => ({ seq: i + 1, stop: s, delay: -75, time: t0 + 300 + i * 240 - 75 })) },
        // corse con trip_id, per la verifica in Strumenti: una presente negli orari (linea 21) e una sconosciuta
        { trip: 'T21_2_5', label: '9001', stops: [{ seq: 1, stop: 'S2', delay: 60, time: t0 + 3000 }] },
        { trip: 'XYZ-123', label: '9002', stops: [{ seq: 1, stop: 'S4', delay: 0, time: t0 + 3300 }] },
      ]),
      'service_alerts.pb': Buffer.alloc(0),
      'gtfs.zip': gtfs,
    };
  };
  const server = http.createServer((req, res) => {
    const p = new URL(req.url, 'http://x').pathname;
    if (p === '/' || p === '/index.html') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      return res.end(fs.readFileSync(path.join(root, 'index.html')));
    }
    const f = p.startsWith('/tep/') && feeds()[p.slice(5)];
    if (!f) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': p.endsWith('.zip') ? 'application/zip' : 'application/x-protobuf', 'cache-control': 'no-store' });
    res.end(f);
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  return {
    url: `http://localhost:${server.address().port}/`,
    setStep: n => { step = n },
    // sposta in avanti l'orario del feed, per simulare una sosta lunga senza aspettare
    setShift: s => { shift = s },
    setStale: on => { stale = on },
    close: () => new Promise(r => server.close(r)),
  };
}
