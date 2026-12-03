import Svg, { Circle, Defs, G, LinearGradient, Path, Rect, Stop } from "react-native-svg";

export default function CollectionArtwork() {
  return (
    <Svg
      viewBox="0 0 390 430"
      preserveAspectRatio="xMidYMid slice"
      width="100%"
      height="100%"
      accessible
      accessibilityLabel="A phone showing an estate performance chart, with a basket of tea leaves and floating status cards"
    >
      <Defs>
        <LinearGradient id="sky2" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor="#F1FCF3" />
          <Stop offset="1" stopColor="#CDEED9" />
        </LinearGradient>
      </Defs>

      {/* background */}
      <Rect width="390" height="430" fill="url(#sky2)" />
      <Circle cx="195" cy="215" r="150" fill="#fff" opacity={0.55} />

      {/* phone body + screen */}
      <Rect x="105" y="70" width="180" height="300" rx="30" fill="#14532D" />
      <Rect x="113" y="78" width="164" height="284" rx="23" fill="#fff" />
      <Rect x="165" y="86" width="60" height="8" rx="4" fill="#14532D" />

      {/* trend card */}
      <Rect x="127" y="112" width="136" height="70" rx="14" fill="#E4F8EA" />
      <Path
        d="M137 165L168 140L190 152L216 128L252 124"
        fill="none"
        stroke="#1F8A4C"
        strokeWidth="4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />

      {/* progress */}
      <Rect x="127" y="194" width="80" height="9" rx="4.5" fill="#14532D" />
      <Rect x="127" y="210" width="136" height="9" rx="4.5" fill="#D3EFDD" />
      <Rect x="127" y="210" width="92" height="9" rx="4.5" fill="#2F9E5B" />

      {/* bar chart */}
      <Rect x="132" y="290" width="20" height="40" rx="6" fill="#BFE8CD" />
      <Rect x="160" y="266" width="20" height="64" rx="6" fill="#6CC48B" />
      <Rect x="188" y="246" width="20" height="84" rx="6" fill="#1F8A4C" />
      <Rect x="216" y="276" width="20" height="54" rx="6" fill="#6CC48B" />
      <Rect x="244" y="258" width="18" height="72" rx="6" fill="#14532D" />
      <Rect x="127" y="336" width="136" height="3" rx="1.5" fill="#D3EFDD" />

      {/* basket of tea leaves */}
      <G transform="translate(40 245)">
        <Path d="M0 0H80L70 85H10Z" fill="#C68A4E" />
        <Path d="M0 0H80" stroke="#8A5628" strokeWidth="5" />
        <G fill="#4FBF79">
          <Circle cx="18" cy="-8" r="16" />
          <Circle cx="42" cy="-14" r="18" />
          <Circle cx="66" cy="-6" r="15" />
        </G>
        <G fill="#2F9E5B">
          <Circle cx="30" cy="-18" r="8" />
          <Circle cx="56" cy="-22" r="8" />
        </G>
      </G>

      {/* floating card: mini trend */}
      <G transform="translate(262 56)">
        <Rect width="92" height="64" rx="18" fill="#fff" />
        <Path
          d="M14 44L32 28L46 36L62 20L78 18"
          fill="none"
          stroke="#14532D"
          strokeWidth="4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </G>

      {/* floating card: leaf badge */}
      <G transform="translate(46 126)">
        <Rect width="56" height="56" rx="18" fill="#fff" />
        <Path d="M16 38C16 22 26 16 40 16C40 30 32 38 16 38Z" fill="#2F9E5B" />
        <Path d="M16 38L30 26" stroke="#14532D" strokeWidth="2.5" strokeLinecap="round" />
      </G>

      {/* floating card: done */}
      <G transform="translate(270 290)">
        <Rect width="84" height="54" rx="16" fill="#fff" />
        <Circle cx="24" cy="27" r="11" fill="#E4F8EA" />
        <Path
          d="M19 27l4 4l8-9"
          fill="none"
          stroke="#1F8A4C"
          strokeWidth="3"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <Rect x="42" y="20" width="30" height="6" rx="3" fill="#14532D" />
        <Rect x="42" y="31" width="20" height="5" rx="2.5" fill="#BFE8CD" />
      </G>

      {/* sparkles */}
      <Circle cx="338" cy="186" r="7" fill="#F2B84B" />
      <Circle cx="58" cy="196" r="5" fill="#6CC48B" />
    </Svg>
  );
}
