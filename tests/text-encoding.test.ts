import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = path.resolve(process.cwd());

const includedExtensions = new Set([
  '.ts', '.tsx', '.js', '.mjs', '.cjs',
  '.css', '.html', '.json', '.md', '.txt',
  '.yml', '.yaml',
]);

const ignored = new Set([
  '.git', 'node_modules', 'dist', 'dist-electron',
  'dist-renderer', 'coverage',
]);

function authoredTextFiles(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory() && ignored.has(entry.name)) continue;
    const full = path.join(dir, entry.name);

    if (entry.isDirectory()) {
      authoredTextFiles(full, out);
    } else if (
      entry.isFile() &&
      includedExtensions.has(path.extname(entry.name).toLowerCase())
    ) {
      out.push(full);
    }
  }
  return out;
}

const knownMojibake = [
  '\u00e2\u2020\u2019',
  '\u00e2\u0153\u201c',
  '\u00e2\u20ac\u201d',
  '\u00e2\u20ac\u201c',
  '\u00e2\u20ac\u02dc',
  '\u00e2\u20ac\u2122',
  '\u00e2\u20ac\u0153',
  '\u00c2\u00b7',
  '\u00e2\u2030\u02c6',
  '\u00e2\u20ac\u00a6',
];

describe('public/source text encoding', () => {
  it('contains no known mojibake sequences', () => {
    const failures: string[] = [];

    for (const file of authoredTextFiles(root)) {
      const text = fs.readFileSync(file, 'utf8');
      for (const broken of knownMojibake) {
        if (text.includes(broken)) {
          failures.push(
            `${path.relative(root, file)} contains ${JSON.stringify(broken)}`,
          );
        }
      }
    }

    expect(failures).toEqual([]);
  });

  it('contains no Unicode replacement characters', () => {
    const failures = authoredTextFiles(root)
      .filter((file) => fs.readFileSync(file, 'utf8').includes('\ufffd'))
      .map((file) => path.relative(root, file));

    expect(failures).toEqual([]);
  });
});
