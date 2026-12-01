// bundle.mjs - writes dist/ from src/: everything the product needs, in one folder, so one address serves all of it.
//   node tools/bundle.mjs
// dist/ is what gets pinned to IPFS or handed to whatever publishes the site. It holds:
//   the pages          what a visitor's browser loads
//   the runner         server.mjs and runner/: the part that runs on the customer's own machine (a web page cannot measure a machine,
//                      install a model or start Claude Code, so that part has to run there)
//   myfamilyoffice.sh  the one command: finds Node.js or fetches a private copy, then hands over to
//   myfamilyoffice.mjs which fetches the app from the site, checks it and starts it
//   android/           the Android app (familyoffice.apk), when it has been built: the Remote tab puts it on a phone over USB
//   manifest.json      every file with its SHA-256: the launcher fetches by this list and refuses anything that does not match it
//   TheSwarm/          The Swarm's dashboard, as it stands when the bundle is made (name.eth.limo/TheSwarm/), with The Swarm
//                      itself and its own one command beside it: the page works as the dashboard does, and what runs or
//                      changes something opens "Start The Swarm on this machine"; once it is running there, the page carries
//                      on with it. It is written by The Swarm's own tool (ui/snapshot.py) from a checkout of The Swarm beside
//                      this one (or at SWARM=<folder>): WHAT THE DASHBOARD NEEDS TO RUN, as that checkout has it committed, its
//                      published SwOAs with it; not its documentation or its checks (SWARM_WORKTREE=1: its files as
//                      they are, to try a change). Where it cannot be taken (no such checkout, or what is committed there
//                      could not be started from a site yet) the bundle is made WITHOUT it, its last line says why, and
//                      the header's button to it is left off the pages: The Swarm never stops this app's own bundle.
//                      FO_NO_SWARM=1 leaves it out. It is NOT on this manifest (it has its own, TheSwarm/manifest.json): this
//                      app's launcher has no use for it, and this app's version does not change when a figure there does.
// FO_OUT=<folder> writes the bundle there instead of dist/ (to try a bundle without touching the one that is there).
// The bundle is REFUSED if any page reaches for a root-absolute path, because the same folder has to work at the root of an address
// (name.eth.limo/) and under a subpath (a gateway's /ipfs/<cid>/, github.io/Family-Office/).
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROOT = path.join(REPO_ROOT, 'src');
const FINAL = process.env.FO_OUT ? path.resolve(process.env.FO_OUT) : path.join(REPO_ROOT, 'dist');
// THE BUNDLE IS MADE BESIDE WHERE IT GOES, AND PUT THERE WHOLE. Two runs at once used to write the one folder: one saw the
// other's .nojekyll, refused it as a file a gateway will not serve, and deleted the folder under both (found 2026-11-30:
// the owner's Publish said "The bundle did not build: .nojekyll" while the tests were building too). Each run now has a
// folder of its own, and the bundle that is there is replaced only by a finished one.
const OUT = FINAL + '.making-' + process.pid;
const PAGES = [
  'index.html',
  'start.html',
  'app.html',
  'film.html',
  'reset.html',
  'rsi.html',
  'promise.html',
  'privacy', // (privacy/index.html: the privacy policy, at <the site>/privacy/)
  'css',
  'js',
];
const RUNNER = ['server.mjs', 'myfamilyoffice.sh', 'myfamilyoffice.ps1', 'myfamilyoffice.mjs', 'runner'];
// WHAT A GATEWAY WILL NOT SERVE, so it must not be on the list a first install fetches from: any file called package.json (eth.limo
// answers 502 for the name, on any site; the launcher writes the app's own), and a file whose name starts with a dot.
// (found on the live site, 2026-11-30: package.json.txt is answered 502 too, so any name that BEGINS package.json counts;
// and anything in a folder called bin is answered 404, though the pin holds it)
const UNSERVED = /(?:^|\/)(?:package(?:-lock)?\.json[^/]*|\.[^/]+)$|(?:^|\/)bin\//;
const NOT_PAGES = /^(?:runner\/|server\.mjs$|myfamilyoffice\.mjs$)/; // these run in Node on the customer's machine, not in a browser: the path rule is not about them
const ABSOLUTE = [
  /(?:src|href)=["']\/(?!\/)/,
  /\bfrom\s+["']\//,
  /\bimport\(\s*["']\//,
  /url\(\s*["']?\/(?!\/)/,
  /location\.(?:href|replace|assign)\s*[=(]\s*["']\//,
];

async function walk(dir) {
  const out = [];
  for (const name of (await readdir(dir)).sort()) {
    const f = path.join(dir, name);
    if ((await stat(f)).isDirectory()) out.push(...(await walk(f)));
    else out.push(f);
  }
  return out;
}

// (what a run that was stopped half way left behind, once it is old enough not to be one that is under way)
for (const name of await readdir(path.dirname(FINAL)).catch(() => [])) {
  if (!name.startsWith(path.basename(FINAL) + '.making-') && !name.startsWith(path.basename(FINAL) + '.was-')) continue;
  const old = path.join(path.dirname(FINAL), name);
  const at = await stat(old).then(
    (x) => x.mtimeMs,
    () => Date.now(),
  );
  if (Date.now() - at > 10 * 60000) await rm(old, { recursive: true, force: true });
}
await rm(OUT, { recursive: true, force: true });
await mkdir(OUT, { recursive: true });
for (const f of [...PAGES, ...RUNNER])
  await cp(path.join(ROOT, f), path.join(OUT, f), {
    recursive: true,
    filter: (src) => !/[\\/]runner[\\/]owner\.mjs$/.test(src) && !/[\\/]\.[^\\/]+$/.test(src),
  }); // the owner's panel does not ship
// THE PUBLISHER'S OWN VALUES (.owner/, which git never sees): the plans, the codes, the Client ID and the switches they set go into
// the bundle in place of the source's neutral ones. With no such folder the bundle is the source as it is. FO_NO_OWNER=1 leaves them out.
const OWNER = path.join(REPO_ROOT, '.owner');
const owned = [];
if (process.env.FO_NO_OWNER !== '1')
  for (const name of ['billing.js', 'github.js', 'product.js', 'pulse.js'])
    if (
      await stat(path.join(OWNER, name)).then(
        (s) => s.isFile(),
        () => false,
      )
    ) {
      await cp(path.join(OWNER, name), path.join(OUT, 'js', name));
      owned.push(name);
    }
// the Android app, when it has been built (node src/android/build.mjs): the app itself ships, never its source or its signing key
const APK = path.join(ROOT, 'android', 'familyoffice.apk');
const hasApp = await stat(APK).then(
  (s) => s.isFile(),
  () => false,
);
if (hasApp) {
  await mkdir(path.join(OUT, 'android'), { recursive: true });
  await cp(APK, path.join(OUT, 'android', 'familyoffice.apk'));
}

// THE SWARM'S DASHBOARD, AS IT STANDS NOW. Its own tool lays out what its checkout has committed, starts that dashboard on
// this machine for a moment, takes the page and what the page reads, and writes the page, The Swarm's files with a list of
// their own, and its launcher. It is made FIRST, into a folder of its own, and put into the bundle last (after the
// manifest: see the top), because the pages have a button to it in their header and a bundle without it has no such
// button. The same rules hold for it as for everything here: no root-absolute path in the page, so that it works under
// any address, and no file a gateway will not serve.
// A SWARM THAT CANNOT BE TAKEN NEVER STOPS THIS APP'S OWN BUNDLE: the bundle is made without it, and its last line says why.
const SWARM = process.env.SWARM ? path.resolve(process.env.SWARM) : path.resolve(REPO_ROOT, '..', 'TheSwarm');
const SNAPSHOT = path.join(SWARM, 'ui', 'snapshot.py');
let swarm = 'no Swarm (no checkout of it beside this one)';
let swarmAt = null;
if (process.env.FO_NO_SWARM === '1') swarm = 'no Swarm (FO_NO_SWARM=1)';
else if (
  await stat(SNAPSHOT).then(
    (s) => s.isFile(),
    () => false,
  )
) {
  const to = path.join(await mkdtemp(path.join(os.tmpdir(), 'fo-swarm-')), 'TheSwarm');
  const made = spawnSync(
    'python3',
    [SNAPSHOT, to, '--root', SWARM, ...(process.env.SWARM_WORKTREE === '1' ? ['--worktree'] : [])],
    { encoding: 'utf8', timeout: 300000 },
  );
  let why = '';
  if (made.status !== 0)
    why = String(made.stderr || made.stdout || made.error || 'no reason given')
      .trim()
      .split('\n')
      .pop()
      .slice(0, 160);
  else {
    const page = await readFile(path.join(to, 'index.html'), 'utf8');
    const theirs = (await walk(to)).map((f) => path.relative(path.dirname(to), f).split(path.sep).join('/'));
    if (page.split('\n').some((line) => ABSOLUTE.some((re) => re.test(line))))
      why = 'its page reaches for root-absolute paths';
    else if (theirs.some((f) => UNSERVED.test(f))) why = 'it holds a file a gateway will not serve';
    else {
      swarmAt = to;
      swarm =
        'The Swarm at TheSwarm/ (' +
        theirs.length +
        (process.env.SWARM_WORKTREE === '1' ? ' files, as they are in its folder)' : ' files, as it is committed)');
    }
  }
  if (!swarmAt) {
    swarm = 'WITHOUT The Swarm: ' + why;
    await rm(path.dirname(to), { recursive: true, force: true });
  }
}
if (!swarmAt) {
  const home = path.join(OUT, 'index.html');
  const page = await readFile(home, 'utf8');
  await writeFile(home, page.replace(/^[ \t]*<a [^>]*data-swarm-link[^>]*>[^<]*<\/a>\n/m, ''));
}

const files = await walk(OUT);
const bad = [];
const list = [];
let bytes = 0;
for (const f of files) {
  const rel = path.relative(OUT, f).split(path.sep).join('/');
  const buf = await readFile(f);
  bytes += buf.length;
  list.push({ path: rel, bytes: buf.length, sha256: createHash('sha256').update(buf).digest('hex') });
  if (NOT_PAGES.test(rel) || !/\.(html|css|js|mjs)$/.test(rel)) continue;
  buf
    .toString('utf8')
    .split('\n')
    .forEach((line, i) => {
      if (ABSOLUTE.some((re) => re.test(line))) bad.push(rel + ':' + (i + 1) + '  ' + line.trim().slice(0, 100));
    });
}
const unserved = list.filter((f) => UNSERVED.test(f.path)).map((f) => f.path);
if (unserved.length) {
  console.error(
    'REFUSED: a gateway will not serve these, and an install would stop at them:\n  ' + unserved.join('\n  '),
  );
  await rm(OUT, { recursive: true, force: true });
  await rm(FINAL, { recursive: true, force: true });
  process.exit(1);
}
if (bad.length) {
  console.error('REFUSED: root-absolute paths would break the site off its own root:\n  ' + bad.join('\n  '));
  await rm(OUT, { recursive: true, force: true });
  await rm(FINAL, { recursive: true, force: true });
  process.exit(1);
}
for (const need of [
  'server.mjs',
  'myfamilyoffice.sh',
  'myfamilyoffice.ps1',
  'myfamilyoffice.mjs',
  'runner/index.mjs',
  'js/alive.js',
  'start.html',
])
  if (!list.some((f) => f.path === need)) {
    console.error('REFUSED: the bundle is missing ' + need);
    await rm(OUT, { recursive: true, force: true });
    process.exit(1);
  }
// the version is the content: the same files always give the same version, and so the same manifest and the same IPFS address
const version = createHash('sha256')
  .update(list.map((f) => f.path + ':' + f.sha256).join('\n'))
  .digest('hex')
  .slice(0, 12);
await writeFile(
  path.join(OUT, 'manifest.json'),
  JSON.stringify({ app: 'familyoffice', version, files: list }, null, 1),
);
await writeFile(path.join(OUT, '.nojekyll'), ''); // GitHub Pages: serve the folder as it is

// (The Swarm, made above, goes in now: after the manifest, which it is not on)
if (swarmAt) {
  await cp(swarmAt, path.join(OUT, 'TheSwarm'), { recursive: true });
  await rm(path.dirname(swarmAt), { recursive: true, force: true });
}
// finished: it takes the place of the bundle that was there, whole
const WAS = FINAL + '.was-' + process.pid;
await rename(FINAL, WAS).catch(() => {});
await rename(OUT, FINAL);
await rm(WAS, { recursive: true, force: true });
console.log(
  (process.env.FO_OUT ? FINAL + '/: ' : 'dist/: ') +
    (list.length + 1) +
    ' files, ' +
    Math.round(bytes / 1024) +
    ' KB, version ' +
    version +
    ', pages and runner' +
    (hasApp ? ' and the Android app' : ' (no Android app: it has not been built)') +
    ', no root-absolute paths' +
    (owned.length ? ", with the publisher's own " + owned.join(', ') : '') +
    '; ' +
    swarm,
);
