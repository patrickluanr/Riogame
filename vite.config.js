import { defineConfig } from 'vite'
const allowedHosts = ['.preview.chatgpt.site']
if (process.env.RIO_PREVIEW_HOST) allowedHosts.push(process.env.RIO_PREVIEW_HOST)

export default defineConfig({
  // Deployment base path. Default '/' serves at a domain root; GitHub
  // Pages project sites live under '/<repo>/' (here '/Riogame/'), so the
  // deploy workflow builds with that base. Runtime asset URLs resolve
  // through asset() in src/data.ts using import.meta.env.BASE_URL;
  // Vite itself rewrites index.html and CSS public-asset references.
  base: process.env.RIO_BASE_PATH ?? '/',
  server: { allowedHosts },
  preview: { allowedHosts },
  build: {
    rolldownOptions: {
      output: { codeSplitting: { groups: [{ name: 'three', test: /node_modules[\\/]three[\\/]/ }] } },
    },
    chunkSizeWarningLimit: 850,
  },
})
