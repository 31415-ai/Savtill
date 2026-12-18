import type { Ref } from 'react';
export function TransferArt({
  className,
  ref,
}: {
  className?: string;
  ref?: Ref<SVGSVGElement>;
}) {
  return (
    <svg
      viewBox="0 0 400 186"
      aria-hidden="true"
      focusable="false"
      className={className}
      ref={ref}
    >
      <defs>
        <linearGradient id="kit-ice" x1=".1" y1="0" x2=".88" y2="1">
          <stop stopColor="#f2f8ff" />
          <stop offset=".48" stopColor="#cddaff" />
          <stop offset="1" stopColor="#879aef" />
        </linearGradient>
        <linearGradient id="kit-edge" x1=".15" x2=".82" y2="1">
          <stop stopColor="#7c99fa" />
          <stop offset=".55" stopColor="#4057d5" />
          <stop offset="1" stopColor="#242187" />
        </linearGradient>
        <linearGradient id="kit-shelf" x1="0" y1=".28" x2="1" y2=".75">
          <stop stopColor="#4649d5" />
          <stop offset=".17" stopColor="#687eff" />
          <stop offset=".42" stopColor="#4245df" />
          <stop offset=".76" stopColor="#3035a4" />
          <stop offset="1" stopColor="#4942d8" />
        </linearGradient>
        <linearGradient id="kit-outside" x1=".18" y1="-.1" x2=".34" y2="1">
          <stop stopColor="#a2c6ff" />
          <stop offset=".32" stopColor="#839bff" />
          <stop offset=".76" stopColor="#5865f7" />
          <stop offset="1" stopColor="#4549d0" />
        </linearGradient>
        <linearGradient id="kit-rim" x1="0" y1=".01" x2="1" y2=".01">
          <stop stopColor="#dfefff" />
          <stop offset=".33" stopColor="#aacbff" />
          <stop offset=".75" stopColor="#92acff" />
          <stop offset="1" stopColor="#6e8dff" />
        </linearGradient>
        <linearGradient id="kit-card" x1=".2" y1="0" x2=".86" y2="1">
          <stop stopColor="#dce8ff" />
          <stop offset=".15" stopColor="#afccff" />
          <stop offset=".72" stopColor="#879cfe" />
          <stop offset="1" stopColor="#5364e7" />
        </linearGradient>
        <linearGradient id="kit-card-deep" x1="0" y1=".03" x2=".78" y2=".91">
          <stop stopColor="#bcaeff" />
          <stop offset=".25" stopColor="#978cff" />
          <stop offset="1" stopColor="#5541dd" />
        </linearGradient>
        <linearGradient id="kit-depth" x1="0" y1="0" x2=".12" y2="1">
          <stop stopColor="#4544c1" />
          <stop offset=".4" stopColor="#3236ac" />
          <stop offset="1" stopColor="#191d67" />
        </linearGradient>
        <linearGradient
          id="kit-contact"
          gradientUnits="userSpaceOnUse"
          x1="0"
          y1="91"
          x2="0"
          y2="130"
        >
          <stop stopColor="#6877ff" stopOpacity="0" />
          <stop offset=".45" stopColor="#5457d6" stopOpacity=".27" />
          <stop offset=".87" stopColor="#242482" stopOpacity=".75" />
          <stop offset="1" stopColor="#151657" stopOpacity=".93" />
        </linearGradient>
        <path
          id="kit-pane"
          d="M-17-21H17C25-21 29-17 29-9V9C29 17 25 21 17 21H-17C-25 21-29 17-29 9V-9C-29-17-25-21-17-21Z"
        />
        <g id="kit-caption">
          <use href="#kit-pane" fill="#392493" y="3.5" />
          <use href="#kit-pane" fill="#6954ee" y="1.8" />
          <use
            href="#kit-pane"
            fill="url(#kit-card-deep)"
            stroke="#d9caff"
            strokeOpacity=".45"
            strokeWidth="1.3"
          />
          <path
            d="M-3-5C-6-10-15-9-15 0C-15 9-6 10-3 5 M14-5C11-10 2-9 2 0C2 9 11 10 14 5"
            stroke="#4041a6"
            strokeWidth="4.8"
            transform="translate(0 1.4)"
            fill="none"
            strokeLinecap="round"
          />
          <path
            d="M-3-5C-6-10-15-9-15 0C-15 9-6 10-3 5 M14-5C11-10 2-9 2 0C2 9 11 10 14 5"
            stroke="#f8f9ff"
            strokeWidth="4.6"
            fill="none"
            strokeLinecap="round"
          />
          <path
            d="M-26-10Q-25-18-17-18H-6"
            stroke="#fff"
            strokeOpacity=".57"
            strokeWidth="1.6"
            fill="none"
            strokeLinecap="round"
          />
        </g>
        <g id="kit-audio">
          <use href="#kit-pane" fill="url(#kit-edge)" y="4" />
          <use href="#kit-pane" fill="#6b81f7" y="2" />
          <use
            href="#kit-pane"
            fill="url(#kit-card)"
            stroke="#d3e3ff"
            strokeOpacity=".6"
            strokeWidth="1.3"
          />
          <path
            d="M-16-2V2M-8-7V7M0-11V11M8-5V5M16-2V2"
            strokeWidth="4.3"
            fill="none"
            strokeLinecap="round"
            stroke="#4a55e0"
            transform="translate(0 1.2)"
          />
          <path
            d="M-16-2V2M-8-7V7M0-11V11M8-5V5M16-2V2"
            strokeWidth="4.3"
            fill="none"
            strokeLinecap="round"
            stroke="#f7faff"
          />
          <path
            d="M-26-10Q-25-18-17-18H-6"
            stroke="#fff"
            strokeOpacity=".76"
            strokeWidth="1.6"
            fill="none"
            strokeLinecap="round"
          />
        </g>
        <clipPath id="kit-cut">
          <path d="M0 -320H400V78H256L257 91L265 114V135H135V114L143 91L144 78H0Z" />
        </clipPath>
        <clipPath id="kit-inside">
          <path d="M123 80V119L129 117Q127 108 135 108H166Q172 108 174 115L176 119Q178 125 185 125H216Q222 125 225 119L227 114Q229 108 235 108H265Q273 108 271 117L278 117V80Z" />
        </clipPath>
        <clipPath id="kit-mouth">
          <path d="M0 -45H400V117L260 128H140L0 117Z" />
        </clipPath>
        <path
          id="kit-front"
          d="M129 117Q127 108 135 108H166Q172 108 174 115L176 119Q178 125 185 125H216Q222 125 225 119L227 114Q229 108 235 108H265Q273 108 271 117L265 150Q263 161 251 161H149Q137 161 135 150Z"
        />
      </defs>
      <g data-part="kit-floor">
        <ellipse cx="200" cy="169" rx="97" ry="14" fill="url(#rc-shadow)" />
        <ellipse cx="200" cy="165" rx="80" ry="6" fill="url(#rc-shadow)" />
      </g>
      <g data-part="kit-base">
        <path
          d="M129 113L139.2 91.5Q142 85 150 85H250Q258 85 260.8 91.5L271 113L258 141H142Z"
          fill="url(#kit-rim)"
        />
        <path
          d="M132 113L142 93Q144 88.5 150 88.5H250Q256 88.5 258 93L268 113L259 139H141Z"
          fill="url(#kit-depth)"
        />
      </g>
      <g data-part="kit-window" clipPath="url(#kit-cut)">
        <g data-part="kit-body">
          <g data-part="kit-ghost">
            <g transform="translate(198 77.5) scale(.85) rotate(-5) translate(-200 -86)">
              <use href="#rc-shell" />
              <g data-part="kit-face">
                <use data-part="kit-eyes" href="#rc-eyes" />
                <use data-part="kit-smile" href="#rc-smile" />
                <ellipse
                  data-part="kit-oh"
                  cx="200"
                  cy="94"
                  rx="3.8"
                  ry="4.6"
                  fill="url(#rc-ink)"
                />
              </g>
            </g>
          </g>
        </g>
      </g>
      <g data-part="kit-walls">
        <path
          d="M132 112L142 93Q143.2 90.3 146 89.3L137 116Z M268 112L258 93Q256.8 90.3 254 89.3L263 116Z"
          fill="url(#kit-shelf)"
        />
        <path
          d="M142 91H258L267 112L260 139H140L133 112Z"
          fill="url(#kit-contact)"
        />
      </g>
      <g data-part="kit-cards" clipPath="url(#kit-mouth)">
        <g data-part="tile-flight tile-a">
          <g data-part="tile-drift">
            <use href="#kit-audio" />
          </g>
        </g>
        <g data-part="tile-flight tile-b">
          <g data-part="tile-drift">
            <use href="#kit-caption" />
          </g>
        </g>
      </g>
      <g data-part="kit-lip">
        <use href="#kit-front" y="4" fill="#242190" />
        <use href="#kit-front" y="2" fill="url(#kit-edge)" />
        <use href="#kit-front" fill="url(#kit-outside)" />
        <path
          d="M131 122L130 116Q128 109 136 109H166Q171 109 173 115L175 120Q178 126 185 126H216Q223 126 226 119L228 114Q230 109 235 109H265Q272 109 270 117"
          stroke="url(#kit-rim)"
          strokeWidth="2.1"
          strokeLinecap="round"
          fill="none"
        />
        <path
          d="M135 118L140 146Q141 151 144 153"
          stroke="#bddeff"
          opacity=".42"
          strokeWidth="1.6"
          strokeLinecap="round"
          fill="none"
        />
        <path
          d="M263 141L261 150Q260 155 254 157"
          stroke="#3948d4"
          opacity=".7"
          strokeWidth="1.4"
          strokeLinecap="round"
          fill="none"
        />
        <g
          data-part="kit-glyph"
          strokeLinecap="round"
          strokeLinejoin="round"
          fill="none"
        >
          <g data-part="kit-arrow">
            <path
              d="M200 133V153M191.7 145L200 153L208.3 145"
              stroke="#3647ce"
              strokeWidth="5.7"
            />
            <path
              d="M200 132V151M191.7 143L200 151L208.3 143"
              stroke="#f7faff"
              strokeWidth="5"
            />
          </g>
          <path
            data-part="kit-done"
            d="M190 143L197 150L211 135"
            stroke="white"
            strokeWidth="5.4"
          />
          <path
            data-part="kit-alert"
            d="M200 134V142M200 150V150.2"
            stroke="#ffefcb"
            strokeWidth="5.4"
          />
        </g>
      </g>
    </svg>
  );
}
