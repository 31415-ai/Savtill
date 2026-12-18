export function ArtworkDefs() {
  return (
    <svg
      width="0"
      height="0"
      aria-hidden="true"
      style={{ position: 'absolute' }}
    >
      <defs>
        <radialGradient id="rc-body" cx=".38" cy=".26" r=".75">
          <stop stopColor="#fff" />
          <stop offset=".4" stopColor="#f9faff" />
          <stop offset=".74" stopColor="#e1e8ff" />
          <stop offset=".91" stopColor="#acb9f1" />
          <stop offset="1" stopColor="#8090d9" />
        </radialGradient>
        <radialGradient id="rc-ink" cx=".38" cy=".29" r=".73">
          <stop stopColor="#373855" />
          <stop offset=".75" stopColor="#171829" />
          <stop offset="1" stopColor="#262842" />
        </radialGradient>
        <radialGradient id="rc-shadow">
          <stop stopOpacity=".39" />
          <stop offset=".58" stopOpacity=".2" />
          <stop offset="1" stopOpacity="0" />
        </radialGradient>
        <radialGradient id="rc-tint">
          <stop stopColor="#6c77ff" stopOpacity=".42" />
          <stop offset="1" stopColor="#636aff" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="rc-blue" x1=".15" y1="0" x2=".7" y2="1">
          <stop stopColor="#c4dcff" />
          <stop offset=".11" stopColor="#88afff" />
          <stop offset=".42" stopColor="#627bff" />
          <stop offset=".77" stopColor="#4648ed" />
          <stop offset="1" stopColor="#2c2dbd" />
        </linearGradient>
        <linearGradient id="rc-cushion" x1="0" y1="0" x2="1" y2=".92">
          <stop stopColor="#5b629f" />
          <stop offset=".36" stopColor="#343766" />
          <stop offset=".8" stopColor="#171936" />
          <stop offset="1" stopColor="#434994" />
        </linearGradient>
        <linearGradient id="rc-cup" x1="1" y1=".12" x2="0" y2=".86">
          <stop stopColor="#d8eaff" />
          <stop offset=".16" stopColor="#98bdff" />
          <stop offset=".51" stopColor="#647fff" />
          <stop offset="1" stopColor="#4446db" />
        </linearGradient>
        <linearGradient id="rc-band" x1="0" y1="0" x2="0" y2="1">
          <stop stopColor="#aec8ff" />
          <stop offset=".1" stopColor="#748eff" />
          <stop offset=".4" stopColor="#464afe" />
          <stop offset=".88" stopColor="#8dacf2" />
          <stop offset="1" stopColor="#505288" />
        </linearGradient>
        <linearGradient id="rc-paper" x1=".05" y1=".15" x2=".9" y2=".8">
          <stop stopColor="#fff" />
          <stop offset=".69" stopColor="#e9eeff" />
          <stop offset="1" stopColor="#bacaf9" />
        </linearGradient>
        <linearGradient id="rc-rose" x1=".05" y1="0" x2=".75" y2="1">
          <stop stopColor="#ffc9e9" />
          <stop offset=".5" stopColor="#ef8fbe" />
          <stop offset="1" stopColor="#d16990" />
        </linearGradient>
        <linearGradient id="rc-yellow" x1="0" y1="0" x2="1" y2="0">
          <stop stopColor="#ef8e36" />
          <stop offset=".23" stopColor="#ffbe53" />
          <stop offset=".58" stopColor="#ffe290" />
          <stop offset=".8" stopColor="#ffc14b" />
          <stop offset="1" stopColor="#f1992c" />
        </linearGradient>
        <radialGradient id="rc-obsidian" cx="0.23" cy="0.22" r="0.86">
          <stop offset="0" stopColor="#484e77" />
          <stop offset="0.3333333333333333" stopColor="#1c2242" />
          <stop offset="0.6666666666666666" stopColor="#0d1230" />
          <stop offset="1" stopColor="#111834" />
        </radialGradient>
        <radialGradient id="rc-ivory" cx="0.36" cy="0.27" r="0.75">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="0.38" stopColor="#fafbff" />
          <stop offset="0.66" stopColor="#e5ecff" />
          <stop offset="0.82" stopColor="#bdccff" />
          <stop offset="1" stopColor="#8191f0" />
        </radialGradient>
        <linearGradient id="rc-rim" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffffff" stopOpacity="0.9" />
          <stop offset="0.35" stopColor="#ffffff" stopOpacity="0.23" />
          <stop offset="0.74" stopColor="#ffffff" stopOpacity="0" />
          <stop offset="1" stopColor="#dbe2ff" stopOpacity="0.22" />
        </linearGradient>
        <filter
          id="rc-soft-shadow"
          x="-90%"
          y="-90%"
          width="280%"
          height="280%"
          colorInterpolationFilters="sRGB"
        >
          <feGaussianBlur stdDeviation="2" />
        </filter>
        <g id="brand-letters">
          <path d="M31.5 12.6h-7.9C23.2 8.8 20.5 6.7 15.9 6.7c-4.3 0-7 1.9-7 4.9 0 2.7 2.2 4 6.5 5l5.4 1.3c7.7 1.8 11.5 5.5 11.5 11.8C32.3 37.6 26 42.6 16.4 42.6 6.3 42.6.3 37.6 0 29h8c.5 4.6 3.6 6.9 8.8 6.9 4.5 0 7.4-2 7.4-5.3 0-2.6-2.1-4.2-6.7-5.3l-5.4-1.4C4.6 22 1 18.6 1 12.1 1 4.9 7.1 0 16.1 0c9.1 0 15 4.7 15.4 12.6Z" />
          <path d="M35.6 21.1c.6-6.7 6.1-10.5 13.7-10.5 8.8 0 13.1 4 13.1 11.8V42h-7.5v-4.1c-2 3.1-5.2 4.9-10 4.9-6.4 0-10.5-3.7-10.5-9.2 0-5.8 4.1-8.7 11.4-9.7l8.9-1.2v-1c0-3.3-1.9-5-5.6-5-3.3 0-5.5 1.6-5.9 4.4ZM54.7 28l-7.3 1.1c-3.5.5-5.2 1.8-5.2 4s1.7 3.7 4.8 3.7c4.3 0 7.7-2.8 7.7-7.2Z" />
          <path
            transform="translate(.7 0)"
            d="M62.6 11.4h8.5l7.1 22.3 7.1-22.3h8.1L82.3 42h-8.6Z"
          />
          <path
            transform="translate(3 0)"
            d="M98.3 4.2 106 1v10.4h7.4v6.3H106v14c0 3 1.2 4 4.1 4h3.3V42c-1.3.3-3.5.5-5.1.5-7 0-10-3.2-10-9.5V17.7h-5.1v-6.3h5.1ZM117.2 11.4h7.7V42h-7.7ZM130.9.1h7.7V42h-7.7ZM144.6.1h7.7V42h-7.7Z"
          />
          <path d="M120.2.1h7.7v7.4h-7.7z" />
        </g>
        <g id="rc-eye">
          <rect
            x="-11.75"
            y="-19.5"
            width="23.5"
            height="39"
            rx="11.75"
            fill="url(#rc-obsidian)"
          />
          <ellipse
            cx="-3.75"
            cy="-11"
            rx="3.15"
            ry="3.8"
            fill="#ffffff"
            opacity=".92"
          />
        </g>
        <g id="rc-eyes">
          <use href="#rc-eye" transform="translate(178 82) scale(.53)" />
          <use href="#rc-eye" transform="translate(222 82) scale(.53)" />
        </g>
        <path
          id="rc-smile"
          d="M193.4 92.5C197 98.1 203 98.1 206.6 92.5"
          fill="none"
          stroke="#252844"
          strokeLinecap="round"
          strokeWidth="3.8"
        />
        <g id="rc-ear">
          <rect
            x="-2"
            y="-25"
            width="23"
            height="50"
            rx="11"
            fill="url(#rc-cushion)"
          />
          <path
            d="M12-23Q20-21 20-13V13Q20 20 13 22"
            fill="none"
            stroke="#777dce"
            strokeWidth="1.4"
            opacity=".48"
          />
          <rect
            x="-12"
            y="-23"
            width="24"
            height="46"
            rx="11"
            fill="url(#rc-blue)"
          />
          <rect
            x="-15"
            y="-19"
            width="19"
            height="37"
            rx="9.5"
            fill="url(#rc-cup)"
          />
          <path
            d="M-13-9Q-13-16-7-17"
            stroke="#e4f6ff"
            strokeWidth="1.65"
            fill="none"
            strokeLinecap="round"
            opacity=".84"
          />
          <path
            d="M-8-4V4M-4-7V7M0-2V3"
            fill="none"
            stroke="#4853cd"
            strokeWidth="1.75"
            strokeLinecap="round"
            opacity=".76"
          />
        </g>
        <g id="rc-note" fill="url(#rc-cup)">
          <path d="M6.8-10Q6.8-12.5 9-12.8L18.6-14.6Q20.6-15 20.6-12.7V.1C20.6 4.7 13.2 6.1 12.6 2.2Q12-.8 16.2-1.8L17.7-2V-9.6L9.7-8V3C9.7 7.9 1.9 9.2 1.5 5.1Q1.1 2 5.2 1.2L6.8.9Z" />
        </g>
        <g id="yt-band">
          <path
            d="M133 93C131-7 269-7 267 93"
            stroke="#242368"
            strokeWidth="14"
            fill="none"
          />
          <path
            d="M133 87C131-13 269-13 267 87"
            stroke="url(#rc-band)"
            strokeWidth="12"
            fill="none"
          />
          <path
            d="M142 44C165-2 235-2 258 44"
            stroke="#e4edff"
            strokeOpacity=".7"
            strokeWidth="1.4"
            strokeLinecap="round"
            fill="none"
          />
        </g>
        <g id="yt-pads">
          <use href="#rc-ear" transform="translate(136 90) rotate(-9)" />
          <use
            href="#rc-ear"
            transform="translate(264 90) scale(-1 1) rotate(-9)"
          />
        </g>
        <path
          id="rc-shell"
          fill="url(#rc-ivory)"
          stroke="url(#rc-rim)"
          strokeWidth="1.15"
          d="M139 90C141 50 161 27 196 25.6C234 24 255 48 260 84C263 106 267 117 270 127C275 143 265 152 251 151C242 150 236 146 229 147C218 148 214 158 201 158C187 158 181 148 171 147C163 146 157 152 147 151C132 150 126 140 131 126C135 114 138 104 139 90Z"
        />
      </defs>
    </svg>
  );
}
export function Wordmark() {
  return (
    <svg
      width="65"
      aria-hidden="true"
      viewBox="0 0 156 43"
      fill="currentColor"
      fillRule="evenodd"
    >
      <use href="#brand-letters" />
    </svg>
  );
}
