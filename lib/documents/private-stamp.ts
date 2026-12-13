import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';

// Node-only binding. Keep the approved seal outside the repository and web root.
const approvedPngSha256 = 'cfd1d696472a5d252c5e2f6dd394f04b6354d1604effbbe8772e8d6ec7d319d9';

export function readPrivateStamp(path: string | undefined): string | undefined {
  if (!path || !isAbsolute(path)) return;
  try {
    const file = lstatSync(path);
    if (!file.isFile() || file.size > 2_000_000) return;
    const asset = JSON.parse(readFileSync(path, 'utf8'));
    if (asset?.mimeType !== 'image/png' || typeof asset.base64 !== 'string') return;
    const bytes = Buffer.from(asset.base64, 'base64');
    if (createHash('sha256').update(bytes).digest('hex') !== approvedPngSha256) return;
    return bytes.toString('base64');
  } catch {
    return undefined;
  }
}
