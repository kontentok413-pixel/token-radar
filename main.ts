// Token Radar entry point (Node 24, standard library only).
//
// Reads snapshot.json, scores every pre-token protocol with the calibrated category-median model in
// lib/model.ts, writes board.json and data.js, copies dashboard/ and screenshots/, validates every
// gate and revision-pass constraint, and writes dossier.json via vendor/makefun-board.ts.
//
// Run locally:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input /home/hatch/workspace/makefun/token-radar-01-kit/input/snapshot.json

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildRadar, dataScript, parseSnapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

/** Scorer caps and revision-pass validation thresholds. */
const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const SHOT_MIN_BYTES = 307_200; // 300 KiB (also >= 300,000 B)
const SHOT_MAX_BYTES = 350_000; // <= 350,000 B (also <= 350 KiB)
const SHOT_MAX_LONG = 1440;
const SHOT_MIN_SHORT = 800;
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;
const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const withEquals = process.argv.find((a) => a.startsWith(`--${name}=`));
  return withEquals === undefined ? fallback : withEquals.slice(name.length + 3);
}

/** Parse PNG IHDR width and height from raw file bytes. */
function pngDimensions(bytes: Buffer, fileLabel: string): { width: number; height: number } {
  if (bytes.length < 24 || !bytes.subarray(0, 8).equals(PNG_SIG) || bytes.toString('ascii', 12, 16) !== 'IHDR') {
    throw new Error(`${fileLabel} is not a valid PNG with an IHDR header`);
  }
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

/** Copy regular non-dot files from `from` to `to`. */
function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from).sort()) {
    if (name.startsWith('.')) continue;
    const path = join(from, name);
    if (!statSync(path).isFile()) continue;
    copyFileSync(path, join(to, name));
    copied.push(name);
  }
  return copied;
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`token radar: no snapshot at ${inputFile}: pass --input <snapshot.json|directory> or mount the sealed /input\n`);
  process.exit(2);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const { board, radar } = buildRadar(snapshot);
const issue = boardIssue(board, snapshot);
if (issue !== null) {
  process.stderr.write(`token radar: the model wrote a board the gate refuses: ${issue}\n`);
  process.exit(1);
}

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
writeFileSync(join(out, 'data.js'), dataScript(radar));

const dashFiles = copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
let dashBytes = 0;
for (const name of dashFiles) {
  const raw = readFileSync(join(out, 'dashboard', name));
  dashBytes += raw.length;
  const text = raw.toString('utf8');
  if (/https?:/i.test(text)) {
    process.stderr.write(`token radar: dashboard/${name} contains a forbidden http/https reference\n`);
    process.exit(1);
  }
}
if (dashBytes >= TEXT_MAX_BYTES) {
  process.stderr.write(`token radar: dashboard source is ${dashBytes} bytes, must be under ${TEXT_MAX_BYTES} bytes\n`);
  process.exit(1);
}

const shots = copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
const expectedShots = ['1-board.png', '2-detail.png', '3-filtered.png'];
if (shots.length !== expectedShots.length || expectedShots.some((s, i) => shots[i] !== s)) {
  process.stderr.write(`token radar: screenshots/ must contain exactly ${expectedShots.join(', ')} (found ${shots.join(', ') || 'none'})\n`);
  process.exit(1);
}
const shotSummary: string[] = [];
for (const name of shots) {
  if (!IMAGE_NAME.test(name)) {
    process.stderr.write(`token radar: screenshots/${name}: invalid image filename\n`);
    process.exit(1);
  }
  const buf = readFileSync(join(out, 'screenshots', name));
  const { width, height } = pngDimensions(buf, `screenshots/${name}`);
  const longSide = Math.max(width, height);
  const shortSide = Math.min(width, height);
  if (longSide > SHOT_MAX_LONG || shortSide < SHOT_MIN_SHORT) {
    process.stderr.write(`token radar: screenshots/${name} is ${width}x${height}; requires long <= ${SHOT_MAX_LONG}, short >= ${SHOT_MIN_SHORT}\n`);
    process.exit(1);
  }
  if (buf.length < SHOT_MIN_BYTES || buf.length > SHOT_MAX_BYTES) {
    process.stderr.write(`token radar: screenshots/${name} is ${buf.length} bytes; requires ${SHOT_MIN_BYTES}..${SHOT_MAX_BYTES} bytes\n`);
    process.exit(1);
  }
  shotSummary.push(`${name} (${width}x${height}, ${buf.length} B)`);
}

// Write dossier last so it matches the scorer's exact byte-for-byte check.
writeFileSync(
  join(out, 'dossier.json'),
  buildDossier(out, {
    text_max_bytes: TEXT_MAX_BYTES,
    screenshots: SCREENSHOT_CAPS,
    dashboard: { max_files: 400, max_bytes: 4_194_304 },
  }),
);

process.stdout.write(
  `token radar: ${snapshot.protocols.length} protocols, ${snapshot.watchlist.length} on the watchlist, ${board.length} rows scored (${radar.early_size} early, ${radar.live_size} live set aside)\n` +
    `token radar: dashboard ${dashFiles.length} files (${dashBytes} bytes), screenshots: ${shotSummary.join(', ')}\n` +
    `token radar: wrote ${join(out, 'board.json')}, ${join(out, 'data.js')}, ${join(out, 'dashboard')}, ${join(out, 'screenshots')} and ${join(out, 'dossier.json')}\n`,
);
