import Svg, { Circle, Defs, G, LinearGradient, Path, Rect, Stop } from "react-native-svg";

export default function ConnectedArtwork() {
  return (
    <Svg
      viewBox="0 0 390 430"
      preserveAspectRatio="xMidYMid slice"
      width="100%"
      height="100%"
      accessible
      accessibilityLabel="A delivery truck with fertilizer sacks, a task card, a bell alert and a map pin connected by a dotted route"
    >
      <Defs>
        <LinearGradient id="sky3" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor="#F1FCF3" />
          <Stop offset="1" stopColor="#D4F0DE" />
        </LinearGradient>
      </Defs>

      {/* background + ground */}
      <Rect width="390" height="430" fill="url(#sky3)" />
      <Path d="M0 345Q195 305 390 345V430H0Z" fill="#A8DFBC" />
      <Path d="M0 380Q195 350 390 380V430H0Z" fill="#6CC48B" />

      {/* task card (top-left) */}
      <G transform="translate(34 108)">
        <Rect width="190" height="58" rx="18" fill="#fff" />
        <Circle cx="30" cy="29" r="14" fill="#1F8A4C" />
        <Path
          d="M23 29l5 5l9-11"
          fill="none"
          stroke="#fff"
          strokeWidth="3.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <Rect x="54" y="18" width="104" height="9" rx="4.5" fill="#14532D" />
        <Rect x="54" y="35" width="70" height="7" rx="3.5" fill="#BFE8CD" />
      </G>

      {/* bell alert (top-right) */}
      <G transform="translate(272 52)">
        <Circle cx="38" cy="38" r="38" fill="#fff" />
        <Path
          d="M38 14c-12 0-16 10-16 20v10l-6 8h44l-6-8V34c0-10-4-20-16-20z"
          fill="#14532D"
        />
        <Circle cx="38" cy="62" r="5" fill="#14532D" />
        <Circle cx="58" cy="18" r="9" fill="#F2B84B" />
      </G>

      {/* dotted route from truck area to map pin */}
      <Path
        d="M120 250C150 180 230 195 270 140C290 118 300 108 306 102"
        fill="none"
        stroke="#14532D"
        strokeWidth="3.5"
        strokeLinecap="round"
        strokeDasharray="0 9"
      />

      {/* map pin */}
      <G transform="translate(294 106)">
        <Path d="M12 0C-2 0-4 16 12 30C28 16 26 0 12 0Z" fill="#1F8A4C" />
        <Circle cx="12" cy="11" r="5" fill="#fff" />
      </G>

      {/* white fertilizer sack with leaf */}
      <G transform="translate(34 232)">
        <Rect width="62" height="108" rx="8" fill="#fff" />
        <Path
          d="M18 40C18 24 30 18 44 18C44 34 34 42 18 42Z"
          fill="#2F9E5B"
          transform="translate(0 14)"
        />
      </G>

      {/* dark sack with label */}
      <G transform="translate(104 276)">
        <Rect width="66" height="64" rx="8" fill="#14532D" />
        <Rect x="14" y="26" width="38" height="9" rx="4.5" fill="#D3EFDD" />
      </G>

      {/* truck: cargo box + cab + window */}
      <G transform="translate(184 266)">
        <Rect width="104" height="74" rx="12" fill="#fff" />
        <Path d="M104 20H134L156 46V74H104Z" fill="#1F8A4C" />
        <Path d="M114 28H130L144 46H114Z" fill="#BFE8CD" />
      </G>

      {/* speed lines */}
      <G stroke="#fff" strokeWidth="3" strokeLinecap="round">
        <Path d="M170 292h-14" />
        <Path d="M170 306h-24" />
      </G>

      {/* wheels */}
      <G fill="#14532D">
        <Circle cx="212" cy="342" r="17" />
        <Circle cx="312" cy="342" r="17" />
      </G>
      <G fill="#fff">
        <Circle cx="212" cy="342" r="7" />
        <Circle cx="312" cy="342" r="7" />
      </G>
    </Svg>
  );
}
