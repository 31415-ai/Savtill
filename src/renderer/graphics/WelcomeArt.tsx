import type { Ref } from 'react';
export function WelcomeArt({
  className,
  ref,
}: {
  className?: string;
  ref?: Ref<SVGSVGElement>;
}) {
  return (
    <svg
      viewBox="0 0 400 186"
      focusable="false"
      aria-hidden="true"
      className={className}
      ref={ref}
    >
      <defs>
        <linearGradient
          id="flight-trail"
          gradientUnits="userSpaceOnUse"
          x1="20"
          y1="117"
          x2="294"
          y2="66"
        >
          <stop stopColor="#889aff" stopOpacity="0" />
          <stop offset=".32" stopColor="#a9b7ff" stopOpacity=".7" />
          <stop offset=".6" stopColor="#8b9bfa" stopOpacity=".46" />
          <stop offset="1" stopColor="#c4d0ff" stopOpacity=".85" />
        </linearGradient>
        <linearGradient id="flight-top" x1=".1" y1="1" x2=".82" y2="0">
          <stop stopColor="#8ba2ff" />
          <stop offset=".52" stopColor="#bfceff" />
          <stop offset="1" stopColor="#edf2ff" />
        </linearGradient>
        <linearGradient id="flight-side" x1=".22" y1=".88" x2="1" y2=".1">
          <stop stopColor="#4856f2" />
          <stop offset=".58" stopColor="#7797ff" />
          <stop offset="1" stopColor="#b7caff" />
        </linearGradient>
        <path
          id="flight-route"
          d="M23 113C66 140 145 94 115 67C87 42 51 104 125 116C191 128 255 81 297 47"
          pathLength="1"
          fill="none"
        />
        <mask
          id="flight-mask"
          x="10"
          y="18"
          width="326"
          height="142"
          maskUnits="userSpaceOnUse"
        >
          <use
            href="#flight-route"
            data-part="trail-reveal"
            stroke="#fff"
            strokeWidth="7"
            strokeDasharray="1"
          />
        </mask>
      </defs>
      <use
        data-part="flight-path"
        href="#flight-route"
        mask="url(#flight-mask)"
        stroke="url(#flight-trail)"
        strokeWidth="2.3"
        strokeLinecap="round"
        strokeDasharray=".011 .0195"
      />
      <g data-part="flight">
        <g
          id="welcome-plane"
          data-part="paper-plane"
          transform="translate(266 19) rotate(5 33 27)"
        >
          <path
            fill="#4353cb"
            d="M20 31L22 53Q22.3 55.5 24.4 53.6L38 42.6 61 2Z"
          />
          <path fill="#748afe" d="M20 30L22 53Q22.2 54 22.8 54L28 38 61 2Z" />
          <path
            fill="url(#flight-top)"
            d="M2 22.5L59.4 1Q61 .4 61.8 1.5L20 31.8 2 26Q-1 24.7 2 22.5Z"
          />
          <path fill="#fbfdff" opacity=".82" d="M18.4 31.3L61.8 1.5 20 31.8Z" />
          <path
            fill="url(#flight-side)"
            d="M61.8 1.5Q62.3 2 62 3.9L51 53.5Q50 57.3 46.8 54.8L28.7 39.4Q27.1 38.1 28.7 36.2Z"
          />
          <path fill="#ceddff" d="M28.1 38.5Q27.5 37.6 28.7 36.2L61.8 1.5Z" />
        </g>
      </g>
      <ellipse cx="189" cy="169" rx="77" ry="12" fill="url(#rc-shadow)" />
      <g data-part="stand">
        <g data-part="greeting">
          <g data-part="poise">
            <use href="#rc-shell" />
            <g data-part="look">
              <g data-part="glance">
                <use data-part="hello-eyes" href="#rc-eyes" />
                <use href="#rc-smile" />
              </g>
            </g>
          </g>
        </g>
      </g>
    </svg>
  );
}
