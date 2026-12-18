import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { defineConfig } from 'vite';

const require = createRequire(import.meta.url);
const pdfium = require.resolve('@embedpdf/pdfium');
export const engineAliases = [
  { find: /^openpgp$/, replacement: require.resolve('openpgp') },
  { find: /^@embedpdf\/pdfium$/, replacement: pdfium },
];

export default defineConfig({
  // The ESM distribution calls createRequire(import.meta.url), which would
  // lose its URL when bundled into the utility process's CommonJS entry.
  resolve: { alias: engineAliases },
  plugins: [
    {
      name: 'pdfium-notice',
      generateBundle() {
        const root = resolve(dirname(pdfium), '..');
        this.emitFile({
          type: 'asset',
          fileName: 'PDFium-LICENSE.txt',
          source: ['LICENSE', 'LICENSE.pdfium']
            .map((name) => readFileSync(resolve(root, name), 'utf8'))
            .join('\n'),
        });
      },
    },
  ],
  build: {
    target: 'node24',
    license: { fileName: 'engine-licenses.md' },
    rollupOptions: {
      external: ['electron', 'node:sqlite', /^node:/],
      output: { codeSplitting: false },
    },
  },
});
