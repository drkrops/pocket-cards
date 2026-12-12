const {chromium}=require(process.env.PLAYWRIGHT_PATH || 'playwright');
const assert=require('node:assert/strict');
const path=require('node:path');
(async()=>{
  const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE || undefined});
  const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  try{
    await page.goto(process.env.POCKET_SETUP_URL || 'http://localhost:8080/');
    assert.equal(await page.getByRole('heading',{level:1}).innerText(),'Какой у тебя телефон?');
    assert.equal(await page.getByRole('link',{name:'У меня iPhone →'}).count(),1);
    assert.equal(await page.getByRole('link',{name:'У меня Android →'}).count(),1);
    assert.equal(await page.getByText('Доверие сертификатам',{exact:false}).count(),0);
    await page.screenshot({path:path.resolve(__dirname,'../../../work/onboarding-choice.png'),fullPage:true});
    await page.getByRole('link',{name:'У меня iPhone →'}).click();
    assert.ok(page.url().endsWith('/setup/iphone'));
    assert.equal(await page.getByRole('link',{name:'Скачать профиль для iPhone'}).count(),1);
    assert.equal(await page.getByRole('link',{name:'Скачать сертификат Android'}).count(),0);
    const text=await page.locator('body').innerText();
    for(const needle of ['Профиль загружен','код-пароль','Не открывай раздел VPN','8 минут','Доверие сертификатам','Поделиться','На экран Домой','авиарежим'])assert.ok(text.includes(needle),needle);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await page.screenshot({path:path.resolve(__dirname,'../../../work/onboarding-iphone.png'),fullPage:true});
    const download=page.waitForEvent('download');await page.getByRole('link',{name:'Скачать профиль для iPhone'}).click();
    assert.equal((await download).suggestedFilename(),'PocketCards.mobileconfig');
    await page.getByRole('link',{name:'← Выбрать другой телефон'}).click();
    await page.getByRole('link',{name:'У меня Android →'}).click();
    assert.ok(page.url().endsWith('/setup/android'));
    assert.equal(await page.getByRole('link',{name:'Скачать сертификат Android'}).count(),1);
    assert.equal(await page.getByText('VPN и управление устройством',{exact:false}).count(),0);
    assert.deepEqual(errors,[]);
    console.log('PASS: phone chooser, isolated iPhone/Android instructions, profile download, small-screen layout, navigation');
  }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exit(1)});
