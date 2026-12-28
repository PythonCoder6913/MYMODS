/* global process */
import { createRequire } from 'node:module'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const require = createRequire(import.meta.url)

// GitHub Pages uses a repository subpath; Cloudflare Workers serves from the domain root.
export default defineConfig({
  base: process.env.GITHUB_ACTIONS === 'true' ? '/MYMODS/' : '/',
  plugins: [react()],
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'vendor',
              test: /node_modules[\\/]/,
              maxSize: 300 * 1024,
              priority: 10,
            },
          ],
        },
      },
    },
  },
  resolve: {
    alias: {
      '@supabase/supabase-js': require.resolve('@supabase/supabase-js'),
    },
  },
})
