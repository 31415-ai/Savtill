import { useDeferredValue, useRef, useState } from 'react';
import { Select } from '@base-ui/react/select';
import { useQueryClient } from '@tanstack/react-query';
import { useAction, useApi } from '../app/api';
import { useWorkspace } from '../app/workspace';
import { refreshSession, useSessions } from '../app/queries';
import { Sheet } from '../ui/Sheet';
import { Icon, IconButton } from '../ui/Icon';
import { LoadError } from '../ui/LoadError';
import { dateLabel } from './Home';
import type { RunStatus, SessionRow } from '../../engine/types';
import controls from '../ui/Controls.module.css';
import styles from './History.module.css';

const labels: Record<RunStatus, string> = {
  completed: 'Completed',
  review: 'In review',
  running: 'Running',
  queued: 'Queued',
  needs_input: 'Needs attention',
  paused: 'Paused',
  pausing: 'Pausing',
  interrupted: 'Interrupted',
  cancelled: 'Stopped',
  cancelling: 'Stopping',
  failed: 'Failed',
};
const filters: { value: RunStatus | null; label: string }[] = [
  { value: null, label: 'All chats' },
  ...(Object.keys(labels) as RunStatus[]).map((value) => ({
    value,
    label: labels[value],
  })),
];

function HistoryRow({
  row,
  focusSearch,
}: {
  row: SessionRow;
  focusSearch: () => void;
}) {
  const [mode, setMode] = useState<'view' | 'rename' | 'delete'>('view');
  const [title, setTitle] = useState(row.title);
  const editor = useRef<HTMLFormElement>(null);
  const api = useApi();
  const cache = useQueryClient();
  const action = useAction();
  const open = useWorkspace((s) => s.open);
  const { sessionId, status } = row;
  const active =
    status !== null && !['completed', 'cancelled', 'failed'].includes(status);
  function finishEditing() {
    if (editor.current?.contains(document.activeElement)) focusSearch();
    setMode('view');
  }
  function save() {
    return action.run(async () => {
      if (mode === 'rename')
        await api.sessions.rename.mutate({
          commandId: crypto.randomUUID(),
          sessionId,
          title: title.trim(),
        });
      if (mode === 'delete') {
        await api.sessions.remove.mutate({
          commandId: crypto.randomUUID(),
          sessionId,
          stopActive: active,
        });
        const workspace = useWorkspace.getState();
        if (workspace.sessionId === sessionId) workspace.navigate('home');
      }
      refreshSession(cache, sessionId);
      finishEditing();
    });
  }
  return (
    <li>
      {mode === 'view' ? (
        <>
          <button className={styles.row} onClick={() => open(sessionId)}>
            <Icon name="chat" />
            <span title={row.title}>{row.title}</span>
            <small>{active ? labels[status] : dateLabel(row.updatedAt)}</small>
          </button>
          <IconButton
            icon="edit"
            label={`Rename ${row.title}`}
            size={16}
            onClick={() => {
              setMode('rename');
              setTitle(row.title);
            }}
          />
          <IconButton
            icon="trash"
            label={`Delete ${row.title}`}
            size={16}
            onClick={() => setMode('delete')}
          />
        </>
      ) : (
        <form
          ref={editor}
          className={styles.edit}
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation();
              finishEditing();
            }
          }}
        >
          <Icon name="chat" />
          {mode === 'rename' ? (
            <input
              aria-label="Chat title"
              autoFocus
              value={title}
              maxLength={500}
              onChange={(e) => setTitle(e.target.value)}
            />
          ) : (
            <span>
              {active
                ? 'Stop this research and delete the chat?'
                : 'Delete this chat?'}
            </span>
          )}
          <button
            className={styles.cancel}
            type="button"
            autoFocus={mode === 'delete'}
            onClick={finishEditing}
          >
            Cancel
          </button>
          <button
            className={
              mode === 'delete' ? controls.danger : controls.textButton
            }
            disabled={mode === 'rename' && !title.trim()}
            onClick={(e) => {
              if (e.detail > 1) e.preventDefault();
            }}
            aria-disabled={action.pending || undefined}
          >
            {mode === 'delete' ? 'Delete' : 'Save'}
          </button>
        </form>
      )}
      {action.error && (
        <p className={controls.error} role="alert">
          {action.error}
        </p>
      )}
    </li>
  );
}

export function History({ close }: { close: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<RunStatus | null>(null);
  const query = useSessions({
    search: useDeferredValue(search.trim()) || undefined,
    status: status ?? undefined,
  });
  const rows = query.data?.pages.flatMap((page) => page.items) ?? [];
  return (
    <Sheet
      title="Chat history"
      close={close}
      layout="history"
      initialFocus={input}
    >
      <div ref={bar} className={styles.filters}>
        <Icon name="search" />
        <input
          type="search"
          ref={input}
          placeholder="Search chats"
          aria-label="Search chats"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          maxLength={500}
        />
        <Select.Root items={filters} value={status} onValueChange={setStatus}>
          <Select.Trigger
            className={styles.status}
            aria-label="Filter by status"
          >
            <Select.Value />
            <Icon name="expand" size={14} />
          </Select.Trigger>
          <Select.Portal>
            <Select.Positioner
              anchor={bar}
              align="end"
              sideOffset={6}
              collisionPadding={12}
              alignItemWithTrigger={false}
              className={styles.layer}
            >
              <Select.Popup className={`${controls.popup} ${styles.menu}`}>
                <Select.List className={controls.popupBody}>
                  {filters.map(({ value, label }) => (
                    <Select.Item key={label} value={value}>
                      <Select.ItemText>{label}</Select.ItemText>
                      <Select.ItemIndicator>
                        <Icon name="check" size={15} />
                      </Select.ItemIndicator>
                    </Select.Item>
                  ))}
                </Select.List>
              </Select.Popup>
            </Select.Positioner>
          </Select.Portal>
        </Select.Root>
      </div>
      <div className={`${controls.rows} ${styles.list}`}>
        {query.isError ? (
          <LoadError what="your chats" onRetry={() => void query.refetch()} />
        ) : !query.isPending && rows.length === 0 ? (
          <p>{search || status ? 'No matching chats' : 'No chats yet'}</p>
        ) : (
          <ul>
            {rows.map((row) => (
              <HistoryRow
                key={row.sessionId}
                row={row}
                focusSearch={() => input.current?.focus()}
              />
            ))}
          </ul>
        )}
        {query.hasNextPage && (
          <button
            className={controls.textButton}
            disabled={query.isFetchingNextPage}
            onClick={() => void query.fetchNextPage()}
          >
            Show more
          </button>
        )}
      </div>
    </Sheet>
  );
}
