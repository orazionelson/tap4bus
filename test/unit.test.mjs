// Test unitari delle funzioni pure di index.html: decoder GTFS-Realtime, lettura dello zip, CSV,
// modello GTFS statico, distanza e ritaglio dei percorsi. Esecuzione: node --test test/unit.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { vehicleFeed } from './lib/encode.mjs';
import { network, zip } from './lib/gtfs.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const html = fs.readFileSync(path.join(here, '..', 'index.html'), 'utf8');
new Function(html.match(/<script id="core">([\s\S]*?)<\/script>/)[1])();
const { decodeFeed, readZip, table, buildStatic, haversine } = globalThis.TEP;
const ab = b => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
const fixture = n => ab(fs.readFileSync(path.join(here, 'fixtures', n)));

test('decodifica le posizioni prodotte da protobuf ufficiale', () => {
  const f = decodeFeed(fixture('vehicle_positions.pb'));
  assert.equal(f.header.version, '2.0');
  assert.equal(f.header.timestamp, 1796000000);
  assert.equal(f.entity.length, 3);
  const v = f.entity[0].vehicle;
  assert.equal(v.vehicle.id, '1000001');
  assert.equal(v.vehicle.label, '5110');
  assert.equal(v.trip.routeId, '7');
  assert.equal(v.trip.tripId, undefined);
  assert.ok(Math.abs(v.position.lat - 44.801) < 1e-5 && Math.abs(v.position.lon - 10.327) < 1e-5);
  assert.equal(v.position.bearing, 90);
  assert.ok(Math.abs(v.position.speed - 6.5) < 1e-6);
  assert.equal(v.position.odometer, 12345.5);
  assert.equal(v.status, 2);
  assert.equal(v.stopId, 'S2');
  const w = f.entity[1].vehicle;
  assert.equal(w.trip, undefined, 'senza route_id il TripDescriptor non c\'è');
  assert.equal(w.position.speed, undefined);
  assert.equal(w.status, undefined);
  assert.equal(f.entity[2].vehicle.position.bearing, 0);
});

test('decodifica i ritardi, anche negativi', () => {
  const f = decodeFeed(fixture('trip_updates.pb'));
  const u = f.entity[1].tripUpdate;
  assert.equal(u.vehicle.label, '1753');
  assert.equal(u.stu.length, 3);
  assert.equal(u.stu[0].arrival.delay, -75);
  assert.equal(u.stu[0].arrival.time, 1796000000 + 120 - 75);
});

test('casi limite del decoder', () => {
  assert.deepEqual(decodeFeed(new ArrayBuffer(0)), {});
  // int64 negativo (varint a 10 byte) dentro FeedEntity > TripUpdate > StopTimeUpdate > StopTimeEvent.time
  const neg = [0x10, 0xFB, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0x01];
  const wrap = (f, b) => [(f << 3) | 2, b.length, ...b];
  assert.equal(decodeFeed(new Uint8Array(wrap(2, wrap(3, wrap(2, wrap(2, neg))))).buffer).entity[0].tripUpdate.stu[0].arrival.time, -5);
  assert.throws(() => decodeFeed(new Uint8Array([0x0A, 0x05, 0x01]).buffer), /protobuf/);
});

test('l\'encoder dei test e il decoder concordano', () => {
  const f = decodeFeed(ab(vehicleFeed(1800000000, [{ id: '1000009', label: '9999', route: '21', lat: 44.8, lon: 10.3, bearing: 45, ts: 1800000000, stop: 'S4' }])));
  assert.equal(f.entity[0].vehicle.vehicle.label, '9999');
  assert.equal(f.entity[0].vehicle.trip.routeId, '21');
});

test('legge lo zip GTFS e costruisce il modello statico', async () => {
  const F = await readZip(ab(zip(network())), ['routes.txt', 'trips.txt', 'stops.txt', 'shapes.txt']);
  assert.deepEqual(Object.keys(F).sort(), ['routes.txt', 'shapes.txt', 'stops.txt', 'trips.txt'], 'shapes.txt è in una sottocartella');
  const S = buildStatic(F);
  assert.equal(S.routes.get('7').color, '#E30613');
  assert.equal(S.routes.get('7').long, 'Ospedale - Stazione, via centro', 'virgola fra virgolette e BOM iniziale');
  assert.equal(S.routes.get('21').color, '');
  assert.equal(S.stops.get('S1').name, 'Stazione FS, piazzale');
  assert.ok(S.shapes.get('SH7A').length > 40);
  assert.deepEqual([...S.routeShapes.get('7')].sort(), ['SH7A', 'SH7B']);
});

test('CSV con virgolette raddoppiate e righe CRLF', () => {
  const t = table('a,b\r\n1,"x ""y"", z"\r\n');
  assert.deepEqual(t, [{ a: '1', b: 'x "y", z' }]);
});

test('distanza', () => assert.ok(Math.abs(haversine(44.8, 10.3, 44.81, 10.3) - 1111.95) < 1));

test('sosta: posizioni entro 30 m, vuoti nel feed e partenza', () => {
  const { stillFor } = globalThis.TEP;
  const at = (t, dLat = 0) => ({ t, lat: 44.8 + dLat, lon: 10.33 });
  // in marcia fino a t=120, poi fermo con piccoli scarti del GPS (circa 11 m)
  const h = [at(0, -0.01), at(60, -0.005), ...Array.from({ length: 13 }, (_, i) => at(120 + i * 60, (i % 3 - 1) * 0.0001))];
  assert.deepEqual(stillFor(h), { dur: 720, min: false });
  assert.deepEqual(stillFor(h.slice(2)), { dur: 720, min: true }, 'fermo già alla prima posizione registrata');
  assert.deepEqual(stillFor([at(0), at(400), at(460)]), { dur: 60, min: true }, 'un vuoto oltre 5 minuti interrompe la serie');
  assert.deepEqual(stillFor([...h, at(900, 0.001)]), { dur: 0, min: false }, 'spostato di oltre 30 m');
  assert.deepEqual(stillFor([]), { dur: 0, min: false });
});

// ritaglio del percorso di una corsa fra fermata di salita e di discesa
const src = html.slice(html.indexOf('function shapeSlice('), html.indexOf('function drawJourney(){'));
const ST = { shapes: new Map(), trips: new Map() };
const shapeSlice = new Function('ST', src + ';return shapeSlice')(ST);

test('shapeSlice segue le curve del percorso', () => {
  const line = []; for (let i = 0; i <= 20; i++) line.push([44.80, 10.30 + i * 0.001]); for (let i = 1; i <= 10; i++) line.push([44.80 + i * 0.001, 10.32]);
  ST.shapes.set('A', line); ST.trips.set('t1', { shape: 'A' });
  const out = shapeSlice('t1', [[44.80013, 10.305], [44.80013, 10.315], [44.805, 10.32013]]);
  assert.ok(out.some(p => p[0] === 44.80 && p[1] === 10.32), 'il gomito è nel tracciato');
  assert.ok(Math.abs(out[0][1] - 10.305) < 1e-6 && Math.abs(out.at(-1)[0] - 44.805) < 1e-6);
});

test('shapeSlice distingue andata e ritorno sulla stessa strada', () => {
  const back = []; for (let i = 0; i <= 20; i++) back.push([44.81, 10.30 + i * 0.001]); for (let i = 19; i >= 0; i--) back.push([44.81, 10.30 + i * 0.001]);
  ST.shapes.set('B', back); ST.trips.set('t2', { shape: 'B' });
  const stops = [[44.81, 10.30], [44.81, 10.31], [44.81, 10.318], [44.81, 10.32], [44.81, 10.318], [44.81, 10.31], [44.81, 10.302]];
  const ret = shapeSlice('t2', stops, 4);
  assert.ok(Math.max(...ret.map(p => p[1])) <= 10.3180001, 'la tratta di ritorno non passa dal capolinea');
  assert.ok(Math.max(...shapeSlice('t2', stops, 1).map(p => p[1])) >= 10.32 - 1e-9, 'dall\'andata al ritorno sì');
});

test('shapeSlice ripiega quando il percorso non c\'è o non combacia', () => {
  assert.equal(shapeSlice('t1', [[44.80013, 10.305], [44.81, 10.31]]), null);
  assert.equal(shapeSlice('nessuno', [[44.8, 10.3], [44.8, 10.31]]), null);
});
