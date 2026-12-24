// 港住走 · 行事曆提醒：iPhone 鎖咗機網頁 app 唔會響，行事曆鬧鐘一定會響
// iCalendar 文字要跳脫 \ , ; 同換行（RFC 5545）
const txt = s => String(s).replace(/\\/g, '\\\\').replace(/([,;])/g, '\\$1').replace(/\r?\n/g, '\\n');
const stamp = t => new Date(t).toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
// events: [{start, end, title, desc}]
export function saveIcs(events, file = 'hkgo-trip.ics'){
  const uid = Date.now();
  const ev = events.map((e, k) => ['BEGIN:VEVENT', `UID:hkgo-${uid}-${k}@hkgo`, `DTSTAMP:${stamp(uid)}`, `DTSTART:${stamp(e.start)}`, `DTEND:${stamp(Math.max(e.end, e.start + 60000))}`,
    `SUMMARY:${txt(e.title)}`, `DESCRIPTION:${txt(e.desc)}`, 'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${txt(e.title)}`, 'TRIGGER:PT0M', 'END:VALARM', 'END:VEVENT'].join('\r\n'));
  const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//HKGO//Trip//ZH', 'CALSCALE:GREGORIAN', ...ev, 'END:VCALENDAR'].join('\r\n');
  const url = URL.createObjectURL(new Blob([ics], {type: 'text/calendar;charset=utf-8'}));
  const a = document.createElement('a'); a.href = url; a.download = file; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
