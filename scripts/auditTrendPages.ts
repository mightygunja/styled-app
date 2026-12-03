/**
 * Audit: every trend on the list has its own page on the open web, the pages
 * follow the list by themselves, and nothing on them is made up.
 *
 *   npx tsx scripts/auditTrendPages.ts
 *
 * Runs the real address-and-wording code (src/services/trendPage.ts) over the
 * trends that ship with the app, and reads the screen, the routes, the
 * capture step, the build step, the access rules and the snapshots.
 * No network.
 */

import fs from 'fs';
import path from 'path';
import { SEED_TRENDS } from '../src/data/seedTrends';
import { FashionTrend } from '../src/models/fashionTrend';
import {
  DESCRIPTION_MAX,
  lookForLines,
  stageLine,
  trendAddresses,
  trendAtSlug,
  trendPageDescription,
  trendPageTitle,
  trendSlug,
  whereLine,
  wordList,
} from '../src/services/trendPage';
import { trendsForPublic } from '../src/services/trendLooks';

let checks = 0;
let failures = 0;
function check(ok: boolean, label: string) {
  checks += 1;
  if (!ok) failures += 1;
  console.log(`${ok ? '  ok ' : 'FAIL '} ${label}`);
}
const root = path.join(__dirname, '..');
const read = (file: string) => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n');

const trend = (over: Partial<FashionTrend>): FashionTrend => ({ ...SEED_TRENDS[0], ...over });

console.log('# Addresses');
check(trendSlug({ id: 'x', name: 'Wide-leg tailoring' }) === 'wide-leg-tailoring', 'a name becomes a plain, readable address');
check(trendSlug({ id: 'x', name: 'Crème & café, sharpened!' }) === 'creme-cafe-sharpened', 'accents and punctuation are dropped, not turned into noise');
check(trendSlug({ id: 'x', name: 'The girl’s blazer' }) === 'the-girls-blazer', 'an apostrophe does not split a word');
check(trendSlug({ id: 'seed-99', name: '———' }) === 'seed-99', 'a name with no letters still has an address');
const longSlug = trendSlug({ id: 'x', name: 'a very long trend name '.repeat(8) });
check(longSlug.length <= 60 && !longSlug.endsWith('-'), 'a long name is cut cleanly');
const addresses = trendAddresses(SEED_TRENDS);
check(new Set(addresses.map(a => a.slug)).size === SEED_TRENDS.length && addresses.every(a => /^[a-z0-9][a-z0-9-]*$/.test(a.slug)), `all ${SEED_TRENDS.length} built-in trends have their own, different, URL-safe address`);
const twins = trendAddresses([trend({ id: 'a1', name: 'New prep' }), trend({ id: 'b2', name: 'New Prep!' })]);
check(twins[0].slug === 'new-prep' && twins[1].slug === 'new-prep-b2', 'two trends that would share an address each keep one: the fresher keeps the plain one');
check(SEED_TRENDS.every(t => trendAtSlug(SEED_TRENDS, trendSlug(t))?.id === t.id), 'every address leads back to its own trend');
check(trendAtSlug(SEED_TRENDS, 'no-such-trend') === null && trendAtSlug(SEED_TRENDS, undefined) === null && trendAtSlug(SEED_TRENDS, 'WIDE-LEG-TAILORING')?.name === 'Wide-leg tailoring', 'an unknown address finds nothing; capitals in one do not matter');

console.log('# Words');
check(trendPageTitle({ name: 'The suede moment' }) === 'The suede moment: How to Wear It', 'the title is the trend and what the page is for');
const descriptions = SEED_TRENDS.map(t => trendPageDescription(t));
check(descriptions.every(d => d.length <= DESCRIPTION_MAX + 1 && d.length >= 60), 'every description fits a search result');
check(descriptions.every((d, i) => d.startsWith(`${SEED_TRENDS[i].name}. `) && SEED_TRENDS[i].summary.startsWith(d.slice(SEED_TRENDS[i].name.length + 2).replace(/…$/, '').slice(0, 40))), "and is the trend's own summary, not new copy");
check(descriptions.every(d => /[.!?…]$/.test(d) && !/\s…$/.test(d)), 'a cut description ends at a sentence or a whole word');
check(new Set(descriptions).size === descriptions.length, 'no two trend pages share a description');
check((['emerging', 'rising', 'peak', 'fading'] as const).every(s => stageLine(s).length > 20) && new Set((['emerging', 'rising', 'peak', 'fading'] as const).map(stageLine)).size === 4, 'each stage has its own plain sentence');
check(whereLine({ region: 'Copenhagen', regions: ['Paris', 'copenhagen', 'Seoul'], reach: 'global' }) === 'Strongest in Copenhagen. Also worn in Paris and Seoul. It reads everywhere.', 'where it is worn is put together only from the places the trend names');
check(whereLine({ region: 'Global' }) === 'It reads everywhere.' && whereLine({ region: 'Lagos' }) === 'Strongest in Lagos.' && whereLine({ region: 'London', regions: ['Tokyo'], reach: 'regional' }) === 'Strongest in London. Also worn in Tokyo.', 'a trend that names no other place or reach says nothing about them');
check(wordList(['Suede Jacket', 'suede jacket', ' ', 'fringe bag', 'suede']) === 'suede jacket, fringe bag', 'word lists are tidied, never repeat, and drop a bare word a longer entry covers');
check(lookForLines(trend({ keyGarments: ['barn jacket'], keyAccessories: [], silhouettes: [], keyColors: ['olive'] })).map(l => l.label).join('|') === 'The pieces|The colours', 'a "what to look for" line appears only when the trend names something for it');
check(SEED_TRENDS.every(t => lookForLines(t).length >= 2), 'every built-in trend page has something to look for');

console.log('# The page');
const screen = read('src/screens/TrendPublicPageScreen.tsx');
check(/getPublishedTrends\(\)/.test(screen) && /trendAtSlug\(trends, slug\)/.test(screen), 'the page shows the trend at its address from the same list members see');
check(/setTrends\(trendsForPublic\(list\)\)/.test(screen) && /setTrends\(trendsForPublic\(list\)\)/.test(read('src/screens/TrendsPublicScreen.tsx')), 'a trend the app has no pieces to show gets no page and no place on the public report - the rule members\' lists follow');
check(trendsForPublic(SEED_TRENDS).length === SEED_TRENDS.length && trendsForPublic([{ ...SEED_TRENDS[0], id: 'bare', name: 'Bare', keyGarments: ['zzqx'], keyAccessories: [], silhouettes: [], keyColors: [], pieces: [], seedPieces: [] }]).length === 0, 'every built-in trend has pieces to show; one with none is held back');
check(/trendForFocus\(found, focus\)/.test(screen) && /piecesForTrend\(found, 'womens'/.test(screen) && /piecesForTrend\(found, 'mens'/.test(screen), "it is worded and illustrated per department, by the app's own rules");
check(/This trend has moved on/.test(screen) && /robots\?\.setAttribute\('content', 'noindex, follow'\)/.test(screen) && /robots\?\.setAttribute\('content', before\)/.test(screen), 'a trend that has left the list says so and asks search engines not to keep the page - and only that page');
check(/navigation\.setOptions\(\{ title \}\)/.test(screen) && /usePageMeta\(found \? trendPageDescription\(found\) : null/.test(screen), "the title and description a search result shows are the trend's own");
check((screen.match(/<Heading level=\{1\}/g) || []).length === 2 && /role: 'heading', 'aria-level': level/.test(screen), 'the page has one real main heading and real section headings');
check(/screen="TrendPage" params=\{\{ slug: entry\.slug \}\}/.test(screen) && /screen="Trending"/.test(screen) && /<PublicFooter \/>/.test(screen), 'every trend page links to every other and back to the report');
check(/curatedCatalogNotice\(\)/.test(screen), 'the shopping disclosure is on the page');

console.log('# Reaching it');
const nav = read('src/navigation/AppNavigator.tsx');
check(/TrendPage: 'trending\/:slug'/.test(nav) && /\{ name: 'TrendPage', component: TrendPublicPageScreen/.test(nav) && /TrendInsights: 'trends'/.test(nav), "trend pages live under /trending/ and are open without an account; /trends is still the member's own report");
check(/routeName === 'TrendPage'/.test(nav) && /\/trending\/\$\{encodeURIComponent\(trendSlug\)\}/.test(nav) && /ownPath \?\? seo\?\.path \?\? '\/'/.test(nav), "each trend page names itself as the one true address for its content");
const report = read('src/screens/TrendsPublicScreen.tsx');
check((report.match(/screen="TrendPage" params=\{\{ slug: slugByTrend\.get\(trend\.id\) \}\}/g) || []).length === 2, "the trend report links each trend to its own page");

console.log('# Keeping up with the list');
const rules = read('firestore.rules');
check(/match \/trends\/\{trendId\} \{\n\s+allow read: if resource\.data\.status == 'published';\n\s+allow write: if false;/.test(rules), 'published trends can be read without an account - and only published ones, and nobody can write them');
check(/match \/trendSeedOverrides\/\{seedId\} \{\n\s+allow read: if true;\n\s+allow write: if false;/.test(rules), 'so can which built-in trends have been retired');
const snapshot = read('scripts/prerender/snapshot.mjs');
check(/#root a\[href\^="\/trending\/"\]/.test(snapshot) && /routes\.splice\(index \+ 1, 0, \.\.\.found\.map/.test(snapshot), "the capture step finds the trend pages by following the report's own links - there is no list to maintain");
check(/found\.length < MIN_TREND_PAGES/.test(snapshot) && /text\.includes\('This trend has moved on'\)/.test(snapshot), 'a report that did not load, or a page that did not show its trend, is a failure, not a snapshot');
check(/if \(trendPages && !failures\)/.test(snapshot) && /fs\.unlinkSync/.test(snapshot), 'a trend that has left the list loses its page - but a run that failed deletes nothing');
check(/KEEP_UNCHANGED && before\?\.textHash === textHash/.test(snapshot) && /const updated = same \?/.test(snapshot), 'a page that reads the same is left alone, and its date is the day its words last changed');
check(/--live/.test(snapshot) && /\$\{SITE\}\/app\.html/.test(snapshot), 'the pages can be captured from the live site, with nothing to build');
const merge = read('scripts/prerender/merge.mjs');
check(/function writeSitemap\(snaps\)/.test(merge) && /if \(written\.length\) writeSitemap\(written\)/.test(merge) && /sitemap left as it was/.test(merge), 'the sitemap is written from the pages actually served, and a failure there cannot stop a deploy');
check(/snap\.path\.startsWith\('trending\/'\)/.test(merge) && /dateModified: snap\.updated/.test(merge), 'each trend page is marked up as an article with the day it last changed');

console.log('# The snapshots');
const snapDir = path.join(root, 'scripts/prerender/snapshots');
const snaps = fs.readdirSync(snapDir).filter(f => f.startsWith('trending__')).map(f => JSON.parse(fs.readFileSync(path.join(snapDir, f), 'utf8')));
check(snaps.length >= 3, `${snaps.length} trend pages are captured`);
check(snaps.every(s => /^trending\/[a-z0-9-]+$/.test(s.path) && / How to Wear It · 33 Trends$/.test(s.title) && s.words > 200 && /^\d{4}-\d{2}-\d{2}$/.test(s.updated) && s.textHash), 'each has its own address, title, a real amount of text and the day it last changed');
check(new Set(snaps.map(s => s.title)).size === snaps.length && new Set(snaps.map(s => s.description)).size === snaps.length, 'no two share a title or a description');
check(snaps.every(s => !/This trend has moved on/.test(s.html) && /PIECES THAT CARRY IT/.test(s.html) && /<h1[ >]/.test(s.html)), 'none is an empty or "moved on" page, and each has its heading');
const reportSnap = JSON.parse(fs.readFileSync(path.join(snapDir, 'trending.json'), 'utf8'));
check(snaps.every(s => reportSnap.html.includes(`href="/${s.path}"`)), 'the captured trend report links to every captured trend page');

console.log('# The app banner');
const shell = read('public/index.html');
check(/<meta name="apple-itunes-app" content="app-id=6795293412" \/>/.test(shell), "Safari on an iPhone offers the app at the top of every page");
const footer = read('src/components/PublicFooter.tsx');
check(/APP_STORE_URL = 'https:\/\/apps\.apple\.com\/app\/id6795293412'/.test(footer) && /Platform\.OS === 'web' && \(/.test(footer), 'every public page links to the App Store - on the web only, not from inside the app');

console.log(`\n${checks} checks.`);
if (failures) {
  console.log(`${failures} failure(s).`);
  process.exit(1);
}
console.log('OK - every trend on the list has its own public page, found and refreshed without a list to maintain.');
