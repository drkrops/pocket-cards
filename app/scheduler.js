/* FSRS-6 via ts-fsrs, with an explicit migration from Pocket Cards 1.0. */
(function (root) {
  'use strict';
  const lib = root.FSRS || (typeof require === 'function' ? require('./vendor/fsrs.js') : null);
  let scheduler, retention = .9;
  const grades = {again:1, hard:2, good:3, easy:4};
  async function init(value = .9) {
    retention = Math.min(.97, Math.max(.8, Number(value) || .9));
    scheduler = await lib.DefaultScheduler({version:'FSRS-6', desiredRetention:retention, learningSteps:['1m','10m'], relearningSteps:['10m'], enableFuzz:false, allowModelOverride:false, maximumInterval:36500});
  }
  function toCard(card, now) {
    const p = card.progress;
    if (p?.fsrs) return {...p.fsrs, cardId:card.id, dueAt:new Date(p.fsrs.dueAt), lastReviewAt:p.fsrs.lastReviewAt ? new Date(p.fsrs.lastReviewAt) : null};
    const fresh = scheduler.newCard({cardId:card.id, now:new Date(now)});
    if (!p) return fresh;
    // Historical answers were not recorded by v1.0. Seed memory conservatively;
    // preserve due dates until the user actually grades the card again.
    return {...fresh, stability:Math.max(.1, p.days || (p.due-p.last)/86400000 || 1), difficulty:5,
      state:p.days > 0 ? 2 : 1, scheduleStatus:p.days > 0 ? 'review' : 'learning',
      dueAt:new Date(p.due), lastReviewAt:new Date(p.last), reps:p.reps || 1, lapses:p.lapses || 0,
      scheduledDays:Math.max(0,p.days || 0), learningStep:p.days > 0 ? 0 : 1};
  }
  function schedule(card, grade, now = Date.now()) {
    if (!scheduler) throw new Error('FSRS ещё загружается.');
    if (!grades[grade]) throw new Error('Неизвестная оценка.');
    const result = scheduler.review({card:toCard(card, now), grade:grades[grade], now:new Date(now)});
    const next = result.card, old = card.progress;
    return {reps:next.reps, lapses:next.lapses, days:next.scheduledDays, ease:old?.ease || 2.5,
      due:next.dueAt.getTime(), last:now, first:old?.first || now,
      algorithm:'FSRS-6', retention, fsrs:{...next, dueAt:next.dueAt.toISOString(), lastReviewAt:next.lastReviewAt?.toISOString() || null},
      history:[...(old?.history || []), {at:now, grade:grades[grade], due:next.dueAt.getTime()}]};
  }
  function valid(p) {
    if (!p?.fsrs) return true;
    const f = p.fsrs;
    return p.algorithm === 'FSRS-6' && Number.isFinite(f.stability) && f.stability >= 0 && Number.isFinite(f.difficulty) && f.difficulty >= 0 && f.difficulty <= 10 && [0,1,2,3].includes(f.state) && ['new','learning','review','relearning'].includes(f.scheduleStatus) && Number.isFinite(Date.parse(f.dueAt)) && (!f.lastReviewAt || Number.isFinite(Date.parse(f.lastReviewAt))) && ['reps','lapses','scheduledDays','learningStep'].every(k => Number.isFinite(f[k]) && f[k] >= 0) && (!p.history || (Array.isArray(p.history) && p.history.every(h=>Number.isFinite(h.at) && Number.isFinite(h.due) && [1,2,3,4].includes(h.grade))));
  }
  root.PocketScheduler = {init, schedule, toCard, valid};
  if (typeof module !== 'undefined') module.exports = root.PocketScheduler;
})(globalThis);
