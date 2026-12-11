import { workerAuthorized } from '../_shared/worker-auth.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { buildMessages, chunk, settle, type ExpoTicket, type PushJob } from './push-batch.ts';

const EXPO_URL = 'https://exp.host/--/api/v2/push/send';
const ROUNDS = 4; // up to 4 × 500 jobs per run; the scheduler calls again every minute

// Invoke from a protected scheduler; never expose this credential in the app.
Deno.serve(async (req) => {
  if (!await workerAuthorized(req, Deno.env.get('PUSH_WORKER_SECRET'))) return new Response('Unauthorized', { status: 401 });
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const accessToken = Deno.env.get('EXPO_ACCESS_TOKEN');
  let delivered = 0, retried = 0, removedDevices = 0;

  for (let round = 0; round < ROUNDS; round++) {
    const { data: claimed, error } = await db.rpc('claim_push_jobs', { batch_size: 500 });
    if (error) return new Response('Queue unavailable', { status: 500 });
    const jobs = (claimed ?? []) as PushJob[];
    if (!jobs.length) break;

    const userIds = [...new Set(jobs.map((j) => j.user_id))];
    const tokensByUser = new Map<string, string[]>();
    for (const ids of chunk(userIds, 200)) {
      const { data: devices, error: deviceError } = await db.from('push_devices').select('user_id, token').in('user_id', ids);
      if (deviceError) return new Response('Devices unavailable', { status: 500 }); // claims expire; jobs are retried
      for (const d of devices ?? []) tokensByUser.set(d.user_id, [...(tokensByUser.get(d.user_id) ?? []), d.token]);
    }

    const { messages, owners } = buildMessages(jobs, tokensByUser);
    const tickets: (ExpoTicket | undefined)[] = new Array(messages.length);
    let offset = 0;
    for (const batch of chunk(messages)) {
      const start = offset;
      offset += batch.length;
      try {
        const response = await fetch(EXPO_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}) },
          body: JSON.stringify(batch),
        });
        const result = await response.json().catch(() => null);
        if (response.ok && Array.isArray(result?.data)) result.data.forEach((t: ExpoTicket, i: number) => { tickets[start + i] = t; });
      } catch { /* leave these tickets empty: their jobs are retried */ }
    }

    const outcome = settle(jobs, owners, tickets);
    if (outcome.deadTokens.length) {
      await db.from('push_devices').delete().in('token', outcome.deadTokens);
      removedDevices += outcome.deadTokens.length;
    }
    for (const ids of chunk(outcome.delivered, 200)) {
      await db.from('push_outbox').update({ delivered_at: new Date().toISOString() }).in('id', ids);
    }
    // Retried jobs stay claimed for 2 minutes, so a failing phone is not hammered within one run.
    delivered += outcome.delivered.length;
    retried += outcome.retry.length;
    if (jobs.length < 500) break;
  }
  return Response.json({ delivered, retried, removedDevices });
});
