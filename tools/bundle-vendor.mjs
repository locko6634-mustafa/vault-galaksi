// vendor/cm.js ve vendor/md.js ESM paketlerini üretir (küçültülmüş, kaynak haritasız).
// Kullanım: npm run vendor
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const bundles = {
  'vendor/cm.js': `
    export * as state from '@codemirror/state';
    export * as view from '@codemirror/view';
    export * as commands from '@codemirror/commands';
    export * as language from '@codemirror/language';
    export * as search from '@codemirror/search';
    export * as autocomplete from '@codemirror/autocomplete';
    export * as markdown from '@codemirror/lang-markdown';
    export * as highlight from '@lezer/highlight';
    export { basicSetup, minimalSetup } from 'codemirror';
  `,
  'vendor/md.js': `
    export { default as MarkdownIt } from 'markdown-it';
    export { default as DOMPurify } from 'dompurify';
  `,
};

for (const [out, contents] of Object.entries(bundles)) {
  await build({
    stdin: { contents, resolveDir: root, sourcefile: `giris-${path.basename(out)}`, loader: 'js' },
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    minify: true,
    sourcemap: false,
    legalComments: 'none',
    outfile: path.join(root, out),
    logLevel: 'warning',
  });
  console.log('üretildi:', out);
}
