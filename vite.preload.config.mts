import { defineConfig } from 'vite';

// The sandboxed preload can require only Electron and a few built-ins.
// Bundle the electron-trpc bridge as part of the one CommonJS entry.
export default defineConfig({ build: { target: 'chrome140' } });
