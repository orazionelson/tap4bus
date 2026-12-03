// Rete GTFS sintetica per i test, con orari a partire da 10 minuti prima del momento della prova
// (ora di Roma), e scrittura di uno zip con compressione deflate.
import zlib from 'node:zlib';

export const STOPS = {
  S1: { name: 'Stazione FS, piazzale', lat: 44.8080, lon: 10.3280 },
  S2: { name: 'Barriera Repubblica', lat: 44.7990, lon: 10.3330 },
  S3: { name: 'Ospedale Maggiore', lat: 44.8030, lon: 10.3110 },
  S4: { name: 'Campus Scienze', lat: 44.7650, lon: 10.3120 },
  // fermate senza corse, per i suggerimenti: una omonima fuori città e una in città
  S5: { name: 'Fidenza Via XXIV Maggio', lat: 44.8660, lon: 10.0600 },
  S6: { name: 'Via XXIV Maggio Lubiana', lat: 44.7860, lon: 10.3590 },
};

/** secondi dalla mezzanotte, ora di Roma */
export function romeSeconds(d = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Rome', hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' })
    .formatToParts(d).map(x => [x.type, +x.value]));
  return (p.hour % 24) * 3600 + p.minute * 60 + p.second;
}
const hms = s => [s / 3600 | 0, (s % 3600) / 60 | 0, s % 60].map(x => String(x).padStart(2, '0')).join(':');

/** percorso con un punto ogni ~40 m lungo la spezzata delle fermate e un gomito fra le prime due */
function shapeOf(ids, elbow) {
  const pts = [];
  for (let i = 0; i < ids.length - 1; i++) {
    const a = STOPS[ids[i]], b = STOPS[ids[i + 1]];
    const via = elbow && i === 0 ? [[a.lat, b.lon]] : [];
    const seq = [[a.lat, a.lon], ...via, [b.lat, b.lon]];
    for (let j = 0; j < seq.length - 1; j++) for (let k = 0; k < 25; k++)
      pts.push([seq[j][0] + (seq[j + 1][0] - seq[j][0]) * k / 25, seq[j][1] + (seq[j + 1][1] - seq[j][1]) * k / 25]);
  }
  const z = STOPS[ids.at(-1)]; pts.push([z.lat, z.lon]); return pts;
}

export function network(now = new Date()) {
  const base = romeSeconds(now) - 600;
  const y = now.getFullYear();
  const pats = [
    { route: '7', head: 'Ospedale', shape: 'SH7A', stops: ['S1', 'S2', 'S3'], elbow: true, gap: 240 },
    { route: '7', head: 'Stazione', shape: 'SH7B', stops: ['S3', 'S2', 'S1'], gap: 240 },
    { route: '21', head: 'Campus', shape: 'SH21', stops: ['S2', 'S4'], gap: 300 },
  ];
  const trips = ['route_id,service_id,trip_id,trip_headsign,direction_id,shape_id'];
  const st = ['trip_id,arrival_time,departure_time,stop_id,stop_sequence'];
  const shapes = ['shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence'];
  pats.forEach((p, pi) => {
    shapeOf(p.stops, p.elbow).forEach((q, i) => shapes.push(`${p.shape},${q[0].toFixed(6)},${q[1].toFixed(6)},${i}`));
    for (let k = 0; k < 12; k++) {
      const id = `T${p.route}_${pi}_${k}`, t0 = base + k * 600 + pi * 120;
      trips.push(`${p.route},FER,${id},"${p.head}",${pi % 2},${p.shape}`);
      p.stops.forEach((s, i) => st.push(`${id},${hms(t0 + i * p.gap)},${hms(t0 + i * p.gap + 20)},${s},${i + 1}`));
    }
  });
  return {
    'routes.txt': '﻿route_id,agency_id,route_short_name,route_long_name,route_type,route_color,route_text_color\r\n' +
      '7,TEP,7,"Ospedale - Stazione, via centro",3,E30613,FFFFFF\r\n21,TEP,21,Campus - Centro,3,,\r\n9,TEP,9,Pablo - Montanara,3,,\r\n13,TEP,13,Vigheffio - Centro,3,,\r\n',
    'stops.txt': 'stop_id,stop_code,stop_name,stop_lat,stop_lon\n' +
      Object.entries(STOPS).map(([id, s], i) => `${id},${1001 + i},"${s.name}",${s.lat},${s.lon}`).join('\n') + '\n',
    'trips.txt': trips.join('\n') + '\n',
    'stop_times.txt': st.join('\n') + '\n',
    'shapes.txt': shapes.join('\n') + '\n',
    'calendar.txt': `service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nFER,1,1,1,1,1,1,1,${y - 1}0101,${y + 1}1231\n`,
    'calendar_dates.txt': 'service_id,date,exception_type\n',
  };
}

/** zip con voci deflate; shapes.txt in una sottocartella, come capita in alcuni GTFS */
export function zip(files) {
  const local = [], central = []; let off = 0;
  for (const [name0, text] of Object.entries(files)) {
    const name = Buffer.from(name0 === 'shapes.txt' ? 'gtfs/' + name0 : name0), raw = Buffer.from(text), def = zlib.deflateRawSync(raw), crc = zlib.crc32(raw);
    const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(8, 8);
    h.writeUInt32LE(crc, 14); h.writeUInt32LE(def.length, 18); h.writeUInt32LE(raw.length, 22); h.writeUInt16LE(name.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(8, 10);
    c.writeUInt32LE(crc, 16); c.writeUInt32LE(def.length, 20); c.writeUInt32LE(raw.length, 24); c.writeUInt16LE(name.length, 28); c.writeUInt32LE(off, 42);
    local.push(h, name, def); central.push(c, name); off += 30 + name.length + def.length;
  }
  const cd = Buffer.concat(central), e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(central.length / 2, 8); e.writeUInt16LE(central.length / 2, 10);
  e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(off, 16);
  return Buffer.concat([...local, cd, e]);
}
