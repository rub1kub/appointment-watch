import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import fs from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {branch,specialty} from '../src/rules.mjs';
import {search,candidate,review,submit,records,prepare,origin} from '../src/site.mjs';
const date = new Date(Date.UTC(new Date().getUTCFullYear()+1,1,1));
while (date.getUTCDay() !== 1) date.setUTCDate(date.getUTCDate()+1);
const day = date.toISOString().slice(0,10);
const key = day.replaceAll('-','');
const num = +day.slice(-2);
const formatted = day.split('-').reverse().join('.');
const sdk='https://sdk-infoclinica.rzd-medicine.ru';
const base=sdk+'/api/reservation/';
const doctor='Тестовый Врач';
const address='г. Краснодар, ул. Московская, 96';

test('Offline browser simulation from profile to confirmation and duplicate lock',{timeout:30000},async t=>{
  const browser=await chromium.launch({executablePath:process.env.TEST_CHROMIUM,headless:true});
  t.after(()=>browser.close());
  const dir=await fs.mkdtemp(join(tmpdir(),'mock-appointment-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const context=await browser.newContext({serviceWorkers:'block'});
  let sent=0, listAttempts=0;
  const page=await context.newPage();
  page.setDefaultTimeout(4000);
  const html='<main></main><script>const main=document.querySelector("main");'+
    'function show(html){main.innerHTML=html} '+
    'function post(path){return fetch("'+base+'"+path,{method:"POST",body:JSON.stringify({clientnsp:{displayname:"ОМС",grtype:0}})})}'+
    'async function rec(){await fetch("'+sdk+'/records/list"); show("'+
      '<div class=profile-cards><div class=card><div class=card-name>Другая специальность</div>'+
      '<div class=card-date>01.01.2020, СР, 11:00</div><div class=card-place>Тест</div></div></div>")}' +
    'if(location.pathname.endsWith("/records"))rec();else show("<a href=# onclick=clinic()>Приём в клинике</a>");'+
    'function clinic(){show("<div onclick=choose()>Найти клинику</div>")}'+
    'function choose(){show("<div onclick=info()>'+address+'</div>")}'+
    'function info(){show("<section aria-label=\'Информация о клинике\'><button onclick=selectSpec()>Выбрать</button></section>")}'+
    'function selectSpec(){show("<div>Специальности в клинике: '+branch+'</div><div onclick=loadDays()>'+specialty+'</div>")}'+
    'async function loadDays(){show("<div>ОМС</div>");await post("schedule?filialId=6001&specList=8099000000000473");'+
      'main.innerHTML+="<div>Врачи со свободными слотами времени по выбранному типу оплаты (ОМС)</div>'+
      '<section><div>'+doctor+'</div><div>'+branch+'</div><span class=slider__item-date onclick=loadTimes()>'+num+' фев.</span></section>"}'+
    'async function loadTimes(){await post("intervals?filialId=6001&dcode=42&st='+key+'&en='+key+'");'+
      'document.querySelector("section").innerHTML+="<div class=intervals__list-item onclick=selectTime()>14:00</div>"}'+
    'function selectTime(){main.innerHTML+="<div>Вы записываетесь на приём в 14:00, '+formatted+'</div><button onclick=summary()>Записаться</button>"}'+
    'function summary(){show("<div>Регистрация на прием</div><div>Клиника</div><div>'+branch+', '+address+'</div>'+
    '<div>Специальность</div><div>'+specialty+'</div><div>Врач</div><div>'+doctor+'</div><div>Тип записи</div><div>ОМС</div>'+
    '<div>Дата и время приема</div><div>'+num+' февраля, 14:00</div><button onclick=finish()>Записаться</button>")}'+
    'async function finish(){await post("reserve");show("<h2>Вы успешно записаны на приём</h2>")}</script>';
  await context.route('**/*',async route=>{
    const url=new URL(route.request().url());
    if (url.origin===origin) return route.fulfill({contentType:'text/html; charset=utf-8',body:html});
    if (url.origin!==sdk) return route.abort();
    if (url.pathname==='/records/list' && ++listAttempts===1)
      return route.fulfill({status:503,headers:{'access-control-allow-origin':'*'},json:{success:false}});
    let data=[];
    if(url.pathname.endsWith('/schedule')) data=[{filial:6001,depname:specialty,dname:doctor,dcode:42,freeCount:0,
      intervals:[{workDate:key,isAvailable:true,isFree:true}]}];
    if(url.pathname.endsWith('/intervals')) data=[{workdates:[{[key]:[{filial:6001,dcode:42,
      intervals:[{time:'14:00-14:20',isFree:true}]}]}]}];
    if(url.pathname.endsWith('/reserve')) sent++;
    return route.fulfill({headers:{'access-control-allow-origin':'*'},json:{success:true,data}});
  });
  const visits=await records(page);
  assert.equal(listAttempts,2);
  assert.equal(sent,0);
  await prepare(page);
  const slot=await candidate(page,await search(page),visits);
  assert.equal(slot.time,'14:00');
  assert.equal(sent,0);
  await review(page,slot);
  const lock=()=>fs.writeFile(join(dir,'lock'),'verify',{flag:'wx'});
  await assert.rejects(submit(page,{...slot,time:'14:01'},visits,lock),/review-mismatch/);
  assert.equal(sent,0);
  await submit(page,slot,visits,lock);
  assert.equal(sent,1);
  await assert.rejects(lock(),{code:'EEXIST'});
});
