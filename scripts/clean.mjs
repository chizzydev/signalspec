import { rm } from 'node:fs/promises';

const targets = [
  'apps/studio/dist-renderer',
  'apps/studio/dist-electron',
  'coverage',
];

for (const target of targets) {
  await rm(target, { recursive: true, force: true });
}
console.log('CLEAN=PASS');
