import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath, URL } from 'node:url';

/**
 * GitHub Pages deployment notes
 * ----------------------------
 * `base` is intentionally './' so the built bundle works from any sub-path,
 * including `https://user.github.io/repo/`. The portal uses HashRouter, so no
 * server-side rewrite rules are needed (and Pages cannot provide them).
 * Book, tutorial and workbook markdown is copied into `public/content` by
 * `scripts/sync-content.mjs`, which runs from `predev` / `prebuild`.
 */
export default defineConfig({
  base: './',
  plugins: [react()],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  build: {
    outDir: 'dist',
    target: 'es2022',
    chunkSizeWarningLimit: 1200,
    rollupOptions: {
      output: {
        manualChunks: {
          react: ['react', 'react-dom', 'react-router-dom'],
          md: ['react-markdown', 'remark-gfm', 'rehype-highlight', 'highlight.js'],
        },
      },
    },
  },
  server: { host: true, port: 3000 },
  preview: { host: true, port: 3000 },
});
