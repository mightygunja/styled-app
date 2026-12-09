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
 * Reported later the same day: "it's taking a very long time to save a
 * photo to the closet". Every second of a save was spent after Save was
 * tapped: the upload, then the tagging, then the embedding, then a success
 * tick that stood for twice as long as it was asked to. None of that work
 * needs anything from the form, so the upload and the tagging now start when
 * the photo is chosen, the embedding is added after the piece is saved, the
 * photo is sent smaller, and the tick lasts what it says.
 *
 * And: "when uploading photos, should there be a multiselect ... for camera
 * uploads, shouldn't you be able to take pictures of multiple ... and hit
 * save once?" Adding a wardrobe was six or seven taps a piece. The library
 * now lets several photos be chosen at once, the camera offers "Take
 * another", every photo becomes a tile that is uploaded and tagged on its
 * own, and one Save writes them all.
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

// The slow work is one piece of code that can be started early.
const prepare = code(between(api, 'function prepareClosetPhoto(', 'export const closetAPI = {'));
check(prepare.length > 0, 'the upload and the tagging live in one place that can be started before Save');
const prepOrder = ['settle(image)', 'uploadImageToFirebase(', 'classifyGarmentImageFn('];
const prepAt = prepOrder.map(marker => prepare.indexOf(marker));
check(prepAt.every((at, i) => at >= 0 && (i === 0 || at > prepAt[i - 1])), 'it reads the photo, uploads it, then has it tagged');
check(!/generateImageEmbeddingFn/.test(prepare), 'the embedding is not started for a photo that may never be saved');
check(!/\bawait\b/.test(prepare) && !/\bthrow new ClosetSaveError/.test(prepare), 'nothing in it can reject before Save is tapped: each step settles to a result');
check(/retag\(\) \{\s+prep\.tagging = tag\(\);/.test(prepare), 'failed tagging can be tried again without sending the photo again');
const tidy = between(prepare, 'const tidy = () => {', '};');
check(/if \(!unwanted \|\| held \|\| removed\) return;/.test(tidy) && /deleteUploadedImage\(uploaded\.value\)/.test(tidy), 'an upload that was never saved is removed, and one a save is using never is');
check(/hold\(\) \{\s+held = true;/.test(prepare) && /release\(\) \{\s+held = false;\s+tidy\(\);/.test(prepare), 'a save holds its upload, and lets go of it only if it fails');
check(/preparePhoto: \(image: Promise<string>\): ClosetPhotoPrep => prepareClosetPhoto\(getCurrentUserId\(\), image\)/.test(code(api)), 'the screen can start that work for the signed-in member');
check(/export async function deleteUploadedImage[\s\S]{0,200}try \{\s+await deleteObject\(ref\(storage, downloadUrl\)\);\s+\} catch/.test(code(read('src/services/firebaseStorage.ts'))), 'removing an unused upload can never raise an error');

// The save waits only for what is still running.
check(/const prep = given \?\? prepareClosetPhoto\(userId, Promise\.resolve\(data\.imageBase64\)\);\s+prep\.hold\(\);/.test(create), 'a save uses the work already under way, or starts it');
const order = ["onStage?.('reading')", 'await prep.read', "onStage?.('upload')", 'await prep.upload', "onStage?.('tagging')", 'await prep.tagging', "onStage?.('saving')", 'closetService.create(', 'generateImageEmbeddingFn('];
const positions = order.map(marker => create.indexOf(marker));
check(positions.every(at => at >= 0), `every step of the save is present (${order.filter((_, i) => positions[i] < 0).join(', ') || 'all'})`);
check(positions.every((at, i) => i === 0 || at > positions[i - 1]), 'the steps are reported in the order they are waited for, and the embedding starts only after the piece is written');
check(!/await generateImageEmbeddingFn/.test(create) && /void generateImageEmbeddingFn\(\{ imageUrl \}\)/.test(create), 'the embedding is never waited for');
check(/closetService\.update\(itemId, \{ embedding: value \}/.test(create), 'the embedding is added to the saved piece when it arrives');
const afterWrite = create.slice(create.indexOf('void generateImageEmbeddingFn('));
check(/\.catch\(error => console\.error\(/.test(afterWrite), 'a failed embedding is logged and nothing else');
check(/throw new ClosetSaveError\('reading'/.test(create), 'a photo that cannot be read stops the save and says so');
check(/throw new ClosetSaveError\('upload'/.test(create), 'a failed upload stops the save and says so');
check(/if \(!data\.category\) throw new ClosetSaveError\('tagging'/.test(create), 'failed tagging stops the save only when the member chose no category either');
check(/classification = \{\};/.test(create), 'with a category chosen, the piece is saved with what the member picked');
check(/throw new ClosetSaveError\('saving'/.test(create), 'a failed write stops the save and says so');
check(/\} catch \(error\) \{\s+prep\.release\(\);\s+throw error;/.test(create), 'a failed save lets go of the upload');
check(/createItem: async \(data: any, onStage\?[^{]*\{\s+return closetAPI\.create\(getCurrentUserId\(\), data, onStage, prep\);/.test(code(api)), 'the screen\'s entry point passes the progress callback and the early work through');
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

// ---- 5. Nothing waits that does not have to ----
console.log('# Speed');
check(/startPrep\(uri\);/.test(between(screenCode, 'const handlePhotoSelected = (uri: string) => {', '};')), 'the upload and the tagging start when the photo is chosen');
const startPrep = between(screenCode, 'const startPrep = (uri: string)', 'const handlePhotoSelected');
check(/prep\.current\?\.discard\(\);\s+const next = closetAPI\.preparePhoto\(/.test(startPrep), 'a replaced photo is taken back out of storage');
check(/useEffect\(\(\) => \(\) => prep\.current\?\.discard\(\), \[\]\);/.test(screenCode), 'so is one left behind when the screen is closed without saving');
const save = between(screenCode, 'const handleSave = async () => {', 'return (');
check(!/readImageAsBase64/.test(save), 'Save itself no longer reads or uploads the photo');
check(/const work = prep\.current \?\? startPrep\(imageUri\);/.test(save), 'Save uses the work already under way');
check(/if \(failedAt === 'reading' \|\| failedAt === 'upload'\) prep\.current = null;\s+else if \(failedAt === 'tagging'\) prep\.current\?\.retag\(\);/.test(save), 'after a failure the next Save resumes at the step that failed');
check(/onPress=\{\(\) => !uploading && setShowPhotoModal\(true\)\}/.test(screenCode), 'the photo cannot be swapped in the middle of a save');
const photoRules = code(read('src/utils/closetPhoto.ts'));
const width = Number((photoRules.match(/export const CLOSET_PHOTO_WIDTH = (\d+);/) || [])[1]);
check(width >= 1000 && width <= 1200, `the photo is sent no wider than it is ever shown (${width}px)`);
const tick = code(read('src/components/SuccessAnimation.tsx'));
check(/Animated\.delay\(Math\.max\(0, duration - 200\)\)/.test(tick), 'the success tick holds for its duration, alongside its entrance rather than after it');
const steps = between(tick, 'Animated.sequence([', ']).start(');
check((steps.match(/\n        Animated\.parallel\(\[/g) || []).length === 2 && !/\n        Animated\.spring\(/.test(steps), 'no spring is waited for on its own before the hold begins');
const closetTick = Number((screenCode.match(/message=\{successMessage\}\s+duration=\{(\d+)\}/) || [])[1]);
check(closetTick > 0 && closetTick <= 1000, `after a save the tick is on screen for a second at most (${closetTick} ms)`);

// ---- 6. Several pieces in one go ----
console.log('# Several at once');
// The dialog: opt-in, so the eight other screens that use it still get one photo.
check(/multiple = false,/.test(modalCode), 'choosing several photos is off unless a screen asks for it');
const others = sources.filter(file => /<PhotoUploadModal/.test(code(read(file))) && file !== 'src/screens/AddClosetItemScreen.tsx');
check(others.length >= 5 && others.every(file => !/<PhotoUploadModal[^>]*\bmultiple\b/.test(code(read(file)))), `every other screen that uses the dialog still gets exactly one photo (${others.length})`);
check(/allowsMultipleSelection: true,\s+selectionLimit: CLOSET_BATCH_MAX,/.test(pick), 'the library opens with the system multi-select, up to the batch limit');
check(/allowsEditing: true,\s+aspect: \[3, 4\],/.test(pick), 'a screen that wants one photo keeps the crop step it had');
check(/if \(picked\.length > 1\) \{\s+finish\(\[\.\.\.before, \.\.\.picked\]\);/.test(pick), 'several chosen at once go straight back, with nothing to confirm one by one');
check(/const previous = keepCurrent \? imageUri : null;/.test(pick) && /const previous = keepCurrent \? imageUri : null;/.test(camera), '"another" keeps the photo on screen');
check(/if \(!result\.canceled && result\.assets\[0\]\) \{\s+if \(previous\) setKept\(list => \[\.\.\.list, previous\]\);/.test(camera), 'and only once the camera has really returned one: cancelling changes nothing');
check(/onPress=\{\(\) => launch\(\(\) => \(source === 'camera' \? takePhoto\(true\) : pickFromLibrary\(true\)\)\)\}/.test(modalCode), '"Take another" opens the camera inside the tap');
check(/\{source === 'camera' \? 'Take another' : 'Choose another'\}/.test(modalCode), 'the button says what it will open');
check(/kept\.length \? `Use \$\{kept\.length \+ 1\} photos` : 'Use photo'/.test(modalCode), 'the main button says how many photos it hands back');
const finish = between(modalCode, 'const finish = async (uris: string[]) => {', 'const usePhoto');
check(/if \(uris\.length > 1 && onPhotosSelected\) \{\s+onPhotosSelected\(uris\);\s+onClose\(\);\s+return;/.test(finish), 'several photos go back together');
check(/onPhotoSelected\(await fitForCloset\(uris\[0\]\)\);/.test(finish), 'one photo goes back downsized, as it always has');
check(/setKept\(\[\]\);/.test(modalCode), 'closing the dialog forgets the photos kept in it');
check(!/throw|reject/.test(code(between(read('src/utils/closetPhoto.ts'), 'export async function fitForCloset', '\n}\n'))) && /return uri;/.test(photoRules), 'a photo that cannot be resized is used as it is, never lost');
const batchMax = Number((photoRules.match(/export const CLOSET_BATCH_MAX = (\d+);/) || [])[1]);
check(batchMax >= 10 && batchMax <= 30, `a batch has a sane upper size (${batchMax})`);

// The batch itself.
const batchCode = code(read('src/hooks/useClosetBatch.ts'));
check(/limiter\(2\)/.test(batchCode) && /limiter\(4\)/.test(batchCode), 'photos are resized two at a time and uploaded four at a time, not all at once');
const startTile = between(batchCode, 'const start = (id: string, uri: string) => {', 'const add = ');
check(/closetAPI\.preparePhoto\(/.test(startTile) && /await prep\.upload;/.test(startTile) && /await prep\.tagging;/.test(startTile), 'each photo is uploaded and tagged as soon as it appears, by the same code as a single piece');
check(/if \(!uploaded\.ok\) \{\s+patch\(id, \{ state: 'upload-failed' \}\);/.test(startTile), 'a photo that will not upload is marked, not dropped');
check(/tagged\.ok \? \{ state: 'ready', found: describe\(tagged\.value\) \} : \{ state: 'needs-category' \}/.test(startTile), 'a photo the tagging could not read asks for a category');
check(/if \(next\.state === 'needs-category' && next\.category\) next\.state = 'ready';/.test(batchCode), 'a category set by hand is all such a photo needs');
check(/const room = Math\.max\(0, CLOSET_BATCH_MAX - latest\.current\.length\);/.test(batchCode) && /return uris\.length - fresh\.length;/.test(batchCode), 'photos past the limit are left out and counted, so the member is told');
const removeTile = between(batchCode, 'const remove = (id: string) => {', 'const setCategory');
check(/gone\.add\(id\);/.test(removeTile) && /preps\.get\(id\)\?\.discard\(\);/.test(removeTile), 'a removed photo is taken back out of storage');
const saveAll = between(batchCode, 'const save = async ()', '// Closing the screen');
check(/if \(busy\.current\) return/.test(saveAll), 'a second tap on Save while saving does nothing');
check(/const todo = latest\.current\.filter\(tile => tile\.state !== 'saved'\);/.test(saveAll) && /Promise\.all\(\s+todo\.map\(async tile => \{/.test(saveAll), 'one Save writes every photo not yet in the closet');
check(/await pipelines\.get\(tile\.id\);/.test(saveAll), 'Save can be tapped at once: it waits for whatever is still being prepared');
check(/if \(tile\.state === 'upload-failed'\) \{\s+patch\(tile\.id, \{ state: 'working' \}\);\s+start\(tile\.id, tile\.uri\);/.test(saveAll), 'a photo that failed to upload is sent again by the next Save');
check(/const now = latest\.current\.find\(candidate => candidate\.id === tile\.id\);/.test(saveAll) && /if \(now\.category\) data\.category = now\.category;/.test(saveAll), 'the category set by hand is the one saved');
check(/await closetAPI\.createItem\(data, undefined, prep\);/.test(saveAll), 'each piece is saved through the same call as a single piece');
check(/if \(stage === 'tagging'\) \{\s+prep\.retag\(\);\s+patch\(tile\.id, \{ state: 'needs-category' \}\);/.test(saveAll), 'one photo that cannot be tagged does not stop the others');
check(/if \(left\) setTiles\(list => list\.filter\(tile => tile\.state !== 'saved'\)\);/.test(saveAll), 'what was added leaves the screen; what was not stays, marked');
check(/preps\.forEach\(prep => prep\.discard\(\)\);/.test(batchCode), 'closing the screen removes uploads that were never saved');

// The screen.
check(/<PhotoUploadModal[\s\S]{0,200}\bmultiple\s+onPhotosSelected=\{handlePhotosSelected\}/.test(screenCode), 'the add screen asks the dialog for several photos');
check(/const batchMode = batch\.tiles\.length > 0;/.test(screenCode) && /\{batchMode \? \(/.test(screenCode), 'one photo is the single-piece form it always was; several are the grid');
check(/if \(batchMode\) \{\s+await saveBatch\(\);\s+return;/.test(save), 'the same Save button saves a batch');
check(/title=\{busy \? 'Saving…' : batchMode \? `Save \$\{batch\.tiles\.length\} to closet` : 'Save to closet'\}/.test(screenCode), 'the button says how many pieces it will save');
check(/`Adding your pieces… \$\{batch\.progress\?\.done \?\? 0\} of /.test(screenCode), 'a batch save counts up as pieces are added');
const saveBatch = between(screenCode, 'const saveBatch = async () => {', 'const handleSave');
check(/if \(!result\.left\) \{[\s\S]{0,200}setShowSuccess\(true\);/.test(saveBatch), 'the screen closes only when every photo is in the closet');
check(/The marked \$\{need\} a look, then tap Save again\./.test(saveBatch), 'otherwise it says how many were added and what the rest need');
check(/tourSignal\('add\.photo'\);/.test(between(screenCode, 'const handlePhotosSelected = (uris: string[]) => {', 'const handlePhotoSelected')), 'the first-run guide moves on when several photos are chosen, too');
const grid = code(read('src/components/ClosetBatchGrid.tsx'));
['Getting ready…', 'Pick a category', "Couldn't upload", "Couldn't add", 'Adding…', 'Added'].forEach(line => check(grid.includes(line), `a tile can say "${line}"`));
check(/onPress=\{\(\) => onRemove\(tile\.id\)\}/.test(grid) && /accessibilityLabel="Add more photos"/.test(grid), 'a photo can be removed, and more can be added');
check(/resizeMethod="resize"/.test(grid) && /tile\.preview \?/.test(grid), 'tiles show the downsized copy, never twenty full-size photos at once');

console.log(`\n${checks} checks.`);
if (failures) {
  console.log(`${failures} failure(s).`);
  process.exit(1);
}
console.log('OK - a tap opens the photo picker at once, several pieces are added with one Save, the slow work starts when a photo is chosen, and a piece is never lost to a step it does not need.');
