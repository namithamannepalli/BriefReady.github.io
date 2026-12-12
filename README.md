# BriefReady

**Turn a vague project request into a draft brief that is honest about what it doesn't know.**

Freelancers and small teams receive requests like *“Build a modern website quickly”*. BriefReady takes one pasted request and returns:

- every point labelled **✓ Confirmed**, **? Unclear** or **✗ Missing**, with the client's exact words quoted
- vague words flagged (“modern”, “simple”, “ASAP”, “around Rs 40,000”, “etc.”)
- contradictions flagged (for example “ASAP” *and* “before Diwali”, or “simple” *and* online ordering)
- an **editable draft brief** and **deliverables checklist** filled **only** from confirmed points, with every other field reading *To be confirmed*
- a short, **prioritised list of questions** for the client, ready to copy as a message

Everything runs in the browser. No account, no server, no tracking, and no integrations.

**Live app:** `https://<your-github-username>.github.io/briefready/` (replace with your link)

---

## How to use it

1. Paste the client's message, or click an example.
2. Press **Analyse request** (or Ctrl + Enter).
3. **Review:** click any highlight in the original text to jump to its point, or click a quote to see it in the request. Change any label or remove a point. The brief and questions update.
4. **Brief:** edit any field, then copy it as Markdown or plain text, download it as `.md`, or print it.
5. **Checklist:** tick, edit, add or delete deliverables, then copy.
6. **Questions:** reorder, edit, add or delete questions, then **Copy as message**.

## The core rule: no invented requirements

Every Confirmed or Unclear point carries `start`/`end` offsets and a `quote`. A verifier (`verify()` in `src/engine.js`) drops any point where

```js
text.slice(start, end) !== quote
```

Missing points carry no quote, only a reason and a decision slot. The brief composer reads **only** Confirmed points. Both rules are covered by automated tests, including a property test on 500 randomised inputs.

## How it works

`src/engine.js` is a deterministic, dependency-free pipeline:

| Step | What it does |
|---|---|
| 1. Segment | Splits the text into sentences and clauses and keeps character offsets |
| 2. Extract | Deliverables, pages and screens (named, counted or listed), features (“customers should be able to…”, feature nouns), responsibilities (“we'll send…”, “you will write…”), deadlines (exact dates, durations, events, relative dates, ambiguous dd/mm), budget (exact, cap, approximate, range, “tight”), platforms, technology, integrations, languages, domain and hosting, sign-off, revisions, maintenance, formats and quantities |
| 3. Vague-term lexicon | 140 term patterns in 7 groups (style, time, ease, scope, hedges, open-ended lists, quality), based on ISO/IEC/IEEE 29148 language criteria and Wiegers' ambiguous-terms list. Guards prevent false hits such as “best regards” or “something” |
| 4. Labelling | Confirmed = stated plainly. Unclear = vague, tentative (“maybe”, “later”), asked as a question, approximate, a range, a relative or event date, or an ambiguous date format |
| 5. Conflicts | 9 rules: urgency vs a date, “simple” vs a complex feature, low budget vs scope, short timeline vs large scope, two budgets, two dates, page count vs pages named, one-page vs several pages, “no login” vs account features |
| 6. Decision slots | A checklist for each project type (website, mobile app, design). Every unfilled slot becomes a Missing point, and a readiness score shows how many decisions are settled |
| 7. Verify | Drops any point whose quote does not match the source |
| 8. Brief and checklist | Built from Confirmed points only |
| 9. Questions | One client-facing question per open decision, quoting the client's words. Ranked by blocking weight (price, date and scope first, then responsibilities, then style), capped at 7, with the rest under “More questions” |

`src/app.js` is the interface, written in plain JavaScript with DOM APIs. User text is only ever inserted with `textContent`, never `innerHTML`.

## Project structure

```
index.html            the app (loads src/ as ES modules)
src/engine.js         analysis engine (pure functions, also runs in Node)
src/app.js            user interface
src/examples.js       example requests (written for demonstration)
src/styles.css        styles (responsive, print styles, reduced-motion support)
tests/engine.test.js  22 unit, golden and property tests (node:test)
tests/corpus.js       25 labelled test requests (written for testing, not real client data)
tests/e2e.py          optional browser test (Playwright)
tools/build-single.mjs  builds dist/briefready.html, a single-file offline version
```

## Run locally

```bash
# any static server works, for example:
python3 -m http.server 8000
# then open http://localhost:8000
```

Run the tests (Node 18 or later, no install needed):

```bash
npm test
```

## Deploy on GitHub Pages

Go to **Settings → Pages**, set **Source: Deploy from a branch**, choose the `main` branch and the `/ (root)` folder, and save. The site appears at `https://<username>.github.io/<repo>/` within a minute or two.

## Privacy and security

- All analysis runs in the browser tab. Nothing is uploaded, logged or stored, and closing the tab erases it.
- A Content-Security-Policy blocks network requests (`connect-src 'none'`) and external scripts.
- Pasted text is rendered as text, never as HTML, which blocks script injection. This is tested.
- Every output is labelled as a draft. The user can edit every field and override every label, and nothing is sent automatically.

## Known limitations

- English only. Rules are tuned for web, app and design requests.
- Rule-based extraction can miss unusual phrasing. When it is unsure it chooses Unclear rather than Confirmed, and the user can correct any label.
- It does not convert festival or event names into dates on purpose, because the year and exact day must come from the client.
- Accessibility was checked with keyboard navigation and labels. A full screen-reader audit is planned for Round 3.

## Disclosures

- **Built during the official Round 2 build window (10–13 December 2026)** for the TryHackingMe Hackathon.
- **No third-party libraries or templates** are used in the app. It is plain HTML, CSS and JavaScript.
- **AI assistance:** an AI assistant (Claude, by Anthropic) was used substantially to help write the code, tests and documentation. I directed the design, reviewed and tested the output, and am responsible for the submission.
- Example and test requests were written for demonstration and testing. They are not real client data and not user-research results.

## Licence

MIT. See `LICENSE`.
