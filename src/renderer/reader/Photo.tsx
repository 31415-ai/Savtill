import { AnimatePresence } from 'motion/react';
import { useState } from 'react';
import { Sheet } from '../ui/Sheet';
import { Icon } from '../ui/Icon';
import { useWorkspace } from '../app/workspace';
import styles from './Reader.module.css';

export function assetUrl(id: string) {
  return `savtill-asset://media/${encodeURIComponent(id)}`;
}

export function Photo({
  assetId,
  caption,
}: {
  assetId?: string;
  caption?: string;
}) {
  const images = useWorkspace((s) => s.showPictures);
  const [open, setOpen] = useState(false);
  const [broken, setBroken] = useState(false);
  if (!images || broken || !assetId) return null;
  const src = assetUrl(assetId);
  const title = caption || 'Source image';
  return (
    <figure className={styles.figure}>
      <button
        className={styles.chart}
        title="Enlarge"
        aria-label="Enlarge source image"
        onClick={() => setOpen(true)}
      >
        <img src={src} alt={title} onError={() => setBroken(true)} />
        <Icon name="focus" size={14} />
      </button>
      {caption && <figcaption dir="auto">{caption}</figcaption>}
      <AnimatePresence>
        {open && (
          <Sheet
            title={title}
            close={() => setOpen(false)}
            layout="image"
            hideTitle
          >
            <img className={styles.zoom} alt={title} src={src} />
          </Sheet>
        )}
      </AnimatePresence>
    </figure>
  );
}
