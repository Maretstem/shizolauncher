import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../rust-core/', import.meta.url));
const target = path.join(root, 'target');
// MinGW's linker cannot open some paths containing Cyrillic characters.
const buildTarget = process.platform === 'win32' && /[^\x00-\x7f]/.test(target)
  ? path.join(os.tmpdir(), 'shizo-rust-' + createHash('sha256').update(root).digest('hex').slice(0, 16))
  : target;
const result = spawnSync('cargo', ['build', '--locked', '--release', '--target-dir', buildTarget], { cwd: root, stdio: 'inherit' });
if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status ?? 1);
if (buildTarget !== target) {
  const release = path.join(target, 'release');
  mkdirSync(release, { recursive: true });
  copyFileSync(path.join(buildTarget, 'release', 'shizo-core.exe'), path.join(release, 'shizo-core.exe'));
}
