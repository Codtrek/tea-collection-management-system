import { Platform } from "react-native";
import Svg, { Circle, Defs, Ellipse, G, LinearGradient, Path, Rect, Stop } from "react-native-svg";
import { getOnboardingPalette } from "./onboardingTheme";

interface ArtworkProps {
  isDark?: boolean;
}

export default function ConnectedArtwork({ isDark = false }: ArtworkProps) {
  const { connected: c } = getOnboardingPalette(isDark);
  const skyId = isDark ? "sky3-dark" : "sky3";

  return (
    <Svg
      viewBox="0 0 390 430"
      preserveAspectRatio="xMidYMid slice"
      width="100%"
      height="100%"
      // Native only: on web, react-native-svg would write this onto the <svg> element.
      accessible={Platform.OS === "web" ? undefined : true}
      accessibilityLabel="A smartphone showing tea collection status, a ringing notification bell, a map pin and a green truck loaded with tea sacks, linked by a dotted route"
    >
      <Defs>
        <LinearGradient id={skyId} x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={c.skyTop} />
          <Stop offset="1" stopColor={c.skyBottom} />
        </LinearGradient>
      </Defs>

      {/* background + ground */}
      <Rect width="390" height="430" fill={`url(#${skyId})`} />
      <Circle cx="112" cy="215" r="125" fill={c.halo} opacity={c.haloOpacity} />
      <Path d="M0 352Q195 312 390 352V430H0Z" fill={c.hillBack} />
      <Path d="M0 386Q195 356 390 386V430H0Z" fill={c.hillFront} />

      {/* dotted route: phone -> bell -> pin -> truck */}
      <G
        fill="none"
        stroke={c.routeStroke}
        strokeWidth="3.5"
        strokeLinecap="round"
        strokeDasharray="0 9"
      >
        <Path d="M184 150C214 150 224 94 242 88" />
        <Path d="M300 130C298 150 304 160 312 176" />
        <Path d="M320 246C322 260 318 272 316 286" />
      </G>

      {/* smartphone */}
      <Ellipse cx="112" cy="340" rx="62" ry="8" fill={c.phoneShadow} opacity={c.phoneShadowOpacity} />
      <G transform="translate(48 96)">
        <Rect width="128" height="240" rx="26" fill={c.phoneBody} />
        <Rect x="6" y="6" width="116" height="228" rx="21" fill={c.phoneScreen} />
        <Rect x="44" y="13" width="40" height="6" rx="3" fill={c.phoneNotch} />

        {/* collection card */}
        <Rect x="14" y="34" width="100" height="78" rx="14" fill={c.collectionCard} />
        <Circle cx="38" cy="60" r="14" fill={c.collectionLeafCircle} />
        <Path d="M30 68C30 54 38 50 48 50C48 62 42 68 30 68Z" fill={c.collectionLeaf} />
        <Path d="M30 68L40 58" stroke={c.collectionLeafStem} strokeWidth="2" strokeLinecap="round" />
        <Rect x="60" y="52" width="44" height="8" rx="4" fill={c.collectionTitleBar} />
        <Rect x="60" y="66" width="30" height="6" rx="3" fill={c.collectionSubBar} />
        <Rect x="24" y="90" width="80" height="8" rx="4" fill={c.collectionProgressTrack} />
        <Rect x="24" y="90" width="56" height="8" rx="4" fill={c.collectionProgressFill} />

        {/* status rows */}
        <G transform="translate(14 124)">
          <Rect width="100" height="34" rx="12" fill={c.statusRow} />
          <Circle cx="18" cy="17" r="9" fill={c.statusDoneCircle} />
          <Path d="M14 17l3 3l6-7" fill="none" stroke={c.statusDoneCheck} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
          <Rect x="34" y="11" width="46" height="6" rx="3" fill={c.statusTitleBar} />
          <Rect x="34" y="21" width="30" height="5" rx="2.5" fill={c.statusSubBar} />
        </G>
        <G transform="translate(14 166)">
          <Rect width="100" height="34" rx="12" fill={c.statusRow} />
          <Circle cx="18" cy="17" r="9" fill="#F2B84B" />
          <Rect x="34" y="11" width="40" height="6" rx="3" fill={c.statusTitleBar} />
          <Rect x="34" y="21" width="26" height="5" rx="2.5" fill={c.statusSubBar} />
        </G>
      </G>

      {/* notification bell with ringing lines */}
      <G transform="translate(260 44)">
        <Circle cx="40" cy="40" r="40" fill={c.bellCard} />
        <Path d="M40 16c-12 0-16 10-16 20v10l-6 8h44l-6-8V36c0-10-4-20-16-20z" fill={c.bellBody} />
        <Circle cx="40" cy="64" r="5" fill={c.bellBody} />
        <Circle cx="60" cy="20" r="9" fill="#F2B84B" />
        <G fill="none" stroke={c.bellWaves} strokeWidth="3" strokeLinecap="round">
          <Path d="M-8 34Q-14 44 -8 54" />
          <Path d="M-18 28Q-28 44 -18 60" opacity={0.6} />
          <Path d="M88 40Q94 50 88 60" />
        </G>
      </G>

      {/* map pin above the truck */}
      <Ellipse cx="320" cy="238" rx="24" ry="6" fill={c.pinFill} opacity={c.pinShadowOpacity} />
      <G transform="translate(300 178)">
        <Path d="M20 0C-4 0-8 28 20 58C48 28 44 0 20 0Z" fill={c.pinFill} />
        <Circle cx="20" cy="20" r="8" fill={c.pinInner} />
      </G>

      {/* delivery truck loaded with tea sacks */}
      <G transform="translate(190 268)">
        {/* back row of sacks */}
        <G fill="#C68A4E">
          <Rect x="22" y="-4" width="28" height="30" rx="9" />
          <Rect x="54" y="-4" width="28" height="30" rx="9" />
        </G>
        <G fill="#8A5628">
          <Rect x="31" y="-8" width="10" height="6" rx="3" />
          <Rect x="63" y="-8" width="10" height="6" rx="3" />
        </G>
        {/* front row of sacks */}
        <G fill="#B8793F">
          <Rect x="6" y="14" width="28" height="32" rx="9" />
          <Rect x="38" y="14" width="28" height="32" rx="9" />
          <Rect x="70" y="14" width="28" height="32" rx="9" />
        </G>
        <G fill="#8A5628">
          <Rect x="15" y="10" width="10" height="6" rx="3" />
          <Rect x="47" y="10" width="10" height="6" rx="3" />
          <Rect x="79" y="10" width="10" height="6" rx="3" />
        </G>
        {/* cargo bed front panel */}
        <Rect x="0" y="34" width="102" height="40" rx="8" fill={c.truckCargo} />
        <Rect x="14" y="48" width="40" height="8" rx="4" fill={c.truckCargoStripe} />
        {/* cab + window */}
        <Path d="M102 22H130L152 46V74H102Z" fill={c.truckCab} />
        <Path d="M111 30H126L141 46H111Z" fill={c.truckWindow} />
        {/* wheels */}
        <G fill={c.truckWheel}>
          <Circle cx="26" cy="76" r="16" />
          <Circle cx="124" cy="76" r="16" />
        </G>
        <G fill={c.truckHubcap}>
          <Circle cx="26" cy="76" r="6" />
          <Circle cx="124" cy="76" r="6" />
        </G>
      </G>

      {/* speed lines */}
      <G stroke={c.speedLines} strokeWidth="3" strokeLinecap="round">
        <Path d="M178 316h-14" />
        <Path d="M178 330h-24" />
      </G>

      {/* small leaf accents */}
      <G fill={c.leafAccents} opacity={0.8}>
        <Path d="M24 72C24 58 32 54 42 54C42 66 36 72 24 72Z" />
        <Path d="M340 300C340 290 346 287 354 287C354 296 349 300 340 300Z" />
      </G>
    </Svg>
  );
}
