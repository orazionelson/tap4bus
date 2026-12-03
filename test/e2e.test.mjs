// Test end-to-end di index.html in Chromium con Playwright, su feed e orari sintetici serviti da lib/server.mjs.
// Leaflet, font, Nominatim e Photon sono sostituiti: le prove non dipendono dalla rete.
// Esecuzione: node --test test/e2e.test.mjs   (variabili facoltative: CHROME_PATH, PLAYWRIGHT_MODULE)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from './lib/server.mjs';
import { romeSeconds } from './lib/gtfs.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const here = path.dirname(fileURLToPath(import.meta.url));
const STUB = fs.readFileSync(path.join(here, 'lib', 'leaflet-stub.js'), 'utf8');
const CSS = fs.readFileSync(path.join(here, 'lib', 'leaflet-sub.css'), 'utf8');

let server, browser;
test.before(async () => {
  server = await startServer();
  browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
});
test.after(async () => { await browser?.close(); await server?.close() });

const PHOTON = { features: [
  { geometry: { coordinates: [10.3285, 44.8086] }, properties: { osm_key: 'highway', street: 'Via Nello Brambilla', city: 'Parma', county: 'Parma', district: 'Santa Margherita' } },
  { geometry: { coordinates: [10.3290, 44.8090] }, properties: { osm_key: 'place', street: 'Via Nello Brambilla', housenumber: '12', city: 'Parma', county: 'Parma' } },
] };
// come risponde Photon a «via XXIV Maggio»: prima Fontanellato, poi Parma; Piacenza è dentro il riquadro di ricerca
const PHOTON_XXIV = { features: [
  { geometry: { coordinates: [10.1716, 44.8805] }, properties: { osm_key: 'highway', name: 'via XXIV Maggio', city: 'Fontanellato', county: 'Parma', district: 'Priorato' } },
  { geometry: { coordinates: [9.6826, 45.0478] }, properties: { osm_key: 'highway', name: 'Via Ventiquattro Maggio', city: 'Piacenza', county: 'Piacenza' } },
  { geometry: { coordinates: [10.3591, 44.7859] }, properties: { osm_key: 'highway', name: 'Via Ventiquattro Maggio', city: 'Parma', county: 'Parma', district: 'Lubiana' } },
] };

/** apre la pagina in un contesto nuovo; restituisce la pagina, gli errori JS e le chiamate a Photon e Nominatim */
async function open(t, { width = 1280, height = 800, hash = '', step = 0 } = {}) {
  server.setStep(step); server.setShift(0); server.setStale(false);
  const ctx = await browser.newContext({ viewport: { width, height }, timezoneId: 'Europe/Rome', locale: 'it-IT' });
  t.after(() => ctx.close());
  // localStorage vuoto all'apertura della scheda, conservato nei ricaricamenti; lettura del feed ogni 2 s
  await ctx.addInitScript(() => { if (!sessionStorage.getItem('t')) { localStorage.clear(); localStorage.setItem('tep.every', '2'); sessionStorage.setItem('t', '1') } });
  await ctx.route('https://unpkg.com/**', r => r.fulfill(r.request().url().endsWith('.js') ? { contentType: 'text/javascript', body: STUB } : { contentType: 'text/css', body: CSS }));
  await ctx.route('https://fonts.googleapis.com/**', r => r.fulfill({ contentType: 'text/css', body: '' }));
  const calls = { photon: [], nominatim: [] };
  await ctx.route('https://photon.komoot.io/**', r => { const u = new URL(r.request().url()); calls.photon.push(u.searchParams.get('q'));
    if (u.searchParams.has('lang')) return r.fulfill({ status: 400, contentType: 'application/json', body: '{"lang":"not supported"}' });   // come il server pubblico
    r.fulfill({ contentType: 'application/json', body: JSON.stringify(/xxiv/i.test(u.searchParams.get('q')) ? PHOTON_XXIV : PHOTON) }) });
  await ctx.route('https://nominatim.openstreetmap.org/**', r => { calls.nominatim.push(new URL(r.request().url()).searchParams.get('q')); r.fulfill({ contentType: 'application/json', body: '[]' }) });
  const p = await ctx.newPage(), errors = [];
  p.on('pageerror', e => errors.push(e.message));
  t.after(() => assert.deepEqual(errors, [], 'errori JavaScript nella pagina'));
  await p.goto(server.url + hash);
  await p.waitForSelector('#vehicles li button', { state: 'attached' });
  return { p, calls };
}
const texts = (p, sel) => p.$$eval(sel, n => n.map(x => x.textContent.replace(/\s+/g, ' ').trim()));
const focused = p => p.evaluate(() => document.activeElement.id || document.activeElement.dataset.v || document.activeElement.tagName);
const hhmm = s => { const [h, m] = s.split(':').map(Number); return h * 60 + m };
/** attende la seconda lettura e la rete degli orari, da cui dipende la direzione dedotta */
const toStep1 = async p => {
  server.setStep(1);
  await p.waitForFunction(() => /verso Ospedale/.test(document.querySelector('[data-v="5110"]')?.textContent || '') &&
    /verso Stazione/.test(document.querySelector('[data-v="4404"]')?.textContent || ''), null, { timeout: 20000 });
};

test('mappa: direzione dedotta, numero di linea sopra la goccia, chip accessibili', async t => {
  const { p } = await open(t);
  assert.match(await p.getAttribute('#lines [data-r="7"]', 'aria-label'), /^Linea 7, Ospedale - Stazione, via centro, \d+ mezzi in servizio$/);
  await toStep1(p);
  assert.match((await texts(p, '[data-v="1586"] .t'))[0], /Ospedale - Stazione/, 'fermata comune ai due sensi e nessun dato precedente utile: niente direzione');
  const top = await p.evaluate(() => { const b = document.querySelector('#map .m b').getBoundingClientRect(); return document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2).tagName });
  assert.equal(top, 'B', 'il numero di linea deve stare sopra la goccia');
  const rot = await p.$eval('#map .m:has(b) svg', s => s.getAttribute('style') || '');
  assert.match(rot, /rotate/, 'la goccia ha una direzione');
});

test('avviso sui dati sopra la mappa, chiuso una volta per tutte', async t => {
  for (const [width, height] of [[1280, 800], [390, 844]]) {
    const { p } = await open(t, { width, height });
    assert.equal(await p.$eval('#dataNote', e => e.hidden), false, `visibile alla prima apertura (${width})`);
    assert.match(await p.textContent('#dataNote'), /I dati vengono da TEP.*possono non comparire sulla mappa o avere una posizione imprecisa/);
    const [n, m] = await Promise.all(['#dataNote', '#map'].map(s => p.$eval(s, e => e.getBoundingClientRect().toJSON())));
    assert.ok(n.bottom <= m.top + 1 && Math.abs(n.left - m.left) < 1 && Math.abs(n.width - m.width) < 1, 'sopra la mappa, alla stessa larghezza');
    await p.click('#dataNoteOk');
    assert.equal(await p.$eval('#dataNote', e => e.hidden), true);
    assert.equal(await focused(p), 'q');
    await p.reload(); await p.waitForSelector('#vehicles li button', { state: 'attached' });
    assert.equal(await p.$eval('#dataNote', e => e.hidden), true, 'non ricompare');
  }
});

test('dettaglio del mezzo: testi, focus ed Esc', async t => {
  const { p } = await open(t, { step: 1 });
  await p.click('[data-v="1753"]');
  assert.equal(await focused(p), 'dTitle');
  const d = (await texts(p, '#detail'))[0];
  assert.match(d, /Vicino alla fermata Barriera Repubblica/, 'senza current_status');
  assert.match(d, /1 min in anticipo/);
  assert.doesNotMatch(d, /km\/h/, 'niente velocità nelle viste per i passeggeri');
  assert.match(d, /Mezzo 1753 · posizione di circa [23]0 secondi fa/, 'età della posizione scritta sotto il titolo');
  assert.match(d, /Posizione rilevata\s*alle \d\d:\d\d/);
  await p.keyboard.press('Escape');
  assert.equal(await p.$eval('#detail', e => e.hidden), true);
  assert.equal(await focused(p), '1753', 'il focus torna alla voce dell\'elenco');
  await p.click('[data-v="5110"]');
  assert.match((await texts(p, '#detail'))[0], /Diretto a .*3 min di ritardo/);
});

test('indicatori più chiari quando la posizione invecchia', async t => {
  const { p } = await open(t);
  await p.waitForSelector('.m .bus');
  assert.equal(await p.$$eval('.m .bus.a1, .m .bus.a2', n => n.length), 0, 'posizioni recenti a piena intensità');
  server.setStale(true);   // mezzo 8888 con la posizione di 400 s prima
  await p.waitForFunction(() => document.querySelectorAll('.m .bus.a2').length === 1, null, { timeout: 10000 });
  assert.equal(await p.$eval('.m .bus.a2 b', e => e.textContent), '21');
  assert.equal(await p.$$eval('.m .bus.a1', n => n.length), 0);
});

test('barra delle schede fissa sul telefono, senza coprire ciò che riceve il focus', async t => {
  const { p } = await open(t, { width: 390, height: 700 });
  await p.click('#tab-strumenti');
  await p.evaluate(() => window.scrollTo(0, 900));
  assert.ok(await p.evaluate(() => scrollY) > 0, 'la pagina scorre');
  assert.equal(await p.$eval('.tabs', e => e.getBoundingClientRect().top), 0);
  // un elemento che riceve il focus da tastiera resta sotto la barra
  await p.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await p.focus('#p-strumenti details summary');
  const { top, bar } = await p.evaluate(() => ({ top: document.activeElement.getBoundingClientRect().top, bar: document.querySelector('.tabs').getBoundingClientRect().bottom }));
  assert.ok(top >= bar, `elemento a ${top}, barra fino a ${bar}`);
  assert.equal(await p.textContent('.brand'), 'Tap4Busalfa');
});

test('anomalie: mezzi fermi lontano dai capolinea, pulsante sulla mappa e filtro per linea', async t => {
  const { p } = await open(t);
  assert.match(await p.textContent('#anom'), /^Nessuna anomalia in questo momento\.Le soste lunghe .*servono almeno 10 minuti\.$/);
  assert.equal(await p.$eval('#anomBtn', e => e.hidden), true, 'pulsante nascosto senza anomalie');
  await p.waitForFunction(() => /verso Campus/.test(document.querySelector('[data-v="300"]')?.textContent || ''), null, { timeout: 20000 });
  // undici minuti di feed in pochi secondi, a passi minori di 5 minuti perché la serie di posizioni resti continua
  for (const s of [200, 400, 600, 660]) { server.setShift(s); await p.waitForTimeout(2500) }
  await p.waitForFunction(() => !document.getElementById('anomBtn').hidden, null, { timeout: 10000 });
  assert.equal(await p.textContent('#anomBtn'), '!12 anomalie');
  assert.equal(await p.getAttribute('#anomBtn', 'aria-label'), "12 anomalie, vai all'elenco delle anomalie");
  const cards = await p.$$eval('#anom .acard', n => n.map(x => x.innerText.replace(/\s+/g, ' ').trim()));
  assert.equal(cards.length, 12, 'i mezzi della linea 7 sono ai capolinea e non contano');
  assert.match(cards[0], /^! Linea 21 · mezzo 3\d\d Fermo da almeno 1\d minuti vicino alla fermata Barriera Repubblica verso Campus Mostra sulla mappa$/);
  assert.match(await p.textContent('#anom'), /^Mezzi in servizio lontano dai capolinea, fermi da almeno 10 minuti o con la posizione non aggiornata da più di 5 minuti\./);
  assert.match(await p.textContent('#live'), /Anomalia: linea 21, mezzo 3\d\d, fermo da almeno 1\d minuti\./);
  assert.equal(await p.$$eval('.m .wb', n => n.length), 12, 'punto esclamativo sugli indicatori');
  assert.match(await p.textContent('[data-v="300"]'), /Fermo da almeno 1\d minuti/);
  assert.match(await p.getAttribute('[data-v="300"]', 'aria-label'), /, fermo da almeno 1\d minuti$/);
  // localizzatore bloccato: si segnala subito, senza attendere la sosta di 10 minuti
  server.setStale(true);
  await p.waitForFunction(() => /^!13 anomalie$/.test(document.getElementById('anomBtn').textContent), null, { timeout: 10000 });
  const last = await p.$eval('#anom .acard:last-child', x => x.innerText.replace(/\s+/g, ' ').trim());
  assert.equal(last, "! Linea 21 · mezzo 8888 Posizione non aggiornata da 6 minuti, l'ultima era vicino alla fermata Barriera Repubblica verso Campus Mostra sulla mappa");
  assert.match(await p.textContent('#live'), /Anomalia: linea 21, mezzo 8888, posizione non aggiornata da 6 minuti\./);
  await p.click('#anomBtn');
  assert.equal(await focused(p), 'h-anom');
  await p.click('#anom [data-av="300"]');
  assert.equal(await focused(p), 'dTitle');
  assert.match((await texts(p, '#detail'))[0], /Anomalia\s*Fermo da almeno 1\d minuti/);
  await p.keyboard.press('Escape');
  await p.click('#lines [data-r="7"]');
  assert.match(await p.textContent('#anom'), /^Nessuna anomalia sulla linea 7 in questo momento\./);
  assert.equal(await p.$eval('#anomBtn', e => e.hidden), true);
});

test('schede: tastiera e indirizzi delle versioni precedenti', async t => {
  const { p } = await open(t);
  assert.deepEqual(await p.$$eval('.tab', n => n.map(x => x.tabIndex)), [0, -1, -1]);
  await p.focus('#tab-mappa');
  for (const [k, id] of [['End', 'tab-strumenti'], ['Home', 'tab-mappa'], ['ArrowRight', 'tab-viaggio'], ['ArrowLeft', 'tab-mappa']]) {
    await p.keyboard.press(k); assert.equal(await focused(p), id, k);
  }
  await p.goto(server.url + '#profilo'); await p.waitForTimeout(200);
  assert.equal(await p.$eval('#p-strumenti', e => e.hidden), false);
  assert.equal(await p.evaluate(() => location.hash), '#profilo');
});

test('più linee: limite di 3, scelta salvata, ritorno a una linea', async t => {
  const { p } = await open(t);
  await p.click('#multi');
  await p.click('#offToggle');
  for (const r of ['7', '21', '9']) await p.click(`#lines [data-r="${r}"]`);
  await p.click('#lines [data-r="13"]', { force: true });
  assert.match(await p.textContent('#lineNote'), /al massimo 3 linee/);
  assert.equal(await p.getAttribute('#lines [data-r="13"]', 'aria-disabled'), 'true');
  await p.reload(); await p.waitForSelector('#vehicles li button');
  assert.equal(await p.isChecked('#multi'), true);
  assert.deepEqual((await p.$$eval('#lines [aria-pressed=true]', n => n.map(x => x.dataset.r))).sort(), ['21', '7', '9']);
  await p.click('#multi');
  assert.deepEqual(await p.$$eval('#lines [aria-pressed=true]', n => n.map(x => x.dataset.r)), ['9'], 'resta l\'ultima aggiunta');
  await p.click('#lines .chip.all');
  assert.equal(await p.getAttribute('#lines .chip.all', 'aria-pressed'), 'true');
});

test('elenchi ridotti: mezzi oltre i primi 8 e linee senza mezzi', async t => {
  const { p } = await open(t);
  assert.equal((await p.$$('#vehicles li')).length, 8);
  assert.equal(await p.textContent('#vMore'), 'Mostra tutti i 16 mezzi');
  await p.click('#vMore');
  assert.equal((await p.$$('#vehicles li')).length, 16);
  assert.equal(await p.getAttribute('#vMore', 'aria-expanded'), 'true');
  assert.deepEqual(await p.$$eval('#lines [data-r]', n => n.map(x => x.dataset.r)), ['', '7', '21'], 'solo linee con mezzi');
  assert.match(await p.textContent('#offToggle'), /Altre 2 linee senza mezzi/);
  await p.fill('#q', 'Vigheffio');
  assert.deepEqual(await p.$$eval('#lines [data-r]', n => n.map(x => x.dataset.r)), ['13'], 'la ricerca trova anche le linee senza mezzi');
});

test('viaggio: errore sul campo, fermate senza Nominatim, arrivo entro', async t => {
  const { p, calls } = await open(t, { hash: '#viaggio' });
  await p.fill('#from', 'Barriera Repubblica'); await p.click('#go');
  assert.equal(await p.getAttribute('#to', 'aria-invalid'), 'true');
  assert.match(await p.textContent('#toErr'), /dove vuoi arrivare/);
  assert.equal(await focused(p), 'to');
  await p.fill('#to', 'Ospedale Maggiore'); await p.keyboard.press('Escape'); await p.click('#go');
  await p.waitForFunction(() => /soluzion/.test(document.getElementById('tripMsg').textContent), null, { timeout: 20000 });
  assert.deepEqual(calls.nominatim, [], 'i nomi delle fermate si risolvono con gli orari caricati');
  assert.match(await p.textContent('#tripMsg'), /orari di tabella/);
  // arrivo entro un orario: partenze utili dalla più tardiva, tutte in tempo
  const target = Math.floor(romeSeconds() / 60) + 40, hh = `${String(Math.floor(target / 60) % 24).padStart(2, '0')}:${String(target % 60).padStart(2, '0')}`;
  await p.click('text=Più tardi'); await p.selectOption('#tMode', 'arr'); await p.fill('#tTime', hh); await p.click('#go');
  await p.waitForFunction(h => document.getElementById('tripMsg').textContent.includes('Arrivo entro le ' + h), hh);
  const opts = (await texts(p, '.opt .ohead')).filter(x => !/a piedi/i.test(x)).map(x => x.match(/(\d\d:\d\d) → (\d\d:\d\d)/).slice(1).map(hhmm));
  assert.ok(opts.length >= 2, 'più partenze utili');
  for (const [, arr] of opts) assert.ok(arr <= target % 1440);
  for (let i = 1; i < opts.length; i++) assert.ok(opts[i - 1][0] >= opts[i][0], 'ordinate dalla partenza più tardiva');
  await p.click('#swap');
  assert.equal(await p.inputValue('#from'), 'Ospedale Maggiore');
});

test('viaggio: completamento automatico con Photon', async t => {
  const { p, calls } = await open(t, { hash: '#viaggio' });
  await p.click('#from'); await p.keyboard.type('Via bram', { delay: 30 });
  await p.waitForSelector('#fromList li:nth-child(2)');
  assert.deepEqual(calls.photon, ['Via bram'], 'una sola richiesta dopo la pausa di digitazione');
  assert.equal(await p.getAttribute('#from', 'aria-expanded'), 'true');
  await p.keyboard.press('ArrowDown'); await p.keyboard.press('ArrowDown');
  assert.equal(await p.getAttribute('#from', 'aria-activedescendant'), 'fromOpt1');
  await p.keyboard.press('Enter');
  assert.equal(await p.inputValue('#from'), 'Via Nello Brambilla 12');
  assert.equal(await p.$eval('#fromList', e => e.hidden), true);
  await p.fill('#to', ''); await p.click('#to'); await p.keyboard.type('Barr', { delay: 30 });
  await p.waitForSelector('#toList li');
  assert.match((await texts(p, '#toList li'))[0], /Fermata\s*Barriera Repubblica/);
});

test('viaggio: «via XXIV Maggio» propone prima la via di Parma, le fermate lontane dicono la distanza', async t => {
  const { p } = await open(t, { hash: '#viaggio' });
  await p.click('#from'); await p.keyboard.type('via XXIV Maggio', { delay: 20 });
  await p.waitForFunction(() => document.querySelectorAll('#fromList li').length === 4, null, { timeout: 5000 });
  const li = await p.$$eval('#fromList li', n => n.map(x => [...x.children].map(c => c.textContent).join(' | ')));
  assert.deepEqual(li, [
    'Via | Via Ventiquattro Maggio | Lubiana, Parma',
    'Via | via XXIV Maggio | Priorato, Fontanellato',
    'Fermata | Via XXIV Maggio Lubiana | Fermata TEP',
    'Fermata | Fidenza Via XXIV Maggio | Fermata TEP, a 22 km dal centro di Parma',
  ], 'indirizzi prima delle fermate, Parma prima della provincia, Piacenza esclusa');
  await p.fill('#from', ''); await p.keyboard.type('XXIV', { delay: 20 });
  await p.waitForFunction(() => /Via XXIV Maggio Lubiana/.test(document.querySelector('#fromList li')?.textContent || ''));
  assert.match((await texts(p, '#fromList li'))[0], /^Fermata/, 'senza «via» le fermate restano in cima, la più vicina prima');
});

test('viaggio: sulla mappa solo i mezzi nel senso giusto prima della fermata di salita', async t => {
  const { p } = await open(t);
  await toStep1(p);
  await p.click('#tab-viaggio');
  await p.fill('#from', 'Barriera Repubblica'); await p.fill('#to', 'Ospedale Maggiore'); await p.keyboard.press('Escape');
  await p.click('#go');
  await p.waitForFunction(() => /soluzion/.test(document.getElementById('tripMsg').textContent), null, { timeout: 20000 });
  await p.waitForTimeout(300);
  const tips = await p.$$eval('#tmap .m', n => n.map(x => x.dataset.tip));
  assert.equal(tips.length, 1, tips.join(' | '));
  assert.match(tips[0], /Linea 7 verso Ospedale .* mezzo 5110/, '4404 va verso Stazione e non compare');
  assert.match(tips[0], /previsto alle \d\d:\d\d/, 'orario previsto alla fermata di salita nel suggerimento');
  const rtp = (await texts(p, '.opt.sel .rtp, .opt .rtp')).find(Boolean) || '';
  assert.match(rtp, /^Prossimo mezzo previsto a Barriera Repubblica alle \d\d:\d\d \(tra \d+ min, tempo reale, mezzo 5110\)$/);
  assert.match(await p.textContent('#tripMsg'), /passaggio previsto dei mezzi in arrivo/);
});

test('strumenti: verifica di trip_updates.pb', async t => {
  const { p } = await open(t, { hash: '#dati' });
  await p.waitForFunction(() => document.getElementById('tuN').textContent === '4', null, { timeout: 10000 });
  const k = async id => (await p.textContent('#' + id)).trim();
  assert.equal(await k('tuTrip'), '2 (50%)');
  assert.equal(await k('tuMatch'), '1 (50%)');
  assert.equal(await k('tuLabel'), '4 (100%)');
  assert.equal(await k('tuLabelMatch'), '2 (50%)');
  assert.match(await p.textContent('#tuEx'), /non trovati negli orari: XYZ-123/);
  // pannelli espandibili: stato aperto, gli altri chiusi con un riepilogo; l'apertura viene ricordata
  const open_ = () => p.$$eval('details.panel', n => Object.fromEntries(n.map(d => [d.dataset.k, d.open])));
  assert.deepEqual(await open_(), { stato: true, tu: false, assenti: false, imp: false, mezzi: false, calc: false });
  assert.equal(await p.$$eval('details.panel details.panel', n => n.length), 0, 'pannelli non annidati');
  assert.match(await p.textContent('#ps-tu'), /^4 corse · 2 con trip_id · 7 ritardi$/);
  await p.click('details[data-k="tu"] > summary');
  await p.waitForFunction(() => localStorage.getItem('tep.panel.tu') === '1');
  await p.reload(); await p.waitForSelector('#vehicles li button', { state: 'attached' });
  assert.equal((await open_()).tu, true, 'pannello riaperto dopo il ricaricamento');
  await p.goto(server.url + '#profilo'); await p.waitForTimeout(200);
  assert.equal((await open_()).calc, true, '#profilo apre il calcolatore');
});

test('strumenti: segnalazione dei mezzi assenti', async t => {
  const { p } = await open(t, { hash: '#assenti' });
  assert.equal(await p.$eval('details[data-k="assenti"]', d => d.open), true, '#assenti apre il pannello');
  await p.waitForFunction(() => document.querySelectorAll('#assLine option').length > 1);
  await p.click('#assGo');
  assert.equal(await p.getAttribute('#assLabel', 'aria-invalid'), 'true');
  assert.equal(await focused(p), 'assLabel');
  await p.fill('#assLabel', '1718'); await p.selectOption('#assLine', '7'); await p.click('#assGo');
  assert.match(await p.textContent('#assMsg'), /il mezzo 1718 non compare fra le posizioni né fra le previsioni/);
  await p.fill('#assLabel', '5110'); await p.click('#assGo');
  assert.match(await p.textContent('#assMsg'), /il mezzo 5110 è nel feed: linea 7/);
  await p.fill('#assLabel', '7777'); await p.click('#assGo');
  assert.match(await p.textContent('#ps-assenti'), /3 segnalazioni/);
  // 7777 compare alla seconda lettura: l'ora di comparsa viene annotata
  server.setStep(1);
  await p.waitForFunction(() => /mezzo 7777\s*comparso nel feed alle \d\d:\d\d/.test(document.getElementById('assList').textContent), null, { timeout: 15000 });
  assert.match(await p.textContent('#assList'), /linea 7 · mezzo 1718\s*assente, controllo in corso/);
  // eliminazione e annullamento
  await p.click('[data-del] >> nth=0');
  assert.match(await p.textContent('#ps-assenti'), /2 segnalazioni/);
  await p.click('#assUndo');
  assert.match(await p.textContent('#ps-assenti'), /3 segnalazioni/);
  // esportazione e memoria dopo il ricaricamento
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#assCsv')]);
  const csv = fs.readFileSync(await dl.path(), 'utf8').trim().split('\n');
  assert.equal(csv[0], 'data,ora,linea,matricola,nel_feed_alla_segnalazione,previsioni,comparso_alle,lat,lon,precisione_m,note');
  assert.equal(csv.length, 4);
  assert.match(csv[1], /,7,1718,no,no,,/, 'in ordine di registrazione');
  assert.match(csv[2], /,7,5110,sì,sì,,/);
  await p.reload(); await p.waitForSelector('#vehicles li button', { state: 'attached' });
  assert.match(await p.textContent('#ps-assenti'), /3 segnalazioni/);
});

test('telefono: inquadrature con mappe visibili e pannello del dettaglio', async t => {
  const { p } = await open(t, { width: 390, height: 844, hash: '#viaggio' });
  await p.waitForTimeout(500);
  assert.ok(!(await p.evaluate(() => window.__fit || [])).some(x => /:0x0$/.test(x)), 'nessuna inquadratura su una mappa nascosta');
  await p.fill('#from', 'Barriera Repubblica'); await p.fill('#to', 'Ospedale Maggiore'); await p.keyboard.press('Escape'); await p.click('#go');
  await p.waitForFunction(() => /soluzion/.test(document.getElementById('tripMsg').textContent), null, { timeout: 20000 });
  assert.match((await p.evaluate(() => window.__fit)).at(-1), /^tmap:390x\d{3}$/);
  await p.click('#tab-mappa'); await p.waitForTimeout(200);
  assert.match((await p.evaluate(() => window.__fit)).at(-1), /^map:390x\d{3}$/);
  assert.equal(await p.$eval('.tabs', e => e.scrollWidth <= e.clientWidth), true, 'le schede entrano in 390 px');
  await p.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await p.click('#vehicles li:nth-child(3) button'); await p.waitForTimeout(600);
  assert.equal(await p.evaluate(() => scrollY), 0, 'si torna in cima per vedere mappa e pannello');
  assert.equal(await p.$eval('#detail', e => getComputedStyle(e).position), 'fixed');
});
