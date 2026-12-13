import { readFile, mkdir, writeFile } from 'node:fs/promises';

const file = path => new URL(path, import.meta.url);
const read = path => readFile(file(path), 'utf8').then(s => s.replaceAll('\r\n', '\n'));

export async function build() {
  const [html, css, rules, app] = await Promise.all(
    ['layout.html', 'style.css', '../src/rules.mjs', 'screen.mjs'].map(read)
  );
  return html.replace('/*STYLE*/', () => css)
    .replace('/*LOGIC*/', () => rules + '\n' + app);
}
if (import.meta.main) {
  await mkdir(file('../docs'), {recursive:true});
  await writeFile(file('../docs/index.html'), await build());
  await writeFile(file('../docs/.nojekyll'), '');
  console.log('Open docs/index.html in your browser. The demo works offline.');
}
