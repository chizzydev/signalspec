import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const studio = path.resolve(here, '..');

fs.mkdirSync(path.join(studio, 'dist-electron'), { recursive: true });
fs.copyFileSync(
  path.join(studio, 'electron', 'preload.cjs'),
  path.join(studio, 'dist-electron', 'preload.cjs'),
);

console.log('SIGNALSPEC_PRELOAD_COPY=PASS');
