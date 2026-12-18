import { ipcRenderer, webUtils } from 'electron';
import { exposeElectronTRPC } from 'electron-trpc/preload';
import { maxFiles } from './engine/limits';

if (process.isMainFrame) {
  exposeElectronTRPC();

  window.addEventListener(
    'dragover',
    (event) => {
      if (event.dataTransfer?.types.includes('Files')) event.preventDefault();
    },
    true,
  );
  window.addEventListener(
    'drop',
    (event) => {
      if (!event.isTrusted || !event.dataTransfer?.files.length) return;
      event.preventDefault();
      const paths = Array.from(event.dataTransfer.files)
        .slice(0, maxFiles + 1)
        .map((file) => webUtils.getPathForFile(file))
        .filter(Boolean);
      if (!paths.length) return;
      if (paths.length > maxFiles) {
        window.dispatchEvent(
          new CustomEvent('savtill:drop', { detail: { refused: true } }),
        );
        return;
      }
      void ipcRenderer
        .invoke('savtill:files-dropped', paths)
        .then((dropId: unknown) => {
          if (typeof dropId === 'string' && dropId.length <= 160)
            window.dispatchEvent(
              new CustomEvent('savtill:drop', { detail: { dropId } }),
            );
        })
        .catch(() => {});
    },
    true,
  );
}
