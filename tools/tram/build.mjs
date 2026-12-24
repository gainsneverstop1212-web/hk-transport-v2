// 港住走 · 由運輸署開放數據整電車路線（data/tram.json，格式同 routeFareList 一樣，開 app 時合併）
// 用法：node tools/tram/build.mjs <資料夾>；入面要有 ROUTE_TRAM.xml、RSTOP_TRAM.xml、FARE_TRAM.xml 同 GTFS 嘅 frequencies.txt、stops.txt
import fs from 'node:fs';
const D = process.argv[2], rd = f => fs.readFileSync(`${D}/${f}`, 'utf8').replace(/^\uFEFF/, '');
const xml = (f, tag) => rd(f).split(`<${tag}>`).slice(1).map(b => Object.fromEntries([...b.split(`</${tag}>`)[0].matchAll(/<(\w+)>([^<]*)<\/\1>/g)].map(m => [m[1], m[2].replace(/&amp;/g, '&').trim()])));
const csv = f => { const [h, ...r] = rd(f).trim().split(/\r?\n/).map(l => [...l.matchAll(/("([^"]*)"|[^,]*)(,|$)/g)].map(m => m[2] ?? m[1])); return r.map(c => Object.fromEntries(h.map((k, i) => [k, c[i]]))); };
const clean = s => s.replace(/\s*\((?:持有樂悠卡|\$2 for JoyYou).*$/, '').replace(/\s*[(（](?:東|西|南|北)行方向[)）]\s*$/, '').replace(/\s*\((?:East|West|North|South) ?bound\)\s*$/i, '').trim();
const pos = new Map(csv('stops.txt').map(s => [s.stop_id, {lat: +s.stop_lat, lng: +s.stop_lon}]));
const freq = new Map(); for (const f of csv('frequencies.txt')) { const m = /^(\d+)-(\d)-(\d+)-(\d{4})$/.exec(f.trip_id); if (!m || !/^4\d{3}$/.test(m[1])) continue; const k = m[1] + '-' + m[2], o = freq.get(k) || freq.set(k, {}).get(k); (o[m[3]] ||= {})[m[4]] = +f.headway_secs ? [f.end_time.slice(0, 5).replace(':', ''), f.headway_secs] : null; }
const RS = xml('RSTOP_TRAM.xml', 'RSTOP'), FA = xml('FARE_TRAM.xml', 'FARE'), routeList = {}, stopList = {};
for (const r of xml('ROUTE_TRAM.xml', 'ROUTE')) for (const seq of ['1', '2']) {
  const st = RS.filter(x => x.ROUTE_ID === r.ROUTE_ID && x.ROUTE_SEQ === seq).sort((a, b) => a.STOP_SEQ - b.STOP_SEQ); if (st.length < 2) continue;
  const ids = st.map(s => 'TRAM' + s.STOP_ID); for (const s of st) { const p = pos.get(s.STOP_ID); if (!p) throw new Error('冇位置 ' + s.STOP_ID); stopList['TRAM' + s.STOP_ID] = {location: p, name: {zh: clean(s.STOP_NAMEC), en: clean(s.STOP_NAMEE)}}; }
  const A = {zh: clean(r.LOC_START_NAMEC), en: clean(r.LOC_START_NAMEE)}, B = {zh: clean(r.LOC_END_NAMEC), en: clean(r.LOC_END_NAMEE)}, [orig, dest] = seq === '1' ? [A, B] : [B, A];
  const fare = FA.find(x => x.ROUTE_ID === r.ROUTE_ID && x.ROUTE_SEQ === seq)?.PRICE, fq = freq.get(`${r.ROUTE_ID}-${seq}`); if (!fq || !fare) throw new Error('冇班次或者車費 ' + r.ROUTE_ID);
  routeList[`TRAM${r.ROUTE_ID}+${seq}+${orig.en}+${dest.en}`] = {route: 'TRAM' + r.ROUTE_ID, co: ['tram'], bound: {tram: seq === '1' ? 'O' : 'I'}, orig, dest, serviceType: '1', stops: {tram: ids}, fares: ids.slice(1).map(() => fare), freq: fq, gtfsId: r.ROUTE_ID, jt: r.JOURNEY_TIME, nlbId: null, faresHoliday: null, seq: ids.length};
}
fs.writeFileSync('data/tram.json', JSON.stringify({routeList, stopList}));
for (const [k, r] of Object.entries(routeList)) console.log(k, r.stops.tram.length + ' 站', '$' + r.fares[0], r.jt + ' 分', Object.entries(r.freq).map(([d, v]) => d + ':' + Object.keys(v).length).join(' '));
console.log(Object.keys(stopList).length + ' 個站，' + Math.round(fs.statSync('data/tram.json').size / 1024) + ' KB');
