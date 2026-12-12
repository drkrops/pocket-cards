/* Run with PLAYWRIGHT_PATH and optionally CHROMIUM_EXECUTABLE for a preinstalled runtime. */
const {chromium} = require(process.env.PLAYWRIGHT_PATH || 'playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const base = process.env.POCKET_URL || 'https://localhost:8443';
const output = process.env.POCKET_TEST_OUTPUT || path.resolve(__dirname, '../../../work');
async function main() {
  const browser = await chromium.launch({headless:true, executablePath:process.env.CHROMIUM_EXECUTABLE || undefined, args:['--ignore-certificate-errors']});
  const context = await browser.newContext({ignoreHTTPSErrors:true, viewport:{width:390,height:844}, isMobile:true, hasTouch:true, userAgent:process.env.POCKET_USER_AGENT || undefined});
  const page = await context.newPage(), errors=[], remote=[];
  page.on('pageerror', e => errors.push(e.message));
  page.on('request', r => { if (!r.url().startsWith(base) && /^https?:/.test(r.url())) remote.push(r.url()); });
  page.on('console', m => { if (m.type()==='error') console.log('Browser:',m.text()); });
  const snapshot = () => page.evaluate(async () => ({packages:await all('packages'), cards:await all('cards'), media:(await all('media')).map(m=>({name:m.name, type:m.blob.type,size:m.blob.size}))}));
  async function importDeck(name) {
    await page.locator('#import-file').setInputFiles(path.join(__dirname,'fixtures',name+'.apkg'));
    await page.waitForFunction(()=>document.querySelector('#import-choice').open || document.querySelector('#import-dialog').open);
    if (await page.locator('#import-choice').isVisible()) await page.locator('#confirm-import').click();
    await page.waitForFunction(()=>!document.querySelector('#import-dialog').open && document.querySelectorAll('.deck').length===2, {timeout:30000});
  }
  try {
    await page.goto(base);
    await page.waitForFunction(()=>document.querySelector('#offline-status').classList.contains('ready'),{timeout:20000});
    await page.screenshot({path:path.join(output,'pocket-empty.png'), fullPage:true});
    await importDeck('legacy');
    let data=await snapshot(); assert.equal(data.packages.filter(p=>p.status==='active').length,1); assert.equal(data.cards.length,6); assert.equal(data.media.length,2);
    assert.equal(data.cards.filter(c=>c.suspended).length,1);
    await page.screenshot({path:path.join(output,'pocket-library.png'),fullPage:true});
    await page.locator('.deck').first().locator('.primary').click();
    await page.frameLocator('#card-frame').locator('body').getByText('hello',{exact:true}).waitFor();
    await page.locator('#reveal').click();
    await page.frameLocator('#card-frame').locator('img').waitFor();
    assert.equal(await page.frameLocator('#card-frame').locator('audio').count(),1);
    assert.ok(await page.frameLocator('#card-frame').locator('img').evaluate(i=>i.complete && i.naturalWidth===192));
    await page.screenshot({path:path.join(output,'pocket-answer.png'),fullPage:true});
    await page.locator('.grade.good').click();
    data=await snapshot(); assert.equal(data.cards.filter(c=>c.progress).length,1);
    await page.locator('#undo').click(); data=await snapshot(); assert.equal(data.cards.filter(c=>c.progress).length,0);
    await page.locator('#reveal').click(); await page.locator('.grade.good').click();
    await page.locator('#reveal').click(); await page.locator('.grade.good').click();
    await page.frameLocator('#card-frame').getByText('Safe text',{exact:false}).waitFor();
    assert.equal(await page.evaluate(()=>window.pwned),undefined);
    assert.equal(await page.frameLocator('#card-frame').locator('script,iframe').count(),0);
    assert.equal(await page.frameLocator('#card-frame').locator('[onerror]').count(),0);
    assert.equal(remote.length,0);
    await page.locator('#back').click();
    // Modern import replaces the same deck set, keeping progress.
    await importDeck('modern');
    data=await snapshot(); assert.equal(data.packages.length,1); assert.equal(data.cards.length,6); assert.equal(data.cards.filter(c=>c.progress).length,2); assert.equal(data.media.length,2);
    // Cloze cards are separate generated cards.
    await page.locator('.deck').nth(1).locator('.primary').click();
    await page.frameLocator('#card-frame').getByText(/\[verb\]/).waitFor();
    await page.locator('#reveal').click(); await page.frameLocator('#card-frame').getByText(/I love English/).waitFor();
    await page.locator('.grade.easy').click();
    await page.frameLocator('#card-frame').getByText(/I love \[…\]/).waitFor();
    await page.locator('#back').click();
    await page.locator('#settings-button').click();
    const downloadPromise = page.waitForEvent('download'); await page.locator('#backup').click();
    const download=await downloadPromise; const backupPath=path.join(output,'test-progress.json'); await download.saveAs(backupPath);
    const backup=JSON.parse(await fs.readFile(backupPath)); assert.equal(backup.cards.length,3);
    await page.evaluate(async()=>{ await transaction(['cards'],'readwrite',tx=>{for(const c of cards)tx.objectStore('cards').put({...c,progress:null})});await refresh(); });
    page.once('dialog',d=>d.accept()); await page.locator('#restore-file').setInputFiles(backupPath);
    await page.waitForFunction(()=>cards.filter(c=>c.progress).length===3);
    await page.locator('#close-settings').click();
    // Failed imports leave committed decks intact.
    await page.locator('#import-file').setInputFiles({name:'broken.apkg',mimeType:'application/octet-stream',buffer:Buffer.from('not a zip')});
    await page.locator('#import-choice').waitFor({state:'visible'}); await page.locator('#confirm-import').click();
    await page.waitForFunction(()=>!document.querySelector('#import-dialog').open);
    data=await snapshot();assert.equal(data.cards.length,6);assert.equal(data.packages.length,1);
    // Everything, including worker + wasm, must be available offline.
    await context.setOffline(true); await page.reload();
    await page.waitForFunction(()=>document.querySelectorAll('.deck').length===2);
    await page.waitForFunction(()=>document.querySelector('#offline-status').classList.contains('ready'));
    await importDeck('modern');
    data=await snapshot();assert.equal(data.cards.filter(c=>c.progress).length,3);assert.equal(data.media.length,2);
    await page.locator('.deck').first().locator('.primary').click();
    await page.frameLocator('#card-frame').getByText('Safe text',{exact:false}).waitFor();
    await page.locator('#reveal').click(); await page.locator('.grade.easy').click();
    await page.waitForFunction(()=>cards.filter(c=>c.progress).length===4);
    await page.reload();
    // Wait for IndexedDB startup separately from navigation completion.
    await page.waitForFunction(()=>document.querySelectorAll('.deck').length===2);
    data=await snapshot();assert.equal(data.cards.filter(c=>c.progress).length,4);
    assert.equal(remote.length,0); assert.deepEqual(errors,[]);
    console.log('PASS: mobile layout, import legacy + modern, image/audio, cloze, answer + undo, backup/restore, malicious HTML, failed import, offline reload + offline reimport + persisted progress');
  } finally { await context.close(); await browser.close(); }
}
main().catch(e=>{console.error(e);process.exit(1)});
