const assert = require('node:assert/strict');
const S = require('../app/scheduler.js');
const F = require('../app/vendor/fsrs.js');
(async()=>{
  await S.init(.9);
  let now=Date.parse('2026-12-12T08:00:00Z'), card={id:'word',progress:null};
  const choices=['again','hard','good','easy'].map(g=>S.schedule(card,g,now));
  assert.ok(choices.every(S.valid));
  assert.ok(choices.every((p,i)=>!i || p.due>choices[i-1].due));
  assert.equal(choices[0].due-now,60000); assert.equal(choices[2].due-now,600000);
  const direct=await F.DefaultScheduler({version:'FSRS-6',desiredRetention:.9,learningSteps:['1m','10m'],relearningSteps:['10m'],enableFuzz:false,allowModelOverride:false,maximumInterval:36500});
  const expected=direct.review({card:direct.newCard({cardId:'word',now:new Date(now)}),grade:F.Rating.Good,now:new Date(now)});
  assert.equal(choices[2].fsrs.stability,expected.card.stability);
  assert.equal(choices[2].fsrs.difficulty,expected.card.difficulty);
  for(let i=0;i<8;i++) {card.progress=S.schedule(card,'good',now); now=card.progress.due; assert.ok(S.valid(card.progress));}
  const before=JSON.stringify(card.progress), lastDue=card.progress.due;
  const good=S.schedule(card,'good',now), forgot=S.schedule(card,'again',now);
  assert.equal(JSON.stringify(card.progress),before);assert.equal(card.progress.due,lastDue);
  assert.ok(good.due>forgot.due);assert.ok(forgot.fsrs.stability<good.fsrs.stability);
  assert.equal(forgot.history.length,9);assert.ok(forgot.lapses>card.progress.lapses);
  await S.init(.97);const cautious=S.schedule(card,'good',now);assert.ok(cautious.due<good.due);
  assert.deepEqual(S.schedule(JSON.parse(JSON.stringify(card)),'good',now),cautious);
  assert.equal(S.valid({...cautious,fsrs:{...cautious.fsrs,stability:NaN}}),false);
  console.log('PASS: FSRS-6 parity, learning steps, history, difficulty/stability, lapse handling, retention, serialization, validation');
})().catch(e=>{console.error(e);process.exit(1)});
