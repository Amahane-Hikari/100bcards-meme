import { cpSync, mkdirSync } from 'node:fs';

mkdirSync('public', { recursive: true });
for (const entry of ['index.html', 'sw.js', 'manifest.webmanifest', 'icons', 'ext']) {
  cpSync(entry, 'public/' + entry, { recursive: true });
}
