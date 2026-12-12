/* Pocket Cards — format and scheduling helpers, independent of the UI. */
(function (root) {
  'use strict';
  const utf8 = new TextDecoder();
  const MAX_ENTRY = 110 * 1024 * 1024;
  const MAX_TOTAL = 360 * 1024 * 1024;
  function fail(message) { throw new Error(message); }
  function proto(bytes) {
    const out = {}; let p = 0;
    function number() {
      let n = 0, m = 1;
      for (let i = 0; i < 10; i++) {
        if (p >= bytes.length) fail('Повреждённые метаданные Anki.');
        const b = bytes[p++]; n += (b & 127) * m;
        if (!(b & 128)) return n;
        m *= 128;
      }
      fail('Слишком длинное число в метаданных.');
    }
    while (p < bytes.length) {
      const key = number(), field = Math.floor(key / 8), wire = key & 7;
      let value;
      if (!field) fail('Некорректный protobuf.');
      if (wire === 0) value = number();
      else if (wire === 2) { const n = number(); if (p + n > bytes.length) fail('Обрыв метаданных.'); value = bytes.subarray(p, p + n); p += n; }
      else if (wire === 1 || wire === 5) { p += wire === 1 ? 8 : 4; if (p > bytes.length) fail('Обрыв метаданных.'); continue; }
      else fail('Неподдерживаемые метаданные Anki.');
      (out[field] ||= []).push(value);
    }
    return out;
  }
  const ptext = (obj, n) => obj[n]?.[0] instanceof Uint8Array ? utf8.decode(obj[n][0]) : '';
  function unzstd(data, cap = MAX_ENTRY) {
    if (!(data[0] === 0x28 && data[1] === 0xb5 && data[2] === 0x2f && data[3] === 0xfd)) return data;
    const chunks = []; let size = 0;
    const decoder = new root.fzstd.Decompress(chunk => {
      size += chunk.length;
      if (size > cap) fail('Распакованный файл слишком большой для этой версии.');
      chunks.push(chunk.slice());
    });
    decoder.push(data, true);
    const output = new Uint8Array(size); let offset = 0;
    for (const chunk of chunks) { output.set(chunk, offset); offset += chunk.length; }
    return output;
  }
  async function zipDirectory(file) {
    if (file.size > 160 * 1024 * 1024) fail('Колода больше 160 МБ. Экспортируй её частями в Anki на Mac.');
    const start = Math.max(0, file.size - 65557);
    const tail = new Uint8Array(await file.slice(start).arrayBuffer());
    const view = new DataView(tail.buffer); let end = -1;
    for (let i = tail.length - 22; i >= 0; i--) if (view.getUint32(i, true) === 0x06054b50 && i + 22 + view.getUint16(i + 20, true) === tail.length) { end = i; break; }
    if (end < 0) fail('Это не ZIP/APKG или файл скачан не полностью.');
    const count = view.getUint16(end + 10, true), size = view.getUint32(end + 12, true), offset = view.getUint32(end + 16, true);
    if (view.getUint16(end + 4, true) || view.getUint16(end + 6, true) || count === 65535 || size === 0xffffffff || offset === 0xffffffff) fail('Многотомные ZIP и ZIP64 пока не поддерживаются.');
    if (offset + size > file.size || size > 16 * 1024 * 1024) fail('Некорректный каталог ZIP.');
    const bytes = new Uint8Array(await file.slice(offset, offset + size).arrayBuffer()), d = new DataView(bytes.buffer);
    const entries = new Map(); let p = 0, total = 0;
    for (let i = 0; i < count; i++) {
      if (p + 46 > bytes.length || d.getUint32(p, true) !== 0x02014b50) fail('Повреждён каталог ZIP.');
      const flags = d.getUint16(p + 8, true), method = d.getUint16(p + 10, true), packed = d.getUint32(p + 20, true), unpacked = d.getUint32(p + 24, true);
      const n = d.getUint16(p + 28, true), extra = d.getUint16(p + 30, true), comment = d.getUint16(p + 32, true), local = d.getUint32(p + 42, true);
      if (p + 46 + n + extra + comment > bytes.length) fail('Обрыв каталога ZIP.');
      const name = utf8.decode(bytes.subarray(p + 46, p + 46 + n));
      if (flags & 1) fail('Зашифрованные колоды не поддерживаются.');
      if (unpacked > MAX_ENTRY || (total += unpacked) > MAX_TOTAL) fail('После распаковки колода слишком велика. Раздели её на части.');
      if (entries.has(name)) fail('Повторяющиеся имена файлов в ZIP.');
      entries.set(name, {method, packed, unpacked, local, crc: d.getUint32(p + 16, true)});
      p += 46 + n + extra + comment;
    }
    return {
      entries,
      async read(name) {
        const e = entries.get(name); if (!e) fail('В колоде отсутствует файл: ' + name);
        if (e.local + 30 > file.size) fail('Повреждён ZIP.');
        const h = new DataView(await file.slice(e.local, e.local + 30).arrayBuffer());
        if (h.getUint32(0, true) !== 0x04034b50) fail('Повреждён заголовок ZIP.');
        const from = e.local + 30 + h.getUint16(26, true) + h.getUint16(28, true);
        if (from + e.packed > offset) fail('Повреждён размер файла ZIP.');
        const b = new Uint8Array(await file.slice(from, from + e.packed).arrayBuffer());
        const data = e.method === 0 ? b : e.method === 8 ? root.fflate.inflateSync(b, {out: new Uint8Array(e.unpacked)}) : fail('Неподдерживаемое сжатие ZIP.');
        if (data.length !== e.unpacked || crc32(data) !== e.crc) fail('Файл в колоде повреждён (CRC).');
        return data;
      }
    };
  }
  const crcTable = Array.from({length: 256}, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
  function crc32(bytes) { let crc = 0xffffffff; for (const b of bytes) crc = crcTable[(crc ^ b) & 255] ^ (crc >>> 8); return (crc ^ 0xffffffff) >>> 0; }
  function mediaMap(bytes, modern) {
    if (!modern) return JSON.parse(utf8.decode(bytes));
    const records = proto(unzstd(bytes))[1] || [];
    return Object.fromEntries(records.map((record, i) => { const m = proto(record); return [String(m[255]?.[0] ?? i), ptext(m, 1)]; }));
  }
  function rows(db, query) { const r = db.exec(query)[0]; return r ? r.values.map(v => Object.fromEntries(r.columns.map((c, i) => [c, v[i]]))) : []; }
  function readModels(db) {
    const tables = new Set(rows(db, "SELECT name FROM sqlite_master WHERE type='table'").map(x => x.name));
    if (!tables.has('notetypes')) {
      const col = rows(db, 'SELECT models, decks FROM col')[0];
      return {models: JSON.parse(col.models), decks: JSON.parse(col.decks)};
    }
    const models = {}, decks = {};
    for (const row of rows(db, 'SELECT id, name, config FROM notetypes')) {
      const c = proto(row.config);
      if (c[9]?.[0] === 6) fail('В этой колоде есть Image Occlusion. Этот тип пока не поддерживается.');
      models[row.id] = {name: row.name, type: c[1]?.[0] || 0, css: ptext(c, 3), flds: [], tmpls: []};
    }
    for (const f of rows(db, 'SELECT ntid, ord, name FROM fields ORDER BY ord')) if (models[f.ntid]) models[f.ntid].flds[f.ord] = {name: f.name};
    for (const t of rows(db, 'SELECT ntid, ord, name, config FROM templates ORDER BY ord')) {
      const c = proto(t.config); if (models[t.ntid]) models[t.ntid].tmpls[t.ord] = {name: t.name, qfmt: ptext(c, 1), afmt: ptext(c, 2)};
    }
    for (const d of rows(db, 'SELECT id, name FROM decks')) decks[d.id] = {name: d.name.replace(/\x1f/g, '::')};
    return {models, decks};
  }
  function strip(html) { return String(html).replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').trim(); }
  function escape(text) { return String(text).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
  function cloze(value, ordinal, answer) {
    return value.replace(/\{\{c(\d+)::([\s\S]*?)\}\}/g, (_, n, inner) => {
      const split = inner.lastIndexOf('::'), content = split < 0 ? inner : inner.slice(0, split), hint = split < 0 ? '' : inner.slice(split + 2);
      return Number(n) === ordinal + 1 ? '<span class="cloze">' + (answer ? content : '[' + (hint || '…') + ']') + '</span>' : content;
    });
  }
  function template(source, fields, ordinal, answer, front = '') {
    // Parse sections, including nested sections and inverted sections.
    function parse(pos, closing) {
      let output = '';
      while (pos < source.length) {
        const open = source.indexOf('{{', pos);
        if (open < 0) return {text: output + source.slice(pos), pos: source.length};
        output += source.slice(pos, open);
        const end = source.indexOf('}}', open + 2);
        if (end < 0) return {text: output + source.slice(open), pos: source.length};
        const token = source.slice(open + 2, end).trim(); pos = end + 2;
        if (token[0] === '/' && token.slice(1) === closing) return {text: output, pos};
        if (token[0] === '#' || token[0] === '^') {
          const part = parse(pos, token.slice(1)); pos = part.pos;
          const has = !!strip(fields[token.slice(1)] || '');
          if (has === (token[0] === '#')) output += part.text;
          continue;
        }
        if (token[0] === '/') continue;
        if (token === 'FrontSide') { output += front; continue; }
        if (token.startsWith('!')) continue;
        const filters = token.split(':'), name = filters.pop();
        let value = fields[name] ?? '';
        for (const filter of filters.reverse()) {
          if (filter === 'cloze') value = cloze(value, ordinal, answer);
          else if (filter === 'text') value = escape(strip(value));
          else if (filter === 'type') value = answer ? value : '<input class="type-answer" placeholder="Твой ответ" autocomplete="off">';
          else if (filter === 'hint') value = '<details><summary>' + escape(name) + '</summary>' + value + '</details>';
        }
        output += value;
      }
      return {text: output, pos};
    }
    return parse(0, null).text;
  }
  function renderCard(card, model, deckName) {
    const fields = Object.fromEntries(model.flds.map((f, i) => [f.name, card.fields[i] || '']));
    Object.assign(fields, {Tags: card.tags || '', Deck: deckName, Subdeck: deckName.split('::').pop(), Type: model.name});
    const t = model.tmpls[model.type === 1 ? 0 : card.ord];
    if (!t) fail('Не найден шаблон карточки.');
    fields.Card = t.name;
    const front = template(t.qfmt, fields, card.ord, false);
    return {front, back: template(t.afmt, fields, card.ord, true, front), css: model.css || ''};
  }
  function schedule(card, grade, now = Date.now()) {
    return root.PocketScheduler.schedule(card, grade, now);
  }
  function interval(progress, now = Date.now()) {
    const minutes = Math.max(1, Math.round((progress.due - now) / 60000));
    return minutes < 60 ? minutes + ' мин' : minutes < 1440 ? Math.round(minutes / 60) + ' ч' : Math.round(minutes / 1440) + ' дн';
  }
  function cardStage(card) {
    const p = card.progress;
    if (!p) return 'new';
    if (p.fsrs) return p.fsrs.state === 2 && p.fsrs.scheduledDays >= 1 ? 'review' : 'learning';
    return p.days >= 1 ? 'review' : 'learning';
  }
  function studyQueue(members, newKeys, mode = 'mixed', now = Date.now(), learnAheadMs = 20 * 60000) {
    const active = members.filter(c=>!c.suspended), byDue=(a,b)=>a.progress.due-b.progress.due;
    const learning = active.filter(c=>cardStage(c)==='learning').sort(byDue);
    const dueLearning = learning.filter(c=>c.progress.due<=now);
    const dueReview = mode === 'new' ? [] : active.filter(c=>cardStage(c)==='review' && c.progress.due<=now).sort(byDue);
    const fresh = active.filter(c=>!c.progress && newKeys.has(c.key));
    const ahead = learning.find(c=>c.progress.due>now && c.progress.due<=now+learnAheadMs);
    const current = dueLearning[0] || dueReview[0] || fresh[0] || ahead;
    return {current, learning, fresh, dueReview, ahead:!!current && current===ahead,
      remaining:learning.length+dueReview.length+fresh.length};
  }
  root.PocketCore = {proto, ptext, unzstd, zipDirectory, mediaMap, rows, readModels, renderCard, template, cloze, schedule, interval, escape, strip, crc32, cardStage, studyQueue};
  if (typeof module !== 'undefined') module.exports = root.PocketCore;
})(globalThis);
