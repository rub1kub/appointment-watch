import {allowed, branch, freeTimes, matchesLabel, openDays, readVisit, specialty, verifyReview} from './rules.mjs';
export const origin = 'https://lk.rzd-medicine.ru';
const sdk = 'https://sdk-infoclinica.rzd-medicine.ru';
const base = sdk + '/api/reservation/';
const exact = (el, text) => el.getByText(text, {exact:true}).filter({visible:true});
const button = (el, name) => el.getByRole('button', {name, exact:true});
const visible = async loc => loc.first().waitFor({state:'visible', timeout:45000});
const ensure = (ok, msg) => { if (!ok) throw Error(msg); };
const onSite = page => ensure(new URL(page.url()).origin === origin, 'login-required');

export async function records(page) {
  // Retry only the read-only list, before any choice or reservation.
  for (let attempt=1; attempt<=3; attempt++) {
    try { return await readVisits(page); }
    catch (err) {
      if (await button(page,'Войти через Госуслуги').isVisible().catch(()=>false))
        throw Error('login-required');
      const transient = err.name==='TimeoutError' || err.message==='records-timeout' ||
        /net::ERR_(?:TIMED_OUT|CONNECTION_TIMED_OUT|CONNECTION_RESET|NETWORK_CHANGED|CONNECTION_CLOSED)/.test(err.message);
      if (!transient) throw err;
      if (attempt===3) throw Error('records-timeout');
      console.log('retrying-records');
      await new Promise(resolve=>setTimeout(resolve,attempt*4000));
    }
  }
}

async function readVisits(page) {
  const listed = page.waitForResponse(r => r.url().split('?')[0] === sdk + '/records/list',
    {timeout:50000}).catch(() => null);
  const link = page.locator('a[href="/profile/records"]:visible').first();
  if (page.url() !== origin + '/profile/records' && new URL(page.url()).origin === origin && await link.isVisible())
    await link.click();
  else await page.goto(origin + '/profile/records', {waitUntil:'domcontentloaded'});
  const response = await listed;
  onSite(page);
  ensure(response && ![502,503,504].includes(response.status()),'records-timeout');
  ensure(response.ok() && new URL(page.url()).pathname === '/profile/records', 'login-or-records');
  await response.finished();
  const cards = page.locator('main .profile-cards .card:visible');
  const empty = page.getByText(/нет (предстоящих )?записей|у вас пока нет записей/i);
  await visible(cards.or(empty).or(button(page,'Войти через Госуслуги')));
  ensure(!(await button(page,'Войти через Госуслуги').isVisible()),'login-required');
  const rows = await cards.evaluateAll(items => items.map(e => ({
    date:e.querySelector('.card-date')?.innerText || '',
    name:e.querySelector('.card-name')?.innerText || '',
    place:e.querySelector('.card-place')?.innerText || ''
  })));
  ensure(rows.length || await empty.first().isVisible(), 'records-unverified');
  return rows.map(readVisit);
}

export async function prepare(page) {
  const home=page.locator('a[href="/profile"]:visible').first();
  if (new URL(page.url()).origin === origin && await home.isVisible()) await home.click();
  else await page.goto(origin + '/profile', {waitUntil:'domcontentloaded'});
  const main = page.locator('main');
  await main.getByRole('link',{name:/^Приём в клинике/}).click();
  onSite(page);
  await exact(main,'Найти клинику').click();
  await exact(main,'г. Краснодар, ул. Московская, 96').click();
  await visible(page.getByRole('region',{name:'Информация о клинике'}));
  await button(page,'Выбрать').last().click();
  await visible(exact(main,'Специальности в клинике: ' + branch));
  await visible(exact(main,specialty));
}
function isResponse(r, action) {
  return r.request().method() === 'POST' && r.url().split('?')[0] === base + action;
}
function isOms(r) {
  const body = r.request().postDataJSON();
  return body?.clientnsp?.displayname === 'ОМС' && body.clientnsp.grtype === 0;
}
export async function search(page) {
  const main = page.locator('main');
  const pending = [];
  const listener = r => {
    if (!isResponse(r,'schedule')) return;
    pending.push((async () => {
      const q = new URL(r.url()).searchParams;
      ensure(r.ok() && isOms(r) && q.get('filialId') === '6001' &&
        q.get('specList') === '8099000000000473','schedule-mismatch');
      return openDays(await r.json());
    })().catch(() => null));
  };
  page.on('response', listener);
  try {
    await exact(main,specialty).click();
    await visible(exact(main,'ОМС'));
    await visible(exact(main,branch));
    const none = exact(main,'Нет доступных врачей по выбранному типу оплаты (ОМС)');
    const some = exact(main,'Врачи со свободными слотами времени по выбранному типу оплаты (ОМС)');
    await none.or(some).first().waitFor({state:'visible',timeout:120000});
    onSite(page);
    const results = await Promise.all(pending);
    ensure(results.length && !results.includes(null),'schedule-incomplete');
    const days = [...new Map(results.flat().map(x => [x.code+'-'+x.day,x])).values()];
    ensure(days.length || await none.isVisible(),'schedule-unverified');
    return days.sort((a,b) => a.day.localeCompare(b.day));
  } finally { page.off('response',listener); }
}
async function pickDate(page, day) {
  const doctor = exact(page.locator('main'),day.doctor);
  await visible(doctor);
  const card = doctor.locator('xpath=ancestor::*[.//span[contains(@class,"slider__item-date")]][1]');
  ensure(await card.count() === 1 && await exact(card,branch).count() === 1, 'doctor-unverified');
  const dates = card.locator('.slider__item-date');
  const labels = await dates.allTextContents();
  const matches = labels.map((x,i) => matchesLabel(x,day.day) ? i : -1).filter(i=>i>=0);
  ensure(matches.length === 1,'day-unverified');
  const reply = page.waitForResponse(r => {
    if (!isResponse(r,'intervals')) return false;
    const q = new URL(r.url()).searchParams;
    return q.get('dcode') === day.code && q.get('filialId') === '6001' &&
      ['st','en'].every(k => q.get(k) === day.day.replaceAll('-',''));
  }, {timeout:30000}).catch(()=>null);
  await dates.nth(matches[0]).click();
  const r = await reply;
  ensure(r?.ok() && isOms(r),'intervals-unverified');
  const times = freeTimes(await r.json(),day);
  return {card,times};
}
export async function candidate(page, days, visits, now = new Date()) {
  const choices = [];
  for (const day of days) {
    if (choices.length && day.day > choices[0].day) break;
    if (!Array.from({length:361},(_,i) => String(8+Math.floor(i/60)).padStart(2,'0') +
      ':' + String(i%60).padStart(2,'0')).some(t=>allowed(day.day,t,now,visits))) continue;
    const {card,times} = await pickDate(page,day);
    for (const time of times) if (allowed(day.day,time,now,visits)) choices.push({...day,time,card});
  }
  return choices.sort((a,b) => a.time.localeCompare(b.time))[0];
}
export async function review(page,slot) {
  onSite(page);
  const {card,time,day} = slot;
  const item = card.locator('.intervals__list-item:not(.disabled)').and(exact(card,time));
  if (!await item.isVisible()) {
    for (const name of ['Утро','День']) {
      const tab = button(card,name);
      if (await tab.isVisible() && await tab.isEnabled()) await tab.click();
      if (await item.isVisible()) break;
    }
  }
  await item.click();
  const formatted = day.split('-').reverse().join('.');
  await visible(exact(page,'Вы записываетесь на приём в ' + time + ', ' + formatted));
  await button(page,'Записаться').click();
  const main = page.locator('main');
  await visible(exact(main,'Регистрация на прием'));
  onSite(page);
  ensure(verifyReview((await main.innerText()).split('\n'),slot), 'review-mismatch');
}
export async function submit(page, slot, visits, beforeSend) {
  onSite(page);
  const main = page.locator('main');
  ensure(verifyReview((await main.innerText()).split('\n'),slot) &&
    allowed(slot.day,slot.time,new Date(),visits),'review-mismatch');
  const finalButton = button(main,'Записаться');
  ensure(await finalButton.count() === 1 && await finalButton.isEnabled(),'submit-unverified');
  await beforeSend();
  await finalButton.click();
  await visible(page.getByRole('heading',{name:'Вы успешно записаны на приём',exact:true}));
}
