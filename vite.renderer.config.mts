import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const nonce = randomBytes(24).toString('base64');

export default defineConfig(({ command }) => ({
  base: './',
  html: command === 'serve' ? { cspNonce: nonce } : undefined,
  plugins: [
    react(),
    {
      name: 'savtill:dev-csp',
      apply: 'serve',
      transformIndexHtml(html) {
        // Vite's refresh preamble is inline. Keep the packaged policy independent.
        return html
          .replace("script-src 'self'", `script-src 'self' 'nonce-${nonce}'`)
          .replace(
            "connect-src 'none'",
            "connect-src 'self' ws://localhost:* ws://127.0.0.1:*",
          );
      },
    },
    {
      name: 'savtill:font-notice',
      apply: 'build',
      async generateBundle() {
        const source = await readFile(
          new URL('./src/assets/fonts/OFL.txt', import.meta.url),
        );
        this.emitFile({
          type: 'asset',
          fileName: 'licenses/geist.txt',
          source,
        });
      },
    },
  ],
  build: {
    target: 'es2023',
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'react',
              test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/,
            },
          ],
        },
      },
    },
  },
}));
