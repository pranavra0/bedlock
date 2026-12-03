import { resolve } from 'node:path'
import { defineConfig } from 'vite'
import { compressStaticAssets } from './apps/server/static-assets.ts'

export default defineConfig({
  plugins: [{
    name: 'bedlock-static-brotli',
    apply: 'build',
    async writeBundle({ dir }) {
      if (dir) await compressStaticAssets(resolve(dir))
    },
  }],
})
