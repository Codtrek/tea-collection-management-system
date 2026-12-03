import Svg, { Circle, Defs, Ellipse, G, LinearGradient, Path, Rect, Stop } from "react-native-svg";

export default function EstateArtwork() {
  return (
    <Svg
      viewBox="0 0 390 430"
      preserveAspectRatio="xMidYMid slice"
      width="100%"
      height="100%"
      accessible
      accessibilityLabel="A tea picker with a basket walking through tea rows on rolling green hills"
    >
      <Defs>
        <LinearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor="#F1FCF3" />
          <Stop offset="1" stopColor="#C4ECD2" />
        </LinearGradient>
      </Defs>

      {/* sky */}
      <Rect width="390" height="430" fill="url(#sky)" />

      {/* sun with soft halo */}
      <Circle cx="288" cy="140" r="82" fill="#FFF3C4" opacity={0.55} />
      <Circle cx="288" cy="140" r="58" fill="#FFF3C4" opacity={0.7} />
      <Circle cx="288" cy="140" r="38" fill="#FFFAF0" />

      {/* clouds */}
      <G fill="#fff" opacity={0.95}>
        <Ellipse cx="68" cy="150" rx="34" ry="11" />
        <Ellipse cx="90" cy="141" rx="22" ry="11" />
        <Ellipse cx="180" cy="96" rx="24" ry="8" />
        <Ellipse cx="194" cy="90" rx="15" ry="9" />
        <Ellipse cx="352" cy="232" rx="28" ry="8" />
      </G>

      {/* birds */}
      <G stroke="#14532D" strokeWidth="2" strokeLinecap="round" fill="none" opacity={0.5}>
        <Path d="M118 70q6-7 12 0q6-7 12 0" />
        <Path d="M150 92q5-6 10 0q5-6 10 0" />
      </G>

      {/* hills (far to near) */}
      <Path d="M0 252Q60 190 130 232T260 218T390 238V430H0Z" fill="#A8DFBC" />
      <Path d="M0 292Q110 232 220 276T390 266V430H0Z" fill="#6CC48B" />
      <Path d="M0 340Q130 286 250 326T390 316V430H0Z" fill="#2F9E5B" />

      {/* tea rows – dotted strokes read as clipped bushes */}
      <G fill="none" strokeLinecap="round" strokeDasharray="0 15">
        <Path d="M-10 352Q130 302 250 340T400 330" stroke="#14532D" strokeWidth="10" opacity={0.85} />
        <Path d="M-10 378Q140 325 260 365T400 355" stroke="#14532D" strokeWidth="10" opacity={0.85} />
        <Path d="M-10 404Q150 352 270 390T400 380" stroke="#14532D" strokeWidth="10" opacity={0.85} />
        <Path d="M2 365Q140 314 255 352T400 342" stroke="#6CC48B" strokeWidth="7" opacity={0.9} />
        <Path d="M2 391Q150 338 265 378T400 368" stroke="#6CC48B" strokeWidth="7" opacity={0.9} />
      </G>

      {/* tea picker */}
      <G transform="translate(175 212)">
        {/* hat */}
        <Path d="M-36 6Q0-34 36 6Z" fill="#F2C879" />
        <Path d="M-36 6Q0 14 36 6" stroke="#D9A548" strokeWidth="3" fill="none" />
        {/* head */}
        <Circle cx="0" cy="22" r="14" fill="#C98B5E" />
        {/* tunic */}
        <Rect x="-17" y="36" width="34" height="58" rx="14" fill="#fff" />
        {/* legs */}
        <Rect x="-11" y="90" width="9" height="46" rx="4" fill="#14532D" />
        <Rect x="3" y="90" width="9" height="46" rx="4" fill="#14532D" />
        {/* arm */}
        <Path d="M17 46L40 74" stroke="#C98B5E" strokeWidth="9" strokeLinecap="round" />
        {/* basket */}
        <G transform="translate(36 56)">
          <Path d="M0 0H34L30 36H4Z" fill="#B8793F" />
          <Path d="M0 0H34" stroke="#8A5628" strokeWidth="3" />
          <G fill="#4FBF79">
            <Circle cx="9" cy="-3" r="8" />
            <Circle cx="22" cy="-6" r="9" />
            <Circle cx="31" cy="-1" r="7" />
          </G>
        </G>
      </G>
    </Svg>
  );
}
