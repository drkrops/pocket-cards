/* Additive updates. Identity values are hashes of normalized card content. */
(function (root) {
  'use strict';
  function source(card) {
    if (card.sourceKey) return card.sourceKey;
    const id = String(card.id), first = id.indexOf(':'), last = id.lastIndexOf(':');
    return first >= 0 && last > first ? JSON.stringify([id.slice(first + 1, last), Number(id.slice(last + 1))]) : '';
  }
  function aliases(card) { return [...new Set([source(card), ...(card.sourceAliases || [])].filter(Boolean))]; }
  function newest(a, b) { return (b?.last || 0) > (a?.last || 0) ? b : a || b || null; }
  function union(a, b) { return [...new Set([...a, ...b])]; }
  function merge(existing, incoming) {
    const output = [], bySource = new Map(), byContent = new Map(), byQuestion = new Map(), links = new Map();
    let added = 0, matched = 0, removedDuplicates = 0;
    function addIndex(map, key, index) { if (!key) return; if (!map.has(key)) map.set(key, new Set()); map.get(key).add(index); }
    function indexCard(card, index) {
      for (const alias of aliases(card)) addIndex(bySource, alias, index);
      addIndex(byContent, card.identity.content, index);
      if (card.identity.question) addIndex(byQuestion, card.identity.question, index);
    }
    function unique(map, key) { const candidates = map.get(key); return candidates?.size === 1 ? [...candidates][0] : undefined; }
    for (const card of existing) {
      const index = unique(byContent, card.identity.content);
      if (index !== undefined) {
        const old = output[index];
        output[index] = {...old, progress: newest(old.progress, card.progress), suspended: old.suspended && card.suspended, sourceAliases: union(aliases(old), aliases(card))};
        indexCard(output[index], index); removedDuplicates++;
      } else { output.push({...card}); indexCard(card, output.length - 1); }
    }
    // A front-only match is safe only when both sides contain one distinct card
    // for that question. Identical inputs do not make a question ambiguous.
    const incomingQuestions = new Map();
    for (const card of incoming) {
      const key = card.identity.question;
      if (!incomingQuestions.has(key)) incomingQuestions.set(key, new Set());
      incomingQuestions.get(key).add(card.identity.content);
    }
    function stableMatch(card) {
      for (const alias of aliases(card)) { const index = unique(bySource, alias); if (index !== undefined) return index; }
      return unique(byContent, card.identity.content);
    }
    function rememberNote(card, old) {
      try {
        const [guid] = JSON.parse(source(card)), [oldGuid] = JSON.parse(source(old));
        if (guid && oldGuid) {
          if (!links.has(guid)) links.set(guid, new Set());
          links.get(guid).add(oldGuid);
        }
      } catch (_) { /* Legacy/demo cards may not have a source identity. */ }
    }
    function update(card, index) {
      const old = output[index]; rememberNote(card, old);
      output[index] = {...old, ...card, id:old.id, deckId:old.deckId, progress:old.progress || null,
        sourceKey:source(old) || source(card), sourceAliases:union(aliases(old), aliases(card)),
        mediaPrefixes:union(card.mediaPrefixes || [''], old.mediaPrefixes || [''])};
      indexCard(output[index], index); matched++;
    }
    let remaining = [];
    for (const card of incoming) { const index = stableMatch(card); if (index !== undefined) update(card, index); else remaining.push(card); }
    const unresolved = [];
    for (const card of remaining) {
      const index = card.identity.question && incomingQuestions.get(card.identity.question)?.size === 1 ? unique(byQuestion, card.identity.question) : undefined;
      if (index !== undefined) update(card, index); else unresolved.push(card);
    }
    remaining = [];
    for (const card of unresolved) {
      let index = stableMatch(card);
      try {
        const [guid, ordinal] = JSON.parse(source(card)), note = links.get(guid);
        if (index === undefined && note?.size === 1) index = unique(bySource, JSON.stringify([[...note][0], ordinal]));
      } catch (_) { /* No note link available. */ }
      if (index !== undefined) update(card, index); else remaining.push(card);
    }
    for (const card of remaining) {
      const index = stableMatch(card);
      if (index !== undefined) update(card, index);
      else { output.push({...card, sourceAliases:aliases(card)}); indexCard(card, output.length - 1); added++; }
    }
    return {cards:output, added, matched, removedDuplicates};
  }
  root.PocketMerge = {source, aliases, merge};
  if (typeof module !== 'undefined') module.exports = root.PocketMerge;
})(globalThis);
