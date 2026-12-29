import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { cpSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

// Ship all lazy tools, PDF fonts, CMaps and decoders. A first-time offline
// native launch must not depend on a previous visit to any tool.
function offlineAssets() {
  return {
    name: 'offline-assets',
    closeBundle() {
      for (const directory of ['cmaps', 'standard_fonts', 'wasm']) {
        cpSync(`node_modules/pdfjs-dist/${directory}`, `dist/pdfjs/${directory}`, { recursive: true });
      }
      const files = readdirSync('dist', { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile() && entry.name !== 'sw.js')
        .map((entry) => `${entry.parentPath}/${entry.name}`.replaceAll('\\', '/').replace(/^dist\//, ''))
        .sort();
      const hash = createHash('sha256');
      for (const file of files) hash.update(readFileSync(`dist/${file}`));
      const source = readFileSync('public/sw.js', 'utf8')
        .replace(/'docviewer-[^']+'/, JSON.stringify(`docviewer-${hash.digest('hex').slice(0, 16)}`))
        .replace(/const APP_SHELL = \[[\s\S]*?\];/, `const APP_SHELL = ${JSON.stringify(['/', ...files.map((file) => '/' + file)])};`);
      writeFileSync('dist/sw.js', source);
    },
  };
}

// Strict offline CSP. Vite's dev-only React refresh preamble needs 'unsafe-inline'
// during local development; production keeps the strict policy.
function devCsp(devServer = false) {
  return {
    name: 'dev-csp',
    transformIndexHtml(html) {
      if (!devServer) return html;
      return html.replace(
        "script-src 'self' 'wasm-unsafe-eval'",
        "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'",
      );
    },
  };
}

export default defineConfig(({ command }) => {
  const buildId = `dv-${new Date().toISOString().replace(/[-:TZ.]/g, '').slice(0, 14)}`;
  return {
    define: {
      __DOCVIEWER_BUILD_ID__: JSON.stringify(buildId),
    },
    plugins: [react(), devCsp(command === 'serve'), offlineAssets()],
    server: { host: '127.0.0.1' },
    build: {
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes('node_modules/react') || id.includes('node_modules/react-dom')) return 'vendor-react';
            if (id.includes('node_modules/lucide-react')) return 'vendor-icons';
            if (id.includes('node_modules/xlsx')) return 'engine-xlsx';
            if (id.includes('node_modules/pdf-lib')) return 'engine-pdf-lib';
            if (id.includes('node_modules/jszip')) return 'engine-zip';
          },
        },
      },
    },
  };
});
