import {chromium} from 'playwright';
import fs from 'node:fs/promises';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {local} from './rules.mjs';
import {origin,records,prepare,search,candidate,review,submit} from './site.mjs?records-v2';

process.umask(0o077);
const state = join(homedir(),'.local','state','appointment-watch');
const lock = join(state,'reservation.lock');
const done = join(state,'confirmed');
const exists = async f => fs.stat(f).then(()=>true,e=>{if(e.code==='ENOENT') return false; throw e;});
const status = async s => {
  await fs.writeFile(join(state,'last-status'),local()+' '+s+'\n',{mode:0o600});
  console.log(s);
};
export async function runJob(mode,shared,enabled=false) {
  const booking = mode === 'daily' && enabled;
  if (!['daily','login','check'].includes(mode)) throw Error('invalid-mode');
  await fs.mkdir(state,{recursive:true, mode:0o700});
  if (mode === 'daily' && await exists(done)) return status('finished');
  const target = Date.parse(local().slice(0,10)+'T14:00:00+03:00');
  const inWindow = () => Date.now() >= target && Date.now() < target+10*60000;
  if (mode === 'daily' && (Date.now() < target-3*60000 || Date.now() >= target+10*60000))
    throw Error('outside-run-window');
  const context = shared || await chromium.launchPersistentContext(join(state,'browser'), {
    headless: mode !== 'login' && process.env.HEADED !== 'yes',
    executablePath: process.env.BROWSER_PATH || undefined,
    serviceWorkers:'block', chromiumSandbox:true, acceptDownloads:false,
    timezoneId:'Europe/Moscow', locale:'ru-RU', viewport:{width:1440,height:1000}
  });
  let armed = false;
  const guard = async route=>{
      const r = route.request();
      const permitted = armed && booking && inWindow() && r.method() === 'POST' &&
        r.url().split('?')[0] === 'https://sdk-infoclinica.rzd-medicine.ru/api/reservation/reserve';
      armed = false;
      if (!permitted) return route.abort();
      await route.continue();
    };
  try {
    const page = context.pages()[0] || await context.newPage();
    page.setDefaultTimeout(20000);
    page.setDefaultNavigationTimeout(45000);
    await context.route('**/api/reservation/reserve**',guard);
    if (mode === 'login') {
      await page.goto(origin,{waitUntil:'domcontentloaded'});
      console.log('Войдите вручную. Закройте окно браузера после появления личного кабинета.');
      const finish = async () => { await context.close().catch(()=>{}); };
      process.once('SIGUSR2',finish);
      await context.waitForEvent('close',{timeout:0});
      return;
    }
    await status('checking-records');
    const visits = await records(page);
    if (visits.some(v=>v.target && v.start>Date.now())) {
      if (booking) await fs.writeFile(done,'existing\n');
      return status('existing');
    }
    if (await exists(lock)) throw Error('verify-pending');
    await status('checking-clinic');
    await prepare(page);
    if (mode === 'daily') {
      await delay(Math.max(0,target-Date.now()));
      if (!inWindow()) throw Error('outside-run-window');
    }
    await status('checking-schedule');
    const days = await search(page);
    const slot = await candidate(page,days,visits);
    if (!slot) return status('no-match');
    if (!booking) return status('match-dry-run');
    await review(page,slot);
    await submit(page,slot,visits,async()=>{
      if (!inWindow()) throw Error('outside-run-window');
      await fs.writeFile(lock,'verify\n',{flag:'wx',mode:0o600});
      armed = true;
    });
    await fs.writeFile(done,'confirmed\n',{flag:'wx',mode:0o600});
    return status('confirmed');
  } finally {
    armed=false;
    if (shared) await context.unroute('**/api/reservation/reserve**',guard);
    else await context.close().catch(()=>{});
  }
}
if (import.meta.main) try { await runJob(process.argv[2],null,process.env.BOOKING_ENABLED==='yes'); }
catch(e) {
  const safe = /^[a-z-]{2,45}$/.test(e.message) ? e.message : 'check-browser-or-login';
  await status(safe).catch(()=>console.error(safe));
  process.exitCode = 1;
}
