// Admin review of flagged and pending videos.
import { supabase } from '@/lib/supabase';

export type ReviewList = 'flagged' | 'pending' | 'approved' | 'rejected';
export type ReviewItem = {
  video_id: string; title: string | null; description: string | null; hashtags: string[] | null;
  location_name: string | null; location_city: string | null;
  video_url: string | null; watermarked_video_url: string | null; thumbnail_url: string | null;
  uploaded_at: string; moderation_status: string; moderation_error: string | null; moderation_attempts: number;
  review_status: string | null; categories: string[] | null; reason: string | null; confidence: number | null;
  flagged_at: string | null; reviewed_at: string | null; reviewed_by: string | null; admin_note: string | null;
  storage_deleted_at: string | null; storage_error: string | null;
  uploader_username: string | null; uploader_name: string | null; uploader_email: string | null; uploader_type: string | null;
};
export type ReviewPage = { items: ReviewItem[]; counts: { flagged: number; pending: number }; hasMore: boolean };

export const CATEGORY_LABELS: Record<string, string> = {
  violence: 'Violence', political: 'Political', not_nightlife: 'Not nightlife', other_unsafe: 'Unsafe',
  low_confidence: 'Unsure', no_frames: 'No frames to check', check_failed: 'Check failed',
};

export async function isModerationAdmin(): Promise<boolean> {
  const { data, error } = await supabase.rpc('is_moderation_admin');
  return !error && data === true;
}

export async function loadReviewList(list: ReviewList, offset = 0): Promise<ReviewPage> {
  const { data, error } = await supabase.rpc('moderation_review_queue', { view: list, page_size: 20, page_offset: offset });
  if (error) throw new Error(error.code === '42501' ? 'Your account is not a moderation admin.' : error.message || 'The list could not be loaded.');
  return data as ReviewPage;
}

/** Approve releases the video to all feeds; reject hides it for everyone and deletes its files. */
export async function decide(videoId: string, decision: 'approve' | 'reject', note?: string): Promise<{ status: string; filesDeleted?: boolean }> {
  const { data, error } = await supabase.functions.invoke('moderation-admin', { body: { action: decision, videoId, note: note?.trim() || undefined } });
  if (error) {
    let message = 'The decision could not be saved. Please try again.';
    try {
      const body = await (error as { context?: Response }).context?.json();
      if (body?.error) message = body.error;
    } catch { /* keep the generic message */ }
    throw new Error(message);
  }
  return data;
}

/** The URL to play: the original upload, or the watermarked copy if that is all there is. */
export function playableUrl(item: Pick<ReviewItem, 'video_url' | 'watermarked_video_url'>): string | null {
  const pick = (item.video_url || '').trim() || (item.watermarked_video_url || '').trim();
  if (!pick) return null;
  return /^https?:\/\//i.test(pick) ? pick : supabase.storage.from('videos').getPublicUrl(pick).data.publicUrl;
}
