// Turns claimed outbox jobs into Expo push messages and reads Expo's answers back per job.
export type PushJob = { id: string; user_id: string; title: string; body: string; data: Record<string, unknown> | null; category?: string | null };
export type ExpoMessage = {
  to: string; title: string; body: string; data: Record<string, unknown>;
  sound: 'default'; priority: 'high'; channelId: string;
};
export type ExpoTicket = { status?: string; details?: { error?: string } };

/** Android channels the app creates, one per notification setting, so people can also mute them from system settings. */
export const CHANNELS = ['social', 'messages', 'sales', 'purchases', 'event_updates'] as const;
export const EXPO_BATCH = 100; // Expo accepts at most 100 messages per request.

export function channelFor(job: PushJob): string {
  const category = job.category ?? (typeof job.data?.category === 'string' ? job.data.category : '');
  return (CHANNELS as readonly string[]).includes(category) ? category : 'default';
}

/** One message per (job, device); `owners[i]` says which job and token message i belongs to. */
export function buildMessages(jobs: PushJob[], tokensByUser: Map<string, string[]>) {
  const messages: ExpoMessage[] = [];
  const owners: { jobId: string; token: string }[] = [];
  for (const job of jobs) {
    for (const token of tokensByUser.get(job.user_id) ?? []) {
      messages.push({
        to: token, title: job.title, body: job.body, data: { ...(job.data ?? {}), pushId: job.id },
        sound: 'default', priority: 'high', channelId: channelFor(job),
      });
      owners.push({ jobId: job.id, token });
    }
  }
  return { messages, owners };
}

export function chunk<T>(items: T[], size = EXPO_BATCH): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/**
 * A job is done when every device either accepted it or no longer exists.
 * A job whose request failed, or with a device that answered with another error, is retried later.
 * Users with no registered phone are done too: there is nothing to send them.
 */
export function settle(jobs: PushJob[], owners: { jobId: string; token: string }[], tickets: (ExpoTicket | undefined)[]) {
  const retry = new Set<string>();
  const deadTokens = new Set<string>();
  owners.forEach((owner, i) => {
    const ticket = tickets[i];
    if (ticket?.status === 'ok') return;
    if (ticket?.details?.error === 'DeviceNotRegistered') { deadTokens.add(owner.token); return; }
    retry.add(owner.jobId);
  });
  const delivered = jobs.map((j) => j.id).filter((id) => !retry.has(id));
  return { delivered, retry: [...retry], deadTokens: [...deadTokens] };
}
