import { configDefaults } from 'vitest/config'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import path from 'node:path'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    // Listen on all interfaces (needed inside the deploy/preview containers).
    host: '0.0.0.0',
    // Pin the port so a stray second `npm run dev` fails loudly instead of
    // silently drifting to 5174/5175 and leaving stale tabs on dead ports.
    port: 5173,
    strictPort: true,
    proxy: {
      // The platform-admin panel (admin.localhost) calls /admin/auth/* and
      // /admin/platform-admins same-origin through this proxy, so its HttpOnly
      // session cookie works when VITE_API_URL is empty.
      '/admin': {
        target: 'http://localhost:3001',
        changeOrigin: true,
        // The portal also has pages under /admin (/admin/users, /admin/factory-setup).
        // A page load or refresh asks for text/html: serve the app, not the backend.
        // fetch/XHR API calls don't, so they still go to the backend.
        bypass: (req) => (req.headers.accept?.includes('text/html') ? '/index.html' : undefined),
      },
    },
  },
  // e2e/ is Playwright's (layout checks against a running backend), not Vitest's
  test: { exclude: [...configDefaults.exclude, 'e2e/**'] },
})
