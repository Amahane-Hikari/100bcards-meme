import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SITE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROOT_DIR = path.resolve(SITE_DIR, '..');
const INDEX_PATH = path.join(SITE_DIR, 'index.html');

if (!existsSync(INDEX_PATH)) {
  const buildScript = path.join(ROOT_DIR, 'scripts', 'build.mjs');
  if (!existsSync(buildScript)) {
    throw new Error('site/index.html is missing and ../scripts/build.mjs could not be found.');
  }
  execFileSync(process.execPath, [buildScript], { cwd: ROOT_DIR, stdio: 'inherit' });
}

const PUBLIC_DIR = path.join(SITE_DIR, 'public');
mkdirSync(PUBLIC_DIR, { recursive: true });
for (const entry of ['index.html', 'manifest.webmanifest', 'icons', 'ext']) {
  cpSync(path.join(SITE_DIR, entry), path.join(PUBLIC_DIR, entry), { recursive: true });
}

function collectFiles(dir) {
  const files = [];
  for (const name of readdirSync(dir).sort()) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) files.push(...collectFiles(full));
    else files.push(full);
  }
  return files;
}

const hash = createHash('sha256');
for (const entry of ['index.html', 'manifest.webmanifest', 'icons', 'ext']) {
  const full = path.join(PUBLIC_DIR, entry);
  const files = statSync(full).isDirectory() ? collectFiles(full) : [full];
  for (const file of files) {
    hash.update(path.relative(PUBLIC_DIR, file).replace(/\\/g, '/'));
    hash.update('\0');
    hash.update(readFileSync(file));
    hash.update('\0');
  }
}
const version = 'v1-' + hash.digest('hex').slice(0, 8);
const swSource = readFileSync(path.join(SITE_DIR, 'sw.js'), 'utf8');
const swStamped = swSource.replace(
  /const CACHE_VERSION = '[^']+';/,
  `const CACHE_VERSION = '${version}';`
);
if (swStamped === swSource) {
  throw new Error('Could not stamp CACHE_VERSION in site/sw.js');
}
writeFileSync(path.join(PUBLIC_DIR, 'sw.js'), swStamped, 'utf8');
console.log(`Built site/public (SW cache ${version})`);
