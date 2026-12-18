import type { Ref } from 'react';
export function RefreshArt({
  className,
  ref,
}: {
  className?: string;
  ref?: Ref<SVGSVGElement>;
}) {
  return (
    <svg
      viewBox="0 -23 400 224"
      aria-hidden="true"
      focusable="false"
      className={className}
      ref={ref}
    >
      <defs>
        <linearGradient
          id="return-blue"
          gradientUnits="userSpaceOnUse"
          x1="-110"
          y1="-6"
          x2="-46"
          y2="-91"
        >
          <stop stopColor="#5764ed" />
          <stop offset=".49" stopColor="#809aff" />
          <stop offset="1" stopColor="#b8cbff" />
        </linearGradient>
        <linearGradient
          id="return-iris"
          gradientUnits="userSpaceOnUse"
          x1="-94"
          y1="34"
          x2="-34"
          y2="-101"
        >
          <stop stopColor="#6c7afa" />
          <stop offset=".55" stopColor="#5662f0" />
          <stop offset="1" stopColor="#958dff" />
        </linearGradient>
        <linearGradient
          id="return-shadow"
          gradientUnits="userSpaceOnUse"
          x1="-112"
          y1="-36"
          x2="-29"
          y2="-36"
        >
          <stop stopColor="#3746b5" />
          <stop offset=".34" stopColor="#4857d0" />
          <stop offset=".81" stopColor="#2e29a8" />
          <stop offset="1" stopColor="#5d66db" />
        </linearGradient>
        <linearGradient id="return-tick" x1=".3" y1="0" x2=".72" y2="1">
          <stop stopColor="#afc7ff" />
          <stop offset=".46" stopColor="#7787ff" />
          <stop offset="1" stopColor="#474ddf" />
        </linearGradient>
        <path
          id="turn-arrow"
          d="M-91 46C-119 1-109-52-67-83L-76-92Q-80-97-72-98L-32-104Q-24-105-27-97L-45-63Q-48-57-53-63L-59-69C-88-45-103-3-86 43C-83 51-87 53-91 46Z"
        />
        <path
          id="turn-gloss"
          d="M-102-2C-101-30-86-62-63-78M-74-93Q-75-95-69-95L-34-100"
          fill="none"
          stroke="#fff"
          strokeLinecap="round"
          strokeWidth="2.5"
        />
      </defs>
      <ellipse cx="200" cy="163" rx="74" ry="12" fill="url(#rc-shadow)" />
      <g transform="translate(200 88) scale(1.21 1)">
        <g data-part="refresh-turn">
          <g>
            <use href="#turn-arrow" y="5" fill="url(#return-shadow)" />
            <use
              href="#turn-arrow"
              fill="url(#return-blue)"
              stroke="#bdcaff"
              strokeOpacity=".5"
              strokeWidth="1.1"
            />
            <use href="#turn-gloss" opacity=".57" />
          </g>
          <g transform="rotate(180)">
            <use href="#turn-arrow" y="-5" fill="url(#return-shadow)" />
            <use
              href="#turn-arrow"
              fill="url(#return-iris)"
              stroke="#c4bbff"
              strokeOpacity=".52"
              strokeWidth="1.15"
            />
            <path
              d="M-98 24C-116-14-94-59-64-80M-51-65L-49-66L-31-96"
              stroke="#dddfff"
              strokeLinecap="round"
              strokeWidth="2.1"
              fill="none"
              opacity=".44"
            />
          </g>
        </g>
      </g>
      <g data-part="update-ghost">
        <g transform="translate(200 84) scale(.86) rotate(-6) translate(-200 -92)">
          <use href="#rc-shell" />
          <g data-part="update-face">
            <use data-part="update-eyes" href="#rc-eyes" />
            <use data-part="update-smile" href="#rc-smile" />
            <ellipse
              data-part="update-oh"
              cx="200"
              cy="94"
              rx="3.9"
              ry="4.6"
              fill="url(#rc-ink)"
            />
          </g>
        </g>
      </g>
      <g data-part="update-success">
        <ellipse cx="248" cy="131" rx="25" ry="24" fill="#33299b" />
        <circle
          cx="248"
          cy="128"
          r="24.5"
          fill="url(#return-tick)"
          stroke="#b1baff"
          strokeWidth="1"
        />
        <path
          d="M237 128L245 136L260 120"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="5"
          stroke="#fff"
          fill="none"
        />
      </g>
    </svg>
  );
}
