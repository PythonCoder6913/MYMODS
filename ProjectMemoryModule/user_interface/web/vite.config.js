import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// GitHub Pages serves this app from the repository subpath.
export default defineConfig({
  base: '/MYMODS/',
  plugins: [react()],
})
