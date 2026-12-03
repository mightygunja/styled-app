/**
 * Pre-rendering, step 1 of 2: snapshot the public pages.
 *
 * The web build is a single-page app, so every URL used to ship the same
 * eleven-word shell and the same <title>; the guide text only existed after
 * the JavaScript ran. Search engines and affiliate-network reviewers mostly
 * do not run it, so to them the site was twenty copies of an empty page
 * (Search Console: "Discovered - currently not indexed", never crawled).
 *
 * This script renders each public page in a real browser and saves what it
 * painted - the markup inside #root plus the CSS rules react-native-web
 * inserts through the CSSOM (which never appear in outerHTML) - as JSON under
 * snapshots/. merge.mjs folds those into the exported shell on every Vercel
 * build, so the served HTML carries real content while the app still boots
 * on top exactly as before.
 *
 * Run locally whenever a public page's content changes, then commit the
 * snapshots:
 *
 *   npm run prerender
 *
 * It needs an exported build in dist/ (the script makes one if missing) and
 * a local Edge or Chrome; nothing is downloaded. The Vercel build never runs
 * this step - it only runs merge.mjs, which is plain Node.
 *
 * The trend pages are found, not listed: the trend report links to one page
 * per trend on the current list (/trending/<slug>), and this script follows
 * those links. A trend that joins the list gets a page; a trend that has
 * left it loses its snapshot. Nobody maintains a list of them.
 *
 * Because the trend list changes by itself, those pages are also refreshed
 * without anyone at a keyboard (.github/workflows/refresh-trend-pages.yml):
 *
 *   node scripts/prerender/snapshot.mjs --trends-only --live --keep-unchanged
 *
 *   --trends-only     only the trend report and the trend pages
 *   --live            capture from the deployed site's own bundle instead of
 *                     a local build (nothing to build, no settings needed)
 *   --keep-unchanged  leave a snapshot file alone when the page reads the
 *                     same as last time, so a run with no news changes nothing
 */

import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const dist = path.join(root, 'dist');
const outDir = path.join(here, 'snapshots');
const PORT = 4173;
const SITE = 'https://www.thirtythreetrends.com';
const TRENDS_ONLY = process.argv.includes('--trends-only');
const LIVE = process.argv.includes('--live');
const KEEP_UNCHANGED = process.argv.includes('--keep-unchanged');
const TODAY = new Date().toISOString().slice(0, 10);
/** A trend's own page. Anything else under /trending/ is not followed. */
const TREND_PAGE = /^\/trending\/([a-z0-9][a-z0-9-]{0,80})$/;
/** Fewer trend pages than this means the report did not load properly: change nothing. */
const MIN_TREND_PAGES = 3;

/** Pages that exist logged-out. Guides are read from the one list that drives them. */
function publicRoutes() {
  const src = fs.readFileSync(path.join(root, 'src/data/guides.ts'), 'utf8');
  const list = src.slice(src.indexOf('export const GUIDES'), src.indexOf('];', src.indexOf('export const GUIDES')));
  const guides = [];
  const re = /path:\s*'([^']+)',\s*label:\s*'[^']*',\s*title:\s*'([^']+)'/g;
  for (const m of list.matchAll(re)) guides.push({ path: m[1], title: m[2] });
  if (guides.length === 0) throw new Error('No guides parsed from src/data/guides.ts - the regex needs updating.');
  // The trend page loads its report asynchronously; wait for a rail, not
  // just for text, or the snapshot catches the loading state. Its links to
  // each trend's own page are followed once it has been captured.
  const trending = { path: 'trending', waitFor: 'PIECES THAT CARRY IT', listsTrends: true };
  if (TRENDS_ONLY) return [trending];
  return [
    { path: '' },
    { path: 'about' },
    { path: 'privacy' },
    { path: 'terms' },
    { path: 'login' },
    { path: 'signup' },
    { path: 'press' },
    trending,
    ...guides,
  ];
}

const slugOf = routePath => (routePath === '' ? 'index' : routePath.replace(/\//g, '__'));
const fileOf = routePath => path.join(outDir, `${slugOf(routePath)}.json`);

function previousSnapshot(routePath) {
  try { return JSON.parse(fs.readFileSync(fileOf(routePath), 'utf8')); } catch { return null; }
}

/** The day a snapshot file was last committed, for pages captured before `updated` was recorded. */
function committedOn(routePath) {
  try {
    return execSync(`git log -1 --format=%cs -- "${fileOf(routePath)}"`, { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] })
      .toString().trim() || null;
  } catch { return null; }
}

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
  '.ttf': 'font/ttf', '.otf': 'font/otf', '.woff': 'font/woff', '.woff2': 'font/woff2' };

/**
 * Serves the PLAIN shell for every page (app.html when a merge has already
 * run in this dist, else the fresh index.html) plus the static assets, so a
 * snapshot always captures what the app renders, never a previous snapshot.
 */
function serveDist() {
  if (LIVE) return serveLive();
  const shell = fs.existsSync(path.join(dist, 'app.html')) ? path.join(dist, 'app.html') : path.join(dist, 'index.html');
  return new Promise(resolve => {
    const server = http.createServer((req, res) => {
      const urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname);
      let file = path.join(dist, urlPath);
      if (!urlPath.includes('.') || !fs.existsSync(file) || !fs.statSync(file).isFile()) file = shell;
      const ext = path.extname(file).toLowerCase();
      res.setHeader('Content-Type', MIME[ext] || 'application/octet-stream');
      fs.createReadStream(file).on('error', () => { res.statusCode = 404; res.end(); }).pipe(res);
    });
    server.listen(PORT, () => resolve(server));
  });
}

/**
 * The same thing from the deployed site: its plain shell (/app.html) for
 * every page and its own assets passed through. Used by the scheduled
 * refresh, which has no build of its own - what it captures is what the
 * live bundle renders today.
 */
async function serveLive() {
  const response = await fetch(`${SITE}/app.html`, { cache: 'no-store' });
  const shell = await response.text();
  if (!response.ok || !/<div id="root"><\/div>/.test(shell)) throw new Error(`${SITE}/app.html is not the plain shell (HTTP ${response.status}).`);
  return new Promise(resolve => {
    const server = http.createServer(async (req, res) => {
      const url = new URL(req.url, 'http://x');
      if (!url.pathname.includes('.')) {
        res.setHeader('Content-Type', 'text/html');
        res.end(shell);
        return;
      }
      try {
        const upstream = await fetch(`${SITE}${url.pathname}${url.search}`);
        res.statusCode = upstream.status;
        res.setHeader('Content-Type', upstream.headers.get('content-type') || 'application/octet-stream');
        res.end(Buffer.from(await upstream.arrayBuffer()));
      } catch {
        res.statusCode = 502;
        res.end();
      }
    });
    server.listen(PORT, () => resolve(server));
  });
}

async function launch() {
  for (const channel of ['msedge', 'chrome']) {
    try { return await chromium.launch({ channel, headless: true }); } catch { /* try the next */ }
  }
  throw new Error('No local Edge or Chrome found for playwright-core.');
}

async function main() {
  if (!LIVE && !fs.existsSync(path.join(dist, 'index.html'))) {
    console.log('No dist/index.html - exporting the web build first.');
    execSync('npx expo export --platform web', { cwd: root, stdio: 'inherit' });
  }
  fs.mkdirSync(outDir, { recursive: true });
  const server = await serveDist();
  const browser = await launch();
  const routes = publicRoutes();
  let failures = 0;
  /** The trend pages the report links to, once it has been captured. Null until then. */
  let trendPages = null;
  // A plain loop over a growing list: the trend report adds its trends' pages.
  for (let index = 0; index < routes.length; index++) {
    const route = routes[index];
    // A fresh context per page: no intro-seen flag, no auth, so `/` renders
    // what a first-time visitor gets.
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    // The snapshot is the page as built: its curated pieces and their links.
    // Real products are swapped in later, in the reader's browser, and must
    // never be baked into static HTML (src/hooks/useLivePieces.ts reads this).
    await page.addInitScript(() => {
      window.__PRERENDER__ = true;
    });
    try {
      // Not `networkidle`: a logged-out page still opens a Firestore stream
      // that never goes quiet. Wait for real content, then for it to stop
      // changing, which covers async loads like the trend page.
      await page.goto(`http://localhost:${PORT}/${route.path}`, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => (document.getElementById('root')?.innerText || '').length > 200, null, { timeout: 30000 });
      if (route.waitFor) {
        await page.waitForFunction(
          marker => (document.getElementById('root')?.innerText || '').includes(marker),
          route.waitFor,
          { timeout: 45000 }
        );
      }
      // Stable for three consecutive half-second samples before capture.
      let previous = -1;
      let stable = 0;
      for (let i = 0; i < 60 && stable < 3; i++) {
        await page.waitForTimeout(500);
        const length = await page.evaluate(() => (document.getElementById('root')?.innerText || '').length);
        stable = length === previous ? stable + 1 : 0;
        previous = length;
      }
      await page.evaluate(() => document.fonts?.ready);
      await page.waitForTimeout(500);
      const snap = await page.evaluate(() => {
        const css = [];
        for (const sheet of Array.from(document.styleSheets)) {
          const id = sheet.ownerNode?.id;
          if (id === 'expo-reset' || id === 'prerender-css') continue; // already in the shell / a previous merge
          try { for (const rule of Array.from(sheet.cssRules)) css.push(rule.cssText); } catch { /* cross-origin */ }
        }
        const meta = name => document.querySelector(`meta[name="${name}"]`)?.getAttribute('content') || '';
        return {
          title: document.title,
          description: meta('description'),
          html: document.getElementById('root').innerHTML,
          css: css.join('\n'),
          words: (document.getElementById('root').innerText || '').split(/\s+/).filter(Boolean).length,
          text: (document.getElementById('root').innerText || '').replace(/\s+/g, ' ').trim(),
          links: Array.from(document.querySelectorAll('#root a[href^="/trending/"]')).map(a => a.getAttribute('href')),
        };
      });
      if (route.title) snap.title = route.title; // the guide's full SEO title beats the short header one
      const { text, links, ...shot } = snap;

      if (route.listsTrends) {
        const found = [...new Set(links.filter(href => TREND_PAGE.test(href)).map(href => href.slice(1)))];
        if (found.length < MIN_TREND_PAGES) throw new Error(`the report links to only ${found.length} trend page(s)`);
        trendPages = found;
        // Every trend page opens with the same marker whether the trend was
        // found or not; the check below tells the two apart.
        routes.splice(index + 1, 0, ...found.map(p => ({ path: p, waitFor: 'ALSO MOVING NOW', trendPage: true })));
      }
      if (route.trendPage && (text.includes('This trend has moved on') || !text.includes('PIECES THAT CARRY IT'))) {
        throw new Error('the page did not show its trend');
      }

      // What the page says, as one short mark: the same mark as last time
      // means the page reads the same, whatever the markup around it did.
      const textHash = crypto.createHash('sha1').update(`${shot.title}\n${shot.description}\n${text}`).digest('hex').slice(0, 16);
      const before = previousSnapshot(route.path);
      const same = before?.textHash ? before.textHash === textHash : !!before && before.words === shot.words;
      // `updated` is the day the page last read differently - what the
      // sitemap tells search engines - not the day it was last captured.
      const updated = same ? before.updated || committedOn(route.path) || TODAY : TODAY;
      if (KEEP_UNCHANGED && before?.textHash === textHash) {
        console.log(`same /${route.path}  (unchanged since ${before.updated || 'its last capture'})`);
        continue;
      }
      fs.writeFileSync(fileOf(route.path), JSON.stringify({ path: route.path, ...shot, textHash, updated }, null, 1));
      console.log(`ok   /${route.path}  ${shot.words} words  "${shot.title}"`);
    } catch (err) {
      failures++;
      console.error(`FAIL /${route.path}: ${err.message}`);
    } finally {
      await context.close();
    }
  }
  await browser.close();
  server.close();
  // A trend that has left the list has no page any more: drop its snapshot,
  // so its address stops being served as a page and leaves the sitemap. Only
  // when the whole run was clean - a failed run never deletes anything.
  if (trendPages && !failures) {
    const kept = new Set(trendPages.map(slugOf));
    for (const file of fs.readdirSync(outDir)) {
      if (!file.startsWith('trending__') || !file.endsWith('.json') || kept.has(file.slice(0, -5))) continue;
      fs.unlinkSync(path.join(outDir, file));
      console.log(`gone /${file.slice(0, -5).replace(/__/g, '/')}  (no longer on the trend list)`);
    }
  }
  if (failures) { console.error(`${failures} page(s) failed; their old snapshots (if any) were kept.`); process.exitCode = 1; }
}

main().catch(err => { console.error(err); process.exitCode = 1; });
