import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// GitHub Pages uses a repository subpath; Cloudflare Workers serves from the domain root.
export default defineConfig({
  base: process.env.GITHUB_ACTIONS === 'true' ? '/MYMODS/' : '/',
  plugins: [react()],
})
