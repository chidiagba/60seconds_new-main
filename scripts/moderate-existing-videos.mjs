#!/usr/bin/env node
// One-off backfill: checks every video uploaded before content moderation existed.
//
// It extracts frames with ffmpeg on the machine running the script (more reliable
// than frames from the app), stores them for the moderate-video function, and asks
// it to decide. Approved videos stay public; the rest become 'flagged' and appear in
// public.flagged_videos for an admin.
//
// Requirements: Node 18+, ffmpeg and ffprobe on PATH, and these environment variables:
//   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, MODERATION_WORKER_SECRET
//
// Usage:
//   node scripts/moderate-existing-videos.mjs --dry-run      # count what would be checked
//   node scripts/moderate-existing-videos.mjs --limit 20     # try a small batch first
//   node scripts/moderate-existing-videos.mjs                # check everything
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { createClient } from '@supabase/supabase-js';

const run = promisify(execFile);
const FRAME_COUNT = 6;
const CONCURRENCY = 2;

export function frameTimesSeconds(durationSeconds, count = FRAME_COUNT) {
  const duration = durationSeconds > 0 ? durationSeconds : 60;
  if (count <= 1) return [duration / 2];
  return Array.from({ length: count }, (_, index) => Number((duration * (0.05 + (0.9 * index) / (count - 1))).toFixed(2)));
}

export async function extractFrames(source, outDir, count = FRAME_COUNT) {
  let duration = 0;
  try {
    const { stdout } = await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', source], { timeout: 60_000 });
    duration = Number.parseFloat(stdout.trim()) || 0;
  } catch { /* unknown duration: sample the first minute */ }
  const frames = [];
  for (const [index, time] of frameTimesSeconds(duration, count).entries()) {
    const file = path.join(outDir, `${String(index).padStart(2, '0')}.jpg`);
    try {
      await run('ffmpeg', ['-v', 'error', '-y', '-ss', String(time), '-i', source, '-frames:v', '1',
        '-vf', "scale='min(768,iw)':-2", '-q:v', '4', file], { timeout: 120_000 });
      frames.push(file);
    } catch { /* past the end of a short clip */ }
  }
  return frames;
}

function readArgs(argv) {
  const limitIndex = argv.indexOf('--limit');
  const limit = limitIndex >= 0 ? Number.parseInt(argv[limitIndex + 1], 10) : Infinity;
  return { dryRun: argv.includes('--dry-run'), limit: Number.isFinite(limit) && limit > 0 ? limit : Infinity };
}

async function main() {
  const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, MODERATION_WORKER_SECRET } = process.env;
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY || !MODERATION_WORKER_SECRET) {
    console.error('Set SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and MODERATION_WORKER_SECRET first.');
    process.exit(1);
  }
  const { dryRun, limit } = readArgs(process.argv.slice(2));
  const db = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

  const { count, error: countError } = await db.from('videos').select('id', { count: 'exact', head: true }).eq('moderation_status', 'legacy');
  if (countError) throw countError;
  console.log(`${count} existing video(s) still need checking.`);
  if (dryRun || !count) return;

  const totals = { approved: 0, flagged: 0, retry: 0, skipped: 0 };
  let processed = 0;
  const seen = new Set();

  const checkOne = async video => {
    const workDir = await mkdtemp(path.join(tmpdir(), 'moderate-'));
    try {
      const frames = video.video_url ? await extractFrames(video.video_url, workDir) : [];
      for (const file of frames) {
        const { error } = await db.storage.from('moderation-frames')
          .upload(`${video.id}/${path.basename(file)}`, await readFile(file), { contentType: 'image/jpeg', upsert: true });
        if (error) throw error;
      }
      const response = await fetch(`${SUPABASE_URL}/functions/v1/moderate-video`, {
        method: 'POST',
        headers: { authorization: `Bearer ${MODERATION_WORKER_SECRET}`, 'content-type': 'application/json' },
        body: JSON.stringify({ videoId: video.id, includeLegacy: true }),
        signal: AbortSignal.timeout(120_000),
      });
      const body = await response.json().catch(() => ({}));
      const status = response.ok ? body.status : 'retry';
      const key = status === 'approved' ? 'approved' : status === 'flagged' ? 'flagged' : status === 'pending' || status === 'retry' ? 'retry' : 'skipped';
      totals[key] += 1;
      console.log(`${video.id}  ${frames.length} frame(s)  ${status || response.status}`);
    } catch (error) {
      totals.retry += 1;
      console.warn(`${video.id}  failed: ${error.message}`);
    } finally {
      await rm(workDir, { recursive: true, force: true });
    }
  };

  while (processed < limit) {
    const { data: page, error } = await db.from('videos').select('id,video_url')
      .eq('moderation_status', 'legacy').order('created_at').limit(50);
    if (error) throw error;
    // Videos that keep failing stay 'legacy'; skip them so the loop always ends.
    const todo = (page || []).filter(video => !seen.has(video.id)).slice(0, limit - processed);
    if (!todo.length) break;
    todo.forEach(video => seen.add(video.id));
    for (let i = 0; i < todo.length; i += CONCURRENCY) {
      await Promise.all(todo.slice(i, i + CONCURRENCY).map(checkOne));
    }
    processed += todo.length;
  }
  console.log(`Done: ${totals.approved} approved, ${totals.flagged} flagged, ${totals.retry} to retry, ${totals.skipped} skipped.`);
  if (totals.retry) console.log('Run the script again to retry the failures.');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch(error => { console.error(error); process.exit(1); });
}
