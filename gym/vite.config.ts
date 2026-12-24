import { defineConfig } from 'vite';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

// The shared engine lives in ../tracker/src, outside this folder: let the dev server read it.
export default defineConfig({
  // Cache one matching HTML + hashed JS/CSS release. No queries or credentials.
  plugins: [{
    name: 'gym-offline-shell',
    apply: 'build',
    enforce: 'post',
    generateBundle(_, bundle) {
      const assets = Object.keys(bundle).filter((k) => k.endsWith('.js') || k.endsWith('.css')).map((k) => '/' + k);
      const source = readFileSync(new URL('./worker.js', import.meta.url), 'utf8');
      const version = createHash('sha256').update(source + assets.join('|')).digest('hex').slice(0, 16);
      this.emitFile({ type: 'asset', fileName: 'gym-worker.js', source:
        `const cacheName = 'raqib-gym-${version}';\nconst shell = ${JSON.stringify(['/', ...assets])};\n` + source });
    },
  }],
  server: { fs: { allow: ['..'] } },
  build: { target: 'es2022' },
});
