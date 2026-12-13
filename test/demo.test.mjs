import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright';
import {build} from '../demo/build.mjs';

const file = new URL('../docs/index.html',import.meta.url);

test('Published demo matches the production rules and UI source',async()=>{
  const artifact = (await readFile(file,'utf8')).replaceAll('\r\n','\n');
  assert.equal(artifact === await build(),true,'Rebuild the demo with npm run demo');
});

test('Offline demo shows conflicts, exclusions and a payment change without any HTTP requests',async t=>{
  const browser = await chromium.launch({executablePath:process.env.TEST_CHROMIUM,headless:true});
  t.after(()=>browser.close());
  const page = await browser.newPage({viewport:{width:375,height:812}});
  const requests = [];
  const errors = [];
  page.on('pageerror',err=>errors.push(err.message));
  await page.route(/^https?:/,route=>{requests.push(route.request().url());return route.abort();});
  await page.goto(file.href);
  const pick = () => page.locator('#pick').innerText({timeout:3000});
  assert.equal(await pick(),'10:20');
  await page.locator('label').first().click();
  assert.equal(await pick(),'09:20');
  await page.locator('label').last().click();
  assert.equal(await pick(),'—');
  assert.match(await page.locator('#when').innerText(),/оплаты/);
  await page.locator('#reset').click();
  for (const index of [1,2]) {
    await page.locator('#days button').nth(index).click();
    assert.equal(await pick(),'—');
  }
  await page.locator('#lang').click();
  assert.equal(await page.locator('#when').innerText(),'Holiday');
  await page.locator('#reset').click();
  assert.equal(await pick(),'10:20');
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  assert.deepEqual(errors,[]);
  assert.deepEqual(requests,[]);
});
