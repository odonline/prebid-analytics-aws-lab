// Step 2 (B3): compares what the emulator returned with the generated files: every attribute of
// every row, and the MD5 of every raw object (for these small uploads the ETag is the MD5).
// Called by step02-seed-load.ps1. Usage: node step02-seed-compare.mjs <seed-output> <now, epoch seconds>
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const [out, now] = [process.argv[2], Number(process.argv[3])];
const readJson = (name) => JSON.parse(readFileSync(join(out, name), 'utf8'));
const sorted = (v) => (v && typeof v === 'object' && !Array.isArray(v)
  ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])])) : v);
let failed = false;

// mayRemain: rows of this seed that expired after an earlier load. TTL has not deleted them yet.
function report(name, expected, actual, mayRemain = new Set()) {
  const missing = [...expected.keys()].filter((k) => !actual.has(k));
  const different = [...expected.keys()].filter((k) => actual.has(k) && actual.get(k) !== expected.get(k));
  const extra = [...actual.keys()].filter((k) => !expected.has(k) && !mayRemain.has(k));
  console.log(`${name}: ${expected.size} expected, ${missing.length} missing, ${different.length} different, ${extra.length} extra`);
  if (missing.length || different.length || extra.length) {
    failed = true;
    console.log(`  FAIL, first problem: ${[...missing, ...different, ...extra][0]}`);
  }
  if (extra.length) {
    console.log('  Extra data comes from another seed or base date, or from an interrupted step02-double-count.ps1.');
    console.log('  If you interrupted that script and did not generate again since, run it again: it cleans up.');
    console.log('  Otherwise run the delete and create scripts, then load again.');
  }
}

const byKey = (items) => new Map(items.map((i) => [`${i.pk.S} ${i.sk.S}`, JSON.stringify(sorted(i))]));
for (const name of ['sites', 'metrics']) {
  const generated = readFileSync(join(out, `${name}.jsonl`), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const isExpired = (i) => i.expiresAt && Number(i.expiresAt.N) <= now;
  report(name, byKey(generated.filter((i) => !isExpired(i))), byKey(readJson(`scan-${name}.json`).Items), new Set(byKey(generated.filter(isExpired)).keys()));
}

const files = readdirSync(join(out, 'raw'), { recursive: true }).map((f) => join('raw', f)).filter((f) => statSync(join(out, f)).isFile());
report('raw objects',
  new Map(files.map((f) => [f.replaceAll('\\', '/'), createHash('md5').update(readFileSync(join(out, f))).digest('hex')])),
  new Map((readJson('scan-raw.json') ?? []).map(([key, etag]) => [key, etag.replaceAll('"', '')])));
process.exit(failed ? 1 : 0);
