import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'

// Library build: vue is provided by the consumer as a global (Vue), so it is
// externalized here. Artifacts are emitted under dist/gen/ahp-client/ so they
// can coexist with other generated assets (mirrors the fm-grid convention).
//   dist/gen/ahp-client/ahp-client.js       (ESM entry)
//   dist/gen/ahp-client/ahp-client.umd.cjs  (UMD entry)
//   dist/gen/ahp-client/ahp-client.css      (bundled stylesheet)
export default defineConfig({
  plugins: [vue(), tailwindcss()],
  server: {
    port: 5173,
  },
  build: {
    lib: {
      entry: 'src/index.ts',
      name: 'ahpClient',
      fileName: 'gen/ahp-client/ahp-client',
    },
    rollupOptions: {
      external: ['vue'],
      output: {
        globals: {
          vue: 'Vue',
        },
        dir: 'dist/',
        // vite 5's CSS post-plugin passes a legacy asset object (with `name`)
        // while rollup 4 uses `names[]`; handle both so the bundled stylesheet
        // is always emitted under gen/ahp-client/.
        assetFileNames: (assetInfo: any) => {
          const name = assetInfo.names?.[0] ?? assetInfo.name ?? ''
          if (name.endsWith('.css')) {
            return 'gen/ahp-client/ahp-client.css'
          }
          return 'gen/ahp-client/assets/[name]-[hash].[ext]'
        },
      },
      preserveEntrySignatures: 'strict',
    },
  },
})
