import { useRef, useState } from 'react';
import { Popover } from '@base-ui/react/popover';
import type { Attachment } from '../../engine/types';
import { Icon, IconButton, type IconName } from '../ui/Icon';
import { sizeOf } from '../setup/MediaSetup';
import controls from '../ui/Controls.module.css';
import styles from './Attachments.module.css';

type Look = Attachment['kind'] | 'table' | 'code';
function look({ kind, name }: Attachment): Look {
  if (kind !== 'document') return kind;
  if (/\.[ct]sv$/i.test(name)) return 'table';
  return /\.json$/i.test(name) ? 'code' : kind;
}
function mark(file: Attachment): IconName {
  const kind = look(file);
  return kind === 'document' ? 'paper' : kind;
}
function FileName({ file }: { file: Attachment }) {
  const cut = file.name.lastIndexOf('.');
  return (
    <span className={styles.name} dir="ltr">
      <span>{cut > 0 ? file.name.slice(0, cut) : file.name}</span>
      {cut > 0 && <span>{file.name.slice(cut)}</span>}
    </span>
  );
}
function Status({ file }: { file: Attachment }) {
  return (
    <small>
      {[sizeOf(file.bytes), file.state !== 'ready' && file.state, file.coverage]
        .filter(Boolean)
        .join(', ')}
    </small>
  );
}

interface Props {
  files: Attachment[];
  remove?: (ids: string[]) => void;
  disabled?: boolean;
}

export function Attachments({ files, remove, disabled }: Props) {
  const [open, setOpen] = useState(false);
  const strip = useRef<HTMLDivElement>(null);
  if (!files.length) return null;
  const first = files[0];
  const plural = files.length > 1;
  const label = plural ? `${files.length} attached files` : first.name;
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <div ref={strip} className={remove ? styles.strip : styles.sent}>
        <div className={styles.chip} data-kind={look(first)}>
          <Popover.Trigger
            className={styles.view}
            aria-label={label}
            title={first.name}
          >
            <Icon name={mark(first)} size={17} />
            <FileName file={first} />
            {!remove && plural && <span>+{files.length - 1}</span>}
          </Popover.Trigger>
          {remove && (
            <IconButton
              className={styles.remove}
              icon="close"
              size={14}
              label={`Remove ${first.name}`}
              disabled={disabled}
              onClick={() => remove([first.fileId])}
            />
          )}
        </div>
        {remove && plural && (
          <Popover.Trigger aria-label="All attachments" className={styles.more}>
            +{files.length - 1}
          </Popover.Trigger>
        )}
      </div>
      <Popover.Portal>
        <Popover.Positioner
          className={styles.position}
          anchor={
            remove ? () => strip.current?.closest('form') ?? null : undefined
          }
          sideOffset={8}
          side={remove ? 'top' : 'bottom'}
          align={remove ? 'start' : 'end'}
          collisionPadding={16}
        >
          <Popover.Popup className={`${controls.popup} ${styles.panel}`}>
            <div className={styles.heading}>
              <Popover.Title>Attached files</Popover.Title>
              {remove && plural && (
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => {
                    setOpen(false);
                    remove(files.map((f) => f.fileId));
                  }}
                >
                  Remove all
                </button>
              )}
              <Popover.Close
                render={
                  <IconButton
                    icon="close"
                    label="Close attachments"
                    size={16}
                  />
                }
              />
            </div>
            <ul>
              {files.map((file) => (
                <li key={file.fileId} data-kind={look(file)}>
                  <Icon name={mark(file)} size={19} />
                  <div>
                    <span dir="auto">{file.name}</span>
                    <Status file={file} />
                  </div>
                  {remove && (
                    <IconButton
                      icon="close"
                      size={16}
                      label={`Remove ${file.name}`}
                      disabled={disabled}
                      onClick={() => remove([file.fileId])}
                    />
                  )}
                </li>
              ))}
            </ul>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
