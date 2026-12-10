import { defineConfig } from 'vite'

// The marketing site is built from the repository root: index.html plus site/.
// The bot and the dashboard are separate Node programs and are not part of the build.
export default defineConfig({
  publicDir: false,
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2020',
  },
})
