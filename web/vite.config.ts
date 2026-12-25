import { fileURLToPath, URL } from 'node:url'

import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vite'

// The Python server hosts dist/ next to it and owns /api, so the dev server
// proxies there instead of duplicating any backend behaviour.
export default defineConfig({
  // Vite keeps its prebuilt dependencies in `node_modules/.vite` by default. A worktree's
  // `node_modules` may be a link to the main checkout's, and then every checkout's dev server
  // writes the one cache: a server starting in one rebuilt it while another's browser suite
  // ran, and that suite's pages lost their modules mid-test. The cache is a checkout's own,
  // beside the other tools' caches.
  cacheDir: fileURLToPath(new URL('../.cache/vite', import.meta.url)),
  // Both entry points share Sortable. Discovering it on the first board
  // after loading another view invalidated the active page and its focus.
  optimizeDeps: { include: ['sortablejs', '@vueuse/integrations/useSortable'] },
  plugins: [vue()],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
    // A worktree links `node_modules` to the main checkout's. Followed, the link puts the
    // libraries outside the package, and Rolldown then names the chunks differently: the
    // bundle a worktree committed was not the one a clean checkout builds, so the hosted
    // comparison and the release check refused it, though the code was the same.
    preserveSymlinks: true,
  },
  // Vite 8 defaults `cssTarget` to `build.target`, which is chrome111, and
  // Lightning CSS, its CSS minifier, lowers any syntax the target predates.
  // Native nesting is the one this project uses, and Chrome 111 predates it:
  // at the default every nested rule is flattened back into repeated selectors
  // and `user-select` gains a `-webkit-` twin. The desktop app runs Chromium 156
  // while a browser reader is on an evergreen one, so lowering it would spend
  // selector clarity to reach nobody.
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    cssTarget: 'chrome150',
    // The service is on the reader's own machine, so a chunk costs its parsing and no download.
    // The limit stands just over the largest two, the first screen's and the graph's layout
    // worker (1.27 and 1.45 MB), so the build speaks only when one of them grows.
    chunkSizeWarningLimit: 1500,
    rolldownOptions: {
      output: {
        // The libraries the first screen runs — Vue, the router, i18n, zod,
        // Reka — change far less often than the application, so they ship as
        // their own chunk and keep their hash, and the cache, across releases.
        // `$initial` keeps the group to what the entry imports statically: a
        // library only a lazy view uses, such as Vue Flow, stays in that view's
        // chunk instead of being pulled forward onto the first screen.
        codeSplitting: {
          groups: [{ name: 'vendor', test: /[\\/]node_modules[\\/]/, tags: ['$initial'] }],
        },
      },
    },
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8642',
        changeOrigin: true,
      },
    },
  },
})
