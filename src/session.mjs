import net from 'node:net';
import fs from 'node:fs/promises';
import {join} from 'node:path';
import {homedir} from 'node:os';
import {chromium} from 'playwright';

process.umask(0o077);
const state = join(homedir(),'.local','state','appointment-watch');
const socket = join(state,'session.sock');
const mode = process.argv[2];
const origin = 'https://lk.rzd-medicine.ru';
const valid = new Set(['check','daily','status']);

async function serve() {
  await fs.mkdir(state,{recursive:true,mode:0o700});
  const context = await chromium.launchPersistentContext(join(state,'browser'), {
    headless:false, executablePath:process.env.BROWSER_PATH || undefined,
    serviceWorkers:'block',chromiumSandbox:true,acceptDownloads:false,
    timezoneId:'Europe/Moscow',locale:'ru-RU',viewport:{width:1440,height:1000}
  });
  let busy = false;
  const page = context.pages()[0] || await context.newPage();
  page.setDefaultTimeout(20000);
  const deny = r => r.abort();
  await context.route('**/api/reservation/reserve**',deny);
  await fs.rm(socket,{force:true});
  const server = net.createServer({allowHalfOpen:true},conn=>{
    conn.on('error',()=>{});
    conn.setTimeout(800000,()=>conn.destroy());
    let msg='';
    conn.on('data',chunk=>{msg+=chunk;if(msg.length>30)conn.destroy()});
    conn.once('end',async()=>{
      if (!valid.has(msg) || busy) return conn.end('busy');
      busy=true;
      try {
        if (msg==='status') {
          const loc=new URL(page.url());
          return conn.end(loc.origin!==origin?'external':loc.pathname.startsWith('/profile')?'profile':'sign-in');
        }
        const {runJob}=await import('./main.mjs?run='+Date.now());
        const enabled = msg==='daily' && (await fs.readFile('/opt/appointment-watch/settings','utf8')).trim()==='BOOKING_ENABLED=yes';
        await runJob(msg,context,enabled);
        const value=(await fs.readFile(join(state,'last-status'),'utf8')).trim().split(' ').at(-1);
        conn.end(value);
        if (enabled && ['confirmed','existing','finished'].includes(value)) await context.close();
      } catch(err) {
        const code = /^[a-z-]{2,45}$/.test(err.message) ? err.message : 'check-browser-or-login';
        console.log(code);
        await fs.writeFile(join(state,'last-status'),new Date().toISOString()+' '+code+'\n').catch(()=>{});
        conn.end(code);
      } finally {busy=false;}
    });
  });
  context.once('close',()=>server.close());
  process.once('SIGUSR2',()=>context.close());
  server.listen(socket);
  await page.goto(origin,{waitUntil:'domcontentloaded',timeout:45000}).catch(()=>console.log('initial-load-failed'));
}
if(mode==='serve') {
  await serve();
} else if(valid.has(mode)) {
  const conn=net.createConnection(socket,()=>conn.end(mode));
  let result='';
  conn.on('data',data=>{result+=data});
  conn.on('error',()=>{console.log('session-unavailable');process.exitCode=1;});
  conn.on('end',()=>{
    console.log(result);
    if(!['profile','sign-in','external','existing','finished','confirmed','match-dry-run','no-match'].includes(result))process.exitCode=1;
  });
} else throw Error('invalid-mode');
