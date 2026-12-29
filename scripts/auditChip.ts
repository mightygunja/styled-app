/**
 * Audit: the pill ("chip") is built from plain parts, and today's look
 * follows the pill that is lit.
 *
 * Reported from the iPhone app, 2026-12-29: in the row of occasions above
 * today's look (Work, Date, Weekend, Travel, Event), tapping one pill lit a
 * different one. The pill was a gesture-handler touchable wrapped in a
 * Reanimated component, with the chosen/not-chosen colours on that same
 * animated element - on iPhone two animation systems and React were all
 * writing to it at the moment of the tap. It could not be reproduced on the
 * web, where the pill is a different touchable.
 *
 * What must stay true:
 *   - the pill's colours live on a plain View that only React writes to;
 *   - the touchable is React Native's own Pressable, on every platform;
 *   - a caller's style is split: placement on the touchable, look on the pill;
 *   - looks that finish building later are painted for the occasion lit NOW.
 *
 * Run: npx tsx scripts/auditChip.ts
 */

import * as fs from 'fs';
import * as path from 'path';

let checks = 0;
let failures = 0;
const check = (ok: boolean, what: string) => {
  checks += 1;
  if (!ok) {
    failures += 1;
    console.error(`  FAIL - ${what}`);
  }
};
const read = (file: string) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8').replace(/\r\n/g, '\n');

const chip = read('src/components/Chip.tsx');
const code = chip.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

console.log('# The pill');
check(/import \{ Pressable, StyleProp, StyleSheet, Text, View, ViewStyle \} from 'react-native';/.test(code), "the touchable is React Native's own Pressable");
check(!/reanimated|gesture-handler|PressableScale|Animated/.test(code), 'no animation library and no gesture-handler touchable is involved');
check(/<View style=\{\[styles\.chip, active && styles\.chipActive, inner\]\}>/.test(code), 'chosen / not chosen is painted on a plain View');
check(/style=\{\(\{ pressed \}\) => \[styles\.touch, outer, pressed && styles\.pressed\]\}/.test(code) && !/styles\.touch[^\n]*chipActive/.test(code), 'the touchable carries placement and the pressed dimming only');
check(/accessibilityState=\{\{ selected: active, disabled: !onPress \}\}/.test(code) && /accessibilityRole="button"/.test(code), 'a screen reader is told which pill is chosen');
check(/hitSlop=\{CHIP_HIT_SLOP\}/.test(code) && /CHIP_HIT_SLOP = \{ top: 6, bottom: 6, left: 3, right: 3 \}/.test(code), 'the target is finger-sized without reaching into the next pill (8 apart)');
check(/haptics\.select\(\);\s*\n\s*onPress\?\.\(\);/.test(code) && /disabled=\{!onPress\}/.test(code), 'a tap still ticks, and a pill with nothing to do is not tappable');

console.log('# A caller\'s style is split');
// The same rule the component uses, exercised directly.
const isPlacementStyle = (key: string) => /^(margin|flex|alignSelf$|position$|top$|bottom$|left$|right$|zIndex$)/.test(key);
check(code.includes("/^(margin|flex|alignSelf$|position$|top$|bottom$|left$|right$|zIndex$)/"), 'the rule under test is the one in the component');
['marginRight', 'marginBottom', 'margin', 'flexShrink', 'flex', 'alignSelf'].forEach(key => check(isPlacementStyle(key), `${key} places the pill`));
['backgroundColor', 'borderColor', 'paddingHorizontal', 'borderRadius', 'opacity'].forEach(key => check(!isPlacementStyle(key), `${key} is part of its look`));
const home = read('src/screens/HomeScreen.tsx');
check(/style=\{filter === option\.key \? styles\.chipActive : styles\.chipIdle\}/.test(home) && /chipIdle: \{\s*\n\s*marginRight: 8,\s*\n\s*backgroundColor: colors\.sand,\s*\n\s*borderColor: colors\.sand,/.test(home), "Home's idle filter pills (sand) rely on that split");

console.log("# Today's look follows the pill that is lit");
const look = read('src/components/TodaysLook.tsx');
check(/const occasionRef = useRef<OccasionType>\('work'\);/.test(look) && /occasionRef\.current = value;\s*\n\s*setOccasion\(value\);/.test(look), 'the occasion chosen now is kept where late work can read it');
check(/poolsRef\.current = loaded;\s*\n\s*showOccasion\(occasionRef\.current, wearable\);/.test(look) && /showOccasion\(occasionRef\.current, \[\]\);/.test(look), 'looks that finish building are painted for the occasion lit now');
check(!/showOccasion\(occasionValue/.test(look), 'never for the occasion that was lit when the build began');
check(/if \(occasionRef\.current === \(key as OccasionType\)\) showOccasion\(occasionRef\.current, items\);/.test(look) && !/setOccasion\(current =>/.test(look), 'late wording repaints only the tab in view, without touching which pill is lit');
check(/active=\{occasion === opt\.value\}/.test(look) && /onPress=\{\(\) => handleOccasionPress\(opt\.value\)\}/.test(look), 'each pill is lit by, and sets, its own occasion');

console.log(`\n${checks} checks.`);
if (failures > 0) {
  console.error(`${failures} FAILED.`);
  process.exit(1);
}
console.log('OK - the pill is a plain View inside a Pressable, and what is lit is what was chosen.');
