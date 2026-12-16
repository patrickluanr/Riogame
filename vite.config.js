import { defineConfig } from 'vite'
const allowedHosts = ['.preview.chatgpt.site']
if (process.env.RIO_PREVIEW_HOST) allowedHosts.push(process.env.RIO_PREVIEW_HOST)

export default defineConfig({
  server: { allowedHosts },
  preview: { allowedHosts },
  build: {
    rolldownOptions: {
      output: { codeSplitting: { groups: [{ name: 'three', test: /node_modules[\\/]three[\\/]/ }] } },
    },
    chunkSizeWarningLimit: 850,
  },
})
