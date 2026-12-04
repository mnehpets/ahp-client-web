import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url))

// Two-page static site: / (landing) and /u/ (embedded client).
// `base: './'` keeps asset links relative, so the output also works when
// hosted under a sub-path (e.g. GitHub Pages project sites).
export default defineConfig({
  base: './',
  plugins: [vue(), tailwindcss()],
  build: {
    rollupOptions: {
      input: {
        index: here('index.html'),
        u: here('u/index.html'),
      },
    },
  },
})
