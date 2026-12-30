import { Platform } from "react-native";
import Svg, { Circle, Defs, Ellipse, G, LinearGradient, Path, Rect, Stop } from "react-native-svg";
import { getOnboardingPalette } from "./onboardingTheme";

interface ArtworkProps {
  isDark?: boolean;
}

export default function EstateArtwork({ isDark = false }: ArtworkProps) {
  const { estate: c } = getOnboardingPalette(isDark);
  const skyId = isDark ? "sky-dark" : "sky";

  return (
    <Svg
      viewBox="0 0 390 430"
      preserveAspectRatio="xMidYMid slice"
      width="100%"
      height="100%"
      // Native only: on web, react-native-svg would write this onto the <svg> element.
      accessible={Platform.OS === "web" ? undefined : true}
      accessibilityLabel="A tea picker with a basket walking through tea rows on rolling green hills"
    >
      <Defs>
        <LinearGradient id={skyId} x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={c.skyTop} />
          <Stop offset="1" stopColor={c.skyBottom} />
        </LinearGradient>
      </Defs>

      {/* sky */}
      <Rect width="390" height="430" fill={`url(#${skyId})`} />

      {/* sun with soft halo */}
      <Circle cx="288" cy="140" r="82" fill={c.sunHaloOuter} opacity={c.sunHaloOuterOpacity} />
      <Circle cx="288" cy="140" r="58" fill={c.sunHaloInner} opacity={c.sunHaloInnerOpacity} />
      <Circle cx="288" cy="140" r="38" fill={c.sunCore} />

      {/* clouds */}
      <G fill={c.cloud} opacity={c.cloudOpacity}>
        <Ellipse cx="68" cy="150" rx="34" ry="11" />
        <Ellipse cx="90" cy="141" rx="22" ry="11" />
        <Ellipse cx="180" cy="96" rx="24" ry="8" />
        <Ellipse cx="194" cy="90" rx="15" ry="9" />
        <Ellipse cx="352" cy="232" rx="28" ry="8" />
      </G>

      {/* birds */}
      <G stroke={c.bird} strokeWidth="2" strokeLinecap="round" fill="none" opacity={c.birdOpacity}>
        <Path d="M118 70q6-7 12 0q6-7 12 0" />
        <Path d="M150 92q5-6 10 0q5-6 10 0" />
      </G>

      {/* hills (far to near) */}
      <Path d="M0 252Q60 190 130 232T260 218T390 238V430H0Z" fill={c.hillFar} />
      <Path d="M0 292Q110 232 220 276T390 266V430H0Z" fill={c.hillMid} />
      <Path d="M0 340Q130 286 250 326T390 316V430H0Z" fill={c.hillNear} />

      {/* tea rows – dotted strokes read as clipped bushes */}
      <G fill="none" strokeLinecap="round" strokeDasharray="0 15">
        <Path d="M-10 352Q130 302 250 340T400 330" stroke={c.bushDark} strokeWidth="10" opacity={c.bushDarkOpacity} />
        <Path d="M-10 378Q140 325 260 365T400 355" stroke={c.bushDark} strokeWidth="10" opacity={c.bushDarkOpacity} />
        <Path d="M-10 404Q150 352 270 390T400 380" stroke={c.bushDark} strokeWidth="10" opacity={c.bushDarkOpacity} />
        <Path d="M2 365Q140 314 255 352T400 342" stroke={c.bushLight} strokeWidth="7" opacity={c.bushLightOpacity} />
        <Path d="M2 391Q150 338 265 378T400 368" stroke={c.bushLight} strokeWidth="7" opacity={c.bushLightOpacity} />
      </G>

      {/* tea picker */}
      <G transform="translate(175 212)">
        {/* hat */}
        <Path d="M-36 6Q0-34 36 6Z" fill="#F2C879" />
        <Path d="M-36 6Q0 14 36 6" stroke="#D9A548" strokeWidth="3" fill="none" />
        {/* head */}
        <Circle cx="0" cy="22" r="14" fill="#C98B5E" />
        {/* tunic */}
        <Rect x="-17" y="36" width="34" height="58" rx="14" fill={c.pickerTunic} />
        {/* legs */}
        <Rect x="-11" y="90" width="9" height="46" rx="4" fill={c.pickerLegs} />
        <Rect x="3" y="90" width="9" height="46" rx="4" fill={c.pickerLegs} />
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
