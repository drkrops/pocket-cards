const assert=require('node:assert/strict');
const C=require('../app/core.js');
const S=require('../app/scheduler.js');
(async()=>{
  await S.init(.9);
  const now=Date.parse('2026-12-12T08:00:00Z');
  let a={id:'a',key:'a',progress:null},b={id:'b',key:'b',progress:null};
  const keys=new Set(['a','b']);
  a.progress=C.schedule(a,'good',now);
  assert.equal(C.cardStage(a),'learning');
  let q=C.studyQueue([a,b],keys,'mixed',now+10);
  assert.equal(q.current.key,'b');assert.equal(q.ahead,false);assert.equal(q.learning.length,1);assert.equal(q.remaining,2);
  b.progress=C.schedule(b,'good',now+1000);
  q=C.studyQueue([a,b],keys,'mixed',now+2000);
  assert.equal(q.current.key,'a');assert.equal(q.ahead,true);assert.equal(q.remaining,2);assert.equal(q.learning.length,2);
  a.progress=C.schedule(a,'good',now+2000);
  assert.equal(C.cardStage(a),'review');assert.ok(a.progress.due>=now+86400000);
  q=C.studyQueue([a,b],keys,'mixed',now+3000);assert.equal(q.current.key,'b');assert.equal(q.remaining,1);
  b.progress=C.schedule(b,'good',now+3000);
  q=C.studyQueue([a,b],keys,'mixed',now+4000);assert.equal(q.current,undefined);assert.equal(q.remaining,0);
  const learning={id:'l',key:'l',progress:{...a.progress,days:0,due:now+3600000,fsrs:{...a.progress.fsrs,state:1,scheduledDays:0}}};
  q=C.studyQueue([learning],new Set(),'mixed',now);assert.equal(q.current,undefined);assert.equal(q.remaining,1);assert.equal(q.learning.length,1);
  q=C.studyQueue([learning],new Set(),'mixed',now+3600000);assert.equal(q.current.key,'l');assert.equal(q.ahead,false);
  // Learning due now takes priority over new words and long-term reviews.
  const fresh={id:'n',key:'n',progress:null},review={...a,key:'r',progress:{...a.progress,due:now-1}};
  learning.progress.due=now-1;
  q=C.studyQueue([fresh,review,learning],new Set(['n']),'mixed',now);assert.equal(q.current.key,'l');
  // Opening "new" still finishes previously introduced learning cards.
  q=C.studyQueue([learning],new Set(),'new',now);assert.equal(q.current.key,'l');
  const legacy={id:'old',key:'old',progress:{days:0,due:now+600000}};
  assert.equal(C.cardStage(legacy),'learning');assert.equal(C.studyQueue([legacy],new Set(),'mixed',now).current.key,'old');
  assert.equal(C.studyQueue([{...legacy,suspended:true}],new Set(),'mixed',now).remaining,0);
  // A forgotten review card returns to learning, including a future step.
  a.progress=C.schedule(a,'again',a.progress.due);assert.equal(C.cardStage(a),'learning');
  assert.equal(C.studyQueue([a],new Set(),'mixed',a.progress.last).current.key,'a');
  console.log('PASS: 10-minute learning stays queued, new-first then learn-ahead, graduation >=1 day, waiting state, due priority, new-mode resume, legacy/relearning, suspended exclusion');
})().catch(e=>{console.error(e);process.exit(1)});
