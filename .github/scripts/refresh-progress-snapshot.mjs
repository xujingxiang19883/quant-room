import { appendFileSync, readFileSync, statSync, writeFileSync } from 'node:fs';

const publicURL = 'https://xujingxiang19883.github.io/quant-room/daily/progress-snapshot.js';
const cloudURL = 'https://quant-room-interview-practice-jx.xujingxiang1112.chatgpt.site/api/shared-daily-progress';
const prefix = 'const publicProgressSnapshot = ';
const [output, seed] = process.argv.slice(2);

function checkedIds(value) {
  if (!Array.isArray(value) || value.some(id => typeof id !== 'string' || !/^[a-z0-9-]{1,64}$/.test(id))) {
    throw new Error('Invalid shared progress response');
  }
  return [...new Set(value)].sort();
}

function parseSnapshot(text) {
  if (!text.trimEnd().startsWith(prefix) || !text.trimEnd().endsWith(';')) return null;
  const { capturedAt, done } = JSON.parse(text.trimEnd().slice(prefix.length, -1));
  if (!Number.isFinite(Date.parse(capturedAt))) return null;
  return { capturedAt, done:checkedIds(done) };
}

async function readPublic(url) {
  const response = await fetch(url, { cache:'no-store', signal:AbortSignal.timeout(20000) });
  if (!response.ok) throw new Error(`Snapshot refresh received HTTP ${response.status}`);
  return response.text();
}

function write(data) { writeFileSync(output, `${prefix}${JSON.stringify(data)};\n`); }

if (seed) {
  write({ capturedAt:statSync(seed).mtime.toISOString(), done:checkedIds(JSON.parse(readFileSync(seed)).done) });
} else {
  let published;
  try { published = parseSnapshot(await readPublic(`${publicURL}?check=${Date.now()}`)); } catch { published = null; }
  let next;
  try {
    const done = checkedIds(JSON.parse(await readPublic(cloudURL)).done);
    next = { capturedAt:new Date().toISOString(), done };
  } catch {
    console.warn('Live progress unavailable; retaining the last public snapshot.');
  }
  const changed = !!next && JSON.stringify(published?.done) !== JSON.stringify(next.done);
  if (changed) write(next);
  else if (published) write(published);
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `deploy=${process.env.GITHUB_EVENT_NAME !== 'schedule' || changed}\n`);
  }
}
