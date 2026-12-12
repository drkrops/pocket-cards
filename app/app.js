'use strict';
const $ = id => document.getElementById(id);
const C = PocketCore;
let database, packages = [], cards = [], selected = null, current = null, revealed = false;
let reviewed = 0, undoRecord = null, busy = false, importWorker = null, importBatch = null;
let objectURLs = [], mediaCache = new Map(), mediaAliases = {}, frameGeneration = 0;
let dailyLimit = 20, toastTimer;
let sessionMode = 'mixed', sessionNew = new Set(), practiceQueue = [];
const request = req => new Promise((resolve, reject) => { req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });
function transaction(stores, mode, action) {
  return new Promise((resolve, reject) => {
    const tx = database.transaction(stores, mode);
    try { action(tx); } catch (e) { tx.abort(); reject(e); return; }
    tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error || new Error('Сохранение отменено.'));
  });
}
const all = store => request(database.transaction(store).objectStore(store).getAll());
const get = (store, key) => request(database.transaction(store).objectStore(store).get(key));
const indexed = (store, index, value) => request(database.transaction(store).objectStore(store).index(index).getAll(value));
async function openDB() {
  const req = indexedDB.open('pocket-cards', 1);
  req.onupgradeneeded = () => {
    const db = req.result;
    db.createObjectStore('packages', {keyPath: 'id'});
    for (const name of ['cards', 'media']) {
      const store = db.createObjectStore(name, {keyPath: 'key'});
      store.createIndex('batch', 'batch');
    }
    db.createObjectStore('meta', {keyPath: 'key'});
  };
  database = await request(req);
  database.onversionchange = () => { database.close(); toast('Приложение обновлено в другом окне. Открой его заново.'); };
  dailyLimit = Math.min(1000, Math.max(1, (await get('meta', 'dailyLimit'))?.value || 20));
  $('daily-limit').value = dailyLimit;
  for (const pkg of await all('packages')) if (pkg.status === 'obsolete' || (pkg.status === 'staging' && Date.now() - pkg.created > 86400000)) await deleteBatch(pkg.id);
}
function toast(text, duration = 5500) { clearTimeout(toastTimer); $('toast').textContent = text; $('toast').hidden = false; toastTimer = setTimeout(() => $('toast').hidden = true, duration); }
function friendlyError(e) {
  if (e?.name === 'QuotaExceededError') return 'На устройстве недостаточно места. Освободи место и повтори импорт.';
  return e?.message || 'Не удалось выполнить действие.';
}
function guarded(fn) { return async (...args) => { try { await fn(...args); } catch (e) { console.error(e); toast(friendlyError(e), 9000); } }; }
function deckCards(deck) { return cards.filter(c => c.batch === deck.batch && c.deckId === deck.id); }
function available(deck) {
  const members = deckCards(deck).filter(c => !c.suspended);
  const allNew = members.filter(c => !c.progress), learned = members.filter(c => c.progress);
  const newCards = allNew.slice(0, dailyLimit);
  const due = members.filter(c => c.progress && c.progress.due <= Date.now()).sort((a, b) => a.progress.due - b.progress.due);
  const learning = members.filter(c=>C.cardStage(c)==='learning');
  return {newCards, allNew, learned, learning, due, total: members.length, suspended: deckCards(deck).length - members.length};
}
async function refresh() {
  packages = (await all('packages')).filter(p => p.status === 'active');
  const sets = await Promise.all(packages.map(p => indexed('cards', 'batch', p.id)));
  cards = sets.flat();
  renderLibrary();
  try {
    const estimate = await navigator.storage?.estimate();
    $('storage-status').textContent = estimate?.usage ? (estimate.usage / 1048576).toFixed(1) + ' МБ на устройстве' : '';
  } catch (_) { /* Optional storage statistics. */ }
}
function renderLibrary() {
  const list = $('decks'); list.replaceChildren();
  const decks = packages.flatMap(p => p.decks.map(d => ({...d, batch: p.id})));
  $('empty').hidden = decks.length > 0;
  for (const deck of decks) {
    const stats = available(deck), article = document.createElement('article'); article.className = 'deck';
    article.innerHTML = '<div class="deck-icon" aria-hidden="true">Aa</div><div class="deck-info"><h3></h3><div class="deck-stats"></div></div><button class="primary">Учить →</button><button class="deck-delete" aria-label="Удалить колоду">×</button><div class="deck-modes"><button class="text-button deck-new"></button><button class="text-button deck-practice"></button></div>';
    article.querySelector('h3').textContent = deck.name;
    article.querySelector('.deck-stats').innerHTML = '<span><strong>' + stats.due.filter(c=>C.cardStage(c)==="review").length + '</strong> повторить</span><span><strong>' + stats.learning.length + '</strong> в обучении</span><span><strong>' + stats.allNew.length + '</strong> новых</span><span>' + stats.total + ' всего' + (stats.suspended ? ' · ' + stats.suspended + ' приостановлено' : '') + '</span>';
    article.querySelector('.primary').onclick = guarded(() => startStudy(deck));
    const newButton = article.querySelector('.deck-new'), practiceButton = article.querySelector('.deck-practice');
    newButton.textContent = 'Новые · ' + Math.min(dailyLimit, stats.allNew.length); newButton.disabled = !stats.allNew.length;
    newButton.onclick = guarded(() => startStudy(deck, 'new'));
    practiceButton.textContent = 'Свободное повторение · ' + stats.learned.length; practiceButton.disabled = !stats.learned.length;
    practiceButton.onclick = guarded(() => startStudy(deck, 'practice'));
    article.querySelector('.deck-delete').onclick = guarded(() => deleteDeck(deck));
    list.append(article);
  }
}
async function deleteBatch(batch) {
  await transaction(['packages', 'cards', 'media'], 'readwrite', tx => {
    tx.objectStore('packages').delete(batch);
    for (const name of ['cards', 'media']) {
      const req = tx.objectStore(name).index('batch').openKeyCursor(IDBKeyRange.only(batch));
      req.onsuccess = () => { const cursor = req.result; if (cursor) { tx.objectStore(name).delete(cursor.primaryKey); cursor.continue(); } };
    }
  });
}
async function deleteDeck(deck) {
  if (!confirm('Удалить «' + deck.name + '» и её прогресс с этого устройства?')) return;
  const pkg = packages.find(p => p.id === deck.batch), keep = pkg.decks.filter(d => d.id !== deck.id);
  if (!keep.length) await deleteBatch(pkg.id);
  else await transaction(['packages', 'cards'], 'readwrite', tx => {
    tx.objectStore('packages').put({...pkg, decks: keep});
    for (const card of deckCards(deck)) tx.objectStore('cards').delete(card.key);
  });
  await refresh(); toast('Колода удалена.');
}
function stopFrame() { ++frameGeneration; $('card-frame').srcdoc = ''; for (const url of objectURLs) URL.revokeObjectURL(url); objectURLs = []; }
function goHome() { stopFrame(); selected = null; current = null; $('library').hidden = false; $('study').hidden = true; renderLibrary(); window.scrollTo(0, 0); }
async function startStudy(deck, mode = 'mixed') {
  selected = deck; reviewed = 0; undoRecord = null; $('undo').disabled = true;
  sessionMode = mode; sessionNew = new Set(available(deck).newCards.map(c => c.key));
  practiceQueue = available(deck).learned.map(c => c.key);
  for (let i = practiceQueue.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [practiceQueue[i], practiceQueue[j]] = [practiceQueue[j], practiceQueue[i]]; }
  $('study-note').textContent = mode === 'practice' ? 'Свободное повторение: расписание не меняется.' : 'Не спеши. Дай себе вспомнить.';
  $('study-note').className = mode === 'practice' ? 'practice-note' : '';
  $('library').hidden = true; $('study').hidden = false; $('study-deck').textContent = deck.name;
  mediaCache = new Map((await indexed('media', 'batch', deck.batch)).map(m => [m.name, m.blob]));
  mediaAliases = packages.find(p => p.id === deck.batch)?.mediaAliases || {};
  await nextCard(); window.scrollTo(0, 0);
}
async function nextCard() {
  const stats = available(selected), queue = C.studyQueue(deckCards(selected),sessionNew,sessionMode);
  current = sessionMode === 'practice' ? cards.find(c => c.key === practiceQueue[0]) : queue.current; revealed = false;
  $('session-count').textContent = reviewed + ' повторений';
  $('queue-count').textContent = sessionMode === 'practice' ? practiceQueue.length+' осталось' : queue.remaining+' осталось'+(queue.learning.length ? ' · '+queue.learning.length+' в обучении' : '');
  if (sessionMode !== 'practice') {
    $('study-note').textContent = queue.ahead ? 'Других карточек сейчас нет — повторяем учебную карточку раньше срока.' : 'Не спеши. Дай себе вспомнить.';
    $('study-note').className = queue.ahead ? 'practice-note' : '';
  }
  $('session-done').hidden = !!current;
  for (const element of ['study-actions']) $(element).hidden = !current;
  document.querySelector('.card-shell').hidden = !current;
  document.querySelector('.study-title').hidden = !current;
  if (!current) {
    stopFrame();
    const future = deckCards(selected).filter(c => !c.suspended && c.progress?.due > Date.now()).sort((a, b) => a.progress.due - b.progress.due)[0];
    $('done-title').textContent = sessionMode === 'practice' ? 'Повторение закончено.' : queue.learning.length ? 'Обучение ещё идёт.' : 'Порция пройдена.';
    $('done-message').textContent = sessionMode === 'practice' ? 'Можно повторить ещё раз или перейти к новым словам. Расписание сохранено.' : queue.learning.length ? 'В обучении осталось '+queue.learning.length+' карточек. Ближайшее повторение: '+new Date(queue.learning[0].progress.due).toLocaleString('ru-RU',{hour:'2-digit',minute:'2-digit'})+'. Они остаются в очереди; можно пока взять новые слова.' : stats.allNew.length ? 'Осталось ' + stats.allNew.length + ' новых карточек. Продолжим?' : future ? 'Новые карточки закончились. Можно повторять знакомые сейчас. Следующее повторение по расписанию: ' + new Date(future.progress.due).toLocaleString('ru-RU', {day:'numeric', month:'short', hour:'2-digit', minute:'2-digit'}) + '.' : 'В этой колоде пока нет доступных карточек.';
    $('more-new').hidden = !stats.allNew.length; $('more-new').textContent = 'Ещё ' + Math.min(dailyLimit, stats.allNew.length) + ' новых';
    $('practice-again').hidden = !stats.learned.length;
    return;
  }
  $('reveal').hidden = false; $('grades').hidden = true; $('card-label').textContent = sessionMode === 'practice' ? 'ПОВТОРЕНИЕ · ВОПРОС' : C.cardStage(current)==='learning' ? 'ОБУЧЕНИЕ · ВОПРОС' : 'ВОПРОС';
  await displayCard(current.front);
}
function mediaURL(name) {
  let clean = String(name).replace(/^\.\//, '');
  try { clean = decodeURIComponent(clean); } catch (_) { /* Keep original filename. */ }
  let blob;
  for (const prefix of current?.mediaPrefixes?.length ? current.mediaPrefixes : ['']) {
    for (const filename of [clean, name]) { const key = prefix + filename; blob = mediaCache.get(mediaAliases[key] || key); if (blob) break; }
    if (blob) break;
  }
  if (!blob) return '';
  const url = URL.createObjectURL(blob); objectURLs.push(url); return url;
}
function cleanCSS(css) {
  return String(css).replace(/@import\s+[^;]*(;|$)/gi, '').replace(/url\(\s*(['"]?)(.*?)\1\s*\)/gi, (_, quote, url) => 'url("' + mediaURL(url.trim()) + '")').replace(/<\/style/gi, '<\\/style');
}
async function displayCard(html) {
  stopFrame(); const generation = frameGeneration;
  const source = String(html).replace(/\[sound:([^\]]+)\]/gi, (_, name) => '<audio controls preload="metadata" src="' + C.escape(name) + '"></audio>');
  const doc = new DOMParser().parseFromString(source, 'text/html');
  const allowed = new Set('div span p br hr b strong i em u s strike del sub sup small blockquote pre code ol ul li table thead tbody tfoot tr td th caption h1 h2 h3 h4 h5 h6 img audio video source details summary ruby rt rp input label a style'.split(' '));
  const removed = new Set('script iframe object embed form link meta base noscript svg math'.split(' '));
  let extraCSS = '';
  for (const node of [...doc.querySelectorAll('*')]) {
    const tag = node.tagName.toLowerCase();
    if (['html','head','body'].includes(tag)) continue;
    if (tag === 'style') { extraCSS += '\n' + node.textContent; node.remove(); continue; }
    if (removed.has(tag)) { node.remove(); continue; }
    if (!allowed.has(tag)) { node.replaceWith(...node.childNodes); continue; }
    for (const attr of [...node.attributes]) {
      const key = attr.name.toLowerCase();
      if (key === 'src' && ['img','audio','video','source'].includes(tag)) {
        const url = mediaURL(attr.value);
        if (url) node.setAttribute(key, url); else { node.removeAttribute(key); if (tag === 'img') node.setAttribute('alt', node.getAttribute('alt') || 'Изображение отсутствует в колоде'); }
      } else if (key === 'style') node.setAttribute('style', cleanCSS(attr.value));
      else if (!['class','id','title','alt','width','height','colspan','rowspan','dir','lang','controls','preload','placeholder','type'].includes(key)) node.removeAttribute(key);
    }
    if (tag === 'input') { node.setAttribute('type','text'); node.setAttribute('autocomplete','off'); }
    if (tag === 'audio' || tag === 'video') { node.setAttribute('controls', ''); node.removeAttribute('autoplay'); }
  }
  const css = cleanCSS((current.css || '') + extraCSS);
  const base = 'html{color-scheme:light}body{margin:0;padding:24px 24px 35px;background:#fffef9!important;color:#243a31;font:23px/1.6 -apple-system,BlinkMacSystemFont,sans-serif;overflow-wrap:anywhere}.card{text-align:center}img,video{max-width:100%;height:auto}audio{display:block;width:100%;max-width:340px;margin:18px auto}hr{border:0;border-top:1px solid #dfe3d8;margin:26px 0}.cloze{color:#739137;font-weight:700}input{font:inherit;width:100%;box-sizing:border-box;padding:12px;border:1px solid #dfe3d8;border-radius:10px}table{max-width:100%}pre{white-space:pre-wrap}';
  $('card-frame').onload = () => {
    if (generation !== frameGeneration) return;
    const content = $('card-frame').contentDocument;
    if (!content?.body) return;
    const resize = () => { if (generation === frameGeneration) $('card-frame').style.height = Math.min(2400, Math.max(250, content.documentElement.scrollHeight)) + 'px'; };
    resize(); for (const img of content.images) img.addEventListener('load', resize, {once:true});
  };
  $('card-frame').style.height = '280px';
  $('card-frame').srcdoc = '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src blob:; media-src blob:; style-src \'unsafe-inline\'; font-src blob:; form-action \'none\'; base-uri \'none\'"><style>' + base + '\n' + css + '</style></head><body class="card">' + doc.body.innerHTML + '</body></html>';
}
async function reveal() {
  if (!current || revealed || busy) return;
  revealed = true; $('card-label').textContent = sessionMode === 'practice' ? 'ПОВТОРЕНИЕ · ОТВЕТ' : 'ОТВЕТ'; $('reveal').hidden = true; $('grades').hidden = false;
  $('grades').replaceChildren();
  for (const [grade, label] of [['again','Забыл'],['hard','Трудно'],['good','Помню'],['easy','Легко']]) {
    const button = document.createElement('button'); button.className = 'grade ' + grade;
    button.innerHTML = label + '<span>' + (sessionMode === 'practice' ? 'самопроверка' : C.interval(C.schedule(current, grade))) + '</span>';
    button.onclick = guarded(() => gradeCard(grade)); $('grades').append(button);
  }
  await displayCard(current.back);
}
async function gradeCard(grade) {
  if (!current || !revealed || busy) return;
  busy = true;
  try {
    if (sessionMode === 'practice') {
      undoRecord = {practice:true, key:practiceQueue.shift()}; $('undo').disabled = false; reviewed++; await nextCard(); return;
    }
    const before = current, now = Date.now(), after = {...before, progress: {...C.schedule(before, grade, now), first: before.progress?.first || now}};
    await transaction(['cards'], 'readwrite', tx => tx.objectStore('cards').put(after));
    cards[cards.findIndex(c => c.key === before.key)] = after;
    undoRecord = before; $('undo').disabled = false; reviewed++;
    await nextCard();
  } finally { busy = false; }
}
async function undo() {
  if (!undoRecord || busy) return;
  busy = true;
  try {
    if (undoRecord.practice) {
      practiceQueue.unshift(undoRecord.key); undoRecord = null; $('undo').disabled = true; reviewed = Math.max(0, reviewed - 1); await nextCard(); return;
    }
    await transaction(['cards'], 'readwrite', tx => tx.objectStore('cards').put(undoRecord));
    cards[cards.findIndex(c => c.key === undoRecord.key)] = undoRecord;
    undoRecord = null; $('undo').disabled = true; reviewed = Math.max(0, reviewed - 1); await nextCard();
  } finally { busy = false; }
}
function mime(name) {
  const ext = name.split('.').pop().toLowerCase();
  return ({mp3:'audio/mpeg',ogg:'audio/ogg',wav:'audio/wav',m4a:'audio/mp4',aac:'audio/aac',mp4:'video/mp4',webm:'video/webm',jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',gif:'image/gif',webp:'image/webp',svg:'image/svg+xml',avif:'image/avif',woff:'font/woff',woff2:'font/woff2',ttf:'font/ttf'})[ext] || 'application/octet-stream';
}
function normalizedContent(html) {
  const doc = new DOMParser().parseFromString(String(html), 'text/html');
  doc.querySelectorAll('script,style,iframe,object,embed,link,meta').forEach(n => n.remove());
  const blocks = new Set('div p br hr li tr h1 h2 h3 h4 h5 blockquote'.split(' '));
  function walk(node) {
    if (node.nodeType === 3) return node.nodeValue;
    if (node.nodeType !== 1) return '';
    const tag = node.tagName.toLowerCase();
    if (['img','audio','video','source'].includes(tag)) return ' ⟦' + tag + ':' + (node.getAttribute('src') || '') + '⟧ ';
    const text = [...node.childNodes].map(walk).join('');
    return blocks.has(tag) ? ' ' + text + ' ' : text;
  }
  return walk(doc.body).normalize('NFC').replace(/[\u200b-\u200d\ufeff]/g, '').replace(/\s+/g,' ').trim();
}
async function digest(value) {
  const bytes = typeof value === 'string' ? new TextEncoder().encode(value) : value;
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(x=>x.toString(16).padStart(2,'0')).join('');
}
async function identify(card) {
  if (card.identity?.version === 1) return card;
  const front = normalizedContent(card.front), back = normalizedContent(card.back);
  const meaningful = front.replace(/\[[^\]]*\]|[^\p{L}\p{N}]/gu,'').length >= 2;
  return {...card, identity:{version:1, content:await digest(JSON.stringify([front,back])), question:meaningful ? await digest(front) : ''}};
}
function chooseImportTarget() {
  if (!packages.length) return Promise.resolve(null);
  const select = $('import-target'); select.replaceChildren();
  select.add(new Option('Новая отдельная колода','new'));
  for (const pkg of packages) select.add(new Option('Обновить: ' + pkg.decks.map(d=>d.name).join(' · '),pkg.id));
  const nonDemo = packages.filter(p=>p.signature !== 'demo');
  if (nonDemo.length === 1) select.value = nonDemo[0].id;
  else if (nonDemo.length > 1) {
    const placeholder = new Option('Выбери колоду для обновления…','choose',true,true); placeholder.disabled = true; select.add(placeholder,0);
  }
  $('confirm-import').disabled = select.value === 'choose';
  select.onchange = () => $('confirm-import').disabled = select.value === 'choose';
  $('import-choice').showModal();
  return new Promise(resolve => {
    function finish(value) { $('import-choice').close(); resolve(value); }
    $('confirm-import').onclick = () => finish(packages.find(p=>p.id === select.value) || null);
    $('cancel-choice').onclick = () => finish(undefined);
    $('import-choice').oncancel = event => { event.preventDefault(); finish(undefined); };
  });
}
function referencedMedia(card) {
  const refs = new Set(), html = (card.front || '') + '\n' + (card.back || '');
  for (const match of html.matchAll(/\[sound:([^\]]+)\]/gi)) refs.add(match[1]);
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll('img[src],audio[src],video[src],source[src]').forEach(n=>refs.add(n.getAttribute('src')));
  const css = (card.css || '') + [...doc.querySelectorAll('[style]')].map(n=>n.getAttribute('style')).join('\n') + [...doc.querySelectorAll('style')].map(n=>n.textContent).join('\n');
  for (const match of css.matchAll(/url\(\s*(['"]?)(.*?)\1\s*\)/gi)) refs.add(match[2]);
  return [...refs].map(name=>{try{return decodeURIComponent(name.replace(/^\.\//,''))}catch(_){return name}});
}
function pruneMedia(mergedCards, media, aliases) {
  const available = new Set(media.map(m=>m.name)), needed = new Set(), neededAliases = {};
  const result = mergedCards.map(card => {
    const prefixes = new Set();
    for (const name of referencedMedia(card)) {
      for (const prefix of card.mediaPrefixes?.length ? card.mediaPrefixes : ['']) {
        const key = prefix + name, real = aliases[key] || key;
        if (available.has(real)) { needed.add(real); prefixes.add(prefix); if (aliases[key]) neededAliases[key] = real; break; }
      }
    }
    return {...card, mediaPrefixes:[...prefixes]};
  });
  return {cards:result, needed, aliases:neededAliases};
}
async function importFile(file) {
  if (!file || importWorker) return;
  if (!/\.apkg$/i.test(file.name)) throw new Error('Выбери файл с расширением .apkg.');
  await refresh();
  const target = await chooseImportTarget();
  if (target === undefined) return;
  $('import-status').textContent = 'Читаю файл…'; $('import-dialog').showModal();
  $('cancel-import').disabled = false;
  importBatch = crypto.randomUUID();
  const batch = importBatch, worker = new Worker('import-worker.js'); importWorker = worker;
  const previous = target ? [target] : [], incoming = [], oldCards = target ? cards.filter(c=>c.batch === target.id) : [];
  let cancelled = false, committed = false, stagedDecks = [], deckMap = new Map(), aliases = {...target?.mediaAliases};
  let oldMedia = [];
  const knownMedia = new Map();
  const finish = async error => {
    if (cancelled) return; cancelled = true;
    worker.terminate(); importWorker = null; importBatch = null;
    $('import-dialog').close();
    if (error) { if (!committed) await deleteBatch(batch); toast(friendlyError(error), 12000); }
    await refresh();
  };
  worker.onerror = event => { event.preventDefault(); finish(new Error('Ошибка чтения колоды: ' + event.message)); };
  worker.onmessage = async ({data}) => {
    if (cancelled) return;
    try {
      if (data.type === 'status') { $('import-status').textContent = data.text; return; }
      if (data.type === 'start') {
        oldMedia = target ? await indexed('media','batch',target.id) : [];
        for (const m of oldMedia) {
          const hash = m.hash || await digest(await m.blob.arrayBuffer());
          if (cancelled) return;
          knownMedia.set((m.originalName || m.name) + '|' + hash,m.name);
        }
        stagedDecks = target ? target.decks.map(d=>({...d})) : [];
        for (const d of data.decks) {
          const found = stagedDecks.find(old=>old.id === d.id) || stagedDecks.find(old=>old.name.normalize('NFC').trim() === d.name.normalize('NFC').trim()) || (data.decks.length === 1 && target?.decks.length === 1 ? stagedDecks[0] : null);
          const id = found?.id || (target ? batch + ':' + d.id : d.id);
          if (!found) stagedDecks.push({...d,id});
          deckMap.set(d.id,id);
        }
        await transaction(['packages','media'], 'readwrite', tx => {
          tx.objectStore('packages').put({id:batch, status:'staging', decks:stagedDecks, filename:file.name, created:Date.now()});
          for (const m of oldMedia) tx.objectStore('media').put({...m,batch,key:batch+'|'+m.name});
        });
      } else if (data.type === 'cards') {
        incoming.push(...data.cards.map(c=>({...c,deckId:deckMap.get(c.deckId),mediaPrefixes:[batch+'/']})));
      } else if (data.type === 'media') {
        const hash = await digest(data.bytes), same = knownMedia.get(data.name+'|'+hash), name = batch+'/'+data.name;
        if (cancelled) return;
        if (same) aliases[name] = same;
        else {
          await transaction(['media'], 'readwrite', tx => tx.objectStore('media').put({key:batch+'|'+name,batch,name,originalName:data.name,hash,blob:new Blob([data.bytes],{type:mime(data.name)})}));
          knownMedia.set(data.name+'|'+hash,name);
        }
      } else if (data.type === 'done') {
        $('cancel-import').disabled = true;
        const existing = [], additions = [];
        for (const [source,dest] of [[oldCards,existing],[incoming,additions]]) {
          for (let i=0;i<source.length;i++) {
            if (i % 100 === 0) $('import-status').textContent = 'Сопоставляю слова и сохраняю прогресс: '+i+' / '+source.length;
            dest.push(await identify(source[i]));
          }
        }
        const merged = PocketMerge.merge(existing,additions);
        // Recreated/renamed subdecks follow the old deck when their matching
        // cards identify it unambiguously. New words then land beside the old.
        if (target) {
          const oldIds = new Set(target.decks.map(d=>d.id)), sourceDecks = new Map(), votes = new Map();
          for (const card of merged.cards) for (const alias of PocketMerge.aliases(card)) sourceDecks.set(alias,card.deckId);
          for (const card of additions) {
            const oldId = sourceDecks.get(PocketMerge.source(card));
            if (!oldIds.has(oldId)) continue;
            if (!votes.has(card.deckId)) votes.set(card.deckId,new Map());
            const counts = votes.get(card.deckId); counts.set(oldId,(counts.get(oldId)||0)+1);
          }
          const remap = new Map();
          for (const [id,counts] of votes) {
            const sorted = [...counts].sort((a,b)=>b[1]-a[1]);
            if (!sorted[1] || sorted[0][1] > sorted[1][1]) remap.set(id,sorted[0][0]);
          }
          merged.cards = merged.cards.map(c=>oldIds.has(c.deckId) ? c : {...c,deckId:remap.get(c.deckId)||c.deckId});
        }
        const media = await indexed('media','batch',batch), pruned = pruneMedia(merged.cards,media,aliases);
        const usedDecks = new Set(pruned.cards.map(c=>c.deckId));
        stagedDecks = stagedDecks.filter(d=>usedDecks.has(d.id));
        const pkg = {id:batch, status:'active', decks:stagedDecks, signature:stagedDecks.map(d=>d.id).sort().join('|'), filename:file.name, created:Date.now(), mediaAliases:pruned.aliases};
        for (let i=0;i<pruned.cards.length;i+=250) await transaction(['cards'],'readwrite',tx=>{
          for (const c of pruned.cards.slice(i,i+250)) tx.objectStore('cards').put({...c,batch,key:batch+'|'+c.id});
        });
        await transaction(['media'],'readwrite',tx=>{ for (const m of media) if (!pruned.needed.has(m.name)) tx.objectStore('media').delete(m.key); });
        await transaction(['packages'], 'readwrite', tx => {
          tx.objectStore('packages').put(pkg);
          for (const old of previous) tx.objectStore('packages').put({...old, status:'obsolete'});
        });
        committed = true;
        // Cleanup failures must not roll back an already committed import.
        for (const old of previous) { try { await deleteBatch(old.id); } catch (error) { console.error('Cleanup deferred:', error); } }
        await finish();
        toast((target ? 'Обновлено: '+merged.added+' новых, '+merged.matched+' совпало. Прогресс сохранён. ' : 'Готово: '+pruned.cards.length+' карточек. ') + data.warnings.join(' '), data.warnings.length ? 14000 : 6500);
        navigator.storage?.persist?.().catch(() => {}); return;
      } else if (data.type === 'error') { await finish(new Error(data.text)); return; }
      if (!cancelled) worker.postMessage({type:'ack'});
    } catch (error) { await finish(error); }
  };
  $('cancel-import').onclick = () => finish(new Error('Импорт отменён. Исходные колоды сохранены.'));
  worker.postMessage({type:'import', file});
}
async function download(blob, filename) {
  const file = new File([blob], filename, {type:blob.type});
  if (navigator.canShare?.({files:[file]}) && /iPhone|iPad|iPod/.test(navigator.userAgent)) {
    try { await navigator.share({files:[file], title:'Копия прогресса Pocket Cards'}); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const url = URL.createObjectURL(blob), a = document.createElement('a'); a.href = url; a.download = filename; a.click(); setTimeout(() => URL.revokeObjectURL(url), 60000);
}
async function backup() {
  const saved = [];
  for (const card of cards.filter(c=>c.progress)) {
    const c = await identify(card);
    saved.push({id:c.id,deckId:c.deckId,progress:c.progress,identity:c.identity,sourceAliases:PocketMerge.aliases(c)});
  }
  const data = {format:'pocket-cards-progress', version:2, created:new Date().toISOString(), cards:saved};
  await download(new Blob([JSON.stringify(data)], {type:'application/json'}), 'pocket-cards-progress-' + new Date().toISOString().slice(0,10) + '.json');
}
function validProgress(p) {
  return p && ['reps','lapses','days','ease','due','last','first'].every(k => typeof p[k] === 'number' && Number.isFinite(p[k]) && p[k] >= 0) && p.ease >= 1.3 && p.ease <= 100 && p.reps <= 1e8 && p.days <= 1e8 && p.due <= 8640000000000000 && PocketScheduler.valid(p);
}
async function restore(file) {
  if (!file) return;
  if (file.size > 30 * 1024 * 1024) throw new Error('Файл прогресса больше 30 МБ.');
  const data = JSON.parse(await file.text());
  if (data.format !== 'pocket-cards-progress' || ![1,2].includes(data.version) || !Array.isArray(data.cards) || data.cards.some(c => typeof c.id !== 'string' || typeof c.deckId !== 'string' || !validProgress(c.progress) || (c.sourceAliases && (!Array.isArray(c.sourceAliases) || c.sourceAliases.some(s=>typeof s!=='string'))))) throw new Error('Это не поддерживаемая копия прогресса Pocket Cards.');
  const map = new Map(data.cards.map(c => [c.deckId + '|' + c.id, c.progress]));
  const bySource = new Map(), byContent = new Map();
  function add(map,key,progress) { if (!key) return; if (map.has(key)) map.set(key,null); else map.set(key,progress); }
  for (const c of data.cards) {
    for (const alias of PocketMerge.aliases(c)) add(bySource,alias,c.progress);
    add(byContent,c.identity?.content,c.progress);
  }
  const updates = [];
  for (const c of cards) {
    let progress = map.get(c.deckId+'|'+c.id);
    if (!progress) for (const alias of PocketMerge.aliases(c)) { progress=bySource.get(alias);if(progress)break; }
    if (!progress && data.version === 2) progress=byContent.get((await identify(c)).identity.content);
    if (progress) updates.push({...c,progress});
  }
  if (!updates.length) throw new Error('Совпадающих карточек нет. Сначала загрузи исходные .apkg.');
  if (!confirm('Восстановить прогресс ' + updates.length + ' карточек? Текущие ответы этих карточек будут заменены.')) return;
  await transaction(['cards'], 'readwrite', tx => { for (const c of updates) tx.objectStore('cards').put(c); });
  await refresh(); toast('Восстановлено: ' + updates.length + ' карточек.');
}
async function demo() {
  const batch = crypto.randomUUID(), pairs = [['a little goes a long way','малого бывает достаточно'],['to figure out','разобраться; понять'],['at your own pace','в своём темпе'],['to make the most of','использовать по максимуму'],['one step at a time','шаг за шагом'],['keep going','продолжай']];
  const pkg = {id:batch, signature:'demo', status:'active', decks:[{id:'demo',name:'Английский · маленькие шаги'}],created:Date.now()};
  await transaction(['packages','cards'], 'readwrite', tx => {
    tx.objectStore('packages').put(pkg);
    pairs.forEach(([front,back],i) => tx.objectStore('cards').put({key:batch+'|demo'+i,id:'demo'+i,batch,deckId:'demo',front,back:front+'<hr>'+back,css:'.card{font-size:26px;text-align:center}',progress:null,suspended:false}));
  });
  await refresh();
}
async function checkOffline() {
  const status = $('offline-status');
  if (!isSecureContext || !('serviceWorker' in navigator)) { status.textContent = 'Для офлайн-режима нужен доверенный HTTPS'; status.className = 'pill problem'; return; }
  try {
    await navigator.serviceWorker.register('/sw.js');
    const registration = await Promise.race([navigator.serviceWorker.ready, new Promise((_,reject) => setTimeout(() => reject(new Error('Офлайн-копия не установлена. Проверь HTTPS и подключение к Mac.')), 20000))]);
    if (!navigator.serviceWorker.controller) await new Promise(resolve => {
      navigator.serviceWorker.addEventListener('controllerchange', resolve, {once:true}); setTimeout(resolve, 5000);
    });
    const worker = navigator.serviceWorker.controller || registration.active;
    const channel = new MessageChannel();
    const result = await new Promise((resolve,reject) => {
      const timer = setTimeout(() => reject(new Error('Проверка кэша не завершена.')), 8000);
      channel.port1.onmessage = e => { clearTimeout(timer); resolve(e.data); };
      worker.postMessage('CHECK_OFFLINE', [channel.port2]);
    });
    if (!result.ready) throw new Error('Не все файлы сохранены.');
    status.textContent = 'Готово к работе без интернета'; status.className = 'pill ready';
  } catch (error) { status.textContent = 'Офлайн-копия не готова. Открой при включённом Mac'; status.className = 'pill problem'; console.error(error); }
}
async function init() {
  document.querySelector('.version').textContent = 'POCKET CARDS · 1.2.0 · FSRS-6';
  $('practice-again').textContent = 'Свободное повторение';
  await openDB();
  const retention = (await get('meta','retention'))?.value || .9;
  await PocketScheduler.init(retention); $('retention').value = Math.round(retention * 100);
  await refresh(); checkOffline();
  $('home').onclick = e => { e.preventDefault(); goHome(); };
  $('back').onclick = goHome; $('done-home').onclick = goHome;
  $('more-new').onclick = guarded(() => startStudy(selected, 'new'));
  $('practice-again').onclick = guarded(() => startStudy(selected, 'practice'));
  $('reveal').onclick = guarded(reveal); $('undo').onclick = guarded(undo);
  $('settings-button').onclick = () => $('settings').showModal(); $('close-settings').onclick = () => $('settings').close();
  $('settings').addEventListener('click', e => { if (e.target === $('settings')) { const r = $('settings').getBoundingClientRect(); if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) $('settings').close(); } });
  $('import-dialog').addEventListener('cancel', e => { e.preventDefault(); $('cancel-import').click(); });
  $('daily-limit').onchange = guarded(async () => {
    dailyLimit = Math.min(1000, Math.max(1, parseInt($('daily-limit').value,10) || 20)); $('daily-limit').value = dailyLimit;
    await transaction(['meta'], 'readwrite', tx => tx.objectStore('meta').put({key:'dailyLimit',value:dailyLimit}));
    renderLibrary();
  });
  $('retention').onchange = guarded(async () => {
    const value = Math.min(97, Math.max(80, parseInt($('retention').value,10) || 90)) / 100;
    await PocketScheduler.init(value); $('retention').value = Math.round(value * 100);
    await transaction(['meta'],'readwrite',tx=>tx.objectStore('meta').put({key:'retention',value}));
    toast('Настройка применится к следующим ответам.');
  });
  for (const name of ['import-file','empty-import']) $(name).onchange = guarded(async e => { const file = e.target.files[0]; e.target.value = ''; await importFile(file); });
  $('restore-file').onchange = guarded(async e => { const file=e.target.files[0]; e.target.value=''; await restore(file); });
  $('demo').onclick = guarded(demo); $('backup').onclick = guarded(backup);
  $('persist').onclick = guarded(async () => { const result = await navigator.storage?.persist?.(); $('persist-result').textContent = result ? 'Браузер разрешил устойчивое хранение. Сохраняй резервные копии прогресса.' : 'Решение о хранении принимает iOS. Добавь приложение на главный экран и сохраняй резервные копии прогресса.'; });
  document.addEventListener('keydown', guarded(async e => {
    if (!selected || document.querySelector('dialog[open]') || /INPUT|TEXTAREA/.test(e.target.tagName)) return;
    if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); if (!revealed) await reveal(); }
    if (revealed && ['1','2','3','4'].includes(e.key)) await gradeCard(['again','hard','good','easy'][Number(e.key)-1]);
  }));
  document.addEventListener('visibilitychange', guarded(async () => { if (!document.hidden && !importWorker) { await refresh(); if (selected && !current) await nextCard(); } }));
  setInterval(() => { if (selected && !current && !busy) nextCard().catch(console.error); }, 30000);
}
init().catch(error => { $('empty').hidden = true; $('offline-status').className = 'pill problem'; $('offline-status').textContent = 'Не удалось открыть хранилище'; toast('Хранилище недоступно: ' + friendlyError(error) + ' Открой приложение вне приватного режима Safari.', 20000); console.error(error); });
