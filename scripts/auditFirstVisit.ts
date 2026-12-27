/**
 * Audit: the first-visit trail.
 *
 * Admin > Members could say what a new member ended up with, not what they
 * did or where they stopped: fifty of the first fifty-seven accounts
 * finished the survey and never added a piece, and nothing recorded whether
 * they opened the Closet, skipped the guide, or reached the add screen and
 * gave up. For an account's first two weeks the app now notes the first
 * time each screen and each step of setting up is reached
 * (src/services/firstVisitTrail.ts, firstVisitService.ts).
 *
 * What must stay true:
 *   - only a new account is recorded, and only for two weeks;
 *   - a step is a name and a time - never an answer, never typed text;
 *   - recording can never get in the member's way or throw into the app;
 *   - every step the guide and the survey have can be read back in words;
 *   - the privacy policy says it is collected.
 *
 * Run: npx tsx scripts/auditFirstVisit.ts
 */

import * as fs from 'fs';
import * as path from 'path';
import {
  FIRST_VISIT_MAX_STEPS,
  FIRST_VISIT_WINDOW_MS,
  STAGES,
  furthestStage,
  guideOutcome,
  inFirstVisitWindow,
  saveFailures,
  screenName,
  screenOfStep,
  sinceJoiningLabel,
  stageCounts,
  stepForSignal,
  stepKey,
  stepLabel,
  trailOf,
} from '../src/services/firstVisitTrail';
import { TOUR_SIGNALS, TOUR_STEPS } from '../src/tour/tourSteps';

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

const NOW = 1_800_000_000_000;
const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

console.log('# Who is recorded, and for how long');
check(FIRST_VISIT_WINDOW_MS === 14 * DAY, 'the trail covers an account\'s first two weeks');
check(inFirstVisitWindow(NOW - MIN, NOW) && inFirstVisitWindow(NOW - 13 * DAY, NOW), 'a new account is recorded');
check(!inFirstVisitWindow(NOW - 14 * DAY - 1, NOW) && !inFirstVisitWindow(NOW - 300 * DAY, NOW), 'an account past two weeks is not');
check(!inFirstVisitWindow(null, NOW) && !inFirstVisitWindow(undefined, NOW) && !inFirstVisitWindow(NaN, NOW) && !inFirstVisitWindow(0, NOW), 'an account whose age is not known is not recorded at all');
check(inFirstVisitWindow(NOW + 5 * MIN, NOW) && !inFirstVisitWindow(NOW + 2 * HOUR, NOW), 'a device clock a few minutes behind still counts as new; a nonsense date does not');

console.log('# What a step is');
check(stepKey('screen_Home') === 'screen_Home' && stepKey('add.photo') === 'add_photo' && stepKey('  guide step: add!! ') === 'guide_step_add', 'a step is stored as letters, digits and underscores');
check(stepKey('') === null && stepKey(null) === null && stepKey('.') === null && stepKey('a') === null, 'nothing usable is not a step');
check((stepKey('x'.repeat(200)) || '').length === 48, 'a step name is capped');
check(stepForSignal('at:Closet') === 'screen_Closet' && stepForSignal('at:AddClosetItem') === 'screen_AddClosetItem' && stepForSignal('add.photo') === 'did_add_photo' && stepForSignal('chat.asked') === 'did_chat_asked', 'a screen coming to the front and a thing the member did are told apart');
check(screenOfStep('screen_Closet') === 'Closet' && screenOfStep('did_add_photo') === null && screenOfStep('guide_step_add') === null, 'only a screen step names a screen');
check(FIRST_VISIT_MAX_STEPS >= 60 && FIRST_VISIT_MAX_STEPS <= 200, 'there is a backstop on how many steps one account can have');

console.log('# Every step can be read back in words');
TOUR_SIGNALS.forEach(signal => {
  const key = stepForSignal(signal) as string;
  const label = stepLabel(key);
  check(!!key && !!label && label !== key && !/_/.test(label), `${signal}: "${label}"`);
});
TOUR_STEPS.forEach(step => {
  const label = stepLabel(stepKey(`guide_step_${step.id}`) as string);
  check(label.startsWith('Guide: step "') && label.includes(step.id), `guide step ${step.id}: "${label}"`);
});
const survey = read('src/screens/OnboardingScreen.tsx');
const surveySteps = (survey.match(/type Step = ([^;]+);/)?.[1] || '').split('|').map(s => s.trim().replace(/'/g, '')).filter(Boolean);
check(surveySteps.length >= 6, 'the survey\'s steps were found');
surveySteps.forEach(step => {
  const label = stepLabel(`survey_${step}`);
  check(label.startsWith('Survey: ') && !/_/.test(label), `survey step ${step}: "${label}"`);
});
check(stepLabel('survey_saved') === 'Survey answers saved' && stepLabel('guide_finished') === 'Guide: finished' && stepLabel('guide_closed') === 'Guide: closed early', 'the endings have their own words');
check(/FAILED/.test(stepLabel('add_failed_upload')) && /upload/.test(stepLabel('add_failed_upload')), 'a failed save says so, and at which step');
check(stepLabel('screen_SomethingNew') === 'Opened Something New' && stepLabel('did_new_thing') === 'new thing' && stepLabel('whatever_else') === 'whatever else', 'a step this file has never met still reads as words, and never throws');
check(screenName('AddClosetItem') === 'Add-a-piece screen' && screenName('Home') === 'Trends (Home)' && screenName('BrandNew') === 'Brand New', 'a screen has a name a person would use');

console.log('# Reading a trail');
const joined = NOW - 10 * MIN;
const steps = {
  survey_welcome: joined + 5 * 1000,
  survey_focus: joined + 20 * 1000,
  survey_reveal: joined + 70 * 1000,
  survey_saved: joined + 72 * 1000,
  screen_Home: joined + 80 * 1000,
  guide_step_welcome: joined + 82 * 1000,
  guide_step_ranked: joined + 90 * 1000,
  guide_closed: joined + 95 * 1000,
  screen_Shop: joined + 2 * MIN,
};
const trail = trailOf(steps, joined);
check(trail.map(e => e.key).join() === 'survey_welcome,survey_focus,survey_reveal,survey_saved,screen_Home,guide_step_welcome,guide_step_ranked,guide_closed,screen_Shop', 'a trail is read in the order things first happened');
check(trail[0].sinceJoining === 5000 && trail[trail.length - 1].label === 'Opened Shop' && trail[trail.length - 1].sinceJoining === 2 * MIN, 'each step says how long after joining it happened');
check(trailOf(null, joined).length === 0 && trailOf({}, joined).length === 0 && trailOf({ a_b: null, c_d: undefined, e_f: NaN } as any, joined).length === 0, 'no trail, or one with nothing readable in it, is an empty trail');
check(trailOf({ screen_Home: joined - 5000 }, joined)[0].sinceJoining === 0 && trailOf({ screen_Home: NOW }, null)[0].sinceJoining === null, 'a step timed before the account (clock skew) is "+0"; with no join date the offset is left out');
check(sinceJoiningLabel(40 * 1000) === '+40 s' && sinceJoiningLabel(3 * MIN) === '+3 min' && sinceJoiningLabel(2 * HOUR) === '+2 h' && sinceJoiningLabel(3 * DAY) === '+3 d' && sinceJoiningLabel(null) === '', 'the offset is said in the unit that fits');

console.log('# Where a member got to');
check(STAGES.map(s => s.id).join() === 'survey,surveyDone,home,closet,add,photo,saved', 'the stages run from the survey to a saved piece');
check(STAGES[furthestStage(steps)].id === 'home', 'a member who finished the survey, saw Home and went to the Shop got as far as Home');
check(furthestStage({}) === -1 && furthestStage(null) === -1, 'no trail is no stage');
check(STAGES[furthestStage({ ...steps, screen_Closet: NOW, screen_AddClosetItem: NOW, did_add_photo: NOW })].id === 'photo', 'choosing a photo without saving stops at "chose a photo"');
check(STAGES[furthestStage({ did_add_saved: NOW })].id === 'saved', 'a saved piece is the last stage');
check(STAGES[furthestStage({ survey_focus: NOW })].id === 'survey', 'a survey left part-way is "started the survey"');
const ids = TOUR_STEPS.map(step => step.id);
const guide = guideOutcome(steps, ids);
check(guide.shown && guide.reached === ids.indexOf('ranked') + 1 && guide.lastStep === 'ranked' && guide.ended === 'closed' && guide.of === ids.length, 'the guide: how far it got and that it was closed early');
check(!guideOutcome({ screen_Home: NOW }, ids).shown && guideOutcome({ screen_Home: NOW }, ids).ended === null, 'a member the guide never reached has no guide outcome');
const allGuide = Object.fromEntries(ids.map(id => [`guide_step_${id}`, NOW]));
check(guideOutcome({ ...allGuide, guide_finished: NOW }, ids).ended === 'finished' && guideOutcome({ guide_step_welcome: NOW }, ids).ended === 'left', 'finished, closed and simply left are three different endings');
check(saveFailures({ ...steps, add_failed_upload: NOW, add_failed_batch: NOW }).sort().join() === 'batch,upload' && saveFailures(steps).length === 0, 'a failed save is picked out of the trail');
const counted = stageCounts([{ firstSteps: steps }, { firstSteps: { did_add_saved: NOW, screen_Home: NOW } }, { firstSteps: {} }, {}]);
check(counted.tracked === 2 && counted.counts[STAGES.findIndex(s => s.id === 'home')] === 2 && counted.counts[STAGES.findIndex(s => s.id === 'saved')] === 1 && counted.counts[STAGES.findIndex(s => s.id === 'surveyDone')] === 1, 'the funnel counts only members who have a trail');

console.log('# Wiring');
const service = read('src/services/firstVisitService.ts');
check(/if \(!inFirstVisitWindow\(createdAt, Date\.now\(\)\)\) \{\s*\n\s*session = null;\s*\n\s*return;/.test(service), 'no trail is started for an account outside its first two weeks');
check(/if \(screenInFront\) markFirst\(`screen_\$\{screenInFront\}`\);/.test(service) && /if \(screen\) screenInFront = screen;\s*\n\s*const current = session;/.test(service), 'a screen already in front when the trail starts is on it too');
check(/const current = session;\s*\n\s*if \(!current\) return;/.test(service) && /export function markFirst\(step: string\): void \{\s*\n\s*try \{/.test(service) && /\} catch \{\s*\n\s*\/\* never into the caller \*\/\s*\n\s*\}/.test(service), 'noting a step does nothing without a trail and can never throw into the caller');
check(/setDoc\(doc\(db, 'users', current\.uid\), payload, \{ merge: true \}\)\.catch\(/.test(service) && !/await setDoc/.test(service), "the write goes to the member's own record, merged, and is never waited for");
check(/firstSteps\[key\] = serverTimestamp\(\);/.test(service) && !/(answer|text|value|email|name):/.test(service.slice(service.indexOf('const payload'), service.indexOf('setDoc(doc(db'))), 'what is written is a step name and the time - nothing the member typed or chose');
check(/steps\.forEach\(key => current\.known\.add\(key\)\);/.test(service) && /const steps = Array\.from\(current\.waiting\)\.filter\(key => !current\.known\.has\(key\)\);/.test(service), 'a step is written once');
check(/if \(!current \|\| !current\.seeded\) return;/.test(service) && /within\(getDoc\(doc\(db, 'users', user\.uid\)\), SEED_WAIT_MS\)/.test(service), 'nothing is written until the steps already recorded have been read back, and that read cannot hang');
check(/current\.known\.size \+ current\.waiting\.size < FIRST_VISIT_MAX_STEPS/.test(service), 'the backstop on the number of steps is applied');
check(/if \(document\.visibilityState === 'hidden'\) flush\(true\);/.test(service) && /if \(state !== 'active'\) flush\(true\);/.test(service), 'going out of view writes where the member was');

const tour = read('src/tour/Tour.tsx');
check(/export function tourSignal\(name: TourSignal \| `at:\$\{string\}`\): void \{[\s\S]{0,400}markFirstFromSignal\(name\);/.test(tour), 'every report the app sends the guide is also a step on the trail');
check(/if \(step\) markFirst\(`guide_step_\$\{step\.id\}`\);/.test(tour) && /if \(next >= TOUR_STEPS\.length\) markFirst\('guide_finished'\);/.test(tour) && /if \(indexRef\.current >= 0\) markFirst\('guide_closed'\);/.test(tour), 'the guide notes each step it shows, and whether it was finished or closed');
const auth = read('src/contexts/AuthContext.tsx');
check(/if \(user\) recordSession\(user\.uid\);[\s\S]{0,200}beginFirstVisit\(user\);/.test(auth), 'the trail follows the signed-in account, and ends when nobody is signed in');
check(/useEffect\(\(\) => \{\s*\n\s*markFirst\(`survey_\$\{step\}`\);\s*\n\s*\}, \[step\]\);/.test(survey) && /await styleProfileService\.saveStyleProfile\(userId, merged\);\s*\n\s*markFirst\('survey_saved'\);/.test(survey), 'each survey question reached is noted, and "saved" only once the answers really are');
const add = read('src/screens/AddClosetItemScreen.tsx');
check(/markFirst\(`add_failed_\$\{failedAt\}`\);/.test(add) && /if \(result\.left\) markFirst\('add_failed_batch'\);/.test(add), 'a save that fails is noted, with the step it failed at');

const fn = read('functions/src/index.ts');
const members = fn.slice(fn.indexOf('export const getMemberActivity'), fn.indexOf('export const listStylistApplications'));
check(/requireAdmin\(context\);/.test(members) && /firstSteps,\s*\n\s*lastScreen: typeof userDoc\.lastScreen === 'string' \? userDoc\.lastScreen : null,\s*\n\s*lastScreenAt: toMs\(userDoc\.lastScreenAt\),/.test(members), 'the trail reaches the Members page only through the admin-only function');
const page = read('src/screens/AdminMembersScreen.tsx');
check(/<FirstVisits members=\{report\.members\} \/>/.test(page) && /<FirstVisitTrail member=\{m\} \/>/.test(page) && /if \(trail\.length === 0\) return null;/.test(page), 'the Members page shows the funnel and each new member\'s trail, and nothing for a member without one');
const rules = read('firestore.rules');
check(/match \/users\/\{userId\} \{\s*\n\s*allow read: if isOwner\(userId\) \|\| closetSharedWithCaller\(userId\);\s*\n\s*allow write: if isOwner\(userId\);/.test(rules), "a member's record is written only by that member");
check(/await db\.collection\(name\)\.doc\(uid\)\.delete\(\);/.test(fn.slice(fn.indexOf('export const onUserDeleted'))), 'the record, and the trail on it, is deleted with the account');

const privacy = read('src/screens/PublicPagesScreens.tsx');
check(/Your first two weeks:[\s\S]{0,700}never what you typed or chose[\s\S]{0,400}deleted with\s+your account\./.test(privacy), 'the privacy policy says the first two weeks are recorded, what is and is not kept, and that it goes with the account');

console.log(`\n${checks} checks.`);
if (failures > 0) {
  console.error(`${failures} FAILED.`);
  process.exit(1);
}
console.log('OK - a new member\'s first two weeks leave a trail of steps and times, written in the background, read only by an admin.');
