import { useEffect, useLayoutEffect, useRef } from 'react';
import { useReducedMotion } from 'motion/react';
import { WelcomeArt } from '../graphics/WelcomeArt';
import { animateFlight } from '../graphics/flight';
import { useSessions } from '../app/queries';
import { useWorkspace } from '../app/workspace';
import { Icon } from '../ui/Icon';
import { LoadError } from '../ui/LoadError';
import { Composer } from './Composer';
import { loadConversation } from './load';
import controls from '../ui/Controls.module.css';
import styles from './Home.module.css';

export function dateLabel(updatedAt: number, now = new Date()) {
  const date = new Date(updatedAt);
  if (date.toDateString() === now.toDateString()) return 'Today';
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  return date.toDateString() === yesterday.toDateString()
    ? 'Yesterday'
    : date.toLocaleDateString('en', {
        month: 'short',
        day: 'numeric',
        year: date.getFullYear() === now.getFullYear() ? undefined : 'numeric',
      });
}

export function Home() {
  const art = useRef<SVGSVGElement>(null);
  const reduce = useReducedMotion();
  const show = useWorkspace((s) => s.show);
  const open = useWorkspace((s) => s.open);
  const recent = useSessions({ limit: 3 });
  const rows = recent.data?.pages[0].items;
  useLayoutEffect(() => {
    if (!reduce && art.current) return animateFlight(art.current);
  }, [reduce]);
  useEffect(() => {
    void loadConversation().catch(() => {});
  }, []);
  return (
    <div className={`${styles.home} ${controls.scroll}`}>
      <div className={styles.start}>
        <div className={styles.welcome} data-departs="up">
          <WelcomeArt ref={art} className={styles.art} />
          <h1>What are you curious about?</h1>
        </div>
        <Composer />
        {!!rows?.length && (
          <section
            className={styles.recents}
            aria-label="Recent chats"
            data-departs="down"
          >
            <div className={styles.heading}>
              <h2>Recent chats</h2>
              <button
                className={controls.textButton}
                onClick={() => show('history')}
              >
                See all <Icon name="next" size={13} />
              </button>
            </div>
            {rows.map((row) => (
              <button
                key={row.sessionId}
                className={styles.recent}
                onClick={() => open(row.sessionId)}
              >
                <Icon name="chat" />
                <span title={row.title}>{row.title}</span>
                <time dateTime={new Date(row.updatedAt).toISOString()}>
                  {dateLabel(row.updatedAt)}
                </time>
              </button>
            ))}
          </section>
        )}
        {recent.isError && (
          <LoadError
            what="your recent chats"
            className={styles.retry}
            onRetry={() => void recent.refetch()}
          />
        )}
      </div>
    </div>
  );
}
