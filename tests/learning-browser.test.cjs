const {chromium}=require(process.env.PLAYWRIGHT_PATH || 'playwright');
const assert=require('node:assert/strict');
const path=require('node:path');
async function main(){
  const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE || undefined,args:['--ignore-certificate-errors']});
  const ctx=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  const page=await ctx.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
  try{
    await page.goto(process.env.POCKET_URL || 'https://localhost:8443');
    await page.waitForFunction(()=>document.querySelector('#offline-status').classList.contains('ready'));
    await page.evaluate(async()=>{
      await transaction(['packages','cards'],'readwrite',tx=>{
        tx.objectStore('packages').put({id:'learning',status:'active',signature:'learning',decks:[{id:'words',name:'Учебные повторения'}]});
        for(const letter of ['a','b'])tx.objectStore('cards').put({key:'learning|'+letter,id:letter,batch:'learning',deckId:'words',front:'word '+letter,back:'перевод '+letter,css:'',progress:null,suspended:false});
      });await refresh();
    });
    await page.locator('.deck-new').click();
    await page.frameLocator('#card-frame').getByText('word a',{exact:true}).waitFor();
    await page.locator('#reveal').click();
    assert.ok((await page.locator('.grade.good').innerText()).includes('10 мин'));
    await page.locator('.grade.good').click();await page.waitForFunction(()=>current?.id==='b');
    assert.equal(await page.locator('#queue-count').innerText(),'2 осталось · 1 в обучении');
    await page.locator('#reveal').click();await page.locator('.grade.good').click();
    await page.waitForFunction(()=>current?.id==='a' && reviewed===2);
    assert.equal(await page.locator('#session-done').isVisible(),false);
    assert.equal(await page.locator('#queue-count').innerText(),'2 осталось · 2 в обучении');
    assert.equal(await page.locator('#card-label').innerText(),'ОБУЧЕНИЕ · ВОПРОС');
    assert.ok((await page.locator('#study-note').innerText()).includes('раньше срока'));
    await ctx.setOffline(true);await page.reload();await page.waitForFunction(()=>cards.length===2);
    assert.ok((await page.locator('.deck-stats').innerText()).includes('2 в обучении'));
    await page.locator('.deck').locator('.primary').click();
    await page.waitForFunction(()=>current?.id==='a');
    await page.locator('#reveal').click();await page.locator('.grade.good').click();
    await page.waitForFunction(()=>cards.filter(c=>PocketCore.cardStage(c)==='review').length===1 && current?.id==='b');
    assert.equal(await page.locator('#queue-count').innerText(),'1 осталось · 1 в обучении');
    await page.locator('#reveal').click();await page.locator('.grade.good').click();
    await page.waitForFunction(()=>cards.every(c=>PocketCore.cardStage(c)==='review'));
    await page.locator('#session-done').waitFor({state:'visible'});
    assert.equal(await page.locator('#done-title').innerText(),'Порция пройдена.');
    assert.ok(await page.evaluate(()=>cards.every(c=>c.progress.due>=Date.now()+86400000-10000)));
    await page.locator('#undo').click();await page.waitForFunction(()=>current?.id==='b');
    assert.equal(await page.locator('#session-done').isVisible(),false);
    assert.equal(await page.locator('#queue-count').innerText(),'1 осталось · 1 в обучении');
    await page.locator('#reveal').click();await page.locator('.grade.again').click();
    await page.waitForFunction(()=>current?.id==='b' && cards.find(c=>c.id==='b').progress.fsrs.learningStep===0);
    assert.equal(await page.locator('#session-done').isVisible(),false);
    await page.screenshot({path:process.env.POCKET_LEARNING_SCREENSHOT || path.resolve(__dirname,'../../../work/pocket-learning.png'),fullPage:true});
    await page.evaluate(async()=>{
      const c=cards.find(c=>c.id==='b'),due=Date.now()+3600000;
      const changed={...c,progress:{...c.progress,due,fsrs:{...c.progress.fsrs,dueAt:new Date(due).toISOString()}}};
      await transaction(['cards'],'readwrite',tx=>tx.objectStore('cards').put(changed));await refresh();await nextCard();
    });
    await page.locator('#session-done').waitFor({state:'visible'});
    assert.equal(await page.locator('#done-title').innerText(),'Обучение ещё идёт.');
    assert.ok((await page.locator('#done-message').innerText()).includes('В обучении осталось 1 карточек'));
    assert.deepEqual(errors,[]);
    console.log('PASS: Good 10m stays learning, no premature completion, learn-ahead, offline reopen, graduation >=1 day, undo + Again, honest waiting screen');
  }finally{await ctx.close();await browser.close()}
}
main().catch(e=>{console.error(e);process.exit(1)});
