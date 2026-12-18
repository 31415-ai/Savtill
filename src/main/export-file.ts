import { randomUUID } from 'node:crypto';
import { lstat, open, rename, rm } from 'node:fs/promises';
import { dirname, isAbsolute, join } from 'node:path';

export async function saveExport(path: string, text: string) {
  if (!isAbsolute(path)) throw new Error('INVALID_EXPORT_PATH');
  const destination = await lstat(path).catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
      return null;
    },
  );
  if (destination && !destination.isFile())
    throw new Error('INVALID_EXPORT_PATH');
  const directory = dirname(path);
  const temp = join(directory, '.savtill-' + randomUUID() + '.tmp');
  const file = await open(temp, 'wx', 0o600);
  try {
    try {
      await file.writeFile(text, 'utf8');
      await file.sync();
    } finally {
      await file.close();
    }
    await rename(temp, path);
  } finally {
    await rm(temp, { force: true });
  }
}
