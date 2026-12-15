import { logger } from '@/lib/logger';
import * as VideoThumbnails from 'expo-video-thumbnails';
import { Alert } from 'react-native';
import { supabase } from '@/lib/supabase';
import { readUriAsArrayBuffer } from '@/utils/media-upload';

const FRAME_COUNT = 6;
const IMAGE_EXTENSIONS = ['jpg', 'jpeg', 'png', 'webp'] as const;

export type ModerationStatus = 'pending' | 'approved' | 'flagged' | 'removed' | 'legacy';

/** Spread frames from 5% to 95% of the clip so the start, middle and end are all seen. */
export function moderationFrameTimes(durationMs: number | null | undefined, count = FRAME_COUNT): number[] {
  const duration = durationMs && durationMs > 0 ? durationMs : 60_000;
  if (count <= 1) return [Math.round(duration / 2)];
  return Array.from({ length: count }, (_, index) => Math.round(duration * (0.05 + (0.9 * index) / (count - 1))));
}

/**
 * Sends still frames of a just-uploaded video for the content check, then asks the
 * moderate-video function to run it. Every failure is safe: the video simply stays
 * pending (visible only to the uploader) and the scheduled sweep finishes the check.
 */
export async function submitVideoForModeration(input: {
  videoId: string;
  localUri: string;
  durationMs?: number | null;
}): Promise<ModerationStatus> {
  // While moderation is paused nothing is checked, so do not upload frames.
  try {
    const { data: enabled, error } = await supabase.rpc('video_moderation_enabled');
    if (!error && enabled === false) return 'approved';
  } catch {
    // Unknown: carry on; the server decides anyway.
  }
  let uploaded = 0;
  for (const [index, time] of moderationFrameTimes(input.durationMs).entries()) {
    try {
      const frame = await VideoThumbnails.getThumbnailAsync(input.localUri, { time, quality: 0.5 });
      const { arrayBuffer } = await readUriAsArrayBuffer(frame.uri, {
        allowedExtensions: IMAGE_EXTENSIONS,
        fallbackExtension: 'jpg',
      });
      const { error } = await supabase.storage
        .from('moderation-frames')
        .upload(`${input.videoId}/${String(index).padStart(2, '0')}.jpg`, arrayBuffer, { contentType: 'image/jpeg', upsert: false });
      if (error) throw error;
      uploaded += 1;
    } catch (error) {
      // A frame past the end of a short clip, or a flaky connection; the rest still count.
      logger.warn('[Moderation] Could not send a frame:', error);
    }
  }

  try {
    const { data, error } = await supabase.functions.invoke('moderate-video', { body: { videoId: input.videoId } });
    if (error) throw error;
    return (data?.status as ModerationStatus) || 'pending';
  } catch (error) {
    logger.warn(`[Moderation] Check request failed after ${uploaded} frame(s); the sweep will retry:`, error);
    return 'pending';
  }
}

/** Runs the check in the background and tells the uploader if their video needs review. */
export function startVideoModerationAfterUpload(input: { videoId: string; localUri: string; durationMs?: number | null }) {
  void submitVideoForModeration(input).then(status => {
    if (status === 'flagged') {
      Alert.alert(
        'Video under review',
        'Your video is waiting for a content review. It is visible only to you until our team reviews it.'
      );
    }
  });
}
