const assert = require('node:assert/strict');
const M = require('../app/merge.js');
function card(id,front,back,extra={}) {return {id,deckId:'old',front,back,identity:{version:1,question:front,content:front+'|'+back},progress:null,...extra};}
const progress={reps:8,last:100,due:999};
// Old v1.0 cards have no sourceKey. A model/deck ID rebuild must keep progress.
let r=M.merge([card('10:abc:0','hello','привет',{progress})],[card('99:new-guid:0','hello','привет',{deckId:'new'})]);
assert.equal(r.cards.length,1);assert.deepEqual(r.cards[0].progress,progress);assert.equal(r.cards[0].id,'10:abc:0');assert.equal(r.cards[0].deckId,'old');assert.equal(r.added,0);
// Edited translation, rebuilt GUID, sibling reverse card follows the note link.
r=M.merge([card('10:abc:0','hello','привет',{progress}),card('10:abc:1','привет','hello',{progress})],
 [card('100:rebuilt:1','здравствуй','hello'),card('100:rebuilt:0','hello','здравствуй')]);
assert.equal(r.cards.length,2);assert.equal(r.added,0);assert.equal(r.cards.find(c=>c.id.endsWith(':0')).back,'здравствуй');assert.ok(r.cards.every(c=>c.progress===progress));
// Missing words stay; only genuinely new words add cards, duplicates collapse.
r=M.merge([card('a','old','старое',{progress})],[card('b','new','новое'),card('c','new','новое')]);
assert.equal(r.cards.length,2);assert.equal(r.added,1);assert.deepEqual(r.cards[0].progress,progress);
// Ambiguous questions cannot steal another word's history.
r=M.merge([card('a','bank','берег',{progress}),card('b','bank','банк')],[card('c','bank','скамья')]);
assert.equal(r.cards.length,3);assert.equal(r.added,1);
// Old duplicate histories collapse, retaining the most recent response.
r=M.merge([card('a','hello','привет',{progress}),card('b','hello','привет',{progress:{...progress,last:200}})],[]);
assert.equal(r.cards.length,1);assert.equal(r.cards[0].progress.last,200);assert.equal(r.removedDuplicates,1);
// Stable GUID preserves progress even when both sides change.
r=M.merge([card('10:abc:0','before','до',{progress})],[card('20:abc:0','after','после')]);
assert.equal(r.cards.length,1);assert.deepEqual(r.cards[0].progress,progress);
console.log('PASS: additive merges, changed IDs/GUIDs, edits + reverse siblings, missing words, duplicate histories, ambiguous fronts');
