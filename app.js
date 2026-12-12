// BriefReady UI. Renders with DOM APIs only (textContent, never innerHTML for user text).
import {
  analyze, composeBrief, generateQuestions, briefToMarkdown, briefToText, questionsToMessage,
  LABELS, MAX_CHARS, MAIN_QUESTIONS, TBC,
} from './engine.js';
import { EXAMPLES } from './examples.js';

// ---------------------------------------------------------------- helpers
const $ = (sel) => document.querySelector(sel);
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === false || v === null || v === undefined) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  return el;
}
const LABEL_TEXT = { confirmed: '✓ Confirmed', unclear: '? Unclear', missing: '✗ Missing' };
const CAT_TEXT = {
  context: 'Context', deliverable: 'Deliverable', pages: 'Pages', feature: 'Feature', responsibility: 'Responsibility', deadline: 'Deadline',
  budget: 'Budget', platform: 'Platform', technology: 'Technology', integration: 'Integration', language: 'Language', domain: 'Domain & hosting',
  signoff: 'Sign-off', revisions: 'Revisions', maintenance: 'After launch', accessibility: 'Accessibility', vague: 'Vague wording', format: 'Format',
};
const TYPE_TEXT = { website: 'Website project', app: 'Mobile app project', design: 'Design project' };

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toast._t); toast._t = setTimeout(() => { t.hidden = true; }, 2200);
}
async function copy(text, what) {
  try {
    if (navigator.clipboard && window.isSecureContext) await navigator.clipboard.writeText(text);
    else throw new Error('no clipboard');
  } catch {
    const ta = h('textarea', { class: 'sr-only', 'aria-hidden': 'true' }); ta.value = text; document.body.append(ta); ta.select();
    try { document.execCommand('copy'); } catch { /* ignore */ }
    ta.remove();
  }
  toast(`${what} copied to clipboard`);
}
function download(name, text) {
  const a = h('a', { href: URL.createObjectURL(new Blob([text], { type: 'text/markdown' })), download: name });
  document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}
function autoGrow(ta) { if (!ta.isConnected || ta.offsetParent === null) return; ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight + 2, 420) + 'px'; }

// ---------------------------------------------------------------- state
let S = null; // analysis session
const freshSession = (result) => ({
  result, overrides: {}, removed: new Set(), briefEdits: {}, opts: { questions: true, quote: false },
  checklist: null, checklistTouched: false, questions: null, questionsTouched: false, tab: 'review',
});

function effItems() {
  return S.result.items.filter((it) => !S.removed.has(it.id)).map((it) => (S.overrides[it.id] ? { ...it, label: S.overrides[it.id], userEdited: true } : it));
}
function effConflicts(items) {
  return S.result.conflicts.filter((k) => !S.removed.has(k.id) && k.refs.every((r) => items.some((i) => i.id === r)));
}
function derive() {
  const items = effItems();
  const conflicts = effConflicts(items);
  const brief = composeBrief(S.result, items);
  if (!S.checklistTouched) S.checklist = brief.checklist.map((t, i) => ({ id: `c${i}`, text: t, done: false }));
  if (!S.questionsTouched) {
    const q = generateQuestions(S.result, items, conflicts);
    S.questions = { main: q.main.map((x) => ({ ...x })), more: q.more.map((x) => ({ ...x })) };
  }
  return { items, conflicts, brief };
}

// ---------------------------------------------------------------- input pane
const ta = $('#request');
function updateCounter() {
  const n = ta.value.length;
  const c = $('#counter');
  c.textContent = `${n.toLocaleString()} / ${MAX_CHARS.toLocaleString()} characters${n > MAX_CHARS ? ' — only the first 5,000 will be analysed' : ''}`;
  c.classList.toggle('counter-over', n > MAX_CHARS);
  $('#analyse-btn').disabled = !ta.value.trim();
}
ta.addEventListener('input', updateCounter);
ta.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') run(); });
$('#analyse-btn').addEventListener('click', run);
$('#clear-btn').addEventListener('click', () => { ta.value = ''; S = null; showInput(); renderAll(); updateCounter(); ta.focus(); toast('Cleared. Nothing was stored.'); });
$('#edit-btn').addEventListener('click', () => { showInput(); ta.focus(); });
$('#how-btn').addEventListener('click', (e) => { const how = $('#how'); how.hidden = !how.hidden; e.currentTarget.setAttribute('aria-expanded', String(!how.hidden)); });

for (const ex of EXAMPLES) {
  $('#examples').append(h('button', { type: 'button', class: 'chip-btn', title: ex.text, onclick: () => { ta.value = ex.text; updateCounter(); run(); } }, ex.name));
}

function showInput() { $('#input-view').hidden = false; $('#original-view').hidden = true; $('#edit-btn').hidden = true; }
function showOriginal() { $('#input-view').hidden = true; $('#original-view').hidden = false; $('#edit-btn').hidden = false; }

function run() {
  const text = ta.value;
  if (!text.trim()) { toast('Paste a request first'); return; }
  S = freshSession(analyze(text));
  showOriginal();
  renderAll();
  if (window.matchMedia('(max-width: 960px)').matches) $('#results').focus();
}

// ---------------------------------------------------------------- render
function renderAll() {
  $('#empty').hidden = !!S; $('#output').hidden = !S;
  if (!S) return;
  const d = derive();
  renderOriginal(d.items);
  renderSummary(d);
  renderReview(d);
  renderBrief(d);
  renderChecklist();
  renderQuestions(d);
  selectTab(S.tab, false);
}

function renderOriginal(items) {
  const text = S.result.text;
  const box = $('#original'); box.replaceChildren();
  const spans = items.filter((i) => i.label !== LABELS.MISSING && typeof i.start === 'number');
  const terms = items.filter((i) => i.term).map((i) => ({ ...i.term, id: i.id }));
  const cuts = new Set([0, text.length]);
  for (const s of [...spans, ...terms]) { cuts.add(s.start); cuts.add(s.end); }
  const pts = [...cuts].sort((a, b) => a - b);
  for (let k = 0; k < pts.length - 1; k++) {
    const a = pts[k], b = pts[k + 1];
    const piece = text.slice(a, b);
    const cover = spans.filter((s) => s.start <= a && s.end >= b).sort((x, y) => (x.end - x.start) - (y.end - y.start));
    const term = terms.find((t) => t.start <= a && t.end >= b);
    if (!cover.length && !term) { box.append(piece); continue; }
    const label = term ? 'unclear' : (cover[0].label === LABELS.CONFIRMED ? 'confirmed' : 'unclear');
    const target = term ? term.id : cover[0].id;
    const titles = [...new Set((term ? [items.find((i) => i.id === term.id)] : []).concat(cover).map((c) => `${LABEL_TEXT[c.label]}: ${c.title}`))];
    const m = h('mark', {
      class: `${label}${term ? ' term' : ''}`, tabindex: '0', role: 'button', title: titles.join('\n'),
      'aria-label': `${piece} — ${titles.join('; ')}. Show in review.`, dataset: { ids: [...new Set([target, ...cover.map((c) => c.id)])].join(' ') },
      onclick: () => focusItem(target), onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); focusItem(target); } },
    }, piece);
    box.append(m);
  }
  if (S.result.truncated) box.append(h('p', { class: 'muted small' }, '(Only the first 5,000 characters were analysed.)'));
}

function renderSummary(d) {
  const st = { confirmed: 0, unclear: 0, missing: 0 };
  d.items.forEach((i) => st[i.label]++);
  const open = d.items.filter((i) => i.label === LABELS.MISSING && i.slot).length;
  const total = S.result.slotTotal || 1;
  // a decision only counts as settled when a Confirmed point covers it; Unclear-only areas are still open
  const SLOT_CATS = ['deadline', 'budget', 'pages', 'feature', 'domain', 'signoff', 'revisions', 'maintenance', 'platform', 'language', 'accessibility'];
  const catOf = (i) => (i.vagueType === 'time' ? 'deadline' : i.category);
  const missingCats = new Set(d.items.filter((i) => i.label === LABELS.MISSING && i.slot).map((i) => i.category));
  let unsettled = 0;
  for (const c of SLOT_CATS) {
    if (missingCats.has(c)) continue;
    const its = d.items.filter((i) => catOf(i) === c && i.label !== LABELS.MISSING);
    if (its.length && !its.some((i) => i.label === LABELS.CONFIRMED)) unsettled++;
  }
  const settled = Math.max(0, total - open - unsettled);
  const pct = Math.round((settled / total) * 100);
  const meter = h('div', { class: 'readiness', role: 'img', 'aria-label': `Brief readiness ${pct} percent: ${settled} of ${total} key decisions settled` },
    h('div', { class: 'readiness-top' }, h('b', {}, `Brief readiness ${pct}%`), h('span', { class: 'muted small' }, `${settled} of ${total} key decisions settled${d.conflicts.length ? ` · ${d.conflicts.length} conflict${d.conflicts.length > 1 ? 's' : ''} to resolve` : ''}`)),
    h('div', { class: 'bar' }, h('span', { class: pct >= 75 ? 'good' : pct >= 40 ? 'mid' : 'low' })));
  requestAnimationFrame(() => { const b = meter.querySelector('.bar span'); if (b) b.style.width = pct + '%'; });
  const copyAll = h('button', { type: 'button', class: 'btn primary small copy-all', title: 'Copy the brief, checklist, questions and original request', onclick: () => {
    const e = exportParts(d); copy(briefToMarkdown(e.fields, e.checklist, { questions: S.questions.main.map((q) => q.text), quote: S.result.text }), 'Brief, checklist and questions');
  } }, '⧉ Copy all');
  $('#readiness').replaceChildren(meter, copyAll);
  $('#summary').replaceChildren(...[
    h('span', { class: 'type' }, TYPE_TEXT[S.result.projectType] || 'Project'),
    h('span', { class: 'lbl confirmed' }, `✓ ${st.confirmed} confirmed`),
    h('span', { class: 'lbl unclear' }, `? ${st.unclear} unclear`),
    h('span', { class: 'lbl missing' }, `✗ ${st.missing} missing`),
    d.conflicts.length ? h('span', { class: 'lbl conflict' }, `⚡ ${d.conflicts.length} conflict${d.conflicts.length > 1 ? 's' : ''}`) : null,
  ].filter(Boolean));
  $('#tab-questions').replaceChildren('Questions', h('span', { class: 'count' }, String(S.questions.main.length)));
  $('#tab-checklist').replaceChildren('Checklist', h('span', { class: 'count' }, String(S.checklist.length)));
}

function quoteButton(it) {
  if (typeof it.start !== 'number') return null;
  const parts = [];
  if (it.term && it.term.start >= it.start && it.term.end <= it.end) {
    const rel = it.term.start - it.start;
    parts.push(it.quote.slice(0, rel), h('b', {}, it.quote.slice(rel, rel + it.term.quote.length)), it.quote.slice(rel + it.term.quote.length));
  } else parts.push(it.quote);
  return h('button', { type: 'button', class: 'quote-btn', title: 'Show this phrase in the original request', onclick: () => focusSpan(it.id) },
    '“', ...parts, '”', h('span', { class: 'go' }, '↖ show in request'));
}

function itemCard(it) {
  if (it.label === LABELS.MISSING && typeof it.start !== 'number') return missingCard(it);
  const sel = h('select', { 'aria-label': `Change label for ${it.title}`, onchange: (e) => { S.overrides[it.id] = e.target.value; if (S.result.items.find((x) => x.id === it.id).label === e.target.value) delete S.overrides[it.id]; rerenderKeepTab(); toast('Label changed — brief and questions updated'); } },
    ...Object.values(LABELS).map((l) => h('option', { value: l, selected: l === it.label }, LABEL_TEXT[l].slice(2))));
  return h('article', { class: `item ${it.label}`, id: `item-${it.id}`, tabindex: '-1' },
    h('div', { class: 'item-top' },
      h('div', {},
        h('div', { class: 'cat' }, CAT_TEXT[it.category] || it.category, it.userEdited ? h('span', { class: 'edited-tag' }, 'edited by you') : null),
        h('div', { class: 'item-title' }, it.title)),
      h('div', { class: 'item-ctrls' }, sel,
        h('button', { type: 'button', class: 'icon-btn', title: 'Remove this point', 'aria-label': `Remove ${it.title}`, onclick: () => { S.removed.add(it.id); rerenderKeepTab(); toast('Point removed'); } }, '✕'))),
    quoteButton(it),
    h('p', { class: 'reason' }, it.reason));
}

function missingCard(it) {
  const sel = h('select', { 'aria-label': `Change label for ${it.title}`, onchange: (e) => { S.overrides[it.id] = e.target.value; if (e.target.value === LABELS.MISSING) delete S.overrides[it.id]; rerenderKeepTab(); toast('Label changed — brief and questions updated'); } },
    ...Object.values(LABELS).map((l) => h('option', { value: l, selected: l === it.label }, LABEL_TEXT[l].slice(2))));
  return h('article', { class: 'item missing compact', id: `item-${it.id}`, tabindex: '-1' },
    h('div', { class: 'item-top' },
      h('div', {}, h('span', { class: 'item-title' }, it.title), h('span', { class: 'reason inline' }, ` — ${it.reason}`)),
      h('div', { class: 'item-ctrls' }, sel,
        h('button', { type: 'button', class: 'icon-btn', title: 'Not relevant — remove', 'aria-label': `Remove ${it.title}`, onclick: () => { S.removed.add(it.id); rerenderKeepTab(); toast('Point removed'); } }, '✕'))));
}

function renderReview(d) {
  const p = $('#panel-review'); p.replaceChildren();
  if (d.conflicts.length) {
    p.append(h('div', { class: 'group' },
      h('div', { class: 'group-head' }, h('span', { class: 'lbl conflict' }, '⚡ Conflicts'), h('span', { class: 'muted' }, 'Parts of the request that pull in different directions')),
      ...d.conflicts.map((k) => h('article', { class: 'item conflict' },
        h('div', { class: 'item-top' }, h('div', { class: 'item-title' }, k.title),
          h('div', { class: 'item-ctrls' }, h('button', { type: 'button', class: 'icon-btn', title: 'Dismiss conflict', 'aria-label': `Dismiss ${k.title}`, onclick: () => { S.removed.add(k.id); rerenderKeepTab(); } }, '✕'))),
        h('p', { class: 'reason' }, k.reason),
        h('div', { class: 'row wrap gap-s' }, ...k.refs.map((r) => { const it = d.items.find((i) => i.id === r); return it ? h('button', { type: 'button', class: 'chip-btn', onclick: () => focusSpan(r) }, `“${it.term ? it.term.quote : it.quote}”`) : null; }))))));
  }
  const groups = [
    [LABELS.CONFIRMED, 'Stated clearly by the client — these fill the brief.'],
    [LABELS.UNCLEAR, 'Mentioned, but vague, tentative or contradictory.'],
    [LABELS.MISSING, 'Decisions the request does not settle.'],
  ];
  for (const [label, sub] of groups) {
    const list = d.items.filter((i) => i.label === label);
    p.append(h('section', { class: 'group', 'aria-label': `${LABEL_TEXT[label]} points` },
      h('div', { class: 'group-head' }, h('span', { class: `lbl ${label}` }, `${LABEL_TEXT[label]} (${list.length})`), h('span', { class: 'muted' }, sub)),
      list.length ? list.map(itemCard) : h('p', { class: 'muted small' }, 'None.')));
  }
  const removed = S.result.items.filter((i) => S.removed.has(i.id));
  if (removed.length) {
    p.append(h('p', { class: 'muted removed-note' }, `${removed.length} point${removed.length > 1 ? 's' : ''} removed by you. `,
      h('button', { type: 'button', class: 'link-btn', onclick: () => { S.removed.clear(); rerenderKeepTab(); } }, 'Restore all')));
  }
}

function currentFields(d) {
  return d.brief.fields.map((f) => ({ ...f, value: S.briefEdits[f.key] ?? f.value, edited: f.key in S.briefEdits }));
}
function exportParts(d) {
  const fields = currentFields(d);
  return {
    fields, checklist: S.checklist,
    opts: { questions: S.opts.questions ? S.questions.main.map((q) => q.text) : null, quote: S.opts.quote ? S.result.text : null },
  };
}
function renderBrief(d) {
  const p = $('#panel-brief'); p.replaceChildren();
  const fields = currentFields(d);
  const pending = fields.filter((f) => f.value.startsWith(TBC)).length;
  p.append(
    h('div', { class: 'notice' }, `Draft only. Fields come from confirmed points; ${pending} field${pending === 1 ? '' : 's'} still say “${TBC}”. Everything is editable.`),
    h('div', { class: 'toolbar' },
      h('button', { type: 'button', class: 'btn primary small', onclick: () => { const e = exportParts(d); copy(briefToMarkdown(e.fields, e.checklist, e.opts), 'Brief (Markdown)'); } }, '⧉ Copy as Markdown'),
      h('button', { type: 'button', class: 'btn ghost small', onclick: () => { const e = exportParts(d); copy(briefToText(e.fields, e.checklist, e.opts), 'Brief (plain text)'); } }, '⧉ Copy as plain text'),
      h('button', { type: 'button', class: 'btn ghost small', onclick: () => { const e = exportParts(d); download('project-brief.md', briefToMarkdown(e.fields, e.checklist, e.opts)); } }, '⤓ Download .md'),
      h('button', { type: 'button', class: 'btn ghost small', onclick: () => window.print() }, '⎙ Print / PDF')),
    h('div', { class: 'opts', role: 'group', 'aria-label': 'Include in copy' }, 'Include in copy:',
      h('label', {}, h('input', { type: 'checkbox', checked: S.opts.questions, onchange: (e) => { S.opts.questions = e.target.checked; } }), 'questions for the client'),
      h('label', {}, h('input', { type: 'checkbox', checked: S.opts.quote, onchange: (e) => { S.opts.quote = e.target.checked; } }), 'original request')),
    h('div', { class: 'spacer-s' }),
  );
  for (const f of fields) {
    const id = `f-${f.key}`;
    const t = h('textarea', { id, rows: Math.max(1, f.value.split('\n').length), class: f.value.startsWith(TBC) ? 'tbc' : '' });
    t.value = f.value;
    t.addEventListener('input', () => { S.briefEdits[f.key] = t.value; t.classList.toggle('tbc', t.value.startsWith(TBC)); autoGrow(t); markEdited(); });
    function markEdited() { if (!reset.isConnected) head.append(reset); }
    const reset = h('button', { type: 'button', class: 'icon-btn small', title: 'Undo my edits to this field', onclick: () => { delete S.briefEdits[f.key]; rerenderKeepTab(); } }, '↺ reset');
    const head = h('div', { class: 'field-head' }, h('label', { for: id }, f.label));
    if (f.edited) head.append(reset);
    p.append(h('div', { class: 'field' }, head, t, f.note && !f.edited ? h('div', { class: 'note' }, f.note) : null));
    requestAnimationFrame(() => autoGrow(t));
  }
}

function renderChecklist() {
  const p = $('#panel-checklist'); p.replaceChildren();
  const list = h('ul', { class: 'list', 'aria-label': 'Deliverables checklist' });
  const touch = () => { S.checklistTouched = true; };
  S.checklist.forEach((c, i) => {
    const input = h('input', { type: 'text', value: c.text, 'aria-label': `Checklist item ${i + 1}`, oninput: (e) => { c.text = e.target.value; touch(); } });
    const li = h('li', { class: c.done ? 'done' : '' },
      h('input', { type: 'checkbox', checked: c.done, 'aria-label': `Mark “${c.text}” as done`, onchange: (e) => { c.done = e.target.checked; li.classList.toggle('done', c.done); touch(); } }),
      input,
      h('button', { type: 'button', class: 'icon-btn', 'aria-label': `Delete “${c.text}”`, title: 'Delete', onclick: () => { S.checklist.splice(i, 1); touch(); renderChecklist(); refreshCounts(); } }, '✕'));
    list.append(li);
  });
  const add = h('input', { type: 'text', placeholder: 'Add a deliverable…', 'aria-label': 'New checklist item' });
  const addIt = () => { if (!add.value.trim()) return; S.checklist.push({ id: `c${Date.now()}`, text: add.value.trim(), done: false }); touch(); renderChecklist(); refreshCounts(); $('#panel-checklist input[placeholder]').focus(); };
  add.addEventListener('keydown', (e) => { if (e.key === 'Enter') addIt(); });
  p.append(
    h('div', { class: 'toolbar' },
      h('button', { type: 'button', class: 'btn primary small', onclick: () => copy(S.checklist.map((c) => `- [${c.done ? 'x' : ' '}] ${c.text}`).join('\n'), 'Checklist') }, '⧉ Copy checklist'),
      S.checklistTouched ? h('button', { type: 'button', class: 'btn ghost small', onclick: () => { S.checklistTouched = false; rerenderKeepTab(); } }, '↺ Rebuild from review') : null),
    h('p', { class: 'muted small' }, 'Built only from confirmed deliverables, pages, features and client inputs. Unclear points are left out until the client confirms them.'),
    S.checklist.length ? list : h('p', { class: 'muted' }, 'Nothing is confirmed yet, so the checklist is empty. Ask the client the questions in the Questions tab.'),
    h('div', { class: 'add-row' }, add, h('button', { type: 'button', class: 'btn ghost small', onclick: addIt }, '+ Add')));
}

function prioBadge(p) {
  const [cls, txt] = p >= 2.6 ? ['high', 'Blocks quote'] : p >= 1.5 ? ['med', 'Important'] : ['low', 'Good to ask'];
  return h('span', { class: `prio ${cls}`, title: 'Questions that block the price or start date come first' }, txt);
}
function renderQuestions(d) {
  const p = $('#panel-questions'); p.replaceChildren();
  const touch = () => { S.questionsTouched = true; };
  const qList = (arr, isMain) => {
    const ol = h('ol', { class: 'list', 'aria-label': isMain ? 'Questions to send' : 'More questions' });
    arr.forEach((q, i) => {
      const t = h('textarea', { rows: 2, 'aria-label': `Question ${i + 1}` }); t.value = q.text;
      t.addEventListener('input', () => { q.text = t.value; touch(); autoGrow(t); });
      requestAnimationFrame(() => autoGrow(t));
      const move = isMain
        ? h('button', { type: 'button', class: 'icon-btn', title: 'Move to “More questions”', 'aria-label': 'Move to more questions', onclick: () => { S.questions.more.unshift(...S.questions.main.splice(i, 1)); touch(); renderQuestions(d); refreshCounts(); } }, '↓')
        : h('button', { type: 'button', class: 'icon-btn', title: 'Add to the questions to send', 'aria-label': 'Add to questions to send', onclick: () => { S.questions.main.push(...S.questions.more.splice(i, 1)); touch(); renderQuestions(d); refreshCounts(); } }, '↑ add');
      const up = isMain && i > 0 ? h('button', { type: 'button', class: 'icon-btn', title: 'Move up', 'aria-label': 'Move up', onclick: () => { [arr[i - 1], arr[i]] = [arr[i], arr[i - 1]]; touch(); renderQuestions(d); } }, '↑') : null;
      const refs = (q.refs || []).filter((r) => d.items.some((it) => it.id === r && typeof it.start === 'number'));
      ol.append(h('li', {},
        isMain ? h('span', { class: 'qnum' }, `${i + 1}.`) : null,
        h('div', { class: 'grow' }, t, refs.length ? h('button', { type: 'button', class: 'link-btn small', onclick: () => focusSpan(refs[0]) }, '↖ why we ask') : null),
        prioBadge(q.priority ?? 1), up, move,
        h('button', { type: 'button', class: 'icon-btn', title: 'Delete', 'aria-label': `Delete question ${i + 1}`, onclick: () => { arr.splice(i, 1); touch(); renderQuestions(d); refreshCounts(); } }, '✕')));
    });
    return ol;
  };
  const add = h('input', { type: 'text', placeholder: 'Add your own question…', 'aria-label': 'New question' });
  const addIt = () => { if (!add.value.trim()) return; S.questions.main.push({ id: `u${Date.now()}`, text: add.value.trim(), priority: 2, refs: [] }); touch(); renderQuestions(d); refreshCounts(); };
  add.addEventListener('keydown', (e) => { if (e.key === 'Enter') addIt(); });
  p.append(
    h('div', { class: 'toolbar' },
      h('button', { type: 'button', class: 'btn primary small', onclick: () => copy(questionsToMessage(S.questions.main.map((q) => q.text)), 'Message to client') }, '⧉ Copy as message'),
      h('button', { type: 'button', class: 'btn ghost small', onclick: () => copy(S.questions.main.map((q, i) => `${i + 1}. ${q.text}`).join('\n'), 'Questions') }, '⧉ Copy list only'),
      S.questionsTouched ? h('button', { type: 'button', class: 'btn ghost small', onclick: () => { S.questionsTouched = false; rerenderKeepTab(); } }, '↺ Rebuild from review') : null),
    h('p', { class: 'muted small' }, `Ranked by what blocks the work: price and deadline first, then responsibilities, then style. Capped at ${MAIN_QUESTIONS} so the client actually answers. Nothing is sent automatically.`),
    S.questions.main.length ? qList(S.questions.main, true) : h('p', { class: 'muted' }, 'No open questions — every decision is covered.'),
    h('div', { class: 'add-row' }, add, h('button', { type: 'button', class: 'btn ghost small', onclick: addIt }, '+ Add')),
  );
  if (S.questions.more.length) {
    const det = h('details', { class: 'more', ontoggle: () => det.querySelectorAll('textarea').forEach(autoGrow) }, h('summary', {}, `More questions (${S.questions.more.length})`), qList(S.questions.more, false));
    p.append(det);
  }
}
function refreshCounts() {
  $('#tab-questions').replaceChildren('Questions', h('span', { class: 'count' }, String(S.questions.main.length)));
  $('#tab-checklist').replaceChildren('Checklist', h('span', { class: 'count' }, String(S.checklist.length)));
}
function rerenderKeepTab() {
  const y = window.scrollY; renderAll(); window.scrollTo(0, y);
}

// ---------------------------------------------------------------- tabs + linking (Improvement I1)
const TABS = ['review', 'brief', 'checklist', 'questions'];
function selectTab(name, focus = true) {
  S && (S.tab = name);
  for (const t of TABS) {
    const b = $(`#tab-${t}`); const on = t === name;
    b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1;
    $(`#panel-${t}`).hidden = !on;
  }
  if (focus) $(`#tab-${name}`).focus();
  requestAnimationFrame(() => document.querySelectorAll(`#panel-${name} textarea`).forEach(autoGrow));
}
for (const t of TABS) $(`#tab-${t}`).addEventListener('click', () => selectTab(t));
$('.tabs').addEventListener('keydown', (e) => {
  const i = TABS.indexOf(S?.tab || 'review');
  if (e.key === 'ArrowRight') selectTab(TABS[(i + 1) % TABS.length]);
  if (e.key === 'ArrowLeft') selectTab(TABS[(i + TABS.length - 1) % TABS.length]);
});

function flash(el) { el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash'); }
function focusItem(id) {
  selectTab('review', false);
  const el = document.getElementById(`item-${id}`);
  if (!el) return;
  el.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center' });
  el.focus({ preventScroll: true }); flash(el);
}
function focusSpan(id) {
  const marks = [...document.querySelectorAll('#original mark')].filter((m) => m.dataset.ids.split(' ').includes(id));
  if (!marks.length) return;
  marks[0].scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center' });
  marks.forEach(flash); marks[0].focus({ preventScroll: true });
}

// ---------------------------------------------------------------- boot
updateCounter();
renderAll();
