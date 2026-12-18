import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { Attachment, RunView } from '../../engine/types';
import { useApi, useAction, useKeyStatus } from '../app/api';
import { useWorkspace, type Composition } from '../app/workspace';
import { loadSession, refreshSession } from '../app/queries';
import { refreshRun, useTools } from '../app/feeds';
import { Attachments } from './Attachments';
import { prepareLaunch } from './launch';
import { Icon, IconButton } from '../ui/Icon';
import controls from '../ui/Controls.module.css';
import styles from './Composer.module.css';
import { maxFiles } from '../../engine/limits';

const empty: Composition = { text: '', fileIds: [] };
export type ReviewEditor = {
  hold: () => Promise<void>;
  submit: (draft: Composition) => Promise<void>;
  pending: boolean;
  refine: boolean;
};

interface Props {
  sessionId?: string;
  view?: RunView;
  editor?: ReviewEditor;
  onSend?: () => void;
}

export function Composer({ sessionId, view, editor, onSend }: Props) {
  const api = useApi();
  const cache = useQueryClient();
  const draftId = editor ? `review:${view!.runId}` : (sessionId ?? 'home');
  const draft = useWorkspace((s) => s.drafts[draftId] ?? empty);
  const { text, fileIds, selection } = draft;
  const save = useWorkspace((s) => s.draft);
  const show = useWorkspace((s) => s.show);
  const open = useWorkspace((s) => s.open);
  const video = useWorkspace((s) => s.preference);
  const key = useKeyStatus();
  const tools = useTools();
  const send = useAction();
  const control = useAction();
  const attachment = useAction();
  const [dragging, setDragging] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const composing = useRef(false);
  const attach = useQuery({
    queryKey: ['attachments', fileIds],
    enabled: !!fileIds.length,
    queryFn: () => api.files.status.query({ fileIds }),
    refetchInterval: (query) =>
      query.state.data?.some((file) => file.state === 'processing')
        ? 1200
        : false,
  });
  const files = attach.data ?? [];
  const bad = files.find(
    (file) => file.state === 'failed' || file.state === 'unsupported',
  );
  const ready =
    fileIds.length === 0 ||
    (files.length === fileIds.length &&
      files.every((f) => f.state === 'ready'));
  const update = useCallback(
    (patch: Partial<Composition>) => {
      const current = useWorkspace.getState().drafts[draftId] ?? empty;
      save(draftId, { ...current, ...patch });
    },
    [save, draftId],
  );
  const busy = send.pending || attachment.pending || !!editor?.pending;
  const changedFiles = !!(fileIds.length && editor?.refine);
  const canSend =
    (!!text.trim() || !!fileIds.length) &&
    ready &&
    !busy &&
    (!editor || changedFiles || !!view?.review?.selected);
  const pausable = !!view?.allowed.includes('pause');
  const resumable = !!view?.allowed.includes('resume');
  const toggle =
    !editor &&
    !text.trim() &&
    !fileIds.length &&
    (pausable || resumable || view?.status === 'pausing');
  const placeholder = editor
    ? 'Tell me what to change…'
    : !sessionId
      ? 'Ask anything…'
      : view?.reader && !toggle
        ? 'Ask a follow-up…'
        : 'Message Savtill…';
  const submit = () =>
    send.run(async () => {
      if (!canSend || composing.current) return;
      if (editor) {
        await editor.submit(draft);
        save(draftId, undefined);
        return;
      }
      if (!key.data || key.data.source === 'none') {
        show('key');
        return;
      }
      const inputText = text.trim();
      const hasLink = /(?:youtube\.com|youtu\.be)\//i.test(inputText);
      const job = tools.data?.job;
      const installing =
        job &&
        job.state !== 'cancelled' &&
        job.state !== 'failed' &&
        job.items.some((item) => item.toolId === 'yt-dlp');
      const includeVideo =
        hasLink ||
        (video && !!(tools.data?.capabilities.youtube.ready || installing));
      const created = await api.runs.create.mutate({
        commandId: crypto.randomUUID(),
        mode: 'live',
        text: inputText,
        fileIds,
        selection,
        sessionId,
        includeVideo,
      });
      if (form.current) prepareLaunch(form.current);
      refreshSession(cache, created.sessionId);
      await loadSession(api, cache, created.sessionId);
      save(draftId, undefined);
      open(created.sessionId, created.runId);
      onSend?.();
    });

  useLayoutEffect(() => {
    const field = input.current;
    if (!field) return;
    const resize = () => {
      field.style.height = 'auto';
      field.style.height = `${field.scrollHeight}px`;
    };
    resize();
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, [text]);
  useEffect(() => {
    if (selection) input.current?.focus();
  }, [selection]);
  const addFiles = useCallback(
    async (pick: () => Promise<Attachment[]>) => {
      await editor?.hold();
      const added = await pick();
      if (!added.length) return;
      const existing = useWorkspace.getState().drafts[draftId]?.fileIds ?? [];
      const ids = [
        ...new Set([...existing, ...added.map((file) => file.fileId)]),
      ];
      if (ids.length > maxFiles) {
        const extra = ids.filter((id) => !existing.includes(id));
        await api.files.release.mutate({ fileIds: extra });
        throw new Error('TOO_MANY_FILES');
      }
      const all =
        cache.getQueryData<Attachment[]>(['attachments', existing]) ?? [];
      cache.setQueryData(
        ['attachments', ids],
        Array.from(
          new Map(
            [...all, ...added].map((file) => [file.fileId, file]),
          ).values(),
        ),
      );
      update({ fileIds: ids });
    },
    [api, cache, draftId, editor, update],
  );

  const runAttachment = attachment.run;
  useEffect(() => {
    const drop = (e: WindowEventMap['savtill:drop']) => {
      const { dropId, refused } = e.detail ?? {};
      if (useWorkspace.getState().panel || !(dropId || refused)) return;
      setDragging(false);
      void runAttachment(() => {
        if (!dropId) throw new Error('TOO_MANY_FILES');
        return addFiles(() => api.files.claimDrop.mutate({ dropId }));
      });
    };
    const drag = (e: DragEvent) => {
      if (!e.dataTransfer?.types.includes('Files')) return;
      e.preventDefault();
      setDragging(e.type !== 'drop');
    };
    const leave = (e: DragEvent) => {
      if (!e.relatedTarget) setDragging(false);
    };
    window.addEventListener('savtill:drop', drop);
    window.addEventListener('dragover', drag);
    window.addEventListener('drop', drag);
    window.addEventListener('dragleave', leave);
    return () => {
      window.removeEventListener('savtill:drop', drop);
      window.removeEventListener('dragover', drag);
      window.removeEventListener('drop', drag);
      window.removeEventListener('dragleave', leave);
    };
  }, [api, addFiles, runAttachment]);

  function remove(ids: string[]) {
    void runAttachment(async () => {
      await api.files.release.mutate({ fileIds: ids });
      const next = fileIds.filter((id) => !ids.includes(id));
      cache.setQueryData(
        ['attachments', next],
        files.filter((f) => next.includes(f.fileId)),
      );
      update({ fileIds: next });
    });
  }
  const error =
    send.error ||
    control.error ||
    attachment.error ||
    (attach.isError
      ? 'Couldn’t check your attachments.'
      : bad
        ? `${bad.name} could not be attached.`
        : undefined);
  return (
    <form
      ref={form}
      className={`${controls.writer} ${styles.composer}`}
      data-dragging={dragging || undefined}
      data-linked={!!selection || undefined}
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      {error && (
        <p role="alert" className={controls.error}>
          {error}
        </p>
      )}
      {selection && (
        <div className={styles.quote}>
          <Icon name="quote" size={16} />
          <span>{selection.quote}</span>
          <IconButton
            icon="close"
            label="Remove quote"
            size={16}
            onClick={() => update({ selection: undefined })}
          />
        </div>
      )}
      <Attachments files={files} remove={remove} disabled={busy} />
      <textarea
        ref={input}
        aria-label={
          sessionId
            ? editor
              ? 'Change instructions'
              : 'Follow-up question'
            : 'Research question'
        }
        placeholder={placeholder}
        rows={1}
        maxLength={32000}
        value={text}
        readOnly={send.pending}
        onChange={(e) => {
          const value = e.target.value;
          if (editor && !text && value) void editor.hold().catch(() => {});
          send.clear();
          update({ text: value });
        }}
        onCompositionStart={() => {
          composing.current = true;
        }}
        onCompositionEnd={() => {
          composing.current = false;
        }}
        onKeyDown={(e) => {
          if (
            e.key !== 'Enter' ||
            e.shiftKey ||
            e.nativeEvent.isComposing ||
            composing.current ||
            e.nativeEvent.keyCode === 229
          )
            return;
          e.preventDefault();
          if (!e.repeat && canSend) void submit();
        }}
      />
      <div className={styles.bar}>
        <IconButton
          icon="plus"
          size={21}
          label="Attach files"
          disabled={busy}
          onClick={() =>
            void runAttachment(() => addFiles(() => api.files.pick.mutate()))
          }
        />
        <span className={styles.agent}>SubQ Savant 1.4</span>
        {toggle && view ? (
          <button
            key={resumable ? 'resume' : 'pause'}
            type="button"
            disabled={control.pending || !(pausable || resumable)}
            className={controls.send}
            data-send
            aria-label={resumable ? 'Resume research' : 'Pause research'}
            title={resumable ? 'Resume research' : 'Pause research'}
            onClick={(e) => {
              if (e.detail > 1) return;
              void control.run(async () => {
                const input = {
                  runId: view.runId,
                  commandId: crypto.randomUUID(),
                };
                if (resumable) await api.runs.resume.mutate(input);
                else await api.runs.pause.mutate(input);
                refreshRun(cache, view.runId);
              });
            }}
          >
            <Icon
              name={resumable ? 'play' : 'stop'}
              size={resumable ? 16 : 20}
            />
          </button>
        ) : (
          <button
            key="send"
            disabled={!canSend}
            className={controls.send}
            data-send
            aria-label={
              changedFiles
                ? 'Search with attached files'
                : editor
                  ? 'Send and start'
                  : sessionId
                    ? 'Send follow-up'
                    : 'Send request'
            }
            title={changedFiles ? 'Search again (Enter)' : 'Send (Enter)'}
          >
            <Icon name="plane" />
          </button>
        )}
      </div>
    </form>
  );
}
