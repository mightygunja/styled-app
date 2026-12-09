/**
 * Closet save audit: adding a piece from a photo.
 *
 * Reported 2026-12-09: "the button to upload does not highlight when
 * selected and it takes some pressing to get it to trigger", and "nothing
 * happens ... nothing gets uploaded". What was wrong:
 *   - "Take photo" and "Choose from library" did not act on the tap. They
 *     started a spring animation attached to nothing on screen and ran the
 *     action when it came to rest, most of a second later. The button looked
 *     dead; a second tap cut the first spring short and fired both; and a
 *     browser (Safari above all) only opens a file chooser as the direct
 *     result of a tap, so on the web the picker often never opened.
 *   - The library picker asked for a permission it does not need, so one
 *     "Don't Allow" locked a member out of adding photos.
 *   - A save ran the upload and two vision calls one after another with only
 *     a spinner, usually scrolled off the screen, and any failure - even of
 *     the embedding, which nothing essential needs - threw the save away
 *     with "Failed to save item".
 *
 * This fails if any of that comes back.
 *
 * Run:  npx tsx scripts/auditClosetSave.ts
 */

import fs from 'fs';
import path from 'path';

let failures = 0;
let checks = 0;
const check = (ok: boolean, message: string) => {
  checks += 1;
  if (!ok) {
    failures += 1;
    console.log(`  FAIL  ${message}`);
  }
};
const read = (file: string) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8').replace(/\r\n/g, '\n');
/** The source of one function or block, from its opening line to the next top-level sibling. */
const between = (source: string, from: string, to: string) => {
  const start = source.indexOf(from);
  if (start < 0) return '';
  const end = source.indexOf(to, start + from.length);
  return source.slice(start, end < 0 ? undefined : end);
};
/** Code only: comments say what the code must not do, and would trip the checks. */
const code = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

// ---- 1. The photo dialog ----
console.log('# Photo dialog');
const modal = read('src/components/PhotoUploadModal.tsx');
const modalCode = code(modal);
check(!/\.start\(\s*\(\)\s*=>/.test(modalCode), 'no button waits for an animation to finish before it acts');
check(!/from '\.\.\/utils\/animations'/.test(modalCode), 'the dialog no longer drives its buttons through the animation helpers');
check(/const launch = \(action: \(\) => void\) => \{[\s\S]{0,260}action\(\);/.test(modalCode), 'a tap runs its action at once');
check(/now - lastLaunch\.current < 1000\) return;/.test(modalCode), 'a second tap within a second cannot open the picker twice');
check(/onPress=\{\(\) => launch\(takePhoto\)\}/.test(modalCode) && /onPress=\{\(\) => launch\(pickFromLibrary\)\}/.test(modalCode), 'both buttons go through it');

const pick = code(between(modal, 'const pickFromLibrary = async', 'const takePhoto = async'));
check(pick.length > 0 && !/requestMediaLibraryPermissionsAsync/.test(pick), 'the library picker asks for no permission (the system picker needs none)');
check(
  pick.indexOf('await') === pick.indexOf('await ImagePicker.launchImageLibraryAsync'),
  'nothing is awaited before the library picker opens, so a browser still counts it as the result of the tap'
);
const camera = code(between(modal, 'const takePhoto = async', 'const applyAdjustment'));
check(
  /if \(Platform\.OS !== 'web'\) \{[\s\S]{0,200}requestCameraPermissionsAsync/.test(camera),
  'the camera asks permission in the app only; in a browser nothing is awaited before it opens'
);
check(/reportDenied\('camera'\)/.test(camera), 'a refused camera is still explained, with the way to Settings');

// Buttons that show they were pressed.
const pressables = [...modalCode.matchAll(/<Pressable\s+style=\{\(\{ pressed \}\) =>([\s\S]*?)\}\s+onPress/g)].map(m => m[1]);
check(pressables.length >= 3 && pressables.every(p => /pressed &&/.test(p)), `Take photo, Choose from library and Use photo each change under the finger (${pressables.length})`);
for (const name of ['actionButtonPressed', 'actionButtonSecondaryPressed']) {
  const style = between(modal, `  ${name}: {`, '},');
  check(/backgroundColor/.test(style) && /scale: 0\.9\d/.test(style), `${name}: darker and slightly smaller - a change that can be seen`);
}
check(/flexShrink: 1,\s+minHeight: 0,/.test(modalCode), 'the dialog keeps "Use photo" on screen on a short window');

// ---- 2. The save itself ----
console.log('# Save');
const api = read('src/services/firebaseApi.ts');
const create = code(between(api, '  create: async (userId: string, data: any, onStage', '  // Create item (alias for create)'));
check(create.length > 0, 'closetAPI.create takes a progress callback');
const order = ["onStage?.('upload')", 'uploadImageToFirebase(', "onStage?.('tagging')", 'classifyGarmentImageFn(', 'generateImageEmbeddingFn(', 'await tagging', "onStage?.('saving')", 'closetService.create('];
const positions = order.map(marker => create.indexOf(marker));
check(positions.every(p => p >= 0), `every step of the save is present (${order.filter((_, i) => positions[i] < 0).join(', ') || 'all'})`);
check(positions.every((p, i) => i === 0 || p > positions[i - 1]), 'the steps are reported in the order they run');
check(
  create.indexOf('generateImageEmbeddingFn(') < create.indexOf('await tagging'),
  'the tagging and the embedding are both started before either is waited for (side by side, not one after the other)'
);
check(/throw new ClosetSaveError\('upload'/.test(create), 'a failed upload stops the save and says so');
check(/if \(!data\.category\) throw new ClosetSaveError\('tagging'/.test(create), 'failed tagging stops the save only when the member chose no category either');
check(/classification = \{\};/.test(create), 'with a category chosen, the piece is saved with what the member picked');
const embedding = between(create, 'const embedding', 'let classification');
check(/return undefined;/.test(embedding) && !/throw/.test(embedding), 'a failed embedding never stops a save');
check(/embedding: await embedding,/.test(create), 'the piece is written with the embedding when there is one');
check(/throw new ClosetSaveError\('saving'/.test(create), 'a failed write stops the save and says so');
check(/createItem: async \(data: any, onStage\?[^{]*\{\s+return closetAPI\.create\(getCurrentUserId\(\), data, onStage\);/.test(code(api)), 'the screen\'s entry point passes the progress callback through');
check(/ignoreUndefinedProperties: true/.test(read('src/config/firebase.ts')), 'fields the tagging leaves out (a shoe has no neckline) are dropped, not rejected');

// "Find similar" must cope with a piece that has no embedding.
const functionsSource = read('functions/src/index.ts');
check(/targetEmbedding\?\.length && candidate\.embedding\?\.length/.test(functionsSource), '"find similar" already copes with a piece that has no embedding');

// ---- 3. The screen ----
console.log('# Add screen');
const screen = read('src/screens/AddClosetItemScreen.tsx');
const screenCode = code(screen);
check(!/Alert\.alert/.test(screenCode), 'problems are said on the screen, not in a dialog that is dismissed and forgotten');
check(/if \(uploading\) return;/.test(screenCode), 'a second tap on Save while saving does nothing');
const stages = ['reading', 'upload', 'tagging', 'saving'];
const lines = between(screen, 'const STAGE_LINES', '};');
stages.forEach(stage => check(new RegExp(`${stage}: '[^']{12,60}'`).test(lines), `the "${stage}" step has its own line of status`));
check(/\{STAGE_LINES\[stage \?\? 'reading'\]\}/.test(screenCode), 'the status line is shown while saving');
const footer = between(screen, '<View style={styles.footer}>', '</KeyboardAvoidingView>');
check(/footerProblem/.test(footer) && /footerStatus/.test(footer) && footer.indexOf('footerStatus') < footer.indexOf('<Button'), 'status and problems sit in the footer, above the button, where they are always on screen');
check(!/uploadingOverlay/.test(screenCode), 'the old spinner at the bottom of the scrolling form is gone');
const problems = between(screen, 'function saveProblem', '\n}\n');
['reading', 'upload', 'tagging'].forEach(stage => check(new RegExp(`case '${stage}':\\s+return "Couldn't [^"]{30,120}"`).test(problems), `a failure at "${stage}" has its own message with what to do next`));
check(/default:\s+return "Couldn't [^"]{30,120}"/.test(problems), 'any other failure still gets a message');
check(/Pick a category above/.test(problems), 'the tagging message gives the way forward (pick a category)');
check(/error instanceof ClosetSaveError \? error\.stage : stage/.test(problems), 'the message follows the step that actually failed');
check(/let at: SaveStage = 'reading';[\s\S]{0,900}at = next;/.test(screenCode), 'the step is tracked outside React state, so the catch reads the live one');
check(/setProblem\('Add a photo first[^']*'\)/.test(screenCode), 'Save with no photo says what is missing');
check(/<Pressable\s+ref=\{tourRef\('add\.photo'\)\}\s+style=\{\(\{ pressed \}\) => \[styles\.imagePlaceholder, pressed && styles\.imagePlaceholderPressed\]\}/.test(screenCode), 'the photo box changes under the finger (and the guide can still light it)');
check(/setUploading\(false\);\s+setStage\(null\);/.test(screenCode), 'a failed save leaves the button usable again, with the photo and choices intact');

// ---- 4. Every other photo picker ----
// Three more screens asked for the same needless permission before opening
// the library. They now share one helper that holds the two rules.
console.log('# Other photo pickers');
const helper = code(read('src/utils/photoLibrary.ts'));
check(!/Permissions?Async/.test(helper), 'the shared library helper asks for no permission');
check(!/\bawait\b/.test(helper) && !/async function/.test(helper), 'the helper awaits nothing before the picker is launched');
check(/now - lastOpened < 1000\) return Promise\.resolve\(\{ canceled: true, assets: null \}\);/.test(helper), 'a second tap within a second opens nothing (a time window, never a busy flag that a cancelled chooser could leave set)');
check(/return ImagePicker\.launchImageLibraryAsync\(options\);/.test(helper), 'the helper opens the system picker with the options it was given');

for (const name of ['BeforeAfterPhotosScreen', 'CreatePostScreen', 'EditProfileScreen']) {
  const source = code(read(`src/screens/${name}.tsx`));
  check(!/requestMediaLibraryPermissionsAsync/.test(source), `${name}: no permission is asked for before the library opens`);
  check(!/ImagePicker\./.test(source) && /openPhotoLibrary\(/.test(source), `${name}: the library is opened through the shared helper`);
  const start = source.search(/const (pickImage|pickImages|handleChangePhoto) = async/);
  const body = start < 0 ? '' : source.slice(start, start + 1200);
  check(start >= 0 && body.indexOf('await') === body.indexOf('await openPhotoLibrary('), `${name}: opening the picker is the first thing awaited after the tap`);
}

// No screen may bring the pattern back: the camera, in the app only, is the
// one place a picker permission is still asked for.
const walk = (dir: string): string[] =>
  fs.readdirSync(path.join(__dirname, '..', dir), { withFileTypes: true }).flatMap(entry =>
    entry.isDirectory() ? walk(`${dir}/${entry.name}`) : /\.tsx?$/.test(entry.name) ? [`${dir}/${entry.name}`] : []
  );
const sources = walk('src');
const askLibrary = sources.filter(file => /requestMediaLibraryPermissionsAsync/.test(code(read(file))));
check(askLibrary.length === 0, `nowhere in the app asks for photo-library permission (${askLibrary.join(', ') || 'none'})`);
const launchers = sources.filter(file => /ImagePicker\.launch(ImageLibrary|Camera)Async/.test(code(read(file))));
check(
  launchers.every(file => ['src/components/PhotoUploadModal.tsx', 'src/utils/photoLibrary.ts'].includes(file)),
  `pickers are launched only from the closet's photo dialog and the shared helper (${launchers.join(', ')})`
);

console.log(`\n${checks} checks.`);
if (failures) {
  console.log(`${failures} failure(s).`);
  process.exit(1);
}
console.log('OK - a tap opens the photo picker at once, a save shows each step, and a piece is never lost to a step it does not need.');
