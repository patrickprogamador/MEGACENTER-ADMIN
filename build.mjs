import { build } from 'esbuild';
import { cpSync, mkdirSync, rmSync } from 'node:fs';

rmSync('dist', { recursive: true, force: true });
mkdirSync('dist/assets', { recursive: true });

cpSync('public', 'dist', { recursive: true });
cpSync('src/index.html', 'dist/index.html');

await build({
  entryPoints: ['src/app.js'],
  bundle: true,
  splitting: true,
  minify: true,
  sourcemap: false,
  format: 'esm',
  target: ['es2022'],
  outdir: 'dist/assets'
});

await build({
  entryPoints: ['src/styles.css'],
  bundle: false,
  minify: true,
  sourcemap: false,
  outfile: 'dist/assets/app.css'
});
