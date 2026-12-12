// BriefReady analysis engine.
// Pure, deterministic, dependency-free. Runs in the browser and in Node (for tests).
// Core rule: every Confirmed or Unclear item carries a quote that must equal
// source.slice(start, end). Items that fail this check are dropped (see verify()).

export const LABELS = { CONFIRMED: 'confirmed', UNCLEAR: 'unclear', MISSING: 'missing' };
export const MAX_CHARS = 5000;
export const MAIN_QUESTIONS = 7;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
const cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

function* matchAll(re, text) {
  const r = new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g');
  let m;
  while ((m = r.exec(text)) !== null) {
    if (m[0].length === 0) { r.lastIndex++; continue; }
    yield m;
  }
}

/** Trim whitespace, leading conjunctions and trailing punctuation from [start,end). */
function tidySpan(text, start, end) {
  let s = start, e = end;
  const lead = /^(?:\s+|(?:and|but|also|so|plus|then|or)\b\s*|[,;:\-–—]\s*)/i;
  for (let guard = 0; guard < 6; guard++) {
    const m = lead.exec(text.slice(s, e));
    if (!m || m[0].length === 0) break;
    s += m[0].length;
  }
  while (e > s && /[\s,;:.!?\-–—]/.test(text[e - 1])) e--;
  // keep a closing quote/bracket balanced if it is part of the phrase
  return { start: s, end: e };
}

function span(text, start, end) {
  const t = tidySpan(text, start, end);
  return { start: t.start, end: t.end, quote: text.slice(t.start, t.end) };
}

const overlaps = (a, b) => a.start < b.end && b.start < a.end;
const inside = (a, b) => a.start >= b.start && a.end <= b.end;

// ---------------------------------------------------------------------------
// 1. Segmentation: sentences and clauses with character offsets
// ---------------------------------------------------------------------------
const ABBREV = /(?:\b(?:rs|e\.g|i\.e|etc|approx|no|mr|mrs|ms|dr|st|vs|inc|ltd|co)|\d)$/i;

export function segment(text) {
  const sentences = [];
  let start = 0;
  const re = /([.!?]+)(?=\s|$)|\n+/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    const endPunct = m.index + m[0].length;
    if (m[1] === '.' && ABBREV.test(text.slice(Math.max(0, m.index - 6), m.index))) {
      // "Rs." / "etc." / "4." are not sentence ends unless followed by newline or a capital + space pattern
      const next = text.slice(endPunct, endPunct + 3);
      if (!/^\s*\n/.test(next) && !/^\s+[A-Z]/.test(next)) continue;
      if (/\d$/.test(text.slice(0, m.index)) && /^\d/.test(text.slice(endPunct))) continue;
    }
    pushSentence(text, start, endPunct, sentences);
    start = endPunct;
  }
  pushSentence(text, start, text.length, sentences);

  const clauses = [];
  for (const s of sentences) {
    const body = text.slice(s.start, s.end);
    const cut = /;|,\s*(?=(?:and|but|or|so|also|plus|then)\b)|\s+but\s+|,\s*(?=(?:we|i|you|it|they|customers|users|visitors|the (?:site|website|app))\b(?!\s+(?:and|or)\b))/gi;
    let cs = 0, c;
    while ((c = cut.exec(body)) !== null) {
      pushClause(text, s, s.start + cs, s.start + c.index, clauses);
      cs = c.index + c[0].length;
    }
    pushClause(text, s, s.start + cs, s.end, clauses);
  }
  return { sentences, clauses };
}

function pushSentence(text, start, end, out) {
  const t = tidySpan(text, start, end);
  if (t.end > t.start) {
    // keep "?" information for question detection
    const raw = text.slice(start, end).trim();
    out.push({ start: t.start, end: t.end, text: text.slice(t.start, t.end), isQuestion: /\?\s*$/.test(raw) });
  }
}
function pushClause(text, sentence, start, end, out) {
  const t = tidySpan(text, start, end);
  if (t.end > t.start) out.push({ start: t.start, end: t.end, text: text.slice(t.start, t.end), sentence });
}

// ---------------------------------------------------------------------------
// 2. Lexicons
// ---------------------------------------------------------------------------
// Vague-term lexicon, grouped by what kind of decision they leave open.
// Sources of inspiration: ISO/IEC/IEEE 29148 requirements language criteria,
// Wiegers' "ambiguous terms to avoid", Femmer et al. "Requirements Smells".
export const VAGUE = {
  style: ['modern', 'sleek', 'clean', 'professional', 'beautiful', 'attractive', 'nice[- ]looking', 'good[- ]looking', 'cool', 'premium',
    'elegant', 'stylish', 'fresh', 'trendy', 'eye[- ]catching', 'stunning', 'minimal(?:ist|istic)?', 'polished', 'high[- ]quality', 'world[- ]class',
    'amazing', 'awesome', 'catchy', 'engaging', 'unique', 'creative', 'classy', 'vibrant', 'aesthetic', 'look good', 'looks good', 'pop', 'wow',
    'something like (?:apple|airbnb|amazon|stripe)', 'luxurious', 'fancy', 'cute', 'contemporary'],
  time: ['asap', 'jaldi', 'a\\.s\\.a\\.p\\.?', 'as soon as possible', 'quickly', 'quick(?! (?:question|call|chat|note|look))', 'fast(?![- ]loading)', 'soon', 'urgent(?:ly)?', 'at the earliest',
    'immediately', 'shortly', 'right away', 'rush(?:ed)?', 'in no time', 'yesterday', 'in a few (?:days|weeks)', 'in a couple of (?:days|weeks)',
    'as early as possible', 'tight deadline', 'short deadline'],
  ease: ['simpler', 'simple', 'easy(?:[- ]to[- ]use)?', 'user[- ]friendly', 'intuitive', 'straightforward', 'basic', 'seamless', 'smooth', 'hassle[- ]free',
    'not too complicated', 'nothing fancy', 'clutter[- ]free', 'lightweight'],
  scope: ['a few', 'some', 'several', 'many', 'various', 'a couple of', 'multiple', 'lots of', 'a lot of', 'a bunch of', 'enough', 'everything',
    'all the usual', 'the usual', 'standard features', 'typical', 'full[- ]fledged', 'complete solution', 'end[- ]to[- ]end', 'and more', 'whatever is needed'],
  hedge: ['maybe', 'perhaps', 'possibly', 'probably', 'might', 'if possible', 'nice to have', 'ideally', 'hopefully', 'tbd', 'not sure',
    'optional(?:ly)?', 'we\'ll see', 'later', 'in (?:the )?future', 'eventually', 'phase 2', 'down the line', 'at some point', 'kind of', 'sort of', 'or something', 'something like that'],
  open: ['etc\\.?', 'and so on', 'and stuff', 'or similar', 'things like', 'such as', 'and other(?:s| things)?', 'whatever else'],
  quality: ['convert(?:s)? better', 'more (?:sales|leads|conversions|traffic)', 'better engagement', 'go viral', 'seo(?! (?:friendly|optimi[sz]ed))', 'fast[- ]loading', 'loads fast', 'high[- ]performance', 'scalable', 'secure', 'robust', 'optimi[sz]ed', 'seo[- ]friendly', 'seo optimi[sz]ed',
    'cutting[- ]edge', 'state[- ]of[- ]the[- ]art', 'ai[- ]powered', 'smart', 'next[- ]gen', 'future[- ]proof', 'reliable', 'best'],
};
const VAGUE_RE = Object.fromEntries(
  Object.entries(VAGUE).map(([k, list]) => [k, new RegExp(`(?<![\\w-])(?:${list.join('|')})(?![\\w-])`, 'gi')]),
);
// false-positive guards
const VAGUE_EXCLUDE = [/\bbest regards\b/i, /\bsome(?:one|thing|how|times|where)\b/i];

const WORD_NUM = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, single: 1 };

const PAGE_STOP = new Set(['a', 'an', 'the', 'our', 'my', 'your', 'their', 'its', 'this', 'that', 'these', 'those', 'one', 'single', 'separate',
  'dedicated', 'new', 'simple', 'basic', 'nice', 'and', 'or', 'with', 'of', 'for', 'to', 'in', 'on', 'some', 'few', 'all', 'each', 'every',
  'main', 'also', 'plus', 'have', 'has', 'need', 'needs', 'want', 'wants', 'should', 'must', 'web', 'more', 'other', 'extra', 'static',
  'additional', 'couple', 'several', 'many', 'multiple', 'like', 'would', 'will', 'can', 'is', 'are', 'be', 'just', 'only', 'first', 'second',
  'modern', 'clean', 'good', 'great', 'proper', 'small', 'big', 'large', 'little', 'beautiful', 'professional', 'sleek', 'attractive', 'a few',
  'it', 'we', 'i', 'you', 'has', 'having', 'include', 'includes', 'including', 'add', 'create', 'make', 'build', 'design', 'two', 'three', 'four',
  'five', 'six', 'seven', 'eight', 'nine', 'ten', 'per', 'every', 'any', 'want', 'get', 'got', 'put', 'up']);

const DELIVERABLE_RE = /\b(e-?commerce (?:site|store|website|platform)|online (?:store|shop)|landing page|web ?app(?:lication)?|mobile app(?:lication)?|android app|ios app|iphone app|website|web ?site|webpage|(?:shopify|wordpress|wix|woocommerce|squarespace) (?:store|site|shop)|store front|storefront|site|app|logo|dashboard|admin panel|portal|blog|chat ?bot|newsletter|brochure|flyers?|posters?|banners?|business cards?|pitch deck|presentation|explainer video|promo(?:tional)? video|reels?|videos?|social media (?:posts?|creatives|campaign|content)|instagram posts?|brand(?:ing| identity| guidelines| kit)|packaging|menu card|catalogue|catalog|email template|api|chrome extension|plugin)\b/gi;

const FEATURE_NOUN_RE = /\b(contact (?:us )?form|enquiry form|inquiry form|feedback form|booking (?:system|form|calendar|engine)|appointment (?:booking|scheduling)|online (?:ordering|orders|booking|bookings|payments?|appointments)|payment gateway|shopping cart|add to cart|checkout|log ?in|sign ?up|user (?:accounts?|registration|profiles?)|member(?:ship)? (?:area|portal)|admin (?:panel|dashboard)|cms|content management|newsletter (?:sign ?up|subscription)|search (?:bar|function|feature|box)|live chat|chat ?bot|photo gallery|image gallery|gallery|portfolio section|testimonials?|customer reviews|ratings? and reviews|google maps?|location map|faq(?: section)?|multi[- ]?lingual|multi[- ]?language|language switcher|dark mode|push notifications|email notifications|sms notifications|notifications|order tracking|delivery tracking|wish ?list|product filters|filters|subscriptions?|invoices?|invoicing|event calendar|discussion forum|comments? section|social media (?:links|integration|feed)|instagram feed|whatsapp (?:button|chat|integration)|click[- ]to[- ]call|analytics|reports?|inventory management|coupon codes?|discount codes?|loyalty points|referral (?:program|system)|video calls?|file uploads?|downloadable (?:menu|brochure|pdf)|blog section|charts?|graphs?|export(?:s)? to (?:pdf|excel|csv)|pdf export|csv export|data export|sign ?-?up|signups?|pricing (?:page|table)|user roles|role[- ]based access|two[- ]factor|2fa|otp login|dark theme|qr codes?|ratings?|free and paid plans|paid plans|pricing plans|subscription plans|premium plans?|(?:a |location )?map(?= section|\b(?!\s+out))|banner slider|image slider|carousel|search filters?)\b/gi;

const COMMERCE_RE = /\b(order|orders|ordering|buy|purchase|sell|selling|shop|store|cart|checkout|e-?commerce|book(?:ing|ings)?|appointments?|subscri\w*|tickets?|donat\w*|pay(?:ment)?s?)\b/i;
const PAYMENT_RE = /\b(upi|razorpay|stripe|paypal|paytm|phonepe|google pay|gpay|card payments?|credit cards?|debit cards?|cash on delivery|cod|net ?banking|bank transfer|invoice)\b/i;
const INTEGRATION_RE = /\b(google sheets|excel|airtable|notion|slack|zapier|sap|power bi|tableau|hubspot crm|razorpay|stripe|paypal|upi|paytm|phonepe|google pay|gpay|whatsapp|instagram|facebook|linkedin|youtube|google maps|google analytics|google calendar|mailchimp|zoho|hubspot|calendly|zoom|shiprocket|twilio|salesforce|tally|quickbooks|sendgrid)\b/gi;
const TECH_RE = /\b(wordpress|shopify|wix|squarespace|webflow|woocommerce|react(?: native)?|next\.?js|vue|angular|flutter|kotlin|swift|django|laravel|php|node(?:\.?js)?|firebase|mongodb|mysql|postgres(?:ql)?|aws|figma|canva|framer|bubble)\b/gi;
const DEVICE_RE = /\b(mobile[- ]friendly|mobile[- ]responsive|fully responsive|responsive(?: design)?|mobile[- ]first|works (?:well )?on (?:mobile|phones?|all devices)|on (?:mobile|phones?) and (?:desktop|laptop|computer)s?|ios|iphone|ipad|android|play store|app store|desktop|tablets?|cross[- ]platform|all devices)\b/gi;
const LANGUAGE_RE = /\b(english|hindi|tamil|telugu|kannada|malayalam|marathi|bengali|bangla|gujarati|punjabi|urdu|odia|french|spanish|german|arabic|chinese|mandarin|japanese|bilingual|multi[- ]?lingual|two languages|multiple languages)\b/gi;
const DOMAIN_RE = /\b(domain(?: name)?|hosting|web host|hosted|server|godaddy|hostinger|bluehost|namecheap|vercel|netlify|cpanel)\b/i;
const SIGNOFF_RE = /\b(approv\w+|sign[- ]?off|signoff|final say|decision[- ]maker|acceptance criteria|(?:it'?s|it is|will be|counts as) done when|go[- ]live checklist|review and approve)\b/i;
const REVISION_RE = /\b((?:\d+|one|two|three|four|five|unlimited)\s+(?:rounds?\s+of\s+)?(?:revisions?|changes|iterations|rounds of changes|edits)|revisions?|rounds? of (?:changes|feedback))\b/i;
const MAINT_RE = /\b(maintenance|maintain(?:ed|ing)?|ongoing support|support after|after (?:the )?launch|update (?:it|the \w+|content) (?:ourselves|myself|on our own)|edit (?:it|the \w+|content) (?:ourselves|myself)|manage (?:it|the \w+) (?:ourselves|myself)|handover|hand over|training|annual (?:support|contract)|amc)\b/i;
const A11Y_RE = /\b(accessib(?:le|ility) (?:standards?|for)|accessibility|wcag|screen[- ]readers?|visually impaired|disabled users)\b/i;
const CONTENT_OBJ = /\b(text|content|copy|copywriting|wording|menu|prices?|descriptions?|articles?|blog posts?|information|details|bios?|about us|product (?:list|details|data)|catalogue|catalog)\b/i;
const ASSET_OBJ = /\b(logo|photos?|images?|pictures?|pics|brand(?:ing)?(?: guidelines| kit| colou?rs)?|colou?rs|fonts?|videos?|graphics|icons|illustrations)\b/i;

const MONTH = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const EVENTS = '(?:diwali|deepavali|christmas|xmas|eid|holi|new year(?:\'s)?|black friday|navratri|dussehra|ganesh chaturthi|pongal|onam|sankranti|easter|thanksgiving|ramadan|the launch|our launch|launch day|the event|our event|the wedding|our wedding|the season|the festive season|festive season|the holidays|the holiday season|summer|winter|monsoon|the exhibition|the expo|the conference|the opening|our opening|the inauguration|admissions?(?: season)?|exams?|the semester|semester|demo day|our demo day|the demo|our demo|investor meeting|the pitch|our pitch|the fair|the sale|our sale|the festival|festival)';

// ---------------------------------------------------------------------------
// 3. Extraction
// ---------------------------------------------------------------------------
export function analyze(rawText, opts = {}) {
  const text = typeof rawText === 'string' ? rawText.slice(0, MAX_CHARS) : '';
  const seg = segment(text);
  const items = [];
  let n = 0;
  const add = (it) => { it.id = `i${++n}`; items.push(it); return it; };
  const clauseOf = (pos) => seg.clauses.find((c) => pos >= c.start && pos < c.end) || null;
  const hedgeIn = (str) => {
    for (const m of matchAll(VAGUE_RE.hedge, str)) return m[0];
    return null;
  };

  // 3.0 Client context ("We run a small bakery in Pune")
  for (const m of matchAll(/\b(?:we(?:'re| are)|we (?:run|own|have|manage)|i(?:'m| am)|i (?:run|own|have|manage)|our (?:company|business|startup|shop|store|restaurant|cafe|café|clinic|bakery|school|college|agency|brand|ngo|firm|salon|gym|studio|hotel|club|team) (?:is|are|sells|makes|offers|provides))\s+(?:a|an|the)?\s*[^.!?\n,]*?(?=\s+and\s+(?:we\s+|i\s+)?(?:need|want|would|are|am|looking|require)|[.!?\n,;]|$)/gi, text)) {
    const sp = span(text, m.index, m.index + m[0].length);
    if (sp.quote.split(/\s+/).length < 3) continue;
    if (/\b(?:looking|need|want|planning|hoping|thinking|going)\b/i.test(sp.quote)) continue;
    if (ASSET_OBJ.test(sp.quote) || CONTENT_OBJ.test(sp.quote) || DOMAIN_RE.test(sp.quote)) continue;
    add({ label: LABELS.CONFIRMED, category: 'context', title: cap(sp.quote), ...sp, reason: 'Stated by the client.' });
    break;
  }

  // 3.1 Deliverables (what is being made)
  const deliverables = [];
  for (const m of matchAll(DELIVERABLE_RE, text)) {
    let word = m[1].toLowerCase().replace(/\s+/g, ' ');
    // "app" inside "web app" etc. is already matched as a longer alternative
    if (word === 'blog' && /\b(?:blog (?:posts?|section|page))\b/i.test(text.slice(m.index, m.index + 20))) continue;
    if (word === 'site' && /\b(?:on|job|construction|camp|work|building|test)\s+site\b|\bsite (?:visit|survey|engineer|manager|office)/i.test(text.slice(Math.max(0, m.index - 14), m.index + 16))) continue;
    if (/^banners?$/.test(word) && /^banners?\s*(?:slider|image|section|carousel|area)|with (?:a )?banner/i.test(text.slice(Math.max(0, m.index - 10), m.index + 20))) continue;
    if (word === 'newsletter' && /^newsletter\s*(?:sign ?-?up|subscription|form)/i.test(text.slice(m.index, m.index + 30))) continue;
    if (word === 'api' && !/\b(?:build|create|develop|need|want)\b[^.]*\bapi\b/i.test(text)) continue;
    if (/^(?:video|presentation|newsletter|portal|reports?)$/.test(word) && deliverables.length && !/\b(?:need|want|make|create|design|produce|build)\b/i.test(clauseOf(m.index)?.text || '')) continue;
    const norm = normaliseDeliverable(word);
    if (deliverables.some((d) => d.norm === norm)) continue;
    const dc = clauseOf(m.index);
    const asked = deliverables.length > 0 && dc && dc.sentence.isQuestion;
    const it = add({ label: asked ? LABELS.UNCLEAR : LABELS.CONFIRMED, category: 'deliverable', title: norm, ...span(text, m.index, m.index + m[0].length),
      reason: asked ? 'Asked as a question, not stated as a requirement.' : 'Named directly in the request.', tentative: asked || undefined, clause: asked ? dc.text : undefined });
    it.norm = norm;
    deliverables.push(it);
  }
  const projectType = detectProjectType(deliverables, text);

  // 3.2 Pages / screens
  const pages = [];
  const pageWord = projectType === 'app' ? 'screen' : 'page';
  for (const m of matchAll(/\b(home ?page|landing page|pages?|screens?)\b/gi, text)) {
    const kw = m[1].toLowerCase();
    if (kw === 'landing page' && deliverables.some((d) => d.norm === 'Landing page' && d.start === m.index)) continue;
    if (/^home ?page$/.test(kw) || kw === 'landing page') {
      const name = kw.startsWith('home') ? 'Home' : 'Landing';
      let st = m.index;
      const det = /(?:\b(?:a|an|the|our)\s+)$/i.exec(text.slice(Math.max(0, st - 5), st));
      if (det) st -= det[0].length;
      addPage(name, st, m.index + m[0].length);
      continue;
    }
    // look back up to 3 words for a page name
    const before = text.slice(Math.max(0, m.index - 60), m.index);
    const words = [];
    let cursor = before;
    let consumed = 0;
    for (let k = 0; k < 3; k++) {
      const w = /([A-Za-z][\w'&-]*)\s+$/.exec(cursor);
      if (!w) break;
      const lw = w[1].toLowerCase();
      if (PAGE_STOP.has(lw) || /^\d/.test(lw)) break;
      words.unshift(w[1]);
      consumed += w[0].length;
      cursor = cursor.slice(0, w.index);
    }
    if (!words.length) {
      // a count: "5 pages", "three pages", "a single page"
      const cnt = /(\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|single)\s*(?:-\s*)?(?:\w+\s+)?$/i.exec(before);
      if (cnt && /pages?|screens?/i.test(kw)) {
        const raw = cnt[1].toLowerCase();
        const num = /^\d+$/.test(raw) ? +raw : WORD_NUM[raw];
        const st = m.index - (before.length - cnt.index);
        const sp = span(text, st, m.index + m[0].length);
        add({ label: LABELS.CONFIRMED, category: 'pages', title: `${num} ${pageWord}${num === 1 ? '' : 's'} in total`, ...sp, count: num, reason: 'Number of pages stated by the client.' });
      }
      continue;
    }
    let st = m.index - consumed;
    const det = /(?:\b(?:a|an|the|our)\s+)$/i.exec(text.slice(Math.max(0, st - 5), st));
    if (det) st -= det[0].length;
    const name = words.join(' ');
    if (/^(?:web|the|same|next|this|that|facebook|instagram|linkedin|google|social)$/i.test(name)) continue;
    addPage(name, st, m.index + m[0].length);
  }
  function addPage(name, st, en) {
    // optional descriptive tail: "a contact page with our WhatsApp number"
    const tail = /^\s+(?:with|showing|that shows|listing|for|where|including|containing|which (?:has|shows|lists))\s+[^,;.!?\n]*?(?=\s+and\s+(?:a|an|the)\s|,|;|[.!?](?:\s|$)|\n|$)/i.exec(text.slice(en));
    const end = tail ? en + tail[0].length : en;
    const sp = span(text, st, end);
    const key = name.toLowerCase().replace(/\s+us$/, '');
    if (pages.some((p) => p.key === key)) return;
    const detail = tail ? tail[0].trim() : '';
    const it = add({ label: LABELS.CONFIRMED, category: 'pages', title: `${cap(name)} ${pageWord}${detail ? ' ' + detail.replace(/\bour\b/gi, 'the client\'s') : ''}`, ...sp, reason: `${cap(pageWord)} named by the client.` });
    it.key = key;
    pages.push(it);
  }
  // "a gallery, about me and contact pages"
  for (const m of matchAll(/\b(pages|screens|sections)\b/gi, text)) {
    const c = clauseOf(m.index);
    if (!c) continue;
    const before = text.slice(c.start, m.index);
    if (!/(?:,|\band\b|&)/.test(before)) continue;
    const segs = [];
    const re = /([^,&]+?)(?:\s*,\s*(?:and\s+)?|\s+and\s+|\s*&\s*|$)/g;
    let sm;
    while ((sm = re.exec(before)) !== null && sm[0].length) segs.push({ t: sm[1], at: c.start + sm.index });
    if (segs.length < 2) continue;
    const found = [];
    for (let k = segs.length - 1; k >= 0; k--) {
      let t = segs[k].t; let at = segs[k].at;
      const lead = /^.*\b(?:with|including|like|has|have|having|for|need|needs|want|wants|:)\s+/i.exec(t);
      if (lead) { at += lead[0].length; t = t.slice(lead[0].length); }
      const det = /^(?:a|an|the|our|my)\s+/i.exec(t);
      if (det) { at += det[0].length; t = t.slice(det[0].length); }
      t = t.trim();
      const w = t.split(/\s+/);
      if (!t || w.length > 3 || w.some((x) => PAGE_STOP.has(x.toLowerCase()) && !/^(?:me|us)$/i.test(x))) break;
      found.unshift({ name: t, at });
      if (lead) break;
    }
    if (found.length < 2) continue;
    for (const f of found) {
      const key = f.name.toLowerCase().replace(/\s+(?:us|me)$/, '');
      if (pages.some((p) => p.key === key)) continue;
      const sp = span(text, f.at, f.at + f.name.length);
      const it = add({ label: LABELS.CONFIRMED, category: 'pages', title: `${cap(f.name)} ${pageWord}`, ...sp, reason: `${cap(pageWord)} listed by the client.` });
      it.key = key;
      pages.push(it);
    }
  }

  // list form: "pages like home, about, services and contact"
  for (const m of matchAll(/\b(?:pages?|screens?|sections?)\s*(?::|-|–|like|such as|including|for|-\s*)\s*((?:[A-Za-z][\w&' -]{1,25}?)(?:\s*(?:,|\/|&|\band\b)\s*[A-Za-z][\w&' -]{1,25}?)+)(?=[.!?;\n)]|$)/gi, text)) {
    const listStart = m.index + m[0].indexOf(m[1]);
    for (const part of matchAll(/[A-Za-z][\w&' -]*?(?=\s*(?:,|\/|&|\band\b|$))/g, m[1])) {
      const name = part[0].trim().replace(/^(?:and|the|a|an)\s+/i, '');
      if (!name || name.length < 2 || /^(?:etc|more|others?|so on)$/i.test(name)) continue;
      const st = listStart + part.index;
      const sp = span(text, st, st + part[0].length);
      const key = name.toLowerCase().replace(/\s+us$/, '').replace(/\s+page$/, '');
      if (pages.some((p) => p.key === key)) continue;
      const it = add({ label: LABELS.CONFIRMED, category: 'pages', title: `${cap(name.replace(/\s+page$/i, ''))} ${pageWord}`, ...sp, reason: `${cap(pageWord)} listed by the client.` });
      it.key = key;
      pages.push(it);
    }
  }

  // list after "website with ...": "a website with about us, services, doctors, gallery, contact etc."
  for (const m of matchAll(/\b(?:website|web ?site|site|app)(?:\s+(?:with|having|including|that has|containing|which has)|\s*:)\s+((?:[A-Za-z][\w&' -]{1,25}?)(?:\s*(?:,|\/|&)\s*[A-Za-z][\w&' -]{1,25}?){2,}(?:\s*(?:,|\band\b|&)\s*[A-Za-z][\w&' -]{1,25}?)?)(?=\s*(?:,?\s*etc\b|[.!?;\n)]|$))/gi, text)) {
    const listStart = m.index + m[0].lastIndexOf(m[1]);
    for (const part of matchAll(/[A-Za-z][\w&' -]*?(?=\s*(?:,|\/|&|\band\b|$))/g, m[1])) {
      const name = part[0].trim().replace(/^(?:and|the|a|an)\s+/i, '');
      if (!name || name.length < 2 || /^(?:etc|more|others?|so on)$/i.test(name) || name.split(/\s+/).length > 3) continue;
      if (/\b(?:form|booking|payment|login|cart|checkout|search|chat|map|newsletter|notification)\b/i.test(name)) continue;
      const st = listStart + part.index;
      const sp = span(text, st, st + part[0].length);
      const key = name.toLowerCase().replace(/\s+us$/, '').replace(/\s+page$/, '');
      if (pages.some((p) => p.key === key)) continue;
      const it = add({ label: LABELS.CONFIRMED, category: 'pages', title: `${cap(name.replace(/\s+page$/i, ''))} ${pageWord}`, ...sp, reason: `Listed as part of the ${projectType === 'app' ? 'app' : 'website'}.` });
      it.key = key;
      pages.push(it);
    }
  }

  // "landing page + pricing + signup" lists
  for (const m of matchAll(/(?:^|[\s:,])((?:[A-Za-z][\w'-]*(?:\s+[A-Za-z][\w'-]*){0,2})(?:\s*\+\s*[A-Za-z][\w'-]*(?:\s+[A-Za-z][\w'-]*){0,2}){1,})/g, text)) {
    const listStart = m.index + m[0].indexOf(m[1]);
    for (const part of matchAll(/[A-Za-z][\w' -]*?(?=\s*(?:\+|$))/g, m[1])) {
      const name = part[0].trim().replace(/^(?:a|an|the)\s+/i, '');
      if (!name || name.split(/\s+/).length > 3) continue;
      const st = listStart + part.index + (part[0].length - part[0].trimStart().length);
      const sp = span(text, st, st + part[0].trim().length);
      if (items.some((it) => overlaps(it, sp))) continue;
      if (FEATURE_NOUN_RE.test(name)) { FEATURE_NOUN_RE.lastIndex = 0; continue; } // handled as a feature below
      if ([LANGUAGE_RE, TECH_RE, INTEGRATION_RE, DEVICE_RE].some((re) => { re.lastIndex = 0; const hit = new RegExp(`^(?:${re.source})$`, 'i').test(name); return hit; })) continue;
      FEATURE_NOUN_RE.lastIndex = 0;
      const key = name.toLowerCase().replace(/\s+page$/, '');
      if (pages.some((p) => p.key === key)) continue;
      const it = add({ label: LABELS.CONFIRMED, category: 'pages', title: `${cap(name.replace(/\s+page$/i, ''))} ${pageWord}`, ...sp, reason: `Listed by the client.` });
      it.key = key;
      pages.push(it);
    }
  }

  // bullet or numbered lines: "1. Home page with banner slider", "- About us"
  if (projectType !== 'design') {
    for (const m of matchAll(/^[ \t]*(?:[-*•▪◦]|\d{1,2}[.)])[ \t]+([^\n]+)$/gm, text)) {
      const lineStart = m.index + m[0].indexOf(m[1]);
      const head = /^([A-Za-z][\w&'/ -]*?)(?=\s*(?:\(|\bwith\b|\s[-–—:]\s|,|\.|$))/i.exec(m[1]);
      if (!head) continue;
      const name = head[1].trim().replace(/\s+(?:page|section|screen)$/i, '');
      const words = name.split(/\s+/);
      if (words.length > 4 || words.some((w) => /^(?:should|must|need|needs|will|can|is|are|be|have|has)$/i.test(w))) continue;
      if ([DEVICE_RE, TECH_RE, INTEGRATION_RE, LANGUAGE_RE, DOMAIN_RE, FEATURE_NOUN_RE].some((re) => new RegExp(re.source, 'i').test(name))) continue;
      if (Object.values(VAGUE_RE).some((re) => new RegExp(`^(?:${re.source})$`, 'i').test(name))) continue;
      const key = name.toLowerCase().replace(/\s+(?:us|me)$/, '');
      if (pages.some((p) => p.key === key || inside({ start: lineStart, end: lineStart + 1 }, p))) continue;
      const sp = span(text, lineStart, lineStart + head[1].trim().length);
      const it = add({ label: LABELS.CONFIRMED, category: 'pages', title: `${cap(name)} ${pageWord}`, ...sp, reason: 'Listed as a line in the client\'s requirements.' });
      it.key = key;
      pages.push(it);
    }
  }

  // reference products: "an app like Swiggy", "similar to airbnb.com"
  for (const m of matchAll(/\b(?:like|similar to|inspired by|same as|clone of|just like|something like)\s+((?:[A-Z][\w.&'-]*|[a-z][\w-]*\.(?:com|in|io|co|app))(?:\s+[A-Z][\w.&'-]*)?)/g, text)) {
    const sp = span(text, m.index, m.index + m[0].length);
    if (/^(?:I|We|You|It|This|That|The|A|An)$/.test(m[1])) continue;
    add({ label: LABELS.UNCLEAR, category: 'reference', title: `Reference: ${m[1]}`, ...sp, refName: m[1],
      reason: 'A reference product, not a specification: which parts of it are needed?' });
  }
  // existing site / redesign
  for (const m of matchAll(/\b(?:https?:\/\/|www\.)[^\s,)<>"']+[^\s,)<>"'.]/gi, text)) {
    add({ label: LABELS.CONFIRMED, category: 'reference', title: `Link: ${m[0]}`, ...span(text, m.index, m.index + m[0].length), reason: 'Link shared by the client (existing site or reference).' });
  }
  for (const m of matchAll(/\b(?:redesign|re-design|revamp|rebuild|re-build|refresh|modernise|modernize|migrate|redo|update|improve)\s+(?:of\s+)?(?:our|my|the|an?)\s+(?:existing\s+|current\s+|old\s+)?(?:[\w-]+\s+){0,2}?(?:website|site|store|shop|app|logo|brand)\b/gi, text)) {
    const sp = span(text, m.index, m.index + m[0].length);
    const c = clauseOf(m.index);
    add({ label: c && c.sentence.isQuestion ? LABELS.UNCLEAR : LABELS.CONFIRMED, category: 'scope', title: `Work on an existing product: ${sp.quote}`, ...sp,
      reason: 'The client already has something; what to keep, change and migrate must be agreed.', redesign: true });
  }

  // 3.3 Features
  const ACTOR = '(?:users?|customers?|visitors?|clients?|people|members?|students?|patients?|parents?|buyers?|guests?|admins?|staff|employees|teachers?|vendors?|sellers?|we|i|they|everyone|anyone)';
  const RESP_VERBS = /^(?:provide|send|share|supply|write|give|handle|take care of|prepare|upload|deliver|arrange|buy|purchase|pay|create|design|need|want|have|run|own|are|am|be)\b/i;
  for (const c of seg.clauses) {
    let m = new RegExp(`(?:\\b(${ACTOR})\\s+)?(?:should|must|need to|needs to|will|has to|have to|would|could)\\s+be\\s+able\\s+to\\s+(.+)`, 'i').exec(c.text)
      || new RegExp(`\\b(?:allow(?:s|ing)?|let(?:s|ting)?|enable(?:s)?|help(?:s)?)\\s+(${ACTOR}|them|people)\\s+(?:to\\s+)?(.+)`, 'i').exec(c.text)
      || new RegExp(`\\b(${ACTOR})\\s+(?:can|could|should|must|will|may)\\s+(?!be\\b|also be\\b)(?:also\\s+)?(.+)`, 'i').exec(c.text)
      || new RegExp(`\\b(?:a way for|option for|ability for)\\s+(${ACTOR})\\s+to\\s+(.+)`, 'i').exec(c.text)
      || new RegExp(`(?:^|\\b(?:where|so|and|that)\\s+)(?:the\\s+)?(users?|customers?|visitors?|clients?|members?|students?|patients?|parents?|buyers?|guests?|admins?|staff|employees|teachers?|vendors?|sellers?|people)\\s+((?:order|book|pay|see|view|browse|get|receive|track|upload|download|log in|login|sign up|register|chat|search|leave|rate|review|share|apply|submit|buy|create|edit|manage|add|check|compare|filter|subscribe|donate|reserve|schedule|cancel|message|contact|enquire|post|comment|watch|read|play|join|vote|pick|select|customi[sz]e)\\b.+)`, 'i').exec(c.text);
    if (!m) continue;
    const actor = (m[1] || '').toLowerCase();
    const action = m[2].trim();
    if (/^(?:we|i)$/.test(actor) && RESP_VERBS.test(action)) continue; // responsibility, not a feature
    if (/^(?:we|i)$/.test(actor) && !/\b(?:update|edit|change|manage|add|see|view|track|download|log ?in|post|publish|upload|respond|reply)\b/i.test(action)) continue;
    if (/^they$/.test(actor) && !/\b(?:order|book|buy|pay|contact|see|view|browse|search|sign|log|download|track|chat|register|apply|submit|leave|read|watch|share)\b/i.test(action)) continue;
    const sp = { start: c.start, end: c.end, quote: c.text };
    const who = actor && !/^(?:we|i)$/.test(actor) ? actor : (actor ? 'the client' : 'users');
    const title = `${cap(who)} can ${action.replace(/[.!?]+$/, '')}`;
    const isQ = c.sentence.isQuestion;
    const hedge = hedgeIn(c.text);
    add({
      label: isQ || hedge ? LABELS.UNCLEAR : LABELS.CONFIRMED, category: 'feature', title, ...sp,
      reason: isQ ? 'Asked as a question, not stated as a requirement.' : hedge ? `Stated tentatively (“${hedge}”).` : 'Stated as something the product must do.',
      tentative: !!(isQ || hedge),
    });
  }
  for (const m of matchAll(FEATURE_NOUN_RE, text)) {
    const sp = span(text, m.index, m.index + m[0].length);
    if (items.some((it) => it.category === 'feature' && overlaps(it, sp))) continue;
    if (items.some((it) => it.category === 'pages' && inside(sp, it))) continue;
    if (items.some((it) => it.category === 'deliverable' && overlaps(it, sp))) continue;
    if (/^(?:reports?|invoices?|subscriptions?|filters|notifications|analytics|gallery|log ?in|ratings?|charts?|graphs?)$/i.test(m[1]) && !/\b(?:need|want|should|must|with|have|include|add|show|send|allow|let|enable|and)\b|[+,]/i.test(clauseOf(m.index)?.text || '')) continue;
    const c = clauseOf(m.index);
    const isQ = c?.sentence.isQuestion;
    const hedge = c ? hedgeIn(c.text) : null;
    const noun = m[1].replace(/\s+/g, ' ');
    if (items.some((it) => it.category === 'feature' && it.title.toLowerCase() === cap(noun).toLowerCase())) continue;
    add({
      label: isQ || hedge ? LABELS.UNCLEAR : LABELS.CONFIRMED, category: 'feature', title: cap(noun), ...sp,
      reason: isQ ? 'Asked as a question, not stated as a requirement.' : hedge ? `Stated tentatively (“${hedge}”).` : 'Feature named in the request.',
      tentative: !!(isQ || hedge),
    });
  }

  // 3.4 Responsibilities
  const CLIENT_RESP = /\b(?:we(?:'ll| will| would| can| shall| are going to| will be able to)?|i(?:'ll| will| can| shall)?|our (?:team|staff|designer|marketing team|developer)(?: will| can)?)\s+(?:also\s+|then\s+|happily\s+)?(provide|send|share|supply|write|give|handle|take care of|prepare|upload|arrange|buy|purchase|pay for|create|design|email|mail|forward|hand over)\b[^.!?;\n]*/gi;
  for (const m of matchAll(CLIENT_RESP, text)) {
    const pre = text.slice(Math.max(0, m.index - 12), m.index);
    if (/\b(?:can|could|would)\s+$/i.test(pre)) continue; // "could we provide" etc.
    const subj = m[0].slice(0, 3).toLowerCase();
    if (/^(?:we |i |our)/.test(subj) && !/(?:'ll|will|would|can|shall|going to|able to)\b/i.test(m[0].slice(0, 40)) && !/^(?:we|i)\s+(?:provide|send|share|supply|handle|take care of)/i.test(m[0])) {
      // bare "we create cakes" is context, not a responsibility
      continue;
    }
    const sp = span(text, m.index, m.index + m[0].length);
    const c = clauseOf(m.index);
    const hedge = hedgeIn(sp.quote) || (c && hedgeIn(c.text));
    const obj = sp.quote.replace(/^.*?\b(?:provide|send|share|supply|write|give|handle|take care of|prepare|upload|arrange|buy|purchase|pay for|create|design|email|mail|forward|hand over)\b\s*/i, '');
    add({
      label: hedge ? LABELS.UNCLEAR : LABELS.CONFIRMED, category: 'responsibility', party: 'client',
      title: `Client ${verbFrom(sp.quote)} ${obj}`.trim(), ...sp,
      reason: hedge ? `Commitment is tentative (“${hedge}”).` : 'The client says they will do this.',
      covers: coverage(sp.quote),
    });
  }
  for (const m of matchAll(/\b(?:the\s+|all\s+(?:the\s+)?)?(content|text|copy|photos?|images?|pictures|logo|menu|prices|videos?|product (?:photos|details|descriptions))\s+(?:we(?:'ll| will| can| shall)?|i(?:'ll| will| can| shall)?|our team will)\s+(?:also\s+)?(write|provide|send|share|supply|give|handle|prepare|create|shoot|take)\b[^.!?;\n]*/gi, text)) {
    const sp = span(text, m.index, m.index + m[0].length);
    if (items.some((it) => it.category === 'responsibility' && overlaps(it, sp))) {
      const old = items.find((it) => it.category === 'responsibility' && overlaps(it, sp));
      items.splice(items.indexOf(old), 1);
    }
    add({ label: LABELS.CONFIRMED, category: 'responsibility', party: 'client', title: `Client ${verbFrom(m[2])} the ${m[1].toLowerCase()}`, ...sp, reason: 'The client says they will do this.', covers: coverage(sp.quote) });
  }
  for (const m of matchAll(/\b(?:we|i)\s+(?:already\s+)?(?:have|own|got|bought)\s+(?:a|an|the|our|my|all the|all our)?\s*([^.!?;\n,]*?\b(?:logo|domain|hosting|content|photos?|images?|pictures|brand guidelines|branding|menu|text|copy|videos?|server|colou?rs|fonts?|designs?|figma)\b[^.!?;\n,]*)/gi, text)) {
    const sp = span(text, m.index, m.index + m[0].length);
    if (items.some((it) => it.category === 'responsibility' && overlaps(it, sp))) continue;
    add({ label: LABELS.CONFIRMED, category: 'responsibility', party: 'client', title: `Client already has ${m[1].replace(/\balready\b/gi, '').replace(/\s+/g, ' ').trim()}`, ...sp, reason: 'The client says this already exists.', covers: coverage(sp.quote) });
  }
  for (const m of matchAll(/\b(?:the\s+|our\s+|my\s+)?(logo|photos|images|pictures|content|text|copy|menu|brand guidelines|videos)\s+(?:is|are|will be)\s+(ready|attached|provided|done|available|sent)\b[^.!?;\n]*/gi, text)) {
    const sp = span(text, m.index, m.index + m[0].length);
    if (items.some((it) => it.category === 'responsibility' && overlaps(it, sp))) continue;
    add({ label: LABELS.CONFIRMED, category: 'responsibility', party: 'client', title: `${cap(m[1])} ${m[2] === 'ready' || m[2] === 'done' || m[2] === 'available' ? 'ready from client' : 'provided by client'}`, ...sp, reason: 'Stated by the client.', covers: coverage(sp.quote) });
  }
  for (const m of matchAll(/\b(?:you(?:'ll| will| should| need to| must| can| would| have to)|need you to|want you to|expect you to)\s+(?:also\s+)?(provide|write|handle|take care of|design|create|set up|setup|host|buy|purchase|manage|maintain|source|find|register|arrange|shoot|photograph|translate)\b[^.!?;\n]*/gi, text)) {
    const sp = span(text, m.index, m.index + m[0].length);
    const c = clauseOf(m.index);
    const isQ = c?.sentence.isQuestion;
    const hedge = hedgeIn(sp.quote);
    const obj = sp.quote.replace(/^.*?\b(?:provide|write|handle|take care of|design|create|set up|setup|host|buy|purchase|manage|maintain|source|find|register|arrange|shoot|photograph|translate)\b\s*/i, '');
    add({
      label: isQ || hedge ? LABELS.UNCLEAR : LABELS.CONFIRMED, category: 'responsibility', party: 'builder',
      title: `Builder to ${m[1].toLowerCase()} ${obj}`.trim(), ...sp,
      reason: isQ ? 'Asked as a question.' : hedge ? `Tentative (“${hedge}”).` : 'The client expects the builder to do this.',
      covers: coverage(sp.quote),
    });
  }

  // 3.5 Dates and deadlines
  const dateItems = [];
  const addDate = (st, en, label, title, reason, extra = {}) => {
    const sp = span(text, st, en);
    if (dateItems.some((d) => overlaps(d, sp))) return;
    dateItems.push(add({ label, category: 'deadline', title, ...sp, reason, ...extra }));
  };
  const LEAD = '(?:(?:by|before|on|until|till|no later than|latest by|deadline(?: is)?:?|due|launch(?:ing)? on|live (?:by|on|before))\\s+(?:the\\s+)?)?';
  for (const m of matchAll(new RegExp(`\\b${LEAD}(\\d{4})-(\\d{2})-(\\d{2})\\b`, 'gi'), text)) addDate(m.index, m.index + m[0].length, LABELS.CONFIRMED, `Deadline: ${m[0].replace(/^\w+\s+/, '')}`, 'Exact date given.', { exact: true });
  for (const m of matchAll(new RegExp(`\\b${LEAD}(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH}\\b(?:,?\\s+(\\d{4}))?`, 'gi'), text)) dateFound(m);
  for (const m of matchAll(new RegExp(`\\b${LEAD}${MONTH}\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?:,?\\s+(\\d{4}))?`, 'gi'), text)) dateFound(m);
  function dateFound(m) {
    const hasYear = /\b\d{4}\b/.test(m[0]);
    const clean = m[0].replace(new RegExp(`^${LEAD}`, 'i'), '').trim();
    addDate(m.index, m.index + m[0].length, LABELS.CONFIRMED, `Deadline: ${clean}${hasYear ? '' : ' (year not stated)'}`,
      hasYear ? 'Exact date given.' : 'Day and month given; the year is not stated, so confirm it in the brief.', { exact: true });
  }
  for (const m of matchAll(/\b(?:by|before|on|until|due)?\s*(\d{1,2})[/.](\d{1,2})[/.](\d{2,4})\b/g, text)) {
    const a = +m[1], b = +m[2];
    const ambiguous = a <= 12 && b <= 12 && a !== b;
    addDate(m.index, m.index + m[0].length, ambiguous ? LABELS.UNCLEAR : LABELS.CONFIRMED, `Deadline: ${m[0].trim()}`,
      ambiguous ? 'Could be read as day/month or month/day.' : 'Exact date given.', { exact: !ambiguous, ambiguousFormat: ambiguous });
  }
  for (const m of matchAll(/\b(?:within|in(?: the next)?|under|over the next|in about|in around|takes?|turnaround(?: of| time of)?)\s+(\d+|one|two|three|four|five|six|seven|eight|nine|ten|a|a couple of|a few)\s+(working\s+|business\s+)?(days?|weeks?|months?)\b/gi, text)) {
    const qty = m[1].toLowerCase();
    if (/^(?:a couple of|a few)$/.test(qty)) continue; // handled by vague lexicon
    const hedged = /\babout|around\b/i.test(m[0]);
    addDate(m.index, m.index + m[0].length, hedged ? LABELS.UNCLEAR : LABELS.CONFIRMED, `Timeline: ${m[0].trim()}`,
      hedged ? 'Approximate duration only.' : 'Duration stated; agree the start date in the brief.', { duration: true });
  }
  for (const m of matchAll(new RegExp(`\\b(?:by|before|for|ahead of|in time for|until|till|during|around|after|on)\\s+(?:the\\s+)?${EVENTS}\\b`, 'gi'), text)) {
    addDate(m.index, m.index + m[0].length, LABELS.UNCLEAR, `Deadline tied to an event: “${m[0].trim()}”`, 'An event is named but no calendar date is given.', { event: true });
  }
  for (const m of matchAll(new RegExp(`\\b(?:by|before|in|until|till|end of|start of|early|mid|late)\\s+(?:the\\s+)?(?:end of\\s+)?${MONTH}\\b(?!\\s+\\d)`, 'gi'), text)) {
    if (/^may$/i.test(m[0].split(/\s+/).pop()) && !/\b(?:by|before|until|till|end of|in)\s+may\b/i.test(m[0])) continue;
    addDate(m.index, m.index + m[0].length, LABELS.UNCLEAR, `Deadline: “${m[0].trim()}”`, 'Month given without a day or year.', { relative: true });
  }
  for (const m of matchAll(/\b(?:by|before|on|until|till|this|next|coming)\s+(?:the\s+)?(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|weekend|week|month|year|tomorrow|end of (?:the|this|next) (?:week|month|year)|month[- ]end|week[- ]end)\b|\b(?:tomorrow|tonight|today|end of (?:the|this|next) (?:week|month|year|quarter))\b/gi, text)) {
    const c = clauseOf(m.index);
    if (c && !/\b(?:need|want|live|launch|ready|done|deliver|finish|complete|deadline|by|before|until|start|go)\b/i.test(c.text)) continue;
    addDate(m.index, m.index + m[0].length, LABELS.UNCLEAR, `Deadline: “${m[0].trim()}”`, 'Relative date: depends on when the message was sent.', { relative: true });
  }

  for (const m of matchAll(/\b(?:before|by|until|till|ahead of)\s+(?:the\s+|our\s+)?(?:[a-z]+\s+){0,2}[a-z]+\s+(?:starts|begins|opens|launches|ends|is over|goes live|comes)\b/gi, text)) {
    addDate(m.index, m.index + m[0].length, LABELS.UNCLEAR, `Deadline tied to an event: “${m[0].trim()}”`, 'An event is named but no calendar date is given.', { event: true });
  }
  for (const m of matchAll(/\b(?:timeline|deadline|timing|time ?frame)\s+(?:is\s+)?(?:quite\s+|pretty\s+|very\s+)?(?:flexible|open|not fixed|negotiable|tbd|not decided)\b|\bno (?:rush|hurry|fixed deadline|deadline)\b|\bwhenever (?:you can|possible|you're free)\b|\bin (?:the )?(?:next|coming) few (?:weeks|months)\b/gi, text)) {
    addDate(m.index, m.index + m[0].length, LABELS.UNCLEAR, `Timing described as “${m[0].trim()}”`, 'No date is given.', { relative: true });
  }

  // 3.6 Budget
  const budgetItems = [];
  const CUR = '(?:₹|rs\\.?|inr|\\$|usd|£|gbp|€|eur)';
  const AMT = '\\d[\\d,]*(?:\\.\\d+)?\\s?(?:k|lakhs?|lacs?|l|m|million|thousand)?';
  const MONEY = new RegExp(`(?:\\b\\d+(?:\\.\\d+)?\\s?(?:-|–|to)\\s?\\d+(?:\\.\\d+)?\\s?(?:k|lakhs?|lacs?)|${CUR}\\s?${AMT}(?:\\s?(?:-|–|to)\\s?${CUR}?\\s?${AMT})?|\\b${AMT}(?:\\s?(?:-|–|to)\\s?${AMT})?\\s?(?:rupees|rs\\b\\.?|inr|dollars|usd|pounds|gbp|euros|eur|bucks)|\\b\\d+(?:\\.\\d+)?\\s?(?:k|lakhs?|lacs?|l(?=\\b))(?:\\s?(?:-|–|to)\\s?\\d+(?:\\.\\d+)?\\s?(?:k|lakhs?|lacs?))?)(?![\\w])`, 'gi');
  for (const m of matchAll(MONEY, text)) {
    const c = clauseOf(m.index);
    const bare = !new RegExp(`^${CUR}|rupees|rs|inr|dollars|usd|pounds|gbp|euros|eur|bucks`, 'i').test(m[0]) && !/^[^\d]*\d.*(?:rupees|rs|inr|dollars|usd|pounds|gbp|euros)/i.test(m[0]);
    if (bare && !(c && /\b(?:budget|pay|cost|price|quote|spend|charge|fee|afford)\b/i.test(c.text))) continue;
    if (c && /\b(?:followers|users|visitors|customers|products|items|people|students|members|downloads|views)\b/i.test(text.slice(m.index + m[0].length, m.index + m[0].length + 14))) continue;
    let st = m.index;
    const pre = /(?:\b(around|about|approx\.?|approximately|roughly|nearly|close to|somewhere around|max(?:imum)?(?: of)?|up ?to|under|less than|below|not more than|no more than|within|at most|budget(?: is| of)?:?)\s*~?\s*|~\s*)$/i.exec(text.slice(Math.max(0, st - 30), st));
    let hedge = null, cap_ = false;
    if (pre) {
      st -= pre[0].length;
      const w = (pre[1] || '~').toLowerCase();
      if (/^(?:around|about|approx|approximately|roughly|nearly|close to|somewhere around|~)/.test(w)) hedge = w.replace(/\.$/, '');
      else if (/^(?:max|up ?to|under|less than|below|not more than|no more than|within|at most)/.test(w)) cap_ = true;
      if (/^budget/.test(w)) st += pre[0].length; // keep "budget is" out of the quote
    }
    let en = m.index + m[0].length;
    const per = /^\s*(?:\/\s?|per\s+|a\s+|every\s+)(month|mo|week|year|yr|hour|hr|day|post|page|video)\b|^\s*(monthly|weekly|yearly|annually|hourly)\b/i.exec(text.slice(en));
    let period = null;
    if (per) { en += per[0].length; period = (per[1] || per[2]).toLowerCase().replace(/^mo$/, 'month').replace(/^yr$/, 'year').replace(/^hr$/, 'hour').replace(/ly$/, '').replace(/^annual$/, 'year').replace(/^dai$/, 'day'); }
    const post = /^\s*(?:-?ish|or so|approx\.?|max(?:imum)?|tops|negotiable|flexible|\+)/i.exec(text.slice(en));
    if (post) {
      en += post[0].length;
      if (/ish|or so|approx|negotiable|flexible|\+/i.test(post[0])) hedge = post[0].trim();
      else cap_ = true;
    }
    const isRange = /\d\s?(?:-|–|to)\s?\D{0,4}\d/.test(m[0]);
    const sp = span(text, st, en);
    if (budgetItems.some((b) => overlaps(b, sp))) continue;
    const unclear = hedge || isRange;
    budgetItems.push(add({
      label: unclear ? LABELS.UNCLEAR : LABELS.CONFIRMED, category: 'budget',
      title: unclear ? `Budget: “${sp.quote}”` : `Budget: ${cap_ ? 'maximum ' : ''}${m[0].trim()}${period ? ` per ${period}` : ''}`, ...sp, period,
      reason: isRange ? 'A range is given, not a figure.' : hedge ? `Approximate figure (“${hedge}”). Fixed cap or estimate?` : cap_ ? 'Maximum amount stated.' : 'Amount stated by the client.',
      amount: m[0].trim(),
    }));
  }
  for (const m of matchAll(/\b(?:(?:our|the|my)\s+)?budget\s+(?:is\s+|will be\s+)?(?:quite\s+|very\s+|a bit\s+|pretty\s+)?(tight|limited|low|small|flexible|open|not fixed|negotiable|not decided|not set|tbd|unclear)\b|\b(?:low|tight|limited|small|modest|reasonable|decent|minimal|shoestring)\s+budget\b|\b(?:cheap(?:ly)?|affordable|cost[- ]effective|reasonabl[ey] priced|reasonable (?:price|rate|cost)|not too expensive|budget[- ]friendly|value for money)\b/gi, text)) {
    const sp = span(text, m.index, m.index + m[0].length);
    if (budgetItems.some((b) => overlaps(b, sp))) continue;
    budgetItems.push(add({ label: LABELS.UNCLEAR, category: 'budget', title: `Budget described as “${sp.quote}”`, ...sp, reason: 'Describes the budget without a figure.', qualitative: true }));
  }

  // 3.7 Constraints: devices/platforms, technology, integrations, languages
  const seenTitles = new Set();
  const addConstraint = (m, category, title, reason) => {
    const sp = span(text, m.index, m.index + m[0].length);
    if (category === 'integration' && items.some((it) => (it.category === 'pages' || it.category === 'responsibility') && inside(sp, it))) return;
    if (category === 'integration' && items.some((it) => (it.category === 'deliverable' || it.category === 'reference') && overlaps(it, sp))) return;
    const key = category + ':' + title.toLowerCase();
    if (seenTitles.has(key)) return;
    seenTitles.add(key);
    const c = clauseOf(m.index);
    const isQ = c?.sentence.isQuestion;
    const hedge = c ? hedgeIn(c.text) : null;
    add({ label: isQ || hedge ? LABELS.UNCLEAR : LABELS.CONFIRMED, category, title, ...sp,
      reason: isQ ? 'Asked as a question.' : hedge ? `Tentative (“${hedge}”).` : reason });
  };
  for (const m of matchAll(DEVICE_RE, text)) {
    const w = m[1].toLowerCase();
    let title;
    if (/ios|iphone|ipad|app store/.test(w)) title = 'iOS';
    else if (/android|play store/.test(w)) title = 'Android';
    else if (/desktop/.test(w) && !/mobile|phone/.test(w)) title = 'Desktop';
    else if (/tablet/.test(w)) title = 'Tablets';
    else if (/cross|all devices/.test(w)) title = 'All devices (cross-platform)';
    else title = 'Works well on mobile phones';
    addConstraint(m, 'platform', title, 'Platform or device requirement stated.');
  }
  for (const m of matchAll(TECH_RE, text)) {
    if (items.some((it) => it.category === 'reference' && overlaps(it, { start: m.index, end: m.index + m[0].length }))) continue;
    addConstraint(m, 'technology', cap(m[1]), 'Technology named by the client.');
  }
  for (const m of matchAll(INTEGRATION_RE, text)) addConstraint(m, 'integration', cap(m[1]), 'Service named by the client.');
  for (const m of matchAll(LANGUAGE_RE, text)) {
    if (/^english$/i.test(m[1]) && !/\b(?:in|languages?|both|and|bilingual|hindi|tamil|telugu|marathi)\b/i.test(clauseOf(m.index)?.text || '')) continue;
    addConstraint(m, 'language', cap(m[1]), 'Language requirement stated.');
  }

  // 3.8 Other slot mentions (domain, sign-off, revisions, maintenance, accessibility)
  const slotMention = (re, category, titleFn, reason) => {
    for (const c of seg.clauses) {
      const m = re.exec(c.text);
      if (!m) continue;
      const abs = c.start + m.index;
      if (items.some((it) => it.category === category && overlaps(it, { start: abs, end: abs + 1 }))) continue;
      const covered = items.find((it) => it.category === 'responsibility' && overlaps(it, { start: abs, end: abs + m[0].length }));
      if (covered && category === 'domain') { covered.covers = { ...covered.covers, domain: true }; continue; }
      const isQ = c.sentence.isQuestion;
      const hedge = hedgeIn(c.text);
      add({ label: isQ || hedge ? LABELS.UNCLEAR : LABELS.CONFIRMED, category, title: titleFn(c.text, m), start: c.start, end: c.end, quote: c.text,
        reason: isQ ? 'Raised as a question, not decided.' : hedge ? `Tentative (“${hedge}”).` : reason });
    }
  };
  slotMention(DOMAIN_RE, 'domain', (t) => `Domain/hosting: ${trimTitle(t)}`, 'Domain or hosting mentioned by the client.');
  slotMention(SIGNOFF_RE, 'signoff', (t) => `Sign-off: ${trimTitle(t)}`, 'Approval process mentioned.');
  slotMention(REVISION_RE, 'revisions', (t, m) => `Revisions: ${m[0]}`, 'Revision expectation stated.');
  slotMention(MAINT_RE, 'maintenance', (t) => `After launch: ${trimTitle(t)}`, 'Post-launch expectation stated.');
  slotMention(A11Y_RE, 'accessibility', (t) => `Accessibility: ${trimTitle(t)}`, 'Accessibility mentioned.');

  // 3.85 Formats and quantities (mainly for design work)
  for (const m of matchAll(/\b(?:png|jpe?g|svg|pdf|ai|eps|psd|mp4|mov|gif|figma)(?:\s*(?:,|and|\/|&|or)\s*(?:png|jpe?g|svg|pdf|ai|eps|psd|mp4|mov|gif|figma))*(?:\s+(?:files?|formats?|versions?))?\b/gi, text)) {
    const sp = span(text, m.index, m.index + m[0].length);
    if (items.some((it) => overlaps(it, sp) && it.category === 'technology')) continue;
    add({ label: LABELS.CONFIRMED, category: 'format', title: `Formats: ${sp.quote}`, ...sp, reason: 'File formats stated.' });
  }
  for (const m of matchAll(/\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten|twelve|fifteen|twenty)\s+(?:[a-z]+\s+)?(concepts?|options?|drafts?|directions?|posts?|designs?|flyers?|posters?|variants?|versions?|slides?|reels?|videos?|banners?|creatives?|pages? of content|blog posts?|articles?)\b/gi, text)) {
    const sp = span(text, m.index, m.index + m[0].length);
    if (items.some((it) => overlaps(it, sp) && it.category !== 'deliverable')) continue;
    add({ label: LABELS.CONFIRMED, category: 'format', title: `Quantity: ${sp.quote}`, ...sp, reason: 'Quantity stated.', concepts: /concept|option|draft|direction/i.test(m[2]) });
  }

  // 3.9 Vague terms
  const vagueHits = [];
  for (const [cat, re] of Object.entries(VAGUE_RE)) {
    for (const m of matchAll(re, text)) {
      const term = { start: m.index, end: m.index + m[0].length, quote: m[0] };
      const local = text.slice(Math.max(0, term.start - 12), Math.min(text.length, term.end + 12));
      if (VAGUE_EXCLUDE.some((x) => x.test(local) && x.exec(local)[0].toLowerCase().includes(m[0].toLowerCase()))) continue;
      if (cat === 'scope' && /^some$/i.test(m[0]) && /\bsome(?:one|thing|how|times|where)\b/i.test(text.slice(term.start, term.end + 6))) continue;
      if (cat === 'scope' && /^(?:many|some)$/i.test(m[0]) && /\b(?:how many|many thanks|some time)\b/i.test(local)) continue;
      if (cat === 'quality' && /^best$/i.test(m[0]) && /\bbest (?:regards|wishes)|all the best|the best way\b/i.test(local)) continue;
      if (cat === 'quality' && /^smart$/i.test(m[0]) && /\bsmart(?:phone|watch)/i.test(local)) continue;
      if (cat === 'time' && /^(?:fast|quick)$/i.test(m[0]) && /\b(?:fast|quick)\s+(?:food|delivery|service)\b/i.test(local)) continue;
      if (cat === 'style' && /^clean$/i.test(m[0]) && /\bclean(?:ing)?\s+(?:services?|company)/i.test(local)) continue;
      if (vagueHits.some((h) => overlaps(h, term))) continue;
      // numeric hedges belong to budget/dates
      if (cat === 'hedge' && [...budgetItems, ...dateItems].some((b) => overlaps(b, term))) continue;
      if (cat === 'scope' && /^(?:a few|a couple of)$/i.test(m[0]) && dateItems.some((d) => overlaps(d, term))) continue;
      vagueHits.push({ ...term, cat });
    }
  }
  vagueHits.sort((a, b) => a.start - b.start);
  for (const h of vagueHits) {
    if (h.cat !== 'time' || !/^(?:fast|quick)$/i.test(h.quote)) continue;
    const c = clauseOf(h.start);
    if (c && !/\b(?:need|want|deliver|done|ready|turnaround|build|make|finish|complete|live|launch|it|start|asap|urgent)\b/i.test(c.text)) h.cat = 'quality';
  }
  for (const h of vagueHits) {
    const c = clauseOf(h.start);
    const sp = c ? { start: c.start, end: c.end, quote: c.text } : span(text, h.start, h.end);
    if (h.cat === 'hedge') {
      // hedges downgrade items in the same clause; only report alone if nothing else is there
      const gap = (it) => (it.end < h.start ? h.start - it.end : it.start > h.end ? it.start - h.end : 0);
      const inClause = items.filter((it) => it.start !== undefined && c && overlaps(it, c) && it.category !== 'context');
      const affected = (c && c.text.length > 35) ? inClause.filter((it) => gap(it) <= 22) : inClause;
      if (affected.length) {
        affected.forEach((it) => {
          if (it.category === 'deliverable' && deliverables[0] === it) return;
          if (it.label === LABELS.CONFIRMED || it.tentative) {
            it.label = LABELS.UNCLEAR; it.reason = `Stated tentatively (“${h.quote}”).`; it.tentative = true;
            const a = Math.min(it.start, h.start), b = Math.max(it.end, h.end);
            it.clause = b - a <= 40 ? text.slice(a, b) : c.text;
          }
        });
        continue;
      }
    }
    const info = VAGUE_INFO[h.cat];
    add({ label: LABELS.UNCLEAR, category: 'vague', vagueType: h.cat, title: info.title(h.quote), ...sp, term: { start: h.start, end: h.end, quote: h.quote }, reason: info.reason });
  }

  for (const d of [...dateItems]) {
    if (!d.event) continue;
    const c = clauseOf(d.start);
    if (c && dateItems.some((x) => x.exact && x !== d && x.start >= c.start && x.end <= c.end)) {
      items.splice(items.indexOf(d), 1); dateItems.splice(dateItems.indexOf(d), 1);
    }
  }
  // dates inside a responsibility ("We will provide all photos by 5th January") are milestones, not the deadline
  for (const d of dateItems) {
    const r = items.find((it) => it.category === 'responsibility' && inside(d, it));
    if (r) { d.category = 'milestone'; d.title = d.title.replace(/^Deadline:/, 'Milestone:'); d.reason = `Date for a handover: “${r.quote}”.`; }
  }
  for (const m of matchAll(/\b(?:around|about|approx(?:imately|\.)?|roughly|nearly|close to|maybe|at least|more than|over|up to|~)\s*(\d[\d,]*|a (?:few|dozen)|dozens of|hundreds of)\s+([a-z][\w-]*(?:\s+[a-z][\w-]*)?)/gi, text)) {
    const sp = span(text, m.index, m.index + m[0].length);
    if (items.some((it) => overlaps(it, sp) && it.category !== 'vague')) continue;
    if (/^(?:days?|weeks?|months?|years?|hours?|minutes?|rs|inr|rupees|dollars|k|lakh|lakhs)\b/i.test(m[2])) continue;
    add({ label: LABELS.UNCLEAR, category: 'vague', vagueType: 'scope', title: `Quantity: “${sp.quote}”`, ...sp, term: { ...sp }, reason: 'An approximate number: the exact count affects the price.' });
  }

  // 3.10 Conflicts (Improvement I2, first version)
  const confirmedOrUnclear = (cat) => items.filter((it) => it.category === cat && it.label !== LABELS.MISSING);
  const conflicts = [];
  const timeVague = items.filter((it) => it.vagueType === 'time');
  const datesConcrete = dateItems.filter((d) => d.category === 'deadline');
  if (timeVague.length && datesConcrete.length) {
    conflicts.push({ id: 'k1', kind: 'timing', title: 'Two different time expectations',
      reason: `“${timeVague[0].term.quote}” suggests urgency, but “${datesConcrete[0].quote}” points to a specific time. Which one is the real deadline?`, refs: [timeVague[0].id, datesConcrete[0].id],
      question: `You mentioned “${timeVague[0].term.quote}” and also “${datesConcrete[0].quote}”. What is the exact date the PROJECT must be ready, and is that date fixed?` });
  }
  const easeVague = items.filter((it) => it.vagueType === 'ease' && /simple|basic|easy|minimal|nothing fancy|not too complicated|lightweight|straightforward/i.test(it.term.quote));
  const complexRe = /\b(?:order(?:s|ing)?\b|payments?\b|pay\b|checkout|cart\b|e-?commerce|log ?in|sign ?up|accounts?\b|regist|book(?:ing|ings)?\b|appointment|admin|dashboard|multi[- ]?lingual|multi[- ]?language|tracking|subscri|inventory|chat|portal|membership|notification)/i;
  const complexFeat = [...confirmedOrUnclear('feature'), ...deliverables].filter((f) => complexRe.test(f.quote) || complexRe.test(f.title));
  if (easeVague.length && complexFeat.length) {
    conflicts.push({ id: 'k2', kind: 'scope', title: '“Simple” versus a complex feature',
      reason: `The client asks for “${easeVague[0].term.quote}”, but also “${complexFeat[0].quote}”, which usually needs payments, accounts or an admin area.`, refs: [easeVague[0].id, complexFeat[0].id],
      question: `You'd like it to be “${easeVague[0].term.quote}”, and you also mentioned “${complexFeat[0].quote}”. Is that needed at launch, or could it come in a later phase to keep things simple?` });
  }
  const lowBudget = budgetItems.filter((b) => b.qualitative && /tight|limited|low|small|cheap|affordable|shoestring|minimal|modest|not too expensive|budget[- ]friendly/i.test(b.quote));
  const featCount = confirmedOrUnclear('feature').length + pages.length;
  if (lowBudget.length && (complexFeat.length || featCount >= 5)) {
    conflicts.push({ id: 'k3', kind: 'budget', title: 'Budget versus scope',
      reason: `The budget is described as “${lowBudget[0].quote}”, but the request includes ${complexFeat.length ? `“${complexFeat[0].quote}”` : `${featCount} pages and features`}.`, refs: [lowBudget[0].id, (complexFeat[0] || pages[0] || {}).id].filter(Boolean),
      question: `You described the budget as “${lowBudget[0].quote}”. What is the maximum you can spend, and which features are most important if we need to prioritise?` });
  }
  if ((timeVague.length || datesConcrete.some((d) => d.duration)) && featCount >= 6) {
    const t = timeVague[0] || datesConcrete.find((d) => d.duration);
    conflicts.push({ id: 'k4', kind: 'timing', title: 'Timeline versus scope',
      reason: `“${t.term ? t.term.quote : t.quote}” is a short timeline for ${featCount} pages and features.`, refs: [t.id],
      question: `You mentioned “${t.term ? t.term.quote : t.quote}”. Would it work to launch the most important pages first and add the rest in a second phase? If so, which come first?` });
  }
  const money = budgetItems.filter((b) => b.amount);
  if (money.length >= 2 && money[0].amount !== money[1].amount) {
    conflicts.push({ id: 'k5', kind: 'budget', title: 'Two different budget figures', reason: `The request mentions both “${money[0].quote}” and “${money[1].quote}”.`, refs: [money[0].id, money[1].id],
      question: `You mentioned both “${money[0].quote}” and “${money[1].quote}”. Which budget should we plan around?` });
  }
  const exactDates = datesConcrete.filter((d) => d.exact);
  if (exactDates.length >= 2 && exactDates[0].quote.toLowerCase() !== exactDates[1].quote.toLowerCase()) {
    conflicts.push({ id: 'k6', kind: 'timing', title: 'Two different dates', reason: `The request mentions both “${exactDates[0].quote}” and “${exactDates[1].quote}”.`, refs: [exactDates[0].id, exactDates[1].id],
      question: `You mentioned both “${exactDates[0].quote}” and “${exactDates[1].quote}”. Which date is the final deadline?` });
  }
  const pageCount = items.find((it) => it.category === 'pages' && it.count);
  const namedPages = pages.filter((p) => !p.count);
  if (pageCount && namedPages.length > pageCount.count) {
    conflicts.push({ id: 'k7', kind: 'scope', title: 'Page count does not match the pages listed',
      reason: `The client says “${pageCount.quote}” but names ${namedPages.length} pages.`, refs: [pageCount.id, namedPages[0].id],
      question: `You mentioned “${pageCount.quote}”, and also named ${namedPages.length} pages (${namedPages.map((p) => p.quote).join(', ')}). Which pages should be included?` });
  }
  if (/\b(?:one[- ]page|single[- ]page|onepager)\b/i.test(text) && namedPages.length > 1) {
    conflicts.push({ id: 'k8', kind: 'scope', title: 'One-page site versus several pages', reason: `A one-page site is mentioned, but ${namedPages.length} separate pages are named.`, refs: namedPages.slice(0, 2).map((p) => p.id),
      question: 'Would you like a single scrolling page with sections, or separate pages?' });
  }
  const noLogin = /\b(?:no|without|don't want|do not want)\s+(?:a\s+)?(?:log ?in|sign ?up|accounts?|registration)\b/i.exec(text);
  const loginFeat = confirmedOrUnclear('feature').find((f) => /\b(?:log ?in|sign ?up|accounts?|registration|profile)\b/i.test(f.quote) && !overlaps(f, { start: noLogin?.index ?? -1, end: (noLogin?.index ?? -1) + (noLogin?.[0].length ?? 0) }));
  if (noLogin && loginFeat) {
    conflicts.push({ id: 'k9', kind: 'scope', title: 'No login versus account features', reason: `The client says “${noLogin[0]}”, but also “${loginFeat.quote}”.`, refs: [loginFeat.id],
      question: `You mentioned “${noLogin[0]}” and also “${loginFeat.quote}”. Should users have accounts or not?` });
  }

  // deliverables that sit inside a client-supplied clause ("We'll send the logo") are inputs, not outputs
  for (const d of [...deliverables]) {
    if (items.some((r) => r.category === 'responsibility' && r.party === 'client' && inside(d, r))) {
      items.splice(items.indexOf(d), 1);
      deliverables.splice(deliverables.indexOf(d), 1);
    }
  }

  // 3.11 Missing decision slots
  const verified = verify(items, text);
  const has = (cat, pred = () => true) => verified.some((it) => it.category === cat && pred(it));
  const covers = (key) => verified.some((it) => it.category === 'responsibility' && it.covers && it.covers[key]);
  const isRedesign = verified.some((it) => it.redesign);
  const isCommerce = !isRedesign && verified.some((it) => (it.category === 'feature' || it.category === 'deliverable') && COMMERCE_RE.test(it.quote));
  const hasPayment = PAYMENT_RE.test(text) && verified.some((it) => PAYMENT_RE.test(it.quote));
  const projectNoun = nounFor(projectType, deliverables);
  const SLOTS = slotsFor(projectType, text).filter((s) => !s.when || s.when({ isCommerce, hasPayment }));
  const missing = [];
  for (const s of SLOTS) {
    if (s.filled({ has, covers, verified, text })) continue;
    missing.push(add({ label: LABELS.MISSING, category: s.category, slot: s.id, title: s.title, reason: s.reason, priority: s.priority }));
  }
  if (!deliverables.length) {
    missing.unshift(add({ label: LABELS.MISSING, category: 'deliverable', slot: 'what', title: 'What exactly is being built', reason: 'No deliverable (website, app, logo…) is named.', priority: 3.2 }));
  }

  const finalItems = verify(items, text);
  return {
    text, projectType, projectNoun, slotTotal: SLOTS.length + (deliverables.length ? 0 : 1),
    items: finalItems,
    conflicts: conflicts.filter((k) => k.refs.every((r) => finalItems.some((it) => it.id === r))),
    segments: seg,
    stats: countLabels(finalItems),
    truncated: typeof rawText === 'string' && rawText.length > MAX_CHARS,
  };
}

function uniqCI(arr) { const seen = new Set(); return arr.filter((x) => { const k = x.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; }); }
function trimTitle(t) { return t.length > 70 ? t.slice(0, 67).trim() + '…' : t; }
function verbFrom(q) {
  const m = /\b(provide|send|share|supply|write|give|handle|take care of|prepare|upload|arrange|buy|purchase|pay for|create|design|email|mail|forward|hand over)\b/i.exec(q);
  if (!m) return 'provides';
  const v = m[1].toLowerCase();
  const map = { 'take care of': 'takes care of', 'pay for': 'pays for', 'hand over': 'hands over', buy: 'buys', mail: 'mails', email: 'emails', supply: 'supplies' };
  return map[v] || v + 's';
}
function coverage(q) {
  return { content: CONTENT_OBJ.test(q), assets: ASSET_OBJ.test(q), domain: DOMAIN_RE.test(q) };
}
function normaliseDeliverable(w) {
  if (/e-?commerce|online (?:store|shop)|(?:shopify|wix|woocommerce|squarespace) (?:store|shop)|store ?front/.test(w)) return 'Online store';
  if (/^web ?site$|^webpage$|^site$|(?:wordpress|wix|squarespace) site/.test(w)) return 'Website';
  if (/^reels?$/.test(w)) return 'Reels';
  if (/^videos?$/.test(w)) return 'Video';
  if (/web ?app/.test(w)) return 'Web app';
  if (/mobile app|android app|ios app|iphone app|^app$/.test(w)) return 'Mobile app';
  if (/social media|instagram posts?/.test(w)) return 'Social media posts';
  if (/brand/.test(w)) return 'Brand identity';
  if (/business cards?/.test(w)) return 'Business cards';
  if (/flyers?/.test(w)) return 'Flyers';
  if (/posters?/.test(w)) return 'Posters';
  if (/banners?/.test(w)) return 'Banners';
  if (/chat ?bot/.test(w)) return 'Chatbot';
  return cap(w);
}
function detectProjectType(deliverables, text) {
  const n = deliverables.filter((d) => d.label === LABELS.CONFIRMED).map((d) => d.norm);
  if (n.includes('Mobile app') && !n.some((x) => /Website|Online store|Landing page|Web app|Blog/.test(x)) && !/\bweb ?app\b/i.test(text)) return 'app';
  if (n.some((x) => /Website|Online store|Landing page|Web app|Blog|Portal|Dashboard|Admin panel/.test(x))) return 'website';
  if (n.length && n.every((x) => /Logo|Brand|Brochure|Flyers|Posters|Banners|Business cards|Video|video|Reels|Social media|Packaging|Menu card|Catalog|Presentation|Pitch deck/i.test(x))) return 'design';
  return 'website';
}
function nounFor(type, deliverables) {
  if (type === 'app') return 'app';
  if (type === 'design') return 'work';
  const n = deliverables.filter((d) => d.label === LABELS.CONFIRMED).map((d) => d.norm);
  if (!n.some((x) => /Website|Online store|Landing page|Blog/.test(x)) && n.some((x) => /Web app|Dashboard|Portal|Admin panel/.test(x))) return 'web app';
  if (n.includes('Online store') && !n.includes('Website')) return 'store';
  return 'website';
}

const VAGUE_INFO = {
  style: { title: (t) => `Visual style: “${t}”`, reason: 'Subjective word: people picture different designs.' },
  time: { title: (t) => `Timing: “${t}”`, reason: 'No date is given; urgency means different things to each side.' },
  ease: { title: (t) => `Complexity: “${t}”`, reason: 'Could mean fewer pages, fewer features or easy to update.' },
  scope: { title: (t) => `Quantity: “${t}”`, reason: 'No number is given.' },
  hedge: { title: (t) => `Tentative wording: “${t}”`, reason: 'It is not clear whether this is required.' },
  open: { title: (t) => `Open-ended list: “${t}”`, reason: 'The list may not be complete.' },
  quality: { title: (t) => `Quality target: “${t}”`, reason: 'No measurable target is given.' },
};

function slotsFor(type, text = '') {
  const f = (cat, pred) => ({ has }) => has(cat, pred);
  const common = {
    deadline: { id: 'deadline', category: 'deadline', title: 'Deadline', reason: 'No date or timeline is mentioned.', priority: 3, filled: ({ has, verified }) => has('deadline') || verified.some((i) => i.vagueType === 'time') },
    budget: { id: 'budget', category: 'budget', title: 'Budget', reason: 'No budget is mentioned.', priority: 3, filled: f('budget') },
    content: { id: 'content', category: 'responsibility', title: 'Who writes the text content', reason: 'Nobody is named as responsible for the written content.', priority: 2, filled: ({ covers }) => covers('content') },
    assets: { id: 'assets', category: 'responsibility', title: 'Who supplies logo, photos and branding', reason: 'Nobody is named as responsible for images or branding.', priority: 2, filled: ({ covers }) => covers('assets') },
    signoff: { id: 'signoff', category: 'signoff', title: 'Definition of done and who signs off', reason: 'Not mentioned: no acceptance criteria or approver.', priority: 1, filled: f('signoff') },
    revisions: { id: 'revisions', category: 'revisions', title: 'Number of revision rounds', reason: 'Not mentioned.', priority: 1, filled: f('revisions') },
    maintenance: { id: 'maintenance', category: 'maintenance', title: 'Updates and support after launch', reason: 'Not mentioned.', priority: 1, filled: f('maintenance') },
    languages: { id: 'languages', category: 'language', title: 'Languages', reason: 'Not mentioned.', priority: 0.5, filled: f('language') },
    accessibility: { id: 'accessibility', category: 'accessibility', title: 'Accessibility requirements', reason: 'Not mentioned.', priority: 0.4, filled: f('accessibility') },
    payments: { id: 'payments', category: 'feature', title: 'How payments, orders or bookings are handled', reason: 'Ordering, booking or paying is mentioned, but not how it works (payment method, confirmation, fulfilment).', priority: 3.1, when: ({ isCommerce, hasPayment }) => isCommerce && !hasPayment, filled: () => false },
  };
  if (type === 'app') {
    return [
      { id: 'pages', category: 'pages', title: 'List of screens', reason: 'No screens are named.', priority: 3, filled: f('pages') },
      { id: 'features', category: 'feature', title: 'What users must be able to do', reason: 'No features are stated.', priority: 3, filled: f('feature') },
      { id: 'platforms', category: 'platform', title: 'Platforms (iOS, Android or both)', reason: 'No platform is named.', priority: 2.6, filled: ({ has }) => has('platform', (i) => /iOS|Android|All devices/.test(i.title)) },
      common.payments, common.deadline, common.budget,
      { id: 'backend', category: 'domain', title: 'Accounts, data storage and app-store publishing', reason: 'Not mentioned: who hosts the data and whose store account is used.', priority: 1.6, filled: f('domain') },
      common.content, common.assets, common.signoff, common.revisions, common.maintenance, common.languages, common.accessibility,
    ];
  }
  if (type === 'design') {
    return [
      { id: 'formats', category: 'deliverable', title: 'Formats, sizes and number of items', reason: 'File formats, sizes or quantities are not stated.', priority: 2.6, filled: ({ has, text }) => has('format') || /\b(\d+\s?x\s?\d+|a4|a3|a5|\d+\s+(?:seconds|mins?|minutes))\b/i.test(text) },
      { id: 'concepts', category: 'deliverable', title: 'Number of initial concepts', reason: 'Not mentioned.', priority: 1.6, filled: ({ has }) => has('format', (i) => i.concepts) },
      { id: 'style', category: 'vague', title: 'Style references', reason: 'No style or reference is given.', priority: 1.5, filled: ({ verified, text }) => verified.some((i) => i.vagueType === 'style') || /\b(?:like|similar to|reference|inspired by)\b/i.test(text) },
      common.deadline, common.budget,
      { ...common.content, when: () => /\b(brochure|flyer|poster|banner|social|post|presentation|deck|catalog|menu card|video|email)/i.test(text) },
      { id: 'rights', category: 'signoff', title: 'Usage rights and source-file ownership', reason: 'Not mentioned.', priority: 1.6, filled: ({ text }) => /\b(rights|ownership|source files?|editable files?|copyright|licen[cs]e)\b/i.test(text) },
      { ...common.revisions, priority: 2 }, common.signoff,
    ];
  }
  return [
    { id: 'pages', category: 'pages', title: 'List of pages', reason: 'No pages are named or counted.', priority: 3, filled: f('pages') },
    { id: 'features', category: 'feature', title: 'What the website must do', reason: 'No features are stated (forms, booking, payments, accounts…).', priority: 3, filled: f('feature') },
    common.payments, common.deadline, common.budget, common.content, common.assets,
    { id: 'devices', category: 'platform', title: 'Devices to support', reason: 'Mobile and desktop support is not mentioned.', priority: 1, filled: f('platform') },
    { id: 'domain', category: 'domain', title: 'Domain name and hosting', reason: 'Not mentioned: who owns and pays for them.', priority: 1.5, filled: ({ has, covers }) => has('domain') || covers('domain') },
    common.signoff, common.revisions, common.maintenance, common.languages, common.accessibility,
  ];
}

// ---------------------------------------------------------------------------
// 4. Grounding verifier — the core guarantee
// ---------------------------------------------------------------------------
export function verify(items, text) {
  return items.filter((it) => {
    if (it.label === LABELS.MISSING) return !('quote' in it) || it.quote === undefined;
    if (typeof it.start !== 'number' || typeof it.end !== 'number' || it.end <= it.start) return false;
    if (text.slice(it.start, it.end) !== it.quote) return false;
    if (it.term && text.slice(it.term.start, it.term.end) !== it.term.quote) return false;
    return true;
  });
}

export function countLabels(items) {
  const s = { confirmed: 0, unclear: 0, missing: 0 };
  for (const it of items) s[it.label]++;
  return s;
}

// ---------------------------------------------------------------------------
// 5. Brief composer — fills fields ONLY from Confirmed items
// ---------------------------------------------------------------------------
export const TBC = 'To be confirmed';

export function composeBrief(result, items = result.items) {
  const by = (cat, label) => items.filter((it) => it.category === cat && (!label || it.label === label));
  const C = LABELS.CONFIRMED;
  const said = (list) => list.length ? ` (client said ${list.slice(0, 3).map((i) => `“${i.term ? i.term.quote : i.quote}”`).join(', ')})` : '';
  const conf = (list) => list.filter((i) => i.label === C).map((i) => i.title.replace(/^(?:Deadline|Budget|Formats|Domain\/hosting|Sign-off|Revisions|After launch|Accessibility): /, ''));
  const unclearOf = (list) => list.filter((i) => i.label === LABELS.UNCLEAR);
  const field = (key, label, values, unclear = []) => ({ key, label, value: values.length ? values.join('\n') : TBC + said(unclear), confirmed: values.length > 0, pending: !values.length || unclear.length > 0, note: values.length && unclear.length ? `Also unclear: ${unclear.map((i) => `“${i.term ? i.term.quote : i.quote}”`).join(', ')}` : '' });

  const deliverables = by('deliverable');
  const pagesAll = by('pages');
  const features = by('feature');
  const resp = by('responsibility');
  const deadline = [...by('deadline'), ...items.filter((i) => i.vagueType === 'time')];
  const budget = by('budget');
  const platform = [...by('platform'), ...by('technology'), ...by('integration'), ...by('language'), ...by('accessibility')];
  const style = items.filter((i) => ['style', 'ease', 'quality'].includes(i.vagueType));

  const fields = [
    field('project', 'Project', conf(deliverables).length ? [conf(deliverables).join(' + ')] : [], unclearOf(deliverables)),
    field('context', 'Client context', conf(by('context')), []),
    field('pages', result.projectType === 'app' ? 'Screens' : 'Pages', conf(pagesAll), unclearOf(pagesAll)),
    field('features', 'Features', conf(features), unclearOf(features)),
    field('client', 'Client provides', conf(resp.filter((r) => r.party === 'client')), unclearOf(resp.filter((r) => r.party === 'client'))),
    field('builder', 'Builder provides', conf(resp.filter((r) => r.party === 'builder')), unclearOf(resp.filter((r) => r.party === 'builder'))),
    field('platform', 'Platforms, technology and integrations', conf(platform), unclearOf(platform)),
    field('style', 'Look and feel', [], [...style, ...by('reference', LABELS.UNCLEAR)]),
    ...(by('reference', C).length || by('scope').length ? [field('existing', 'Existing site and references', [...conf(by('scope')), ...conf(by('reference'))], [])] : []),
    field('deadline', 'Deadline', conf(deadline), unclearOf(deadline)),
    ...(by('milestone').length ? [field('milestones', 'Milestones', conf(by('milestone')).map((t) => t.replace(/^Milestone: /, '')), unclearOf(by('milestone')))] : []),
    field('budget', 'Budget', conf(budget), unclearOf(budget)),
    field('domain', result.projectType === 'app' ? 'Accounts, data and store publishing' : 'Domain and hosting', conf(by('domain')), unclearOf(by('domain'))),
    field('done', 'Definition of done and sign-off', conf(by('signoff')), unclearOf(by('signoff'))),
    field('revisions', 'Revisions', conf(by('revisions')), unclearOf(by('revisions'))),
    field('maintenance', 'After launch', conf(by('maintenance')), unclearOf(by('maintenance'))),
  ];
  if (result.projectType === 'design') {
    const drop = new Set(['pages', 'features', 'platform', 'domain', 'maintenance', 'builder']);
    for (let i = fields.length - 1; i >= 0; i--) if (drop.has(fields[i].key)) fields.splice(i, 1);
    fields.splice(2, 0, field('formats', 'Formats and quantities', conf(by('format')), []));
    const done = fields.find((f) => f.key === 'done');
    if (done) done.label = 'Sign-off, usage rights and source files';
  }
  if (!conf(by('context')).length) fields.splice(fields.findIndex((f) => f.key === 'context'), 1);

  const checklist = [];
  for (const d of deliverables.filter((i) => i.label === C)) if (!pagesAll.length || !/Website|Mobile app/.test(d.title)) checklist.push(d.title);
  for (const p of pagesAll.filter((i) => i.label === C && !i.count)) checklist.push(p.title);
  for (const f of features.filter((i) => i.label === C)) checklist.push(f.title);
  for (const r of resp.filter((i) => i.label === C && i.party === 'client')) checklist.push(`Receive from client: ${r.quote}`);
  for (const r of resp.filter((i) => i.label === C && i.party === 'builder')) checklist.push(r.title);
  for (const p of by('format', C)) checklist.push(p.title);
  for (const p of by('platform', C)) checklist.push(`Check: ${p.title}`);
  for (const p of [...by('integration', C), ...by('technology', C)]) checklist.push(`Set up: ${p.title}`);
  return { fields, checklist: [...new Set(checklist)] };
}

// ---------------------------------------------------------------------------
// 6. Question generator — ranked by what blocks the work
// ---------------------------------------------------------------------------
export function generateQuestions(result, items = result.items, conflicts = result.conflicts) {
  const noun = result.projectNoun || 'project';
  const qs = [];
  const pos = (list) => Math.min(...list.map((i) => (typeof i.start === 'number' ? i.start : 1e9)));
  const push = (id, priority, text, refs) => qs.push({ id, priority, text, refs: refs.map((r) => r.id || r), order: refs.length ? pos(refs.filter((r) => r.id)) : 1e9 });
  const q = (s) => `“${s}”`;
  const U = (it) => it.label === LABELS.UNCLEAR;
  const M = (it) => it.label === LABELS.MISSING;
  const by = (pred) => items.filter(pred);

  // conflicts first-class
  for (const k of conflicts) {
    push(`conflict-${k.id}`, 3.3, (k.question || k.reason).replace('PROJECT', noun), k.refs.map((r) => items.find((i) => i.id === r) || { id: r }));
  }
  const conflictRefs = new Set(conflicts.flatMap((k) => k.refs));

  // payments / orders / bookings
  const pay = by((i) => M(i) && i.slot === 'payments');
  if (pay.length) {
    const commerce = items.find((i) => (i.category === 'feature' || i.category === 'deliverable') && COMMERCE_RE.test(i.quote || ''));
    const cq = commerce ? `You mentioned ${q(commerce.quote)}. ` : '';
    const booking = commerce && /\b(book|booking|appointment|reserv|class|slot)/i.test(commerce.quote) && !/\b(order|buy|purchase|cart|shop|store)\b/i.test(commerce.quote);
    const goods = /\b(order|buy|cake|food|product|shop|store|deliver|cart)\w*/i.test(commerce ? commerce.quote : result.text);
    const text = booking
      ? `${cq}Should people send a request that you confirm, or book directly into a live calendar? And should they pay online when booking (for example by UPI or card)?`
      : `${cq}How should people pay (for example online by UPI or card, or in person)${goods ? ', and will orders be picked up, delivered, or both' : ''}?`;
    push('payments', 3.1, text, [pay[0], ...(commerce ? [commerce] : [])]);
  }
  // deadline
  const dU = by((i) => (i.category === 'deadline' || i.vagueType === 'time') && U(i) && !conflictRefs.has(i.id));
  const dM = by((i) => M(i) && i.slot === 'deadline');
  const dAmbig = dU.find((i) => i.ambiguousFormat);
  if (dAmbig) push('deadline-format', 3, `You wrote ${q(dAmbig.quote)}. Is that day/month or month/day?`, [dAmbig]);
  const dRest = dU.filter((i) => !i.ambiguousFormat);
  if (dRest.length) push('deadline', 3, `You mentioned ${dRest.slice(0, 3).map((i) => q(i.term ? i.term.quote : i.quote)).join(' and ')}. What is the exact date the ${noun} must be ready, and is that date fixed?`, dRest);
  else if (dM.length) push('deadline', 3, `When do you need the ${noun} to be ready, and is that date fixed?`, dM);
  const dYear = by((i) => i.category === 'deadline' && i.label === LABELS.CONFIRMED && /year not stated/.test(i.title));
  const mYear = by((i) => i.category === 'milestone' && /year not stated/.test(i.title));
  if (mYear.length) push('milestone-year', 1.1, `You mentioned ${q(mYear[0].quote)} for the handover. Which year do you mean?`, mYear);
  if (dYear.length && !dRest.length) push('deadline-year', 1.2, `Just to confirm, ${q(dYear[0].quote)} means ${new Date().getFullYear()} or later?`.replace(/ means .*$/, ': which year do you mean?'), dYear);
  // budget
  const bU = by((i) => i.category === 'budget' && U(i) && !conflictRefs.has(i.id));
  const bM = by((i) => M(i) && i.slot === 'budget');
  if (bU.length) {
    const b = bU[0];
    const extras = result.projectType === 'app' ? 'app-store fees and hosting' : result.projectType === 'design' ? 'printing or stock images' : 'domain and hosting';
    const isRange = /\d\s?(?:-|–|to)\s?\D{0,4}\d/.test(b.quote);
    push('budget', 3, b.qualitative ? `You described the budget as ${q(b.quote)}. What is the maximum you can spend?`
      : isRange ? `You mentioned ${q(b.quote)}. What is the maximum you can spend, and should it include costs such as ${extras}?`
        : `You mentioned ${q(b.quote)}. Is that a fixed maximum, and should it include costs such as ${extras}?`, bU);
  } else if (bM.length) push('budget', 3, `What budget have you set aside for this ${noun}, and is it fixed?`, bM);
  // pages / features / what
  const what = by((i) => M(i) && i.slot === 'what');
  if (what.length) push('what', 3.2, 'What exactly would you like us to build (for example a website, an app, or designs), and what is it for?', what);
  const pM = by((i) => M(i) && i.slot === 'pages');
  if (pM.length) push('pages', 3, result.projectType === 'app' ? 'Which screens should the app have?' : noun === 'web app' ? 'Which screens or views should it have, and who will use each one?' : noun === 'store' ? 'Which pages and product categories should the store have?' : `Which pages should the website have (for example Home, About, Services, Contact)?`, pM);
  const fM = by((i) => M(i) && i.slot === 'features');
  if (fM.length) push('features', 3, result.projectType === 'app' || noun === 'web app' ? `What should users be able to do in the ${noun}?` : `What should visitors be able to do on the ${noun} (for example contact you, book, buy or sign up)?`, fM);
  const plat = by((i) => M(i) && i.slot === 'platforms');
  if (plat.length) push('platforms', 2.6, 'Should the app work on iPhone (iOS), Android, or both?', plat);
  // tentative features/items
  const tent = by((i) => U(i) && i.tentative && !conflictRefs.has(i.id));
  const seenClause = new Set();
  for (const t of tent) {
    const cl = t.clause || t.quote;
    if (seenClause.has(cl) || seenClause.size >= 3) continue;
    seenClause.add(cl);
    const asked = /\?\s*$/.test(t.clause ? '' : '') || /^(?:can|could|would|will|do|does|is|are|should)\b/i.test(cl) || /Asked as a question/.test(t.reason);
    push(`tentative-${t.id}`, 2.2, asked ? `You asked ${q(cl)}. Should this be part of this project and included in the quote?` : `You mentioned ${q(cl)}. Is this needed for launch, or can it come later?`, [t]);
  }
  // scope / open
  const sc = by((i) => i.vagueType === 'scope' && !conflictRefs.has(i.id));
  if (sc.length) push('scope', 2.1, `You mentioned ${sc.slice(0, 3).map((i) => q(i.term.quote)).join(', ')}. How many exactly, or which ones?`, sc);
  for (const r of by((i) => i.category === 'reference' && U(i)).slice(0, 1)) {
    push('reference', 2.4, `You mentioned ${q(r.quote)}. Which parts of ${r.refName} do you need in the first version, and which can wait?`, [r]);
  }
  const redo = by((i) => i.category === 'scope' && i.redesign);
  if (redo.length) push('redesign', 2.3, `For ${q(redo[0].quote)}: what should stay the same, what must change, and can you share access to the current ${/store|shop/i.test(redo[0].quote) ? 'store' : /app/i.test(redo[0].quote) ? 'app' : 'site'}?`, redo);
  const op = by((i) => i.vagueType === 'open');
  if (op.length) push('open', 2, `You wrote ${q(op[0].quote)}. Is that the complete list, or should anything else be included?`, op);
  // content / assets / domain
  const cM = by((i) => M(i) && i.slot === 'content');
  const aM = by((i) => M(i) && i.slot === 'assets');
  const clientGives = items.filter((i) => i.category === 'responsibility' && i.party === 'client' && i.label === LABELS.CONFIRMED);
  if (cM.length) push('content', 2, `Who will write the text${/menu|price/i.test(result.text) ? ' (for example menu items and prices)' : result.projectType === 'app' ? ' in the app' : result.projectType === 'design' ? ' that goes into the designs' : ' for each page'}, and when can we have it?`, cM);
  if (aM.length) push('assets', 2, clientGives.length ? 'Do you also have photos and branding (logo, colours, fonts) we should use, or should we create or source them?' : 'Do you have a logo, photos and brand colours we should use, or should we create or source them?', aM);
  const fmt = by((i) => M(i) && i.slot === 'formats');
  if (fmt.length) push('formats', 2.6, 'Which formats, sizes and how many items do you need (for example PNG and SVG files, A4 print, or 10 social posts)?', fmt);
  const conc = by((i) => M(i) && i.slot === 'concepts');
  if (conc.length) push('concepts', 1.6, 'How many initial concepts or options would you like to see before we refine one?', conc);
  const rights = by((i) => M(i) && i.slot === 'rights');
  if (rights.length) push('rights', 1.6, 'Will you need the editable source files and full usage rights?', rights);
  const be = by((i) => M(i) && i.slot === 'backend');
  if (be.length) push('backend', 1.6, 'Will users need accounts, where should the data be stored, and whose App Store / Play Store account should we publish under?', be);
  const dom = by((i) => (M(i) && i.slot === 'domain') || (i.category === 'domain' && U(i)));
  const domQ = dom.find((i) => i.label === LABELS.UNCLEAR);
  if (domQ) push('domain', 2, `You asked ${q(domQ.quote)}. Would you like us to buy and manage the domain and hosting for you, in your name, with the yearly costs included in the quote?`, dom);
  else if (dom.length) push('domain', 1.5, 'Do you already own a domain name and hosting? If not, should we buy them for you, and in whose name?', dom);
  // style / ease / quality
  const st = by((i) => i.vagueType === 'style' && !conflictRefs.has(i.id));
  const stM = by((i) => M(i) && i.slot === 'style');
  if (st.length) push('style', 1.5, `Could you share 2–3 ${result.projectType === 'design' ? 'designs' : result.projectType === 'app' ? 'apps' : 'websites'} you like? It will help us agree on what ${(() => { const w = uniqCI(st.map((i) => i.term.quote)).slice(0, 3); return w.map(q).join(' and ') + (w.length > 1 ? ' mean' : ' means'); })()} to you.`, st);
  else if (stM.length) push('style', 1.5, 'Do you have any style references, colours or examples you like?', stM);
  const ez = by((i) => i.vagueType === 'ease' && !conflictRefs.has(i.id));
  if (ez.length) push('ease', 1.5, `What does ${q(ez[0].term.quote)} mean for you here: fewer pages, fewer features, or easy for your team to update?`, ez);
  const ql = by((i) => i.vagueType === 'quality');
  if (ql.length) {
    const words = uniqCI(ql.map((i) => i.term.quote)).slice(0, 3);
    const all = words.join(' ').toLowerCase();
    const eg = /secure|robust|reliable/.test(all) ? 'who can see what, login security, backups' : /seo|traffic|viral/.test(all) ? 'target keywords, Google Search setup, monthly SEO tasks' : /convert|sales|leads|engagement/.test(all) ? 'a target number of enquiries or sales, and how we will measure it' : /scal/.test(all) ? 'how many users or orders it must handle' : 'a page-load time or another number we can check';
    push('quality', 1.3, `What would count as ${words.map(q).join(' and ')} for you? A measurable target helps us agree on it (for example ${eg}).`, ql);
  }
  const hd = by((i) => i.vagueType === 'hedge');
  if (hd.length) push('hedge', 1.4, `You wrote ${q(hd[0].quote)}. Is this required, or optional?`, hd);
  // devices, sign-off, revisions, maintenance, languages, a11y
  const dev = by((i) => M(i) && i.slot === 'devices');
  if (dev.length) push('devices', 1, 'Should the site work equally well on mobile phones and computers?', dev);
  const so = by((i) => M(i) && i.slot === 'signoff');
  if (so.length) push('signoff', 1, 'Who will approve the finished work, and what needs to be true for it to count as done?', so);
  const rv = by((i) => M(i) && i.slot === 'revisions');
  if (rv.length) push('revisions', result.projectType === 'design' ? 2 : 1, 'How many rounds of changes would you like included in the price?', rv);
  const mt = by((i) => M(i) && i.slot === 'maintenance');
  if (mt.length) push('maintenance', 1, `After launch, will you update the content yourselves, or would you like us to maintain the ${noun}?`, mt);
  const lg = by((i) => M(i) && i.slot === 'languages');
  if (lg.length) push('languages', 0.5, `Should the ${noun} be in English only, or in other languages too?`, lg);
  const ax = by((i) => M(i) && i.slot === 'accessibility');
  if (ax.length) push('accessibility', 0.4, `Do you need the ${noun} to meet any accessibility standard (for example for screen-reader users)?`, ax);

  qs.sort((a, b) => b.priority - a.priority || a.order - b.order);
  return { main: qs.slice(0, MAIN_QUESTIONS), more: qs.slice(MAIN_QUESTIONS) };
}

// ---------------------------------------------------------------------------
// 7. Export helpers
// ---------------------------------------------------------------------------
export function briefToMarkdown(fields, checklist, opts = {}) {
  const lines = [`# Project brief (draft)`, '', '> Draft prepared from the client\'s message. Items marked "To be confirmed" still need the client\'s answer.', ''];
  for (const f of fields) {
    const v = (f.value || '').trim();
    if (v.includes('\n')) { lines.push(`**${f.label}:**`); v.split('\n').forEach((l) => lines.push(`- ${l}`)); }
    else lines.push(`**${f.label}:** ${v}`);
  }
  if (checklist && checklist.length) {
    lines.push('', '## Deliverables checklist');
    checklist.forEach((c) => lines.push(`- [${c.done ? 'x' : ' '}] ${c.text}`));
  }
  if (opts.questions && opts.questions.length) {
    lines.push('', '## Open questions for the client');
    opts.questions.forEach((q, i) => lines.push(`${i + 1}. ${q}`));
  }
  if (opts.quote) lines.push('', '## Original request', '', ...opts.quote.split('\n').map((l) => `> ${l}`));
  return lines.join('\n');
}

export function briefToText(fields, checklist, opts = {}) {
  const lines = ['PROJECT BRIEF (DRAFT)', 'Items marked "To be confirmed" still need the client\'s answer.', ''];
  for (const f of fields) {
    const v = (f.value || '').trim();
    if (v.includes('\n')) { lines.push(`${f.label}:`); v.split('\n').forEach((l) => lines.push(`  - ${l}`)); }
    else lines.push(`${f.label}: ${v}`);
  }
  if (checklist && checklist.length) {
    lines.push('', 'DELIVERABLES CHECKLIST');
    checklist.forEach((c) => lines.push(`[${c.done ? 'x' : ' '}] ${c.text}`));
  }
  if (opts.questions && opts.questions.length) {
    lines.push('', 'OPEN QUESTIONS FOR THE CLIENT');
    opts.questions.forEach((q, i) => lines.push(`${i + 1}. ${q}`));
  }
  if (opts.quote) lines.push('', 'ORIGINAL REQUEST', opts.quote);
  return lines.join('\n');
}

export function questionsToMessage(questions) {
  if (!questions.length) return '';
  return ['Hi, thanks for sharing the details. Before I prepare a quote and timeline, could you help me with a few questions?', '',
    ...questions.map((q, i) => `${i + 1}. ${q}`), '', 'Thank you!'].join('\n');
}
