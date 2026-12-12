importScripts('vendor/fflate.js', 'vendor/fzstd.js', 'vendor/sql-wasm.js', 'core.js');
let pending;
function sendAndWait(message) { return new Promise(resolve => { pending = resolve; postMessage(message); }); }
self.onmessage = async ({data}) => {
  if (data.type === 'ack') { pending?.(); pending = null; return; }
  if (data.type !== 'import') return;
  let db;
  try {
    const C = PocketCore;
    postMessage({type: 'status', text: 'Читаю архив…'});
    const zip = await C.zipDirectory(data.file);
    const name = ['collection.anki21b', 'collection.anki21', 'collection.anki2'].find(n => zip.entries.has(n));
    if (!name) throw new Error('В файле нет базы Anki. Нужен файл .apkg.');
    const modern = name.endsWith('21b');
    if (zip.entries.has('meta')) {
      const version = C.proto(await zip.read('meta'))[1]?.[0];
      if (version && version > 3) throw new Error('Этот формат Anki новее поддерживаемого. Экспортируй с опцией «Поддержка старых версий».');
    }
    const SQL = await initSqlJs({locateFile: n => 'vendor/' + n});
    db = new SQL.Database(C.unzstd(await zip.read(name)));
    const {models, decks} = C.readModels(db);
    const entries = C.rows(db, 'SELECT c.id, c.ord, c.did, c.queue, n.guid, n.mid, n.flds, n.tags FROM cards c JOIN notes n ON n.id=c.nid ORDER BY c.id');
    if (!entries.length) throw new Error('В этой колоде нет карточек.');
    if (entries.length > 50000) throw new Error('Больше 50 000 карточек. Раздели колоду на части.');
    const cards = [], warnings = new Set();
    for (const row of entries) {
      const model = models[row.mid];
      if (!model) throw new Error('Не найден тип заметки: ' + row.mid);
      if (/image.?occlusion/i.test(model.name)) throw new Error('Image Occlusion пока не поддерживается.');
      if (model.tmpls.some(t => /<script\b/i.test(t.qfmt + t.afmt))) warnings.add('Скрипты шаблонов отключены; интерактивные шаблоны могут отображаться иначе.');
      if (/\{\{c\d+::[^}]*\{\{c\d+::/.test(row.flds)) throw new Error('Вложенные cloze пока не поддерживаются.');
      const card = {fields: row.flds.split('\x1f'), tags: row.tags, ord: row.ord};
      const deckName = decks[row.did]?.name || data.file.name.replace(/\.apkg$/i, '');
      const rendered = C.renderCard(card, model, deckName);
      const id = String(row.mid) + ':' + row.guid + ':' + row.ord;
      cards.push({id, sourceKey:JSON.stringify([row.guid, row.ord]), deckId: String(row.did), front: rendered.front, back: rendered.back, css: rendered.css, suspended: row.queue < 0, progress: null});
    }
    db.close(); db = null;
    const used = new Set(cards.map(c => c.deckId));
    const deckList = [...used].map(id => ({id, name: decks[id]?.name || data.file.name.replace(/\.apkg$/i, '')}));
    await sendAndWait({type: 'start', decks: deckList, warnings: [...warnings], count: cards.length});
    for (let i = 0; i < cards.length; i += 250) {
      await sendAndWait({type: 'cards', cards: cards.slice(i, i + 250)});
      postMessage({type: 'status', text: 'Сохраняю карточки: ' + Math.min(i + 250, cards.length) + ' / ' + cards.length});
    }
    const map = zip.entries.has('media') ? C.mediaMap(await zip.read('media'), modern) : {};
    const media = Object.entries(map); let size = 0, processed = 0;
    for (const [index, filename] of media) {
      if (!zip.entries.has(index)) { warnings.add('В архиве отсутствуют некоторые медиафайлы.'); continue; }
      const bytes = modern ? C.unzstd(await zip.read(index)) : await zip.read(index);
      size += bytes.length;
      if (size > 320 * 1024 * 1024) throw new Error('Медиафайлы больше 320 МБ. Раздели колоду на части.');
      await sendAndWait({type: 'media', name: filename, bytes});
      if (++processed % 20 === 0) postMessage({type: 'status', text: 'Сохраняю картинки и звук: ' + processed + ' / ' + media.length});
    }
    postMessage({type: 'done', warnings: [...warnings], count: cards.length});
  } catch (error) {
    db?.close();
    postMessage({type: 'error', text: error.message || 'Не удалось прочитать колоду.'});
  }
};
