"""Optional end-to-end check. Requires: pip install playwright && playwright install chromium.
Start a server first:  python3 -m http.server 8765   then run:  python3 tests/e2e.py"""
from playwright.sync_api import sync_playwright

URL = 'http://localhost:8765/index.html'
with sync_playwright() as p:
    b = p.chromium.launch()
    pg = b.new_context(permissions=['clipboard-read', 'clipboard-write']).new_page()
    errors = []
    pg.on('pageerror', lambda e: errors.append(str(e)))
    pg.goto(URL)
    pg.fill('#request', 'Build a modern website quickly')
    pg.click('#analyse-btn')
    assert '1 confirmed' in pg.inner_text('#summary')
    pg.click('#original mark >> nth=0')                      # evidence linking: highlight -> item
    assert pg.evaluate('document.activeElement.id').startswith('item-')
    pg.locator('article.item.confirmed select').first.select_option('unclear')
    pg.click('#tab-brief')
    assert pg.input_value('#f-project').startswith('To be confirmed')
    pg.click('text=Copy as Markdown')
    assert 'Project brief (draft)' in pg.evaluate('navigator.clipboard.readText()')
    pg.click('#edit-btn')
    pg.fill('#request', '<img src=x onerror=alert(1)> need a website <script>alert(2)</script>')
    pg.click('#analyse-btn')
    assert pg.evaluate("document.querySelectorAll('#original img, #original script').length") == 0
    assert not errors, errors
    print('e2e: all checks passed')
    b.close()
