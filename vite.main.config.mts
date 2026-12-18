import { createRequire } from 'node:module';
import { defineConfig } from 'vite';

const require = createRequire(import.meta.url);
export default defineConfig({
  build: { target: 'node24', rollupOptions: { external: [/^node:/] } },
  resolve: {
    alias: { 'electron-trpc/main': require.resolve('electron-trpc/main') },
  },
});
