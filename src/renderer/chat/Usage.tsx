import { Popover } from '@base-ui/react/popover';
import type { Context, Usage, Tokens } from '../../engine/desktop';
import type { Operation, RunId } from '../../engine/types';
import { useUsage } from '../app/queries';
import { LoadError } from '../ui/LoadError';
import controls from '../ui/Controls.module.css';
import styles from './Usage.module.css';

const display = new Intl.NumberFormat('en');
const compact = new Intl.NumberFormat('en', {
  notation: 'compact',
  maximumFractionDigits: 1,
  maximumSignificantDigits: 3,
  roundingPriority: 'lessPrecision',
});

function tokenSum(usage: Tokens) {
  return usage.input === null || usage.output === null
    ? null
    : usage.input + usage.output;
}
function amount(n: number | null) {
  return n === null ? 'N/A' : display.format(n);
}
function cost(n: number | null, detail = false) {
  if (n === null) return 'N/A';
  const usd = n / 1e9;
  if (usd > 0 && usd < 0.01 && !detail) return '<$0.01';
  return '$' + usd.toFixed(detail ? 4 : 2);
}

const tasks: Partial<Record<Operation, string>> = {
  routing: 'Understanding the question',
  discovering: 'Searching',
  selecting: 'Choosing',
  reviewing: 'Reviewing',
  fetching: 'Reading',
  indexing: 'Reading',
  captions: 'Watching',
  transcription: 'Listening',
  slides: 'Watching',
  planning: 'Planning',
  drafting: 'Writing',
  verifying: 'Checking',
  citations: 'Checking',
  framing: 'Writing',
  widget: 'Building a Study',
};
function task({ operation, sourceCount }: Context) {
  const name = tasks[operation] ?? 'Request';
  if (!sourceCount) return name;
  const [link, noun] =
    operation === 'selecting' ? ['from', 'candidate'] : ['with', 'source'];
  return `${name} ${link} ${sourceCount.toLocaleString('en')} ${noun}${sourceCount === 1 ? '' : 's'}`;
}

function Ring({ share }: { share: number }) {
  return (
    <svg className={styles.ring} viewBox="0 0 14 14" aria-hidden>
      <circle cx="7" cy="7" r="5.5" />
      <circle
        cx="7"
        cy="7"
        r="5.5"
        pathLength="100"
        strokeDasharray={`${Math.max(share * 100, 1)} 100`}
      />
    </svg>
  );
}

function Breakdown({ usage }: { usage: Usage }) {
  const { context, total } = usage;
  return (
    <>
      <Popover.Title className={styles.title}>Chat usage</Popover.Title>
      {context && (
        <section className={styles.context}>
          <div className={styles.row}>
            <h3>Context</h3>
            <span>
              {compact.format(context.input)}
              <span className={styles.of}>
                {' '}
                / {compact.format(context.limit)}
              </span>
            </span>
          </div>
          <div className={styles.bar}>
            <i
              style={{
                width: `${Math.min(context.input / context.limit, 1) * 100}%`,
              }}
            />
          </div>
          <p>{task(context)}</p>
        </section>
      )}
      <div className={styles.row}>
        <h3>All requests</h3>
        <span className={styles.count}>
          {usage.requests.toLocaleString('en')}{' '}
          {usage.requests === 1 ? 'request' : 'requests'}
        </span>
      </div>
      <table>
        <thead>
          <tr>
            <th>Usage</th>
            <th>Tokens</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <th>Input</th>
            <td>{amount(total.input)}</td>
          </tr>
          <tr className={styles.sub}>
            <th>Cached</th>
            <td>{amount(total.cached)}</td>
          </tr>
          <tr>
            <th>Output</th>
            <td>{amount(total.output)}</td>
          </tr>
          <tr className={styles.sub}>
            <th>Reasoning</th>
            <td>{amount(total.reasoning)}</td>
          </tr>
        </tbody>
        <tfoot>
          <tr>
            <th>Total</th>
            <td>{amount(tokenSum(total))}</td>
          </tr>
          <tr>
            <th>Est. cost</th>
            <td>{cost(total.estimatedNanoUsd, true)}</td>
          </tr>
        </tfoot>
      </table>
      {total.unknownCalls > 0 && (
        <p>
          Usage unavailable for {total.unknownCalls}{' '}
          {total.unknownCalls === 1 ? 'request' : 'requests'}.
        </p>
      )}
    </>
  );
}

export function UsageButton({ runId }: { runId: RunId }) {
  const query = useUsage(runId);
  const usage = query.data;
  const context = usage?.context;
  return (
    <div className={styles.track}>
      {query.isError ? (
        <LoadError what="usage" onRetry={() => void query.refetch()} />
      ) : (
        usage &&
        (context || usage.total.unknownCalls > 0) && (
          <Popover.Root>
            <Popover.Trigger className={styles.button} aria-label="Chat usage">
              {context ? (
                <>
                  <Ring share={Math.min(context.input / context.limit, 1)} />
                  <span>
                    {compact.format(context.input)}
                    <span className={styles.of}>
                      {' '}
                      / {compact.format(context.limit)}
                    </span>
                  </span>
                </>
              ) : (
                <span>Usage</span>
              )}
              {usage.total.estimatedNanoUsd !== null && (
                <span className={styles.cost}>
                  {cost(usage.total.estimatedNanoUsd)}
                </span>
              )}
            </Popover.Trigger>
            <Popover.Portal>
              <Popover.Positioner
                className={styles.layer}
                align="end"
                sideOffset={7}
                collisionPadding={12}
              >
                <Popover.Popup className={`${controls.popup} ${styles.popup}`}>
                  <div className={controls.popupBody}>
                    <Breakdown usage={usage} />
                  </div>
                </Popover.Popup>
              </Popover.Positioner>
            </Popover.Portal>
          </Popover.Root>
        )
      )}
    </div>
  );
}
