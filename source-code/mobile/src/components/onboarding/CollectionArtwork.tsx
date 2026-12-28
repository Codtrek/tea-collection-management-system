import { Platform } from "react-native";
import Svg, { Circle, Defs, G, LinearGradient, Path, Rect, Stop } from "react-native-svg";
import { getOnboardingPalette } from "./onboardingTheme";

interface ArtworkProps {
  isDark?: boolean;
}

export default function CollectionArtwork({ isDark = false }: ArtworkProps) {
  const { collection: c } = getOnboardingPalette(isDark);
  const skyId = isDark ? "sky2-dark" : "sky2";

  return (
    <Svg
      viewBox="0 0 390 430"
      preserveAspectRatio="xMidYMid slice"
      width="100%"
      height="100%"
      // Native only: on web, react-native-svg would write this onto the <svg> element.
      accessible={Platform.OS === "web" ? undefined : true}
      accessibilityLabel="A phone showing an estate performance chart, with a basket of tea leaves and floating status cards"
    >
      <Defs>
        <LinearGradient id={skyId} x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={c.skyTop} />
          <Stop offset="1" stopColor={c.skyBottom} />
        </LinearGradient>
      </Defs>

      {/* background */}
      <Rect width="390" height="430" fill={`url(#${skyId})`} />
      <Circle cx="195" cy="215" r="150" fill={c.halo} opacity={c.haloOpacity} />

      {/* phone body + screen */}
      <Rect x="105" y="70" width="180" height="300" rx="30" fill={c.phoneBody} />
      <Rect x="113" y="78" width="164" height="284" rx="23" fill={c.phoneScreen} />
      <Rect x="165" y="86" width="60" height="8" rx="4" fill={c.phoneNotch} />

      {/* trend card */}
      <Rect x="127" y="112" width="136" height="70" rx="14" fill={c.trendCard} />
      <Path
        d="M137 165L168 140L190 152L216 128L252 124"
        fill="none"
        stroke={c.trendLine}
        strokeWidth="4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />

      {/* progress */}
      <Rect x="127" y="194" width="80" height="9" rx="4.5" fill={c.progressLabel} />
      <Rect x="127" y="210" width="136" height="9" rx="4.5" fill={c.progressTrack} />
      <Rect x="127" y="210" width="92" height="9" rx="4.5" fill={c.progressFill} />

      {/* bar chart */}
      <Rect x="132" y="290" width="20" height="40" rx="6" fill={c.bar1} />
      <Rect x="160" y="266" width="20" height="64" rx="6" fill={c.bar2} />
      <Rect x="188" y="246" width="20" height="84" rx="6" fill={c.bar3} />
      <Rect x="216" y="276" width="20" height="54" rx="6" fill={c.bar4} />
      <Rect x="244" y="258" width="18" height="72" rx="6" fill={c.bar5} />
      <Rect x="127" y="336" width="136" height="3" rx="1.5" fill={c.barBaseline} />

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
        <Rect width="92" height="64" rx="18" fill={c.floatingCard} />
        <Path
          d="M14 44L32 28L46 36L62 20L78 18"
          fill="none"
          stroke={c.miniTrendLine}
          strokeWidth="4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </G>

      {/* floating card: leaf badge */}
      <G transform="translate(46 126)">
        <Rect width="56" height="56" rx="18" fill={c.floatingCard} />
        <Path d="M16 38C16 22 26 16 40 16C40 30 32 38 16 38Z" fill={c.leafFill} />
        <Path d="M16 38L30 26" stroke={c.leafStem} strokeWidth="2.5" strokeLinecap="round" />
      </G>

      {/* floating card: done */}
      <G transform="translate(270 290)">
        <Rect width="84" height="54" rx="16" fill={c.floatingCard} />
        <Circle cx="24" cy="27" r="11" fill={c.doneCircle} />
        <Path
          d="M19 27l4 4l8-9"
          fill="none"
          stroke={c.doneCheck}
          strokeWidth="3"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <Rect x="42" y="20" width="30" height="6" rx="3" fill={c.doneLinePrimary} />
        <Rect x="42" y="31" width="20" height="5" rx="2.5" fill={c.doneLineSecondary} />
      </G>

      {/* sparkles */}
      <Circle cx="338" cy="186" r="7" fill="#F2B84B" />
      <Circle cx="58" cy="196" r="5" fill="#6CC48B" />
    </Svg>
  );
}
