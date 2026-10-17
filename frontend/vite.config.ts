import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Les routes métier sont chargées à la demande dans l’application. Le
// fractionnement natif de Vite est conservé afin de ne pas précharger les
// bibliothèques lourdes (cartographie, scanner) sur chaque page.
export default defineConfig({
  plugins: [react()],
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
