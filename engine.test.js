import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyze, composeBrief, generateQuestions, verify, LABELS, TBC, MAIN_QUESTIONS, briefToMarkdown, questionsToMessage } from '../src/engine.js';
import { EXAMPLES } from '../src/examples.js';
import { CORPUS } from './corpus.js';

const BAKERY = EXAMPLES.find((e) => e.name === 'Bakery website').text;
const find = (r, pred) => r.items.find(pred);

// ---------------------------------------------------------------- core guarantee
function assertGrounded(text) {
  const r = analyze(text);
  for (const it of r.items) {
    if (it.label === LABELS.MISSING) {
      assert.equal(it.quote, undefined, `missing item must not carry a quote: ${it.title}`);
      continue;
    }
    assert.equal(typeof it.start, 'number');
    assert.ok(it.end > it.start, `empty span for ${it.title}`);
    assert.equal(text.slice(it.start, it.end), it.quote, `quote mismatch for “${it.title}” in: ${text}`);
    if (it.term) assert.equal(text.slice(it.term.start, it.term.end), it.term.quote);
  }
  return r;
}

test('every Confirmed/Unclear quote equals the original text at its offsets (examples + corpus)', () => {
  for (const t of [...EXAMPLES.map((e) => e.text), ...CORPUS.map((c) => c.text)]) assertGrounded(t);
});

test('grounding holds on 500 randomised inputs (property test)', () => {
  const words = [...EXAMPLES, ...CORPUS].flatMap((e) => e.text.split(/(\s+)/));
  let seed = 42;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2 ** 31; return seed / 2 ** 31; };
  for (let n = 0; n < 500; n++) {
    const len = 1 + Math.floor(rnd() * 120);
    let s = '';
    for (let i = 0; i < len; i++) s += words[Math.floor(rnd() * words.length)] + (rnd() < 0.1 ? (rnd() < 0.5 ? '. ' : '\n') : ' ');
    assertGrounded(s);
  }
});

test('verifier drops any item whose quote does not match', () => {
  const text = 'We need a website.';
  const good = { label: LABELS.CONFIRMED, start: 10, end: 17, quote: 'website' };
  const bad = { label: LABELS.CONFIRMED, start: 10, end: 17, quote: 'web app' };
  const noSpan = { label: LABELS.UNCLEAR, quote: 'website' };
  assert.deepEqual(verify([good, bad, noSpan], text), [good]);
});

test('empty and junk input do not crash and invent nothing confirmed', () => {
  for (const t of ['', '   ', 'asdf qwer zxcv 1234', '!!!???', '\n\n\n']) {
    const r = assertGrounded(t);
    assert.equal(r.items.filter((i) => i.label === LABELS.CONFIRMED).length, 0);
  }
});

// ---------------------------------------------------------------- problem-statement example
test('“Build a modern website quickly”: one deliverable, two vague terms, decisions missing', () => {
  const r = assertGrounded('Build a modern website quickly');
  assert.ok(find(r, (i) => i.category === 'deliverable' && i.label === LABELS.CONFIRMED && i.quote === 'website'));
  const vague = r.items.filter((i) => i.category === 'vague').map((i) => i.term.quote.toLowerCase()).sort();
  assert.deepEqual(vague, ['modern', 'quickly']);
  const missing = r.items.filter((i) => i.label === LABELS.MISSING).map((i) => i.slot);
  for (const slot of ['pages', 'features', 'budget', 'content', 'domain', 'signoff']) assert.ok(missing.includes(slot), `expected missing slot ${slot}`);
  const brief = composeBrief(r);
  assert.equal(brief.fields.find((f) => f.key === 'pages').value, TBC);
  assert.match(brief.fields.find((f) => f.key === 'deadline').value, /^To be confirmed \(client said “quickly”\)/);
});

// ---------------------------------------------------------------- bakery golden test (matches the Round 1 worked example)
test('bakery request: confirmed pages, feature and client responsibility are quoted exactly', () => {
  const r = assertGrounded(BAKERY);
  const conf = r.items.filter((i) => i.label === LABELS.CONFIRMED).map((i) => i.quote);
  for (const q of ['a home page', 'a menu page', 'a contact page with our WhatsApp number', 'Customers should be able to order cakes online', "We'll send the logo and photos"]) {
    assert.ok(conf.includes(q), `missing confirmed quote: ${q}`);
  }
  // the logo is something the client sends, not a deliverable
  assert.ok(!r.items.some((i) => i.category === 'deliverable' && /logo/i.test(i.quote)));
});

test('bakery request: vague words, approximate budget and event deadline are Unclear', () => {
  const r = analyze(BAKERY);
  const unclearTerms = r.items.filter((i) => i.label === LABELS.UNCLEAR).map((i) => (i.term ? i.term.quote : i.quote));
  for (const t of ['modern', 'ASAP', 'simple', 'around Rs 40,000', 'before Diwali']) assert.ok(unclearTerms.includes(t), `expected unclear: ${t}`);
});

test('“before Diwali” is never turned into a calendar date', () => {
  const r = analyze(BAKERY);
  const brief = composeBrief(r);
  const deadline = brief.fields.find((f) => f.key === 'deadline').value;
  assert.match(deadline, /^To be confirmed/);
  assert.doesNotMatch(deadline, /\b(?:20\d\d|oct|nov)\w*/i);
});

test('bakery request: payments slot is missing and conflicts are detected', () => {
  const r = analyze(BAKERY);
  assert.ok(find(r, (i) => i.slot === 'payments' && i.label === LABELS.MISSING));
  const kinds = r.conflicts.map((k) => k.title);
  assert.ok(kinds.includes('Two different time expectations'));
  assert.ok(kinds.some((k) => /Simple/.test(k)));
});

// ---------------------------------------------------------------- brief only from confirmed
test('brief fields use only Confirmed items; everything else reads “To be confirmed”', () => {
  for (const t of [...EXAMPLES.map((e) => e.text), ...CORPUS.map((c) => c.text)]) {
    const r = analyze(t);
    const confirmedTitles = r.items.filter((i) => i.label === LABELS.CONFIRMED).map((i) => i.title);
    for (const f of composeBrief(r).fields) {
      if (f.value.startsWith(TBC)) continue;
      for (const line of f.value.split('\n')) {
        const hit = confirmedTitles.some((ti) => ti === line || ti.endsWith(line) || line === ti.replace(/^[^:]+: /, '') || line.split(' + ').every((p) => confirmedTitles.includes(p)));
        assert.ok(hit, `brief line “${line}” (${f.label}) is not backed by a confirmed item in: ${t}`);
      }
    }
  }
});

test('changing a label to Unclear removes it from the brief', () => {
  const r = analyze('We need a website with a contact page.');
  const items = r.items.map((i) => (i.category === 'pages' ? { ...i, label: LABELS.UNCLEAR } : i));
  assert.match(composeBrief(r, items).fields.find((f) => f.key === 'pages').value, /^To be confirmed/);
});

// ---------------------------------------------------------------- specific rules
test('tentative wording downgrades to Unclear', () => {
  const r = assertGrounded('We need a website. Maybe a blog later. Users should be able to sign up if possible.');
  assert.equal(find(r, (i) => /blog/i.test(i.quote)).label, LABELS.UNCLEAR);
  assert.equal(find(r, (i) => i.category === 'feature' && /sign up/i.test(i.quote)).label, LABELS.UNCLEAR);
  assert.equal(find(r, (i) => i.quote === 'website').label, LABELS.CONFIRMED);
});

test('client questions are not treated as confirmed requirements', () => {
  const r = analyze('We need a website. Can we also add a booking system?');
  assert.equal(find(r, (i) => /booking system/i.test(i.quote)).label, LABELS.UNCLEAR);
});

test('budget: exact, capped, approximate, range and qualitative', () => {
  const lab = (t) => analyze(`We need a website. ${t}`).items.find((i) => i.category === 'budget');
  assert.equal(lab('Budget is Rs 40,000.').label, LABELS.CONFIRMED);
  assert.equal(lab('Up to $500.').label, LABELS.CONFIRMED);
  assert.equal(lab('Around ₹25k.').label, LABELS.UNCLEAR);
  assert.equal(lab('Budget 2-3 lakh.').label, LABELS.UNCLEAR);
  assert.equal(lab('Our budget is tight.').label, LABELS.UNCLEAR);
  assert.equal(analyze('We have 5000 followers on Instagram and need a website.').items.filter((i) => i.category === 'budget' && i.label !== LABELS.MISSING).length, 0);
});

test('dates: exact date confirmed, ambiguous numeric date and relative dates unclear', () => {
  const lab = (t) => analyze(`Need a website ${t}.`).items.find((i) => i.category === 'deadline');
  assert.equal(lab('by 15 March 2027').label, LABELS.CONFIRMED);
  assert.equal(lab('by 2027-03-15').label, LABELS.CONFIRMED);
  assert.equal(lab('by 03/04/2027').label, LABELS.UNCLEAR);
  assert.equal(lab('by 25/12/2026').label, LABELS.CONFIRMED);
  assert.equal(lab('by next Friday').label, LABELS.UNCLEAR);
  assert.equal(lab('within 3 weeks').label, LABELS.CONFIRMED);
  assert.equal(lab('before Christmas').label, LABELS.UNCLEAR);
});

test('no false vague flags on common phrases', () => {
  const r = analyze('Best regards, Priya. Someone from our team will send something soon-ish? We need a website with a contact page.');
  const terms = r.items.filter((i) => i.term).map((i) => i.term.quote.toLowerCase());
  assert.ok(!terms.includes('best'));
  assert.ok(!terms.includes('some'));
});

test('project type detection: website, app and design', () => {
  assert.equal(analyze('Need a website for my salon').projectType, 'website');
  assert.equal(analyze('Need an Android app for my gym').projectType, 'app');
  assert.equal(analyze('Need a logo and business cards').projectType, 'design');
});

test('page count conflict: “3 pages” but four named', () => {
  const r = analyze('We need a 3 pages website: home, about, services and contact.');
  assert.ok(r.conflicts.some((k) => /Page count/.test(k.title)));
});

// ---------------------------------------------------------------- questions
test('questions are capped, ranked by priority and quote the client', () => {
  for (const t of [...EXAMPLES.map((e) => e.text), ...CORPUS.map((c) => c.text)]) {
    const r = analyze(t);
    const q = generateQuestions(r);
    assert.ok(q.main.length <= MAIN_QUESTIONS);
    const all = [...q.main, ...q.more];
    for (let i = 1; i < all.length; i++) assert.ok(all[i - 1].priority >= all[i].priority, 'questions must be sorted by priority');
    for (const x of all) {
      for (const m of x.text.matchAll(/“([^”]+)”/g)) assert.ok(t.includes(m[1]), `question quotes text not in the request: “${m[1]}”`);
    }
  }
});

test('blocking questions (deadline/budget/pages) come before style questions', () => {
  const q = generateQuestions(analyze('Build a modern website quickly'));
  const ids = [...q.main, ...q.more].map((x) => x.id);
  assert.ok(ids.indexOf('deadline') < ids.indexOf('style'));
  assert.ok(ids.indexOf('budget') < ids.indexOf('style'));
});

test('exports contain the TBC marker and numbered questions', () => {
  const r = analyze('Build a modern website quickly');
  const b = composeBrief(r);
  const md = briefToMarkdown(b.fields, b.checklist.map((t) => ({ text: t, done: false })), { questions: ['Q1?', 'Q2?'], quote: r.text });
  assert.match(md, /To be confirmed/);
  assert.match(md, /1\. Q1\?/);
  assert.match(md, /> Build a modern website quickly/);
  assert.match(questionsToMessage(['A?', 'B?']), /^Hi,.*\n\n1\. A\?\n2\. B\?/s);
});

// ---------------------------------------------------------------- corpus expectations
test('corpus: expected confirmed quotes, unclear terms and missing slots', () => {
  for (const c of CORPUS) {
    const r = analyze(c.text);
    const conf = r.items.filter((i) => i.label === LABELS.CONFIRMED).map((i) => i.quote);
    const unc = r.items.filter((i) => i.label === LABELS.UNCLEAR).map((i) => (i.term ? i.term.quote : i.quote));
    const miss = r.items.filter((i) => i.label === LABELS.MISSING).map((i) => i.slot);
    for (const q of c.confirmed || []) assert.ok(conf.includes(q), `[${c.id}] expected confirmed “${q}”; got ${JSON.stringify(conf)}`);
    for (const q of c.unclear || []) assert.ok(unc.includes(q), `[${c.id}] expected unclear “${q}”; got ${JSON.stringify(unc)}`);
    for (const s of c.missing || []) assert.ok(miss.includes(s), `[${c.id}] expected missing slot ${s}; got ${JSON.stringify(miss)}`);
    for (const q of c.notConfirmed || []) assert.ok(!conf.includes(q), `[${c.id}] “${q}” must not be confirmed`);
  }
});
