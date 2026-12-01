import { defineConfig } from 'vite';

// Dev: the wizard on :5173 proxies the calculation API to the Node server (npm start, :8795).
export default defineConfig({
  root: 'web',
  base: '/m/au-tax/',
  server: { host: '127.0.0.1', port: 5173, strictPort: true, proxy: { '^/m/au-tax/(calc|me|login|logout|tax-years)$': `http://127.0.0.1:${process.env.AUTAX_PORT ?? 8795}` } },
  build: { outDir: 'dist', emptyOutDir: true },
});
