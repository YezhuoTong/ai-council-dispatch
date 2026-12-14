import { build } from 'esbuild';
import { mkdir, writeFile } from 'node:fs/promises';
await mkdir('dist', { recursive: true });
await build({
  entryPoints: ['src/renderer/main.tsx'], outfile: 'dist/workbench.js', bundle: true,
  platform: 'browser', format: 'esm', target: 'chrome140', jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"production"' },
  assetNames: 'assets/[name]-[hash]', loader: { '.png': 'file', '.jpg': 'file', '.webp': 'file' },
  legalComments: 'eof', minify: true,
});
const policy = [
  "default-src 'none'", "script-src 'self'", "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:", "font-src 'self'", "object-src 'none'", "base-uri 'none'",
  "form-action 'none'", "frame-src 'self' about: blob: data: http://127.0.0.1:* http://localhost:* http://[::1]:* https://127.0.0.1:* https://localhost:* https://[::1]:*",
].join('; ');
await writeFile('dist/index.html', `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Dispatch · AI Council Studio</title><link rel="stylesheet" href="./workbench.css"></head><body><div id="root"></div><script type="module" src="./workbench.js"></script></body></html>`);
