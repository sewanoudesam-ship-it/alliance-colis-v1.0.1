import { copyFileSync, mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

const ADMIN_ENTRY = 'gestion-dash-services-respo-principe'

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    {
      name: 'copy-admin-entry',
      writeBundle(options) {
        const outDir = options.dir ?? resolve(__dirname, 'dist')
        const target = resolve(outDir, ADMIN_ENTRY, 'index.html')
        mkdirSync(dirname(target), { recursive: true })
        copyFileSync(resolve(outDir, 'index.html'), target)
      },
    },
  ],
  server: {
    // Nécessaire pour GitHub Codespaces / Docker / accès réseau distant :
    // sans "host: true", Vite n'écoute que sur localhost et le port forwarding
    // de Codespaces ne peut rien afficher (page blanche / "connection refused").
    host: true,
    allowedHosts: true,
    port: 5173,
    strictPort: true,
  },
  preview: {
    host: true,
    port: 4173,
  },
})
