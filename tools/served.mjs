// served.mjs - IS EVERY FILE OF A PUBLISHED SITE REALLY SERVED? Asks a site, through its own address, for every file on
// its lists: this app's (manifest.json) and, where the site carries it, The Swarm's (TheSwarm/manifest.json), and the
// pages and launchers beside them. It checks each file's SHA-256 against its list.
//   node tools/served.mjs https://name.eth.limo/        (the default is this app's published address)
// WHY. A pin can hold a file that the name's gateway will not serve: eth.limo answers 502 for a file called package.json
// (and package.json.txt), and 404 for anything in a folder called bin, whatever the pin holds. Only asking through the
// name finds that out; the bundle's own rule (tools/bundle.mjs UNSERVED) holds what has been found so far. A freshly
// pinned bundle also takes a while to arrive: a file that is 404 now and served a few minutes later was that.
// It changes nothing anywhere. It ends with 0 where every file was served as listed, 1 where not.
import { createHash } from 'node:crypto';

const site = (process.argv[2] || 'https://myfamilyoffice.eth.limo/').replace(/\/*$/, '/');
const sha = (buf) => createHash('sha256').update(buf).digest('hex');
const get = async (rel) => {
  try {
    const r = await fetch(site + rel.split('/').map(encodeURIComponent).join('/'), {
      signal: AbortSignal.timeout(60000),
      redirect: 'follow',
    });
    return { status: r.status, body: r.ok ? Buffer.from(await r.arrayBuffer()) : null };
  } catch (e) {
    return { status: 0, body: null, why: String((e && e.message) || e) };
  }
};
// several at a time, so that two hundred files do not take two hundred turns
async function each(list, fn, at = 8) {
  const out = new Array(list.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: at }, async () => {
      while (next < list.length) {
        const i = next++;
        out[i] = await fn(list[i]);
      }
    }),
  );
  return out;
}

const wanted = []; // { ask, sha256? , of }
const man = await get('manifest.json');
if (!man.body) {
  console.error(site + 'manifest.json answered ' + man.status + ': that address does not serve this app.');
  process.exit(1);
}
const mine = JSON.parse(man.body.toString('utf8'));
for (const f of mine.files) wanted.push({ ask: f.path, sha256: f.sha256, of: 'this app' });
for (const page of ['index.html', 'start.html', 'myfamilyoffice.sh', 'myfamilyoffice.mjs'])
  if (!wanted.some((w) => w.ask === page)) wanted.push({ ask: page, of: 'this app' });
const theirs = await get('TheSwarm/manifest.json');
let swarm = 'no Swarm on this site';
if (theirs.body) {
  const m = JSON.parse(theirs.body.toString('utf8'));
  swarm = 'The Swarm, version ' + m.version;
  for (const f of m.files) wanted.push({ ask: 'TheSwarm/' + f.from, sha256: f.sha256, of: 'The Swarm' });
  for (const page of ['TheSwarm/index.html', 'TheSwarm/theswarm.sh', 'TheSwarm/theswarm.mjs'])
    wanted.push({ ask: page, of: 'The Swarm' });
}

const got = await each(wanted, async (w) => {
  const r = await get(w.ask);
  if (!r.body) return { ...w, bad: 'answered ' + (r.status || 'nothing' + (r.why ? ' (' + r.why + ')' : '')) };
  if (w.sha256 && sha(r.body) !== w.sha256) return { ...w, bad: 'is served, and is not the file its list names' };
  return w;
});
const bad = got.filter((g) => g.bad);
console.log(
  site +
    ': this app, version ' +
    mine.version +
    '; ' +
    swarm +
    '. ' +
    (got.length - bad.length) +
    ' of ' +
    got.length +
    ' files served as listed.',
);
for (const b of bad) console.log('  ' + b.ask + ' ' + b.bad);
if (bad.length)
  console.log(
    'A file that is 404 just after a pin may only not have arrived yet: ask again in a few minutes. One that stays refused has a name the gateway will not serve.',
  );
process.exit(bad.length ? 1 : 0);
