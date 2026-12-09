// Original artwork: one night coastline shared by the guild's three divisions. The sea, the walled village and the
// city are a single drawing, and each division's section shows its own stretch of the same shore.
import { useId } from "react";

const SEA = "#12324a";
const num = (n: number) => Number(n.toFixed(1));
/** Repeatable scatter, so server and browser draw the same picture. */
const rand = (n: number) => {
  const x = Math.sin(n * 127.1) * 43758.5453;
  return x - Math.floor(x);
};

function Ship({ x, y, s, far = false }: { x: number; y: number; s: number; far?: boolean }) {
  const sail = far ? "#6f8296" : "#e9dcc0", shade = far ? "#576a7e" : "#c3ae86", hull = far ? "#1c3145" : "#3b2416", trim = far ? "#2a4259" : "#c48a33";
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`}>
      <g stroke={far ? "#1c3145" : "#24160e"} strokeWidth="5" strokeLinecap="round">
        <path d="M70 -8V-190M150 -8V-226M232 -8V-176M280 -34L344 -78" />
        <path strokeWidth="1.4" d="M70 -188L8 -22M150 -224L70 -120M150 -224L232 -100M232 -174L340 -78M232 -174L300 -28M70 -188L150 -60" />
      </g>
      {[
        [70, [[-176, 26, 46], [-124, 35, 56]]],
        [150, [[-208, 28, 52], [-150, 40, 60], [-84, 46, 50]]],
        [232, [[-160, 25, 48], [-106, 34, 58]]],
      ].map(([mx, sails]) =>
        (sails as number[][]).map(([top, w, h], i) => (
          <g key={`${mx}-${i}`}>
            <path fill={sail} d={`M${(mx as number) - w} ${top}H${(mx as number) + w}q14 ${h / 2} 4 ${h}q-${w} -12 -${w * 2 + 2} 0q12 -${h / 2} -6 -${h}z`} />
            <path fill={shade} opacity=".7" d={`M${(mx as number) - w} ${top}h${w * 0.55}q10 ${h / 2} 0 ${h - 5}q-${w * 0.3} 1 -${w * 0.5} 5q12 -${h / 2} -${w * 0.05 + 6} -${h}z`} />
          </g>
        )),
      )}
      <path fill={sail} d="M262 -118Q300 -100 336 -78Q296 -70 266 -62Q274 -90 262 -118Z" />
      <path fill={hull} d="M-6 -62H34L40 -32H268L306 -42Q300 8 262 34H34Q2 10 -6 -62Z" />
      <path fill={trim} d="M-7 -64H36V-57H-6ZM38 -33H272L304 -42V-36L272 -26H40Z" />
      {!far && (
        <>
          <path fill="#2a180e" d="M18 4H288Q278 22 262 34H34Q24 22 18 4Z" />
          {Array.from({ length: 8 }, (_, i) => (
            <g key={i}>
              <rect x={62 + i * 25} y={-18} width="12" height="11" fill="#160c07" />
              <rect x={65 + i * 25} y={-15} width="6" height="5" fill="#ffb54a" opacity={i % 3 ? 0.85 : 0.4} />
            </g>
          ))}
          {[4, 16].map((wx) => <rect key={wx} x={wx} y="-50" width="8" height="12" rx="1" fill="#ffcf7a" />)}
          <circle cx="-8" cy="-74" r="5" fill="#ffd98a" /><circle cx="-8" cy="-74" r="24" fill="#ffb54a" opacity=".2" />
        </>
      )}
      <path fill={far ? "#1c3145" : "#14161c"} d="M150 -228Q176 -240 198 -230Q216 -224 226 -230V-202Q206 -194 190 -202Q170 -210 150 -200Z" />
      {!far && <path fill="#e9dcc0" d="M184 -226a8 8 0 0 1 8 8q0 4 -3 6v4h-10v-4q-3 -2 -3 -6a8 8 0 0 1 8 -8zM180 -219a2 2 0 1 0 .1 0zM188 -219a2 2 0 1 0 .1 0z" fillRule="evenodd" />}
    </g>
  );
}

function Hut({ x, y, s = 1, snow }: { x: number; y: number; s?: number; snow: boolean }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`}>
      <rect x="-30" y="-34" width="60" height="34" fill="#6f4a2c" /><rect x="-30" y="-34" width="14" height="34" fill="#543620" />
      <path fill="#a8452c" d="M-42 -32L0 -72L42 -32Z" /><path fill="#7f3020" d="M-42 -32L0 -72L-10 -32Z" />
      {snow && <path fill="#eef4fb" d="M-36 -38L0 -73L36 -38Q26 -44 18 -46Q8 -54 0 -54Q-10 -52 -18 -46Q-28 -46 -36 -38Z" />}
      <path fill="#2a180e" d="M-7 0V-16a7 7 0 0 1 14 0V0Z" /><rect x="14" y="-24" width="9" height="9" fill="#ffcf7a" />
    </g>
  );
}

function Tower({ x, y, h, snow }: { x: number; y: number; h: number; snow: boolean }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <rect x="-19" y={-h} width="38" height={h} fill="#7c8592" /><rect x="-19" y={-h} width="12" height={h} fill="#5c6572" />
      {Array.from({ length: Math.floor(h / 18) }, (_, i) => <path key={i} stroke="#525a67" strokeWidth="1.6" d={`M${i % 2 ? -4 : 4} ${-h + 16 + i * 18}h12`} />)}
      <path fill="#6a7380" d={`M-26 ${-h - 4}h52v12h-52z`} />
      {[-26, -10, 6, 18].map((b) => <rect key={b} x={b} y={-h - 14} width="8" height="11" fill="#6a7380" />)}
      {snow && <path fill="#eef4fb" d={`M-27 ${-h - 14}h10v4h-10zM-11 ${-h - 14}h10v4h-10zM5 ${-h - 14}h10v4H5zM17 ${-h - 14}h10v4H17zM-26 ${-h - 4}h52v3q-26 5 -52 0z`} />}
      <rect x="-4" y={-h + 22} width="8" height="18" rx="4" fill="#ffb54a" />
      <circle cx="0" cy={-h - 22} r="22" fill="#ff8a3a" opacity=".25" />
      <path fill="#ff9d3f" d={`M-7 ${-h - 14}q-3 -11 7 -22q10 11 7 22z`} /><path fill="#ffe09a" d={`M-3 ${-h - 14}q-1 -7 3 -12q5 6 3 12z`} />
    </g>
  );
}

const BUILDINGS = [
  [1168, 108, 58], [1218, 176, 52], [1266, 138, 46], [1306, 236, 60], [1360, 184, 50], [1402, 276, 54], [1452, 206, 58], [1506, 246, 50], [1550, 164, 62],
];

export default function CoastScene({ view = "0 0 1600 560", snow = false, className, label }: { view?: string; snow?: boolean; className?: string; label?: string }) {
  const id = useId().replaceAll(":", "");
  return (
    <svg className={className} viewBox={view} preserveAspectRatio="xMidYMax slice" role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      <defs>
        <linearGradient id={`${id}s`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#0c1a2e" /><stop offset=".55" stopColor="#1b3a58" /><stop offset=".78" stopColor="#5c6274" /><stop offset="1" stopColor="#c9854f" /></linearGradient>
        <linearGradient id={`${id}w`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#2a5570" /><stop offset="1" stopColor="#0c1f33" /></linearGradient>
        <radialGradient id={`${id}m`}><stop offset="0" stopColor="#f7e6bd" stopOpacity=".5" /><stop offset="1" stopColor="#f7e6bd" stopOpacity="0" /></radialGradient>
      </defs>
      <rect width="1600" height="430" fill={`url(#${id}s)`} />
      {Array.from({ length: 90 }, (_, i) => <circle key={i} cx={num(rand(i) * 1600)} cy={num(rand(i + 200) * 230)} r={num(0.6 + rand(i + 400) * 1.1)} fill="#f4ead0" opacity={num(0.3 + rand(i + 600) * 0.6)} />)}
      <circle cx="640" cy="130" r="150" fill={`url(#${id}m)`} /><circle cx="640" cy="130" r="38" fill="#f3e3bb" /><path fill="#e0cb9c" d="M626 112a8 8 0 1 0 .1 0zM652 136a6 6 0 1 0 .1 0zM636 148a4 4 0 1 0 .1 0z" />
      <path fill="#2b4560" d="M470 412L560 346L606 366L690 282L742 322L800 262L872 330L926 296L1000 352L1080 318L1170 372L1260 340L1600 388V430H470Z" />
      {snow && <path fill="#dfe9f4" opacity=".8" d="M690 282L668 306L688 302L704 312L718 303ZM800 262L772 294L796 286L812 298L832 294ZM926 296L908 312L928 308L944 314Z" />}

      <rect y="400" width="1600" height="160" fill={`url(#${id}w)`} />
      <path fill="#f3e3bb" opacity=".35" d="M612 404h56v3h-56zM600 414h74v3h-74zM618 425h52v3h-52zM596 438h88v3h-88zM622 452h44v3h-44z" />
      <Ship x={500} y={398} s={0.28} far />
      <Ship x={60} y={396} s={0.34} far />
      <path stroke="#6fa3b8" strokeWidth="2.5" opacity=".35" fill="none" d="M20 428q20 -8 40 0t40 0M430 432q20 -8 40 0t40 0M520 470q24 -9 48 0t48 0M60 486q24 -9 48 0t48 0" />

      {/* Flagship and near water */}
      <Ship x={180} y={446} s={1.22} />
      <path fill={SEA} d="M0 478q40 -14 80 0t80 0t80 0t80 0t80 0t80 0t80 0t80 0t80 0V560H0Z" />
      <path fill="#0f2940" d="M0 506q50 -14 100 0t100 0t100 0t100 0t100 0t100 0t100 0t100 0V560H0Z" />
      <path fill="#0a1c2e" d="M0 534q60 -12 120 0t120 0t120 0t120 0t120 0t120 0t120 0H1600V560H0Z" />
      {/* The headland and its walled village */}
      <path fill="#24303a" d="M690 560Q708 470 742 446Q760 408 800 398H1190V560Z" />
      <path fill={snow ? "#dbe6f1" : "#3f5a3c"} d="M742 446Q760 404 804 392Q960 370 1190 396V420Q980 396 830 418Q772 426 742 446Z" />
      <Hut x={902} y={392} s={1} snow={snow} /><Hut x={1042} y={390} s={1.05} snow={snow} /><Hut x={972} y={382} s={1.35} snow={snow} />
      <g>
        <rect x="969" y="242" width="5" height="50" fill="#2a180e" />
        <path fill="#b3272d" d="M974 244q22 -8 40 2q10 4 18 0v26q-18 8 -32 0q-14 -5 -26 0z" /><path fill="#e9dcc0" d="M1000 250a6 6 0 0 1 6 6l-2 5v3h-8v-3l-2 -5a6 6 0 0 1 6 -6z" />
      </g>
      <path fill="#69727f" d="M826 420V378h286v42z" /><path fill="#535c69" d="M826 404h286v16H826z" />
      {Array.from({ length: 15 }, (_, i) => <g key={i}><rect x={830 + i * 19} y="369" width="11" height="11" fill="#69727f" />{snow && <rect x={829 + i * 19} y="367" width="13" height="4" rx="2" fill="#eef4fb" />}</g>)}
      <path fill="#2a180e" d="M950 420v-22a18 18 0 0 1 36 0v22z" /><path stroke="#8a5a30" strokeWidth="3" d="M959 420v-32M968 420v-39M977 420v-32M951 402h34" />
      <Tower x={828} y={422} h={86} snow={snow} /><Tower x={1112} y={422} h={98} snow={snow} />

      {/* The city, the shore road and the getaway */}
      {BUILDINGS.map(([bx, h, w], b) => (
        <g key={b}>
          <rect x={bx} y={420 - h} width={w} height={h + 10} fill={b % 2 ? "#182a42" : "#20344f"} />
          {snow && <rect x={bx - 2} y={416 - h} width={w + 4} height="6" rx="3" fill="#eef4fb" />}
          {Array.from({ length: Math.floor(h / 19) * 3 }, (_, i) => {
            const lit = rand(b * 60 + i);
            return lit > 0.42 ? <rect key={i} x={num(bx + 8 + (i % 3) * ((w - 14) / 3))} y={num(430 - h + Math.floor(i / 3) * 19)} width="8" height="10" fill={lit > 0.93 ? "#7fb4ff" : "#ffc765"} opacity={num(0.45 + lit * 0.5)} /> : null;
          })}
        </g>
      ))}
      <path stroke="#20344f" strokeWidth="4" d="M1429 144V104" /><circle cx="1429" cy="102" r="4" fill="#ff5a4d" />
      <path fill="#1b262f" d="M700 560Q712 478 742 446Q800 428 880 428Q1010 426 1140 434Q1180 420 1230 422H1600V560Z" /><path fill="#1b2636" d="M1070 486Q1110 440 1190 438H1600V486Z" />
      {snow && <path fill="#dbe6f1" d="M1168 434q20 -3 40 -3h392v8h-432z" />}
      <path stroke="#e8c15a" strokeWidth="3" strokeDasharray="26 20" d="M1130 463H1600" />
      {[1196, 1346, 1496].map((lx) => <g key={lx}><path stroke="#3a4a60" strokeWidth="4" fill="none" d={`M${lx} 440V372q0 -10 14 -10h8`} /><circle cx={lx + 24} cy="364" r="5" fill="#ffd98a" /><path fill="#ffb54a" opacity=".13" d={`M${lx + 20} 366h8l34 74h-76z`} /></g>)}
      <g transform="translate(1268 470)">
        <path fill="#ffe09a" opacity=".28" d="M-12 -12L-118 -2V20L-12 -4Z" />
        <path fill="#b3272d" d="M-14 2V-10Q-12 -17 4 -18L26 -20L44 -38Q48 -41 54 -41H92Q98 -41 102 -36L116 -19Q128 -17 128 -8V2Z" /><path fill="#7d181d" d="M-14 -3H128V4H-14Z" />
        <path fill="#15243a" d="M34 -20L48 -34Q50 -36 54 -36H68V-20ZM73 -20V-36H92L106 -20Z" />
        <circle cx="16" cy="4" r="13" fill="#0b121c" /><circle cx="16" cy="4" r="6" fill="#8c98a8" /><circle cx="98" cy="4" r="13" fill="#0b121c" /><circle cx="98" cy="4" r="6" fill="#8c98a8" />
        <rect x="-15" y="-12" width="7" height="6" rx="2" fill="#fff2c8" />
        <path fill="#c9a15a" d="M104 -38q2 -16 14 -16q13 0 15 17q1 14 -14 16q-12 0 -15 -17z" /><path fill="#8b6a32" d="M112 -54h13l-3 -8h-8z" />
      </g>
      <g transform="translate(1474 470)">
        <circle cx="48" cy="-44" r="46" fill="#3f78ff" opacity=".3" /><circle cx="72" cy="-44" r="40" fill="#ff4a4a" opacity=".25" />
        <path fill="#e8edf4" d="M-8 2V-12L24 -18L40 -36H84L102 -18L118 -14V2Z" /><path fill="#16273f" d="M-8 2V-9H118V2Z" /><path fill="#15243a" d="M32 -18L44 -32H60V-18ZM65 -18V-32H82L94 -18Z" />
        <rect x="46" y="-43" width="14" height="7" rx="2" fill="#5b90ff" /><rect x="62" y="-43" width="14" height="7" rx="2" fill="#ff5a5a" />
        <circle cx="20" cy="4" r="12" fill="#0b121c" /><circle cx="20" cy="4" r="5" fill="#8c98a8" /><circle cx="92" cy="4" r="12" fill="#0b121c" /><circle cx="92" cy="4" r="5" fill="#8c98a8" />
      </g>

      <path fill="#0a1c2e" d="M0 540q60 -10 120 0t120 0t120 0t120 0t120 0t120 0t120 0t120 0t120 0t120 0t120 0t120 0t120 0t120 0V560H0Z" />
    </svg>
  );
}
