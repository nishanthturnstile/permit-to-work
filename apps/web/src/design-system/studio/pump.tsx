import { useId } from "react";

type PumpProps = { className?: string };

// Keep the shaft horizontal in drawing coordinates, then project the whole assembly.
// These ellipses are the sections of cylinders normal to that shaft.
function casing(x: number, length: number, r: number, shell: string, face: string, rear = r) {
  const h = 1.114 * rear;
  const front = 1.114 * r;
  return (
    <g transform={`translate(${x} 0)`}>
      <path
        fill={shell}
        d={`M0 ${-front} L${length} ${-h} a${0.503 * rear} ${h} 0 0 1 0 ${2 * h} L0 ${front} Z`}
      />
      <ellipse fill={face} rx={0.503 * r} ry={front} />
    </g>
  );
}

function fasteners(x: number, r: number, count: number, paint: string) {
  return Array.from({ length: count }, (_, i) => {
    const angle = ((i + 0.5) * 2 * Math.PI) / count;
    return (
      <g
        key={angle}
        transform={`translate(${x + 0.503 * r * Math.cos(angle)} ${1.114 * r * Math.sin(angle)})`}
        strokeWidth=".85"
      >
        <path d="M-1.6 -2.3 L0 -3 H1.6 L2.6 -1 V1 L1.6 3 H0 L-1.6 2.3Z" fill={paint} />
        <path d="M-2 -1.5 L0 -3 L1.55 -1.6 V1.6 L0 3 L-2 1.5Z" />
      </g>
    );
  });
}

export function Pump({ className }: PumpProps) {
  const id = useId();
  const ink = "var(--foreground)";
  const white = "var(--card)";
  const steel = "#e4e4dc";
  const shade = "#bfc3bd";
  const hot = "#ff7127";
  const deep = "#d94b0a";
  const shine = "#ffab63";
  const hatch = `url(#${id})`;
  return (
    <svg
      aria-hidden="true"
      className={className}
      viewBox="-42 -136 446 248"
      fill={white}
      stroke={ink}
      strokeWidth="1.45"
      strokeLinejoin="round"
      strokeLinecap="round"
    >
      <defs>
        <pattern id={id} width="3.5" height="3.5" patternUnits="userSpaceOnUse">
          <path d="M-1 1L1 -1M0 3.5L3.5 0M2.5 4.5L4.5 2.5" strokeWidth=".65" fill="none" />
        </pattern>
      </defs>
      <g transform="matrix(1 -.19 0 1 0 0)">
        {/* Welded skid and anchor bolts */}
        <path d="M-9 40H309L369 94H51Z" fill={steel} />
        <path d="M-9 40L51 94V107L-9 53Z" fill={white} />
        <path d="M51 94H369V107H51Z" fill={shade} />
        <path d="M51 94H369V107H51Z" fill={hatch} strokeWidth=".8" />
        <path d="M51 97H369M51 104H369M-9 43L51 97M-9 50L51 104" fill="none" strokeWidth=".8" />
        <path d="M1 44H303L354 90H52Z" fill={white} strokeWidth=".75" />
        <path d="M31 48H292L336 85H76Z" fill={hatch} strokeWidth=".8" />
        {[10, 70, 175, 351].map((x, i) => (
          <g key={x} transform={`translate(${x} ${i ? 87 : 50})`} strokeWidth="1">
            <ellipse rx="6" ry="2.8" fill={shade} />
            <path d="M-4 -4H4V0L1 1.5H-2L-4 0Z" fill={steel} />
            <path d="M-4 -4L-1 -6H2L4 -4L1 -2H-2Z" />
          </g>
        ))}
        {[44, 109, 214, 282].map((x, i) => (
          <g key={x} transform={`translate(${x} 0)`}>
            <path d="M-11 48H20L58 82V88H26L-11 54Z" fill={steel} />
            <path d="M26 82H58V88H26Z" fill={shade} />
            <path d="M-11 48L26 82H58" fill="none" strokeWidth=".85" />
            <path d="M-6 26L16 12L49 61L48 80H29L-5 49Z" fill={i > 1 ? deep : shade} />
            <path d="M-6 26L28 50L29 80L-5 49Z" fill={i > 1 ? hot : white} />
            <path d="M1 45L20 57V66L1 49Z" fill={hatch} strokeWidth=".8" />
            <ellipse cx="53" cy="79" rx="3.5" ry="2" fill={ink} strokeWidth=".7" />
          </g>
        ))}

        {/* Fan shroud, finned motor and bearing cover */}
        <g transform="matrix(1 0 .221 1 0 0)">
          {casing(314, 24, 45, hot, shade, 40)}
          {casing(310, 10, 46, deep, steel)}
          {casing(224, 90, 42, deep, steel)}
          {Array.from({ length: 15 }, (_, i) => {
            const a = ((i - 7) * Math.PI) / 16;
            const x = 21 * Math.cos(a);
            const y = 47 * Math.sin(a);
            return (
              <path
                key={y}
                transform={`translate(${223 + x} ${y})`}
                d="M0 1.7H89L92 -1.4H3Z"
                strokeWidth=".95"
                fill={i < 6 ? shine : hot}
              />
            );
          })}
          {casing(214, 11, 46, hot, shine)}
          {casing(199, 16, 36, hot, steel, 44)}
          <ellipse cx="199" rx="15" ry="33" fill={shade} strokeWidth=".9" />
          <ellipse cx="199" rx="13" ry="29" fill={hatch} strokeWidth=".9" />
          {fasteners(199, 32, 6, shine)}
          {casing(190, 9, 17, shade, white, 21)}
          {casing(179, 12, 9, steel, shade)}
        </g>
        {/* Junction box */}
        <g transform="translate(245 -60)">
          <path d="M-17 -6H28L50 14V35H5L-17 15Z" fill={hot} />
          <path d="M5 14H50V35H5Z" fill={deep} />
          <path d="M-19 -9H29L52 12V17H4L-19 -4Z" fill={hot} />
          <path d="M-19 -9H29L52 12H4Z" fill={shine} />
          <path d="M-9 -6H26L42 9H8Z" fill={hot} strokeWidth=".9" />
          <path d="M4 12V17M-9 3L-2 9V18L-9 12Z" fill={steel} strokeWidth="1" />
          {[15, 35].map((x) => (
            <g key={x} transform={`translate(${x} 25)`}>
              <path d="M-6 -2L-2 -6L4 -5L7 1L3 6L-4 5Z" fill={steel} />
              <ellipse rx="3.5" ry="4" fill={ink} />
            </g>
          ))}
        </g>

        {/* Coupling safety guard */}
        <g transform="matrix(1 0 .221 1 0 0)">
          {casing(112, 32, 10, shade, steel)}
          {casing(137, 45, 21, hot, steel)}
          <path d="M137 23.4H182Q191 22 192 8H148Z" fill={deep} strokeWidth=".8" />
          <path d="M154 -18H186M155 -15H187" stroke={shine} strokeWidth="2" />
          {[153, 158, 163, 168, 173, 178, 183].map((x) => (
            <path key={x} transform={`translate(${x} 0)`} d="M0 -6V5" strokeWidth="2" />
          ))}
          {casing(130, 8, 16, shade, steel)}
          {casing(100, 31, 18, steel, white)}
          {casing(117, 5, 19, shade, white)}
          {casing(78, 27, 37, shade, steel, 20)}
          <path d="M90 22L115 16M93 8L114 5M91 -19L112 -13" fill="none" strokeWidth="1" />
          {casing(66, 18, 48, steel, shade, 43)}
          {casing(54, 16, 51, shade, white)}
          {casing(48, 7, 51, steel, white)}
          <ellipse cx="48" rx="22.4" ry="49" fill={steel} />
          <ellipse cx="48" rx="19.5" ry="43" fill={hatch} strokeWidth=".85" />
          {fasteners(48, 47, 10, shade)}
          {casing(32, 16, 25, steel, white, 37)}
          {casing(8, 26, 17, white, steel, 22)}
          <path d="M8 10L39 14L34 24L8 19Z" fill={hatch} strokeWidth=".75" />
          {casing(0, 9, 29, shade, white)}
          <ellipse rx="10" ry="22" fill={steel} />
          <ellipse rx="8" ry="18" fill={ink} />
          {fasteners(0, 24, 8, steel)}
        </g>

        {/* Tangential outlet and bolted upper flange */}
        <g transform="translate(55 -76)">
          <path d="M-12 1V20Q-12 29 -18 31Q0 45 19 31Q12 25 12 17V1Z" fill={steel} />
          <path d="M5 2V19Q5 29 12 35L19 31Q12 25 12 17V1Z" fill={hatch} strokeWidth=".85" />
          <path d="M-6 4V23" stroke={white} strokeWidth="4" />
          <path d="M-22 -7V0A22 10 0 0 0 22 0V-7Z" fill={shade} />
          <ellipse cy="-7" rx="22" ry="10" />
          <ellipse cy="-7" rx="12" ry="5.4" fill={steel} />
          <ellipse cy="-7" rx="9" ry="4" fill={ink} />
          {Array.from({ length: 8 }, (_, i) => (i * Math.PI) / 4).map((angle) => (
            <ellipse
              key={angle}
              transform={`translate(${17 * Math.cos(angle)} ${-7 + 7.6 * Math.sin(angle)})`}
              rx="1.65"
              ry=".85"
              fill={ink}
              strokeWidth=".7"
            />
          ))}
        </g>
      </g>
    </svg>
  );
}
