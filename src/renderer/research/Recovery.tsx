import { extractorUpdated } from '../../engine/media';
import { AnimatePresence } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { Countdown, RunView } from '../../engine/types';
import { useAction, useApi } from '../app/api';
import { useWorkspace } from '../app/workspace';
import { refreshRun, useTools } from '../app/feeds';
import { Sheet } from '../ui/Sheet';
import controls from '../ui/Controls.module.css';
import styles from './Progress.module.css';

export function issueText({ issue, primary }: RunView) {
  if (!issue) return '';
  if (
    issue.code !== 'INCOMPLETE' ||
    issue.safeMessage.startsWith('SubQ reached the output limit')
  )
    return issue.safeMessage;
  switch (primary.operation) {
    case 'selecting':
      return 'I couldn’t finish choosing sources.';
    case 'planning':
      return 'I couldn’t finish the outline.';
    case 'drafting':
      return 'This section is incomplete.';
    case 'verifying':
    case 'citations':
      return 'I couldn’t verify all the sources for this section.';
    case 'framing':
      return 'I couldn’t finish the introduction and conclusion.';
    default:
      return issue.safeMessage;
  }
}

function Timer({ timer }: { timer: Countdown }) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (timer.state !== 'ticking') return;
    const id = setInterval(() => tick((v) => v + 1), 200);
    return () => clearInterval(id);
  }, [timer.state]);
  const ms =
    timer.state === 'held' ? timer.remainingMs : timer.deadlineAt - Date.now();
  return (
    <span className={styles.timer}>{Math.max(0, Math.ceil(ms / 1000))}s</span>
  );
}

type Action =
  | 'retry'
  | 'skip_one'
  | 'skip_video_group'
  | 'hold_auto_action'
  | 'resume_auto_action'
  | 'update_tool';

export function Recovery({
  view,
  inline = false,
}: {
  view: RunView;
  inline?: boolean;
}) {
  const api = useApi();
  const cache = useQueryClient();
  const show = useWorkspace((s) => s.show);
  const tools = useTools();
  const { pending, error, run } = useAction();
  const [confirm, setConfirm] = useState(false);
  const accepted = useRef(false);
  const { runId, primary, issue, allowed, status } = view;
  const uncertain = issue?.code === 'CALL_UNCERTAIN';
  const installed = extractorUpdated(issue?.extractorVersion, tools.data);
  const resumeUpdated = installed && allowed.includes('update_tool');
  const pausable = allowed.includes('pause');
  if (
    !issue &&
    !pausable &&
    status !== 'pausing' &&
    status !== 'paused' &&
    status !== 'failed' &&
    status !== 'interrupted'
  )
    return null;
  function resolve(action: Action) {
    if (action === 'retry' && uncertain && !accepted.current) {
      setConfirm(true);
      return;
    }
    accepted.current = false;
    void run(async () => {
      const input = { runId, commandId: crypto.randomUUID() };
      const request = { ...input, taskId: issue?.taskId ?? primary.taskId };
      if (action === 'retry')
        await api.tasks.retry.mutate({
          ...request,
          acceptUncertain: uncertain,
        });
      else await api.tasks.resolve.mutate({ ...request, action });
      refreshRun(cache, runId);
    });
  }
  const label =
    issueText(view) ||
    (status === 'pausing'
      ? 'Pausing research'
      : status === 'paused'
        ? 'Research paused'
        : status === 'failed'
          ? 'Research failed'
          : 'Research interrupted');
  const choose = (action: Action) => ({
    disabled: pending,
    onClick: () => resolve(action),
  });
  const timer = issue?.automatic && <Timer timer={issue.automatic.timer} />;
  const choices = [
    issue?.code === 'KEY_REQUIRED' && {
      id: 'key',
      label: 'Set API key',
      onClick: () => show('key'),
    },
    issue?.code === 'TOOL_REQUIRED' && {
      id: 'media',
      label: 'Set up tools',
      onClick: () => show('media'),
    },
    issue?.code === 'TOOL_OUTDATED' &&
      !installed && {
        id: 'update',
        label: 'Update tools',
        onClick: () => show('youtube-update'),
      },
    resumeUpdated
      ? {
          id: 'retry',
          label: 'Continue with updated tools',
          ...choose('update_tool'),
        }
      : allowed.includes('retry') && {
          id: 'retry',
          label: uncertain ? 'Retry this request' : 'Try again',
          ...choose('retry'),
        },
    allowed.includes('skip_one') && {
      id: 'skip',
      label: 'Skip this source',
      ...choose('skip_one'),
    },
    allowed.includes('skip_video_group') && {
      id: 'videos',
      label: 'Skip videos',
      ...choose('skip_video_group'),
    },
    allowed.includes('hold_auto_action') && {
      id: 'timer',
      label: <span>Pause {timer}</span>,
      ...choose('hold_auto_action'),
    },
    allowed.includes('resume_auto_action') && {
      id: 'timer',
      label: <span>Resume {timer}</span>,
      ...choose('resume_auto_action'),
    },
  ].filter((choice) => !!choice);
  return (
    <div className={inline ? styles.inline : undefined}>
      {inline && <p role="status">{label}</p>}
      <div
        className={styles.actions}
        role="group"
        aria-label="Research controls"
      >
        {choices.map(({ id, label, ...props }, i) => (
          <button
            key={id}
            className={i ? controls.secondary : controls.primary}
            {...props}
          >
            {label}
          </button>
        ))}
      </div>
      {error && (
        <p role="alert" className={controls.error}>
          {error}
        </p>
      )}
      <AnimatePresence
        onExitComplete={() => {
          if (accepted.current) resolve('retry');
        }}
      >
        {confirm && (
          <Sheet title="Retry this request?" close={() => setConfirm(false)}>
            <div className={styles.confirm}>
              <p>
                The previous request may have completed. Retrying could use
                additional tokens.
              </p>
              <div className={styles.actions}>
                <button
                  className={controls.primary}
                  onClick={() => setConfirm(false)}
                >
                  Go back
                </button>
                <button
                  className={controls.secondary}
                  onClick={() => {
                    accepted.current = true;
                    setConfirm(false);
                  }}
                >
                  Retry
                </button>
              </div>
            </div>
          </Sheet>
        )}
      </AnimatePresence>
    </div>
  );
}
