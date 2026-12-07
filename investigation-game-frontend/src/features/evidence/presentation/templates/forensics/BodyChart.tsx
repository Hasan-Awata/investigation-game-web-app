import type { Locale } from '../../../model';
import styles from './ForensicReport.module.css';
import type { MarkerPoint } from './bodyMarkers';

const outline = 'M47 24 C47 13 54 7 63 7 C73 7 79 15 79 25 L77 39 C75 44 72 47 70 48 L70 58 C77 61 85 61 91 67 C97 77 97 91 100 105 L105 131 L112 151 L114 165 L110 171 L105 159 L106 171 L102 174 L97 160 L96 147 L87 125 L82 101 L81 122 L86 145 C88 162 87 174 84 190 L78 220 L77 247 L80 256 L80 260 L64 260 L63 254 L64 240 L62 212 L62 183 L60 164 L58 183 L57 212 L55 241 L57 254 L56 260 L42 260 L42 255 L46 247 L45 221 L40 190 C37 174 36 162 40 145 L44 122 L43 101 L38 125 L29 147 L28 160 L23 174 L19 171 L21 159 L15 171 L11 165 L13 151 L20 131 L25 105 C28 91 28 77 34 67 C39 61 49 61 55 58 L55 48 C50 42 48 34 47 24 Z';
const guides = {
  front: 'M51 64 Q63 72 75 64 M43 91 Q52 99 60 94 M64 94 Q72 99 82 91 M62 100 L62 119 M60 128 h3 M45 141 Q53 143 60 157 M79 141 Q70 143 61 157 M44 204 l6 3 M73 207 l7 -3',
  back: 'M62 65 L62 142 M43 84 Q54 86 55 103 M78 84 Q69 86 67 103 M43 145 Q52 139 59 147 M81 145 Q71 139 64 147 M60 149 L60 165 M45 204 l5 2 M74 206 l5 -2',
};
export default function BodyChart({ locale, markers }: { locale: Locale; markers: MarkerPoint[] }) {
  const labels = locale === 'ar' ? ['أمامي', 'خلفي', 'مخطط الجسم'] : ['Front', 'Rear', 'Body chart'];
  const numbers = new Intl.NumberFormat(locale);
  return <figure className={styles.chart}>
    <figcaption>{labels[2]}</figcaption>
    <svg viewBox="0 0 276 298" aria-hidden="true">
      <g className={styles.outlines}>
        <path d={outline} />
        <path d={outline} transform="translate(152)" />
      </g>
      <g className={styles.guides}>
        <path d={guides.front} />
        <path d={guides.back} transform="translate(152)" />
      </g>
      <g className={styles.chartLabels}>
        <text x="62" y="288">{labels[0]}</text>
        <text x="214" y="288">{labels[1]}</text>
      </g>
      {markers.map(([x, y], index) => <g key={`${x},${y}`} className={styles.pin}>
        <circle cx={x} cy={y} r="10" />
        <text x={x} y={y}>{numbers.format(index + 1)}</text>
      </g>)}
    </svg>
  </figure>;
}
