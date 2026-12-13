export const specialty = 'Травматология и ортопедия';
export const branch = 'Поликлиника №1, стационар';
export const street = /Московская,\s*(?:д\.\s*)?96(?![\dа-яa-z/])/iu;
export function clinic(s) {
  return /(?:^|\s)Краснодар,/iu.test(s) && street.test(s);
}
export function local(now = new Date()) {
  const d = new Date(now.getTime() + 3 * 3600000);
  return d.toISOString().slice(0, 16);
}
export function allowed(day, time, now = new Date(), visits = []) {
  if (!/^\d{4}-\d\d-\d\d$/.test(day) || !/^(?:0[89]|1[0-3]):[0-5]\d$|^14:00$/.test(time)) return false;
  const dt = new Date(day + 'T00:00:00Z');
  if (Number.isNaN(+dt) || dt.toISOString().slice(0,10) !== day || [0,6].includes(dt.getUTCDay())) return false;
  const md = day.slice(5);
  if (md === '12-31' || md <= '01-10') return false;
  const start = Date.parse(day + 'T' + time + ':00+03:00');
  return start > now.getTime() && visits.every(v => Math.abs(v.start - start) >= 60 * 60000);
}
export function readVisit({date, name, place}) {
  const m = date.match(/^(\d\d)\.(\d\d)\.(\d{4}),.*?(\d\d:\d\d)/);
  if (!m || !name || !place) throw Error('records-unverified');
  const start = Date.parse(m[3] + '-' + m[2] + '-' + m[1] + 'T' + m[4] + ':00+03:00');
  if (!Number.isFinite(start)) throw Error('records-unverified');
  return {start, target: /травматолог|ортопед/i.test(name) && clinic(place)};
}
const months = ['янв','фев','мар','апр','ма','июн','июл','авг','сен','окт','ноя','дек'];
export function matchesLabel(label, day) {
  const [,mm,dd] = day.split('-');
  const m = label.trim().toLowerCase().match(/^(\d{1,2})\s+([а-яё]+)\.?$/u);
  return !!m && Number(m[1]) === Number(dd) && m[2].startsWith(months[Number(mm)-1]);
}
export function parseDate(s) {
  if (!/^\d{8}$/.test(s)) throw Error('bad-date');
  return [s.slice(0,4),s.slice(4,6),s.slice(6)].join('-');
}
export function verifyReview(lines, slot) {
  const fields = lines.map(x => x.trim()).filter(Boolean);
  const field = key => fields.filter(x => x === key).length === 1 ? fields[fields.indexOf(key)+1] : '';
  const [date, time] = (field('Дата и время приема') || '').split(/,\s*/);
  return field('Тип записи') === 'ОМС' && field('Специальность') === specialty &&
    field('Врач') === slot.doctor && clinic(field('Клиника') || '') &&
    field('Клиника').startsWith(branch + ',') && time === slot.time && matchesLabel(date, slot.day);
}
export function openDays(data) {
  if (!data.success || !Array.isArray(data.data)) throw Error('schedule-invalid');
  const days = [];
  for (const row of data.data) {
    if (+row.filial !== 6001 || row.depname !== specialty || !row.dname || !Array.isArray(row.intervals))
      throw Error('schedule-mismatch');
    for (const x of row.intervals) {
      if (x.isAvailable === true && x.isFree === true)
        days.push({doctor: row.dname, code: String(row.dcode), day: parseDate(x.workDate)});
    }
  }
  return days;
}
export function freeTimes(data, target) {
  if (!data.success || !Array.isArray(data.data)) throw Error('intervals-invalid');
  const key = target.day.replaceAll('-', '');
  return data.data.flatMap(x => x.workdates).flatMap(w => w[key] ?? [])
    .filter(x => +x.filial === 6001 && String(x.dcode) === target.code)
    .flatMap(row => row.intervals).filter(i => i.isFree === true).map(i => i.time.split('-')[0]).sort();
}
