import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

const configuredHosts = (value: string | undefined) =>
  value?.split(',').map((host) => host.trim()).filter(Boolean) ?? []

export default defineConfig({
  plugins: [react()],
  build: {
    manifest: true,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'vendor',
              test: /node_modules[\\/]/,
              minSize: 24 * 1024,
              maxSize: 420 * 1024,
              entriesAware: true,
            },
          ],
        },
      },
    },
  },
  server: {
    // Pas d’exposition réseau ni de confiance aveugle au Host header par défaut.
    // Pour un tunnel autorisé, définir VITE_DEV_HOST=0.0.0.0 et une liste
    // exacte VITE_DEV_ALLOWED_HOSTS séparée par des virgules.
    host: process.env.VITE_DEV_HOST ?? '127.0.0.1',
    allowedHosts: configuredHosts(process.env.VITE_DEV_ALLOWED_HOSTS),
    port: 5173,
    strictPort: true,
  },
  preview: {
    host: process.env.VITE_PREVIEW_HOST ?? '127.0.0.1',
    allowedHosts: configuredHosts(process.env.VITE_PREVIEW_ALLOWED_HOSTS),
    port: 4173,
    strictPort: true,
  },
})
