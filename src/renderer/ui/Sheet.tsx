import { Dialog } from '@base-ui/react/dialog';
import { usePresence } from 'motion/react';
import type { ReactNode, RefObject } from 'react';
import { IconButton } from './Icon';
import controls from './Controls.module.css';
import styles from './Sheet.module.css';

interface SheetProps {
  title: string;
  close: () => void;
  children: ReactNode;
  initialFocus?: RefObject<HTMLElement | null>;
  layout?: 'dialog' | 'list' | 'image' | 'tools' | 'history';
  hideTitle?: boolean;
}

export function Sheet({
  title,
  close,
  children,
  layout = 'dialog',
  hideTitle = false,
  initialFocus,
}: SheetProps) {
  const [present, remove] = usePresence();
  return (
    <Dialog.Root
      open={present}
      onOpenChange={(open) => {
        if (!open && present) close();
      }}
      onOpenChangeComplete={(open) => {
        if (!open) remove?.();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className={styles.backdrop} />
        <Dialog.Popup
          className={styles.popup}
          data-layout={layout}
          initialFocus={initialFocus}
        >
          <div className={styles.body}>
            <div className={styles.head} data-compact={hideTitle || undefined}>
              <Dialog.Title
                className={hideTitle ? controls.srOnly : styles.title}
              >
                {title}
              </Dialog.Title>
              <Dialog.Close
                render={<IconButton icon="close" label={`Close ${title}`} />}
              />
            </div>
            {children}
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
