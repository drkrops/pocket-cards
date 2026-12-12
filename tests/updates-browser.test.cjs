const {chromium}=require(process.env.PLAYWRIGHT_PATH || 'playwright');
const assert=require('node:assert/strict');
const path=require('node:path');
const base=process.env.POCKET_URL || 'https://localhost:8443';
async function main(){
  const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE || undefined,args:['--ignore-certificate-errors']});
  const errors=[];
  async function fresh(){const ctx=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width:390,height:844},isMobile:true,hasTouch:true});const page=await ctx.newPage();page.on('pageerror',e=>errors.push(e.message));await page.goto(base);await page.waitForFunction(()=>document.querySelector('#offline-status').classList.contains('ready'));return {ctx,page};}
  async function load(page,name){
    await page.locator('#import-file').setInputFiles(path.join(__dirname,'fixtures',name+'.apkg'));
    await page.waitForFunction(()=>document.querySelector('#import-choice').open || document.querySelector('#import-dialog').open);
    if(await page.locator('#import-choice').isVisible())await page.locator('#confirm-import').click();
    await page.waitForFunction(()=>!document.querySelector('#import-choice').open && !document.querySelector('#import-dialog').open && importWorker===null);
  }
  async function snapshot(page){return page.evaluate(async()=>({packages:await all('packages'),cards:await all('cards'),media:(await all('media')).map(m=>({name:m.name,size:m.blob.size}))}));}
  try{
    const {ctx,page}=await fresh();
    await load(page,'legacy');
    // Recreate the exact shape of v1.0 records (no identities/namespaces/FSRS).
    const oldProgress=await page.evaluate(async()=>{
      const pkg=packages[0], media=await indexed('media','batch',pkg.id);
      const p={reps:7,lapses:1,days:4,ease:2.5,due:Date.now()+86400000*4,last:Date.now()-86400000,first:Date.now()-86400000*20};
      await transaction(['cards','media','packages'],'readwrite',tx=>{
        for(const m of media){tx.objectStore('media').delete(m.key);tx.objectStore('media').put({key:pkg.id+'|'+m.originalName,batch:pkg.id,name:m.originalName,blob:m.blob});}
        tx.objectStore('packages').put({...pkg,mediaAliases:{}});
        for(const card of cards){const c={...card};delete c.identity;delete c.sourceKey;delete c.sourceAliases;delete c.mediaPrefixes;if(c.id==='10:guid-hello:0'||c.id==='10:guid-hello:1')c.progress=p;tx.objectStore('cards').put(c);}
        tx.objectStore('cards').put({key:pkg.id+'|retained',id:'retained',batch:pkg.id,deckId:'20',front:'retained local word',back:'<img src="picture.png">',css:'',progress:null,suspended:false});
      });await refresh();return p;
    });
    await load(page,'weekly');
    let data=await snapshot(page);
    assert.equal(data.packages.length,1);assert.equal(data.packages[0].decks.length,2);
    assert.equal(data.cards.length,8);assert.equal(data.media.length,3);
    assert.equal(data.cards.filter(c=>c.front.includes('good morning')).length,1);
    assert.equal(data.cards.filter(c=>c.front.includes('<b>hello</b>')).length,1);
    for(const id of ['10:guid-hello:0','10:guid-hello:1'])assert.deepEqual(data.cards.find(c=>c.id===id).progress,oldProgress);
    assert.ok(data.cards.find(c=>c.id==='10:guid-hello:0').back.includes('здравствуй'));
    assert.ok(data.cards.find(c=>c.id==='retained'));assert.ok(data.cards.find(c=>c.id==='12:guid-xss:0'));
    assert.equal(data.cards.find(c=>c.front.includes('good morning')).deckId,'20');
    await load(page,'weekly');data=await snapshot(page);assert.equal(data.cards.length,8);assert.equal(data.media.length,3);assert.equal(data.packages[0].decks.length,2);
    await page.locator('.deck').first().locator('.primary').click();
    await page.waitForFunction(()=>document.querySelector('#card-frame').contentDocument?.body?.textContent.trim().length>0);
    await page.evaluate(async()=>{current=cards.find(c=>c.id==='retained');await displayCard(current.back)});
    await page.frameLocator('#card-frame').locator('img').waitFor();
    await page.waitForFunction(()=>document.querySelector('#card-frame').contentDocument?.querySelector('img')?.naturalWidth===192);
    await page.evaluate(async()=>{current=cards.find(c=>c.id==='10:guid-hello:0');await displayCard(current.back)});
    await page.waitForFunction(()=>document.querySelector('#card-frame').contentDocument?.querySelector('img')?.naturalWidth===512);
    // A migrated card keeps its existing due date until an actual answer.
    await page.evaluate(async()=>{await reveal();await gradeCard('good')});
    data=await snapshot(page);assert.equal(data.cards.find(c=>c.id==='10:guid-hello:0').progress.algorithm,'FSRS-6');
    await ctx.close();

    const second=await fresh(), p=second.page;
    await p.evaluate(async()=>{
      const batch='58-words';
      await transaction(['packages','cards'],'readwrite',tx=>{
        tx.objectStore('packages').put({id:batch,status:'active',signature:'58',decks:[{id:'words',name:'58 слов'}]});
        for(let i=0;i<58;i++)tx.objectStore('cards').put({key:batch+'|'+i,id:'word-'+i,batch,deckId:'words',front:'word '+i,back:'перевод '+i,css:'',suspended:false,progress:null});
      });await refresh();
    });
    await p.locator('.deck-new').click();
    for(let i=0;i<58;i++){
      if(i===20||i===40){await p.locator('#more-new').waitFor({state:'visible'});assert.equal(await p.locator('#more-new').innerText(),'Ещё '+(i===20?20:18)+' новых');await p.locator('#more-new').click();}
      await p.locator('#reveal').click();await p.locator('.grade.easy').click();
      await p.waitForFunction(n=>cards.filter(c=>c.progress).length===n,i+1);
    }
    await p.locator('#session-done').waitFor({state:'visible'});assert.equal(await p.locator('#more-new').isVisible(),false);
    data=await snapshot(p);assert.equal(data.cards.filter(c=>c.progress).length,58);
    const progressBefore=data.cards.map(c=>c.progress);
    await p.locator('#practice-again').click();await p.locator('#reveal').click();
    assert.ok((await p.locator('#grades').innerText()).includes('самопроверка'));
    await p.locator('.grade.again').click();await p.waitForFunction(()=>reviewed===1);
    assert.deepEqual((await snapshot(p)).cards.map(c=>c.progress),progressBefore);
    await p.locator('#undo').click();await p.waitForFunction(()=>reviewed===0);assert.equal(await p.evaluate(()=>practiceQueue.length),58);
    await p.locator('#back').click();await p.locator('.deck-practice').click();
    await p.locator('#reveal').click();await p.locator('.grade.good').click();await p.waitForFunction(()=>reviewed===1);
    assert.deepEqual((await snapshot(p)).cards.map(c=>c.progress),progressBefore);
    await second.ctx.setOffline(true);await p.reload();await p.waitForFunction(()=>cards.length===58);
    await p.locator('.deck-practice').click();await p.locator('#reveal').click();await p.locator('.grade.good').click();await p.waitForFunction(()=>reviewed===1);
    assert.deepEqual((await snapshot(p)).cards.map(c=>c.progress),progressBefore);
    await p.screenshot({path:process.env.POCKET_UPDATE_SCREENSHOT || path.resolve(__dirname,'../../../work/pocket-practice.png'),fullPage:true});
    await second.ctx.close();assert.deepEqual(errors,[]);
    console.log('PASS: v1.0 migration, weekly rebuilt IDs + renamed subdecks, edited translation/reverse, additive updates, duplicate-free reimport, media collisions, 58 words in 20+20+18, unlimited practice + undo, offline practice, FSRS history preserved');
  }finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exit(1)});
