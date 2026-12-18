import type { ComponentProps, ReactNode } from 'react';
import styles from './Controls.module.css';

const drawings = {
  new: (
    <g transform="translate(0 .6)">
      <path d="M12.8 3.6H6.6q-3 0-3 3v10.8q0 3 3 3h10.8q3 0 3-3v-5" />
      <path d="m9 14 .4-2.8 8.7-8.5q.8-.8 1.7 0l1.5 1.5q.8.9 0 1.8l-8.6 8.4-3.9.7zM16.4 4.5l3.1 3.1" />
    </g>
  ),
  search: (
    <>
      <circle cx="10.4" cy="10.4" r="7.45" />
      <path d="m16.1 16.1 5.2 5.2" />
    </>
  ),
  chat: (
    <path d="M4.4 16.1C.8 10.9 5.1 3 12.2 3c6 0 9.5 4.1 9.5 8.6 0 5-4.3 8.5-9.7 8.5q-2 0-3.5-.6l-5.6 1.8z" />
  ),
  guide: (
    <path d="M3.7 11.3C3.7 6.2 7.2 3 12 3s8.3 3.2 8.3 8.3c0 3 1.2 5.4 1.2 7.1s-1.4 2.6-3 2l-1.5-.7c-2-.9-2.7 1.6-5 1.6s-3-2.5-5-1.6l-1.5.7c-1.6.6-3-.3-3-2s1.2-4.1 1.2-7.1ZM9.1 10v2.1m5.8-2.1v2.1" />
  ),
  more: (
    <g stroke="none" fill="currentColor">
      {[5, 12, 19].map((cx) => (
        <circle key={cx} cx={cx} cy="12" r="1.65" />
      ))}
    </g>
  ),
  key: (
    <>
      <path d="M10.3 11a6.35 6.35 0 1 1 3.1 3.2l-2.3 2.4h-2v2.2H6.9v2.3H3v-3z" />
      <circle cx="17" cy="7.1" r="1" fill="currentColor" stroke="none" />
    </>
  ),
  reveal: (
    <>
      <path d="M1.7 12q4.3-7.6 10.3-7.6T22.3 12q-4.3 7.6-10.3 7.6T1.7 12Z" />
      <circle cx="12" cy="12" r="3.15" />
    </>
  ),
  hide: (
    <path d="m3.3 3.1 17.4 17.8M9 5q7.4-3.4 13.4 7-1.2 2.2-2.8 3.9M5.4 7A18 18 0 0 0 1.6 12q5.4 9 13.6 7M10 10q-2.8 3.8 1.9 5.25" />
  ),
  plus: <path d="M4.75 12h14.5M12 4.75v14.5" />,
  close: <path d="m5.8 5.8 12.4 12.4m0-12.4L5.8 18.2" />,
  prev: <path d="m14.8 5.8-6.2 6.2 6.2 6.2" />,
  next: <path d="m9.2 5.8 6.2 6.2-6.2 6.2" />,
  expand: <path d="m5.8 9.3 6.2 6.2 6.2-6.2" />,
  collapse: <path d="m5.8 14.7 6.2-6.2 6.2 6.2" />,
  forward: <path d="M4.6 12h14.8m-6.8-6.8 6.8 6.8-6.8 6.8" />,
  down: <path d="M12 4v16m-7-7 7 7 7-7" />,
  external: <path d="M5.4 18.6 18.6 5.4M7 5.4h11.6V17" />,
  plane: (
    <path d="M2.6 10.2 20.8 3q.8-.3.5.6l-7.5 17.8q-.3.8-.75.1L9.6 14l-7.1-3q-1-.4.1-.8ZM9.6 14 20.9 3.4" />
  ),
  play: (
    <path
      d="M6.1 4.8c0-1.4 1.3-2 2.5-1.3L20 10.7c1 .6 1 2 0 2.6L8.6 20.5c-1.2.7-2.5.1-2.5-1.3Z"
      fill="currentColor"
      stroke="none"
    />
  ),
  pause: (
    <g fill="currentColor" stroke="none">
      <rect x="4.5" y="3" width="5.2" height="18" rx="1.5" />
      <rect x="14.3" y="3" width="5.2" height="18" rx="1.5" />
    </g>
  ),
  stop: (
    <rect
      x="5"
      y="5"
      width="14"
      height="14"
      rx="2"
      fill="currentColor"
      stroke="none"
    />
  ),
  download: (
    <path d="M12 2.8v12.4m-5-5 5 5 5-5M3 14.7v3.8A2.5 2.5 0 0 0 5.5 21h13a2.5 2.5 0 0 0 2.5-2.5v-3.8" />
  ),
  check: <path d="m4 12.5 5.1 5.1L20 6.4" />,
  partial: <path d="M5 12h14" />,
  refresh: (
    <path d="M3 10.5q.8-7.2 8.8-7.2 5.6 0 8.7 5.2m0-5.5.2 5.9-5.7-.1M21 13.5q-.8 7.2-8.8 7.2-5.6 0-8.7-5.2m0 5.5-.2-5.9 5.7.1" />
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="9.25" />
      <path d="M12 6v6l3.7 2.2" />
    </>
  ),
  web: (
    <>
      <circle cx="12" cy="12" r="9.5" />
      <ellipse cx="12" cy="12" rx="4" ry="9.5" />
      <path d="M2.6 12h18.8" />
    </>
  ),
  paper: (
    <path d="M4.4 4c0-1.2.5-1.9 1.8-1.9h7.35L19.7 8v12a1.9 1.9 0 0 1-1.9 1.9H6.3A1.9 1.9 0 0 1 4.4 20zM13 2.5v6h6M8.3 9h1.4m-1.4 4h7.4m-7.4 4h7.4" />
  ),
  table: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="3" />
      <path d="M3 10h18M3 15h18M10 10v10" />
    </>
  ),
  code: <path d="m7 7-5 5 5 5M17 7l5 5-5 5M14 4l-4 16" />,
  video: (
    <>
      <rect x="1.8" y="5" width="20.4" height="14" rx="4.5" />
      <path d="m10.2 9 5.3 3-5.3 3Z" fill="currentColor" />
    </>
  ),
  youtube: (
    <>
      <path
        d="M1 7Q1.45 4 4.2 4c4.8-.5 10.8-.5 15.6 0Q22.6 4 23 7q.7 5 0 10-.4 2.6-3.2 3c-4.8.5-10.8.5-15.6 0Q1.5 19.7 1 17 .25 12 1 7"
        fill="#ff0033"
        stroke="none"
      />
      <path d="M10 8.5v7l6-3.5z" fill="white" stroke="none" />
    </>
  ),
  audio: <path d="M2.5 10v4M7 6v12m5-15v18m5-14v10m4.5-7v4" />,
  image: (
    <>
      <rect x="3" y="3.2" width="18" height="17.6" rx="3" />
      <circle cx="8.5" cy="8.5" r="1.7" />
      <path d="m4 18 5-5 3.5 3L17 11l4 4.8" />
    </>
  ),
  copy: (
    <>
      <rect x="8" y="8" width="13" height="13" rx="2.8" />
      <path d="M15.7 5.2q-.3-2.3-2.6-2.3H5.6q-2.7 0-2.7 2.7v7.5q0 2.5 2.6 2.6" />
    </>
  ),
  quote: <path d="M20.8 18q0-9-9.8-9H4m6-6L4 9l6 6" />,
  focus: <path d="M4 14v6h6M4 20l5-5m5-11h6v6M20 4l-5 5" />,
  brief: (
    <>
      <rect x="3" y="3.5" width="18" height="17" rx="3" />
      <path d="M3 9.15h18M3 14.85h18" />
    </>
  ),
  detail: (
    <>
      <rect x="3" y="3.5" width="18" height="17" rx="3" />
      <path d="M3 12h18" />
    </>
  ),
  trash: (
    <path d="M3 6h18M8 6l.8-3h6.4l.8 3M5.5 6l1 13c.1 1.4.8 2 2 2h7c1.2 0 1.9-.6 2-2l1-13M10 10v7m4-7v7" />
  ),
  edit: (
    <path d="m4 15.8-1 5.1 5.2-1L21 7a1.3 1.3 0 0 0 0-1.8l-2.15-2.1a1.3 1.3 0 0 0-1.8 0zM14 6l4 4" />
  ),
  enter: <path d="M20 5v9H4m5.7-5.7L4 14l5.7 5.7" />,
  warning: (
    <>
      <circle cx="12" cy="12" r="9.25" />
      <path d="M12 6.9v6.6m0 3.1v.5" />
    </>
  ),
} satisfies Record<string, ReactNode>;

export type IconName = keyof typeof drawings;
export function Icon({
  name,
  size = 18,
  ...props
}: { name: IconName; size?: number } & ComponentProps<'svg'>) {
  return (
    <svg
      data-icon={name}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
      stroke="currentColor"
      fill="none"
      strokeWidth={1.7 * Math.sqrt(18 / size)}
      strokeLinecap="round"
      strokeLinejoin="round"
      {...props}
    >
      {drawings[name]}
    </svg>
  );
}

export function IconButton({
  icon,
  label,
  size,
  className = '',
  ...props
}: ComponentProps<'button'> & {
  icon: IconName;
  label: string;
  size?: number;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={`${styles.tool} ${className}`}
      {...props}
    >
      <Icon name={icon} size={size} />
    </button>
  );
}
