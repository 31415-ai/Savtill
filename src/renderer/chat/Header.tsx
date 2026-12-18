import { useQueryClient } from '@tanstack/react-query';
import { Menu } from '@base-ui/react/menu';
import { Wordmark } from '../graphics/ArtworkDefs';
import { useWorkspace } from '../app/workspace';
import { useTools } from '../app/feeds';
import { useAction, useApi, useKeyStatus } from '../app/api';
import { useDemo } from '../setup/Opening';
import { downloadProgress } from '../setup/MediaSetup';
import { Icon, IconButton } from '../ui/Icon';
import type { RunView } from '../../engine/types';
import controls from '../ui/Controls.module.css';
import styles from './Header.module.css';

export function Header({
  view,
  hasDemo,
  suggest,
}: {
  view?: RunView;
  hasDemo?: boolean;
  suggest?: () => void;
}) {
  const { data } = useTools();
  const tool = data?.job;
  const api = useApi();
  const cache = useQueryClient();
  const key = useKeyStatus();
  const show = useWorkspace((s) => s.show);
  const navigate = useWorkspace((s) => s.navigate);
  const photos = useWorkspace((s) => s.showPictures);
  const togglePhotos = useWorkspace((s) => s.displayPictures);
  const preference = useWorkspace((s) => s.preference);
  const video = useWorkspace((s) => s.includeVideos);
  const demo = useDemo();
  const action = useAction();
  const ready = data?.capabilities.youtube.ready;
  const running = tool && tool.state !== 'ready' && tool.state !== 'cancelled';
  const percent = running ? downloadProgress(tool) : null;
  const status =
    tool?.state === 'failed'
      ? 'Download failed'
      : tool?.state === 'paused'
        ? 'Paused'
        : tool?.state === 'verifying'
          ? 'Verifying'
          : 'Downloading';
  const history = () => show('history');
  return (
    <header className={styles.header}>
      <button
        aria-label="Savtill, chat history"
        title="Chat history (Ctrl K)"
        aria-haspopup="dialog"
        onClick={history}
      >
        <Wordmark />
      </button>
      <div className={styles.actions}>
        {running && (
          <button
            className={styles.job}
            onClick={() => show('media')}
            aria-label={`${status} media tools`}
          >
            <svg
              width="23"
              height="23"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              aria-hidden="true"
            >
              <circle cx="12" cy="12" r="10" opacity=".2" />
              <circle
                cx="12"
                cy="12"
                r="10"
                pathLength="100"
                strokeDasharray={`${100 * (percent ?? 0)} 100`}
                transform="rotate(-90 12 12)"
                strokeLinecap="round"
              />
            </svg>
            <span>{status}</span>
          </button>
        )}
        <IconButton
          icon="new"
          label="New chat"
          title="New chat (Ctrl N)"
          onClick={() => navigate('home')}
        />
        <IconButton
          icon="search"
          className={styles.search}
          label="Search chats"
          title="Search chats (Ctrl K)"
          aria-haspopup="dialog"
          onClick={history}
        />
        {view?.review && suggest ? (
          <IconButton icon="chat" label="Suggested changes" onClick={suggest} />
        ) : (
          <Menu.Root>
            <Menu.Trigger
              render={<IconButton icon="more" label="More options" />}
            />
            <Menu.Portal>
              <Menu.Positioner
                align="end"
                sideOffset={7}
                className={styles.layer}
                collisionPadding={12}
              >
                <Menu.Popup className={`${controls.popup} ${styles.menu}`}>
                  <div className={controls.popupBody}>
                    <Menu.Group className={styles.group}>
                      {suggest && (
                        <Menu.Item onClick={suggest}>
                          <Icon name="chat" size={16} />
                          Suggested questions
                        </Menu.Item>
                      )}
                      {view?.reader && (
                        <Menu.Item onClick={() => togglePhotos(!photos)}>
                          <Icon name={photos ? 'hide' : 'reveal'} size={16} />
                          {photos ? 'Hide photos' : 'Show photos'}
                        </Menu.Item>
                      )}
                    </Menu.Group>
                    <Menu.Group className={styles.group}>
                      {ready && (
                        <Menu.CheckboxItem
                          checked={preference}
                          onCheckedChange={video}
                          closeOnClick={false}
                        >
                          <Icon name="video" size={16} />
                          YouTube sources
                          <span
                            className={styles.switch}
                            data-on={preference || undefined}
                          />
                        </Menu.CheckboxItem>
                      )}
                      {!ready && !running && (
                        <Menu.Item onClick={() => show('media')}>
                          <Icon name="video" size={16} />
                          Add YouTube sources
                        </Menu.Item>
                      )}
                      {ready &&
                        !running &&
                        !data?.capabilities.transcribe.ready && (
                          <Menu.Item onClick={() => show('media')}>
                            <Icon name="video" size={16} />
                            Add speech recognition
                          </Menu.Item>
                        )}
                      {ready && !running && (
                        <Menu.Item
                          onClick={() =>
                            show(
                              data?.capabilities.transcribe.ready
                                ? 'update'
                                : 'youtube-update',
                            )
                          }
                        >
                          <Icon name="refresh" size={16} />
                          Update media tools
                        </Menu.Item>
                      )}
                    </Menu.Group>
                    <Menu.Group className={styles.group}>
                      {!!hasDemo && (
                        <Menu.Item
                          onClick={() => void demo.start()}
                          disabled={demo.pending}
                        >
                          <Icon name="play" size={16} />
                          Watch demo
                        </Menu.Item>
                      )}
                      {key.data?.source === 'none' ? (
                        <Menu.Item onClick={() => show('key')}>
                          <Icon name="key" size={16} />
                          Use API key
                        </Menu.Item>
                      ) : (
                        key.data?.source !== 'env' && (
                          <>
                            <Menu.Item onClick={() => show('key')}>
                              <Icon name="key" size={16} />
                              Change API key
                            </Menu.Item>
                            <Menu.Item
                              className={styles.danger}
                              disabled={action.pending}
                              onClick={() =>
                                void action.run(async () => {
                                  cache.setQueryData(
                                    ['keyStatus'],
                                    await api.keys.clear.mutate(),
                                  );
                                })
                              }
                            >
                              <Icon name="close" size={16} />
                              Remove API key
                            </Menu.Item>
                          </>
                        )
                      )}
                      <Menu.Item onClick={() => navigate('opening')}>
                        <Icon name="prev" size={16} />
                        Back to setup
                      </Menu.Item>
                    </Menu.Group>
                  </div>
                </Menu.Popup>
              </Menu.Positioner>
            </Menu.Portal>
          </Menu.Root>
        )}
      </div>
      {(action.error || demo.error) && (
        <p className={styles.error} role="alert">
          {action.error ?? demo.error}
        </p>
      )}
    </header>
  );
}
