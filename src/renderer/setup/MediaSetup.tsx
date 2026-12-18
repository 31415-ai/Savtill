import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useReducedMotion } from 'motion/react';
import { useAction, useApi } from '../app/api';
import { useTools } from '../app/feeds';
import { TransferArt } from '../graphics/TransferArt';
import { RefreshArt } from '../graphics/RefreshArt';
import { dropCard, marks } from '../graphics/landing';
import { Icon, IconButton } from '../ui/Icon';
import type { InstallJob, PlanRequest } from '../../engine/media';
import controls from '../ui/Controls.module.css';
import styles from './MediaSetup.module.css';

export function sizeOf(bytes: number) {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let amount = bytes,
    index = 0;
  while (amount >= 1000 && index < units.length - 1) {
    amount /= 1000;
    index++;
  }
  return `${Number(amount.toFixed(1))} ${units[index]}`;
}

export function downloadProgress(job: InstallJob) {
  return job.totalBytes
    ? Math.min(1, job.downloadedBytes / job.totalBytes)
    : null;
}

type Control = InstallJob['allowed'][number];

export function MediaSetup({
  modal = false,
  update = false,
  target = 'media',
  close,
}: {
  modal?: boolean;
  update?: boolean;
  target?: PlanRequest['target'];
  close: () => void;
}) {
  const api = useApi();
  const tools = useTools();
  const cache = useQueryClient();
  const { pending, error, run } = useAction();
  const [started, setStarted] = useState<string>();
  const job = tools.data?.job;
  const active =
    job &&
    job.state !== 'cancelled' &&
    (job.state !== 'ready' || job.installId === started);
  const operation: PlanRequest['action'] = update ? 'update' : 'install';
  const updating = active ? job.action === 'update' : update;
  const plan = useQuery({
    queryKey: ['installPlan', target, operation],
    enabled: !active && !!tools.data,
    queryFn: () => api.tools.plan.query({ target, action: operation }),
    staleTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    gcTime: 0,
  });
  useEffect(() => {
    if (active) setStarted(job.installId);
  }, [active, job?.installId]);
  const phase = active
    ? job.state === 'ready'
      ? 'done'
      : job.state === 'paused'
        ? 'paused'
        : job.state === 'failed'
          ? 'error'
          : 'loading'
    : tools.isError || plan.isError || plan.data?.state === 'blocked'
      ? 'error'
      : plan.data?.state === 'current'
        ? 'done'
        : 'ready';
  const youtubeOnly = (active ? job.target : target) === 'youtube';
  const currentPlan = !active && plan.data?.state === 'current';
  const done = phase === 'done';
  const issue = active
    ? job.issue?.safeMessage
    : plan.data?.state === 'blocked'
      ? plan.data.issue.safeMessage
      : plan.isError || tools.isError
        ? 'Couldn’t check your media tools.'
        : undefined;
  const title =
    phase === 'error'
      ? active
        ? 'Download interrupted'
        : 'Check media tools'
      : phase === 'paused'
        ? 'Download paused'
        : done
          ? updating
            ? currentPlan
              ? 'No updates available'
              : 'Tools updated'
            : 'YouTube is ready'
          : phase === 'loading'
            ? updating
              ? 'Updating media tools'
              : 'Setting up YouTube'
            : updating
              ? youtubeOnly
                ? 'Update YouTube tools'
                : 'Update media tools'
              : tools.data?.capabilities.youtube.ready
                ? 'Add speech recognition'
                : 'Add YouTube sources';
  const current = active
    ? job.items.find((item) => item.state !== 'ready')
    : undefined;
  const progress = active ? downloadProgress(job) : null;
  const landed = done
    ? marks.length
    : marks.filter((mark) => (progress ?? 0) >= mark).length;
  const installId = active ? job.installId : undefined;
  const art = useRef<SVGSVGElement>(null);
  const reduce = useReducedMotion();
  const seen = useRef({ installId, landed });
  useLayoutEffect(() => {
    const previous = seen.current;
    seen.current = { installId, landed };
    if (reduce || !art.current || previous.installId !== installId) return;
    for (let i = previous.landed; i < landed; i++) dropCard(art.current, i);
  }, [installId, landed, reduce]);
  const detail =
    issue
      ?.trim()
      .toLowerCase()
      .replace(/[.?!]+$/, '') === title.toLowerCase()
      ? current
        ? current.name
        : undefined
      : issue;
  const offer = plan.data?.state === 'offered' ? plan.data : null;
  const { requiredFreeBytes, freeBytes } = offer ?? {};
  const insufficientSpace =
    requiredFreeBytes != null &&
    freeBytes != null &&
    requiredFreeBytes > freeBytes;
  const canInstall = offer && !insufficientSpace;
  const total = offer?.remainingBytes;
  const info = done
    ? currentPlan && updating
      ? tools.data?.installed['yt-dlp']?.startsWith('local ')
        ? 'Your custom yt-dlp installation must be updated separately.'
        : 'Your installed tools are up to date.'
      : youtubeOnly
        ? 'You can now retry the video.'
        : 'You can now use video captions and audio in your research.'
    : insufficientSpace
      ? `Free up ${sizeOf(requiredFreeBytes)} to continue.`
      : `${updating ? 'Update' : 'Download'} ${youtubeOnly ? 'YouTube tools' : 'captions and speech tools'} for your research${total ? ` (${sizeOf(total)})` : ''}.`;

  const refresh = async () => {
    await cache.invalidateQueries({ queryKey: ['tools'] });
    await cache.invalidateQueries({ queryKey: ['installPlan'] });
  };
  function install() {
    if (!canInstall) return;
    void run(async () => {
      try {
        const receipt = await api.tools.manage.mutate({
          commandId: crypto.randomUUID(),
          action: offer.action,
          planId: offer.planId,
        });
        setStarted(receipt.installId);
      } finally {
        await refresh();
      }
    });
  }
  function manage(action: Control) {
    if (!job || !job.allowed.includes(action)) return;
    void run(async () => {
      try {
        await api.tools.manage.mutate({
          action,
          commandId: crypto.randomUUID(),
          installId: job.installId,
          revision: job.revision,
        });
      } finally {
        await refresh();
      }
    });
  }
  return (
    <section
      aria-label="Media tools"
      className={modal ? styles.dialog : `${controls.scroll} ${styles.full}`}
    >
      <div className={styles.content} data-step={phase}>
        <div
          className={styles.visual}
          data-state={phase}
          data-landed={landed || undefined}
        >
          {updating ? (
            <RefreshArt className={styles.refresh} />
          ) : (
            <TransferArt ref={art} className={styles.install} />
          )}
        </div>
        <h2 aria-live="polite">{title}</h2>
        {detail || error ? (
          <p role="alert" className={styles.error}>
            {error ?? detail}
          </p>
        ) : (
          (!active || done) && <p className={styles.info}>{info}</p>
        )}
        {active && !done && (
          <div className={styles.stats}>
            <div className={styles.detail}>
              <div className={styles.file}>
                <span>
                  {job.state === 'verifying' && 'Verifying '}
                  {current?.name}
                </span>
                <span>
                  {sizeOf(job.downloadedBytes)}
                  {job.totalBytes !== null && ` of ${sizeOf(job.totalBytes)}`}
                </span>
              </div>
              <div
                className={`${controls.meter} ${styles.track}`}
                role="progressbar"
                aria-label="Download media tools"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={
                  progress === null ? undefined : Math.floor(progress * 100)
                }
              >
                <span
                  style={{ transform: `scaleX(${progress ?? 0.3})` }}
                  data-indeterminate={progress === null || undefined}
                />
              </div>
            </div>
            {job.allowed.includes('pause') && (
              <IconButton
                className={styles.pause}
                size={16}
                icon="pause"
                label="Pause download"
                disabled={pending}
                onClick={() => manage('pause')}
              />
            )}
            {job.allowed.includes('cancel') &&
              (phase === 'paused' || phase === 'error') && (
                <IconButton
                  icon="close"
                  label="Cancel download"
                  disabled={pending}
                  onClick={() => manage('cancel')}
                />
              )}
          </div>
        )}
        <div className={styles.actions}>
          {done ? (
            <button className={controls.primary} onClick={close}>
              {modal ? 'Done' : 'Continue to Savtill'}
              {!modal && <Icon name="forward" />}
            </button>
          ) : phase === 'ready' ? (
            <button
              disabled={!canInstall || pending}
              className={controls.primary}
              onClick={install}
            >
              <Icon name={updating ? 'refresh' : 'download'} />
              {updating ? 'Update tools' : 'Download tools'}
            </button>
          ) : phase === 'paused' ? (
            <button
              className={controls.primary}
              disabled={pending}
              onClick={() => manage('resume')}
            >
              <Icon name="play" />
              Resume
            </button>
          ) : phase === 'error' ? (
            <button
              className={controls.primary}
              disabled={pending || !!(active && !job.allowed.includes('retry'))}
              onClick={() => (active ? manage('retry') : void run(refresh))}
            >
              <Icon name="refresh" />
              Try again
            </button>
          ) : null}
          {phase === 'loading' ? (
            <button className={controls.primary} onClick={close}>
              Continue in background
              <Icon name="forward" />
            </button>
          ) : (
            !done && (
              <button className={controls.secondary} onClick={close}>
                {active ? 'Later' : modal ? 'Cancel' : 'Not now'}
              </button>
            )
          )}
        </div>
      </div>
    </section>
  );
}
