import process from "node:process"
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    tailwindcss(),
    react(),
    {
      name: 'deployment-revision',
      transformIndexHtml() {
        const revision = process.env.VERCEL_GIT_COMMIT_SHA
        if (!revision || !/^[a-f0-9]{40}$/.test(revision)) return []
        return [{ tag: 'meta', attrs: { name: 'deployment-revision', content: revision } }]
      },
    }
  ],
})
