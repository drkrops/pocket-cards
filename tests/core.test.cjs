const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
global.fflate = require('../app/vendor/fflate.js');
global.fzstd = require('../app/vendor/fzstd.js');
const initSQL = require('../app/vendor/sql-wasm.js');
const C = require('../app/core.js');
const S = require('../app/scheduler.js');
async function main() {
  await S.init(.9);
  assert.equal(C.template('{{#A}}a{{#B}}{{B}}{{/B}}{{/A}}{{^C}}c{{/C}}', {A:'1',B:'b'},0,false),'abc');
  assert.equal(C.template('{{#A}}hidden{{/A}}{{FrontSide}}', {},0,true,'front'),'front');
  assert.match(C.cloze('I {{c1::love::verb}} {{c2::Anki}}',0,false),/\[verb\]/);
  assert.match(C.cloze('I {{c1::love::verb}} {{c2::Anki}}',0,true),/>love<\/span> Anki/);
  assert.equal(C.template('{{text:Front}}', {Front:'<b>&</b>'},0,false),'&amp;');
  const now=1000000, card={id:'test',progress:null};
  assert.equal(C.schedule(card,'again',now).due,now+60000);
  assert.equal(C.schedule(card,'good',now).due,now+600000);
  assert.ok(C.schedule(card,'hard',now).due < C.schedule(card,'good',now).due);
  assert.ok(C.schedule(card,'easy',now).due > now+86400000);
  const legacy={id:'legacy',progress:{reps:2,lapses:0,days:4,ease:2.5,due:now,last:now-86400000*4,first:now-86400000*8}};
  const migrated=C.schedule(legacy,'good',now); assert.equal(migrated.algorithm,'FSRS-6'); assert.equal(migrated.reps,3); assert.ok(migrated.fsrs.stability>0); assert.equal(legacy.progress.due,now);
  assert.throws(()=>C.schedule(card,'unknown'),/оценка/);
  assert.throws(()=>C.proto(Uint8Array.from([10,99,1])),/Обрыв/);
  const SQL=await initSQL();
  for (const name of ['legacy','modern']) {
    const blob=new Blob([fs.readFileSync(path.join(__dirname,'fixtures',name+'.apkg'))]);
    const zip=await C.zipDirectory(blob), modern=name==='modern';
    const data=C.unzstd(await zip.read(modern?'collection.anki21b':'collection.anki2'));
    const db=new SQL.Database(data), {models,decks}=C.readModels(db);
    assert.equal(models[10].flds[0].name,'Front'); assert.equal(models[11].type,1);
    assert.equal(decks[21].name,'English · Test::Cloze');
    const result=C.renderCard({fields:['hello','привет'],ord:0,tags:''},models[10],decks[20].name);
    assert.match(result.front,/hello/);assert.match(result.back,/hello.*<hr>привет/);
    assert.deepEqual(C.mediaMap(await zip.read('media'),modern), {'0':'picture.png','1':'hello.wav'});
    assert.ok(C.unzstd(await zip.read('0')).length>100);
    db.close();
  }
  const bad=new Blob([Uint8Array.from([1,2,3])]);
  await assert.rejects(C.zipDirectory(bad),/ZIP/);
  const zipped=fflate.zipSync({'hello':new TextEncoder().encode('world')});
  zipped[35]^=1; // corrupt payload, but preserve ZIP directory
  const broken=await C.zipDirectory(new Blob([zipped]));
  await assert.rejects(broken.read('hello'));
  console.log('PASS: templates, cloze, scheduler, legacy/modern ZIP + SQLite + media, corruption handling');
}
main().catch(e=>{console.error(e);process.exit(1)});
