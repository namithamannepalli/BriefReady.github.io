// Builds dist/briefready.html: one self-contained file (CSS + JS inlined) for offline use or simple hosting.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
const strip = (src) => src.replace(/^import[\s\S]*?from\s+'[^']+';\s*$/gm, '').replace(/^export\s+(?=const|function|let|class)/gm, '');
const js = ['src/examples.js', 'src/engine.js', 'src/app.js'].map((f) => `// ---- ${f}\n${strip(readFileSync(f, 'utf8'))}`).join('\n');
let html = readFileSync('index.html', 'utf8');
html = html.replace(/<meta http-equiv="Content-Security-Policy"[^>]*>\n?/, '')
  .replace('<link rel="stylesheet" href="src/styles.css">', `<style>\n${readFileSync('src/styles.css', 'utf8')}</style>`)
  .replace('<script type="module" src="src/app.js"></script>', '')
  .replace('</body>', `<script type="module">\n${js.replace(/<\/script/gi, '<\\/script')}\n</script>\n</body>`);
mkdirSync('dist', { recursive: true });
writeFileSync('dist/briefready.html', html);
console.log('dist/briefready.html', html.length, 'bytes');
