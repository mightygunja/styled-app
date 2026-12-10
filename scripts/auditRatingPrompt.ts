/**
 * Audit: the app asks for a rating only when it has been earned, and never
 * in a way that interrupts.
 *
 *   npx tsx scripts/auditRatingPrompt.ts
 *
 * Runs the real policy (src/services/ratingPolicy.ts) and reads the service
 * and the screens that use it. No network, no storage.
 */

import fs from 'fs';
import path from 'path';
import {
  NEW_RATING_STATE,
  RATING_RULES,
  RatingState,
  dayOf,
  readRatingState,
  shouldAskForRating,
  withActiveDay,
  withAsk,
  withGoodMoment,
} from '../src/services/ratingPolicy';

let checks = 0;
let failures = 0;
function check(ok: boolean, label: string) {
  checks += 1;
  if (!ok) failures += 1;
  console.log(`${ok ? '  ok ' : 'FAIL '} ${label}`);
}
const read = (file: string) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8').replace(/\r\n/g, '\n');

const DAY = 24 * 60 * 60 * 1000;
const START = new Date(2026, 11, 1, 9, 0, 0).getTime();
/** A member who has used the app on `days` different days and had `moments` things go right. */
const member = (days: number, moments: number, asked: number[] = []): RatingState => {
  let state = NEW_RATING_STATE(START);
  for (let d = 0; d < days; d++) state = withActiveDay(state, START + d * DAY);
  for (let m = 0; m < moments; m++) state = withGoodMoment(state);
  return { ...state, askedAt: asked };
};

console.log('# When it asks');
check(!shouldAskForRating(NEW_RATING_STATE(START), START) && !shouldAskForRating(member(1, 10), START + 60 * 1000), 'never in a first session, however much goes right in it');
check(!shouldAskForRating(member(1, 10), START + 30 * DAY), 'not for someone who only ever came once');
check(!shouldAskForRating(member(RATING_RULES.minActiveDays, RATING_RULES.minGoodMoments - 1), START + 10 * DAY), 'not until several things have gone right');
check(!shouldAskForRating(member(RATING_RULES.minActiveDays - 1, 10), START + 10 * DAY), 'not until they have come back on several different days');
check(shouldAskForRating(member(RATING_RULES.minActiveDays, RATING_RULES.minGoodMoments), START + RATING_RULES.minDaysSinceFirst * DAY), `it asks once a member has had the app ${RATING_RULES.minDaysSinceFirst} days, used it on ${RATING_RULES.minActiveDays}, and had ${RATING_RULES.minGoodMoments} things go right`);
check(!shouldAskForRating(member(3, 3), START + RATING_RULES.minDaysSinceFirst * DAY - 1), 'and not a moment before those days are up');

console.log('# After it has asked');
const asked = withAsk(member(5, 5), START + 5 * DAY);
check(asked.goodMoments === 0 && asked.askedAt.length === 1, 'asking starts the count again: the next ask has to be earned afresh');
const again = { ...asked, goodMoments: 9 };
check(!shouldAskForRating(again, START + 5 * DAY + (RATING_RULES.minDaysBetweenAsks - 1) * DAY) && shouldAskForRating(again, START + 5 * DAY + RATING_RULES.minDaysBetweenAsks * DAY), `it does not ask again for ${RATING_RULES.minDaysBetweenAsks} days`);
check(!shouldAskForRating(member(9, 9, [START, START + 130 * DAY, START + 260 * DAY]), START + 600 * DAY) && RATING_RULES.maxAsks === 3, 'and never more than three times on one phone');

console.log('# Counting');
const twice = withActiveDay(withActiveDay(NEW_RATING_STATE(START), START), START + 3 * 60 * 60 * 1000);
check(twice.activeDays.length === 1 && withActiveDay(twice, START + DAY).activeDays.length === 2, 'opening the app twice in a day is one day of use');
check(dayOf(new Date(2026, 0, 5, 23, 59).getTime()) === '2026-01-05' && dayOf(new Date(2026, 0, 6, 0, 1).getTime()) === '2026-01-06', "a day is the member's own calendar day");
let many = NEW_RATING_STATE(START);
for (let d = 0; d < 40; d++) many = withActiveDay(many, START + d * DAY);
check(many.activeDays.length <= 14, 'the list of days kept on the phone stays short');
const broken = readRatingState({ firstSeenAt: 'yesterday', activeDays: 'lots', goodMoments: -4, askedAt: [1, 'two', NaN] }, START);
check(broken.firstSeenAt === START && broken.activeDays.length === 0 && broken.goodMoments === 0 && broken.askedAt.join() === '1' && readRatingState(null, START).firstSeenAt === START, 'damaged or missing stored state reads as a fresh start, not a crash and not an early ask');

console.log('# On the phone');
const service = read('src/services/ratingPrompt.ts');
check(/if \(Platform\.OS === 'web'\) return Promise\.resolve\(\);/.test(service) && (service.match(/Platform\.OS === 'web'/g) || []).length === 2, 'the web has no rating sheet: nothing is counted or asked there');
check(/StoreReview\.isAvailableAsync\(\)\.catch\(\(\) => false\)/.test(service) && /StoreReview\.hasAction\(\)\.catch\(\(\) => false\)/.test(service) && /await StoreReview\.requestReview\(\)\.catch\(\(\) => \{\}\);/.test(service), "Apple's own rating sheet is used, and only where it is available");
check(service.indexOf('await save(withAsk(state, now));') > -1 && service.indexOf('await save(withAsk(state, now));') < service.indexOf('await StoreReview.requestReview()'), 'the ask is recorded before the sheet is requested, so a crash or a closed app cannot make it ask twice');
check(/queue = queue\.then\(work, work\)\.catch\(\(\) => \{\}\);/.test(service) && !/throw /.test(service), 'counts are taken one at a time and nothing here can throw into a screen');

console.log('# Where');
const home = read('src/screens/HomeScreen.tsx');
check(/const timer = setTimeout\(\(\) => \{\s*\n\s*ratingPrompt\.onHome\(\);\s*\n\s*\}, 2500\);\s*\n\s*return \(\) => clearTimeout\(timer\);/.test(home), 'the ask waits for a quiet arrival on Home, after a pause, and is dropped if the member has already moved on');
// A look is saved from Today's look, which moved from Home to the Closet tab (2026-12-10).
const counted = ['src/components/TodaysLook.tsx', 'src/screens/AddClosetItemScreen.tsx', 'src/screens/OutfitBuilderScreen.tsx', 'src/screens/SmartOutfitBuilderScreen.tsx'];
check(counted.every(file => /ratingPrompt\.goodMoment\(\);/.test(read(file)) && /import \{ ratingPrompt \} from '\.\.\/services\/ratingPrompt';/.test(read(file))), 'a look saved, an outfit built and a piece added each count as something gone right');
const asks = ['src/screens', 'src/components', 'src/navigation'].flatMap(dir =>
  (fs.readdirSync(path.join(__dirname, '..', dir), { recursive: true }) as string[])
    .filter(f => /\.tsx?$/.test(f))
    .map(f => path.join(dir, f).replace(/\\/g, '/'))
    .filter(f => /ratingPrompt\.onHome\(|requestReview\(/.test(read(f)))
);
check(asks.join() === 'src/screens/HomeScreen.tsx', 'no other screen can raise the rating sheet - not the survey, the walkthrough, the shop or a checkout');
check(/"expo-store-review":/.test(read('package.json')), 'the rating module is a declared dependency of the app');

console.log(`\n${checks} checks.`);
if (failures) {
  console.log(`${failures} failure(s).`);
  process.exit(1);
}
console.log('OK - a rating is asked for only after days of real use and several good moments, at a quiet moment, and rarely.');
