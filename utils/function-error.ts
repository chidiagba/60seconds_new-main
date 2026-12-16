/**
 * The reason a Supabase Edge Function gave for failing. When a function answers with a non-2xx
 * status, supabase-js returns `data: null` and a generic "Edge Function returned a non-2xx status
 * code" error; the function's own explanation is in the response body.
 */
export async function functionErrorMessage(error: unknown, data: unknown, fallback: string): Promise<string> {
  const pick = (body: any): string | null => {
    if (!body || typeof body !== 'object') return null;
    const value = body.verificationReason || body.error || body.message;
    return typeof value === 'string' && value.trim() ? value.trim() : null;
  };
  const fromData = pick(data);
  if (fromData) return fromData;
  const context = (error as { context?: { clone?: () => Response; json?: () => Promise<unknown> } } | null)?.context;
  if (context) {
    try {
      const body = typeof context.clone === 'function' ? await context.clone().json() : await context.json?.();
      const fromBody = pick(body);
      if (fromBody) return fromBody;
    } catch { /* not JSON */ }
  }
  const message = (error as { message?: string } | null)?.message;
  return message && !/non-2xx status code/i.test(message) ? message : fallback;
}
