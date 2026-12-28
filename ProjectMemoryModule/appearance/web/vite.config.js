/* global process */
import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// GitHub Pages uses a repository subpath; Cloudflare Workers serves from the domain root.
export default defineConfig({
  base: process.env.GITHUB_ACTIONS === 'true' ? '/MYMODS/' : '/',
  plugins: [react()],
  resolve: {
    alias: {
      '@supabase/supabase-js': fileURLToPath(import.meta.resolve('@supabase/supabase-js')),
    },
  },
})
