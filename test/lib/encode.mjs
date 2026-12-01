// Encoder minimo di GTFS-Realtime per i test end-to-end: produce i feed con orari relativi al momento
// della prova. La correttezza del decoder si verifica a parte sui file generati con protobuf ufficiale.

const vint = n => {
  let v = BigInt(n); if (v < 0n) v += 1n << 64n;
  const o = []; do { let b = Number(v & 127n); v >>= 7n; if (v) b |= 128; o.push(b) } while (v); return o;
};
const key = (f, w) => vint(f * 8 + w);
const len = (f, b) => [...key(f, 2), ...vint(b.length), ...b];
const str = (f, s) => len(f, [...Buffer.from(String(s))]);
const uint = (f, n) => [...key(f, 0), ...vint(n)];
const f32 = (f, x) => { const b = Buffer.alloc(4); b.writeFloatLE(x); return [...key(f, 5), ...b]; };

const header = ts => len(1, [...str(1, '2.0'), ...uint(3, ts)]);

/** vehicles: [{id, label, route?, trip?, lat, lon, bearing?, speed?, ts, stop?, status?}] */
export function vehicleFeed(ts, vehicles) {
  const ents = vehicles.map((v, i) => {
    const trip = [...(v.trip ? str(1, v.trip) : []), ...(v.route ? str(5, v.route) : [])];
    const pos = [...f32(1, v.lat), ...f32(2, v.lon), ...(v.bearing != null ? f32(3, v.bearing) : []), ...(v.speed != null ? f32(5, v.speed) : [])];
    const vp = [...(trip.length ? len(1, trip) : []), ...len(2, pos), ...(v.status != null ? uint(4, v.status) : []),
      ...uint(5, v.ts ?? ts), ...(v.stop ? str(7, v.stop) : []), ...len(8, [...str(1, v.id), ...str(2, v.label)])];
    return len(2, [...str(1, 'e' + i), ...len(4, vp)]);
  });
  return Buffer.from([...header(ts), ...ents.flat()]);
}

/** updates: [{trip?, label, stops: [{seq, stop, delay, time}]}] */
export function tripFeed(ts, updates) {
  const ents = updates.map((u, i) => {
    const stu = u.stops.flatMap(s => len(2, [...uint(1, s.seq), ...len(2, [...uint(1, s.delay), ...uint(2, s.time)]), ...str(4, s.stop)]));
    const tu = [...len(1, u.trip ? str(1, u.trip) : []), ...stu, ...len(3, [...str(1, 'x' + i), ...str(2, u.label)]), ...uint(4, ts)];
    return len(2, [...str(1, 'u' + i), ...len(3, tu)]);
  });
  return Buffer.from([...header(ts), ...ents.flat()]);
}
