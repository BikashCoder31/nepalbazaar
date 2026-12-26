import { join, relative } from 'node:path';
import { lstat, readdir, realpath } from 'node:fs/promises';
import { assertDisposableStagingContext, readAndVerifyStagingMarker, resolveDisposableStagingPaths } from './guards.mjs';

// Opt in to a pre-existing private data copy only. This never redirects
// general staging tools, changes the code checkout or provisions a database.
export async function previewDataProject(project, env) {
  const name = env.HASTABAZAAR_PREVIEW_COPY;
  if (name === undefined) return project;
  assertDisposableStagingContext(env);
  if (!/^stop1-[0-9]{8}(?:-[a-z0-9]{1,20})?$/.test(name) || env.HASTABAZAAR_STAGING_ROOT) {
    throw new Error('Use a named local preview copy inside .staging with no root override.');
  }
  const paths = resolveDisposableStagingPaths(project, env);
  await readAndVerifyStagingMarker(paths);
  const copy = join(paths.root, name);
  const isolated = resolveDisposableStagingPaths(copy, env);
  if (relative(project, await realpath(isolated.root)) !== relative(project, isolated.root))
    throw new Error('Preview copy must not redirect outside its own directory.');
  // A symlink or hard link could route a test write back into the original.
  async function inspect(path) {
    const info = await lstat(path);
    if (info.isDirectory()) {
      for (const child of await readdir(path)) await inspect(join(path, child));
    } else if (!info.isFile() || info.nlink !== 1) {
      throw new Error('Preview copies require independent local files without links.');
    }
  }
  await inspect(isolated.root);
  await readAndVerifyStagingMarker(isolated);
  await lstat(join(isolated.root, 'security', 'key.json'));
  return copy;
}
