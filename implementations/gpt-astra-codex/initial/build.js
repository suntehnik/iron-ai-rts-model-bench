import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
const text = (p) => readFileSync(p, 'utf8');
const uri = (file, mime) => 'data:' + mime + ';base64,' + readFileSync(file).toString('base64');
const js = text('dist/game.js');
const css = text('style.css').replace(
  /url\(["']?(assets\/fonts\/[^"')]+)["']?\)/g,
  (_, p) => 'url(' + uri(p, 'font/woff2') + ')',
);
const html = text('index.html')
  .replace(/<link rel="stylesheet"[^>]+>/, () => '<style>' + css + '</style>')
  .replace(
    '<script type="module" src="main.js"></script>',
    () => '<script type="module">\n' + js.replaceAll('</script>', '<\\/script>') + '\n</script>',
  )
  .replaceAll('assets/atlas.png', uri('assets/atlas.png', 'image/png'));
mkdirSync('dist', { recursive: true });
writeFileSync('dist/robofront.html', html);
