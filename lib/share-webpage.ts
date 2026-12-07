import { Platform, Share } from 'react-native';
import * as Clipboard from 'expo-clipboard';

export type WebpageShare = { title: string; url: string; username?: string | null; location?: string | null; date?: string | null; description?: string | null };
export function webpageShareMessage(page: WebpageShare) {
  const username = page.username?.replace(/^@+/, '');
  const description = page.description?.trim() || '';
  return [
    `🎉 ${page.title}`, username ? `👤 Uploaded by @${username}` : null,
    page.location ? `📍 ${page.location}` : null, page.date ? `🗓️ ${page.date}` : null,
    description.length > 140 ? `${description.slice(0, 137)}...` : description || null,
    `🔗 ${page.url}`,
  ].filter(Boolean).join('\n');
}
/** The same public event-page payload for home and Discover, on both native platforms. */
export async function shareWebpage(page: WebpageShare): Promise<boolean> {
  const message = webpageShareMessage(page);
  try {
    if (Platform.OS === 'web') {
      if (typeof navigator !== 'undefined' && navigator.share) {
        await navigator.share({ title: page.title, text: message, url: page.url });
      } else await Clipboard.setStringAsync(page.url);
      return true;
    }
    const result = await Share.share({ title: page.title, message, url: page.url });
    return result.action !== Share.dismissedAction;
  } catch (error) {
    if ((error as Error)?.name === 'AbortError') return false;
    throw error;
  }
}

export const instagramStoriesAppId = () => (typeof process !== 'undefined' && process.env.EXPO_PUBLIC_FACEBOOK_APP_ID) || '';
export const canShareWebpageToInstagramStory = () => Platform.OS !== 'web' && !!instagramStoriesAppId();

/** Opens the Story composer; the user adds the copied URL with Instagram's Link sticker. */
export async function shareWebpageToInstagramStory(
  page: WebpageShare, backgroundImageUrl: string | undefined,
  deps: { ShareOpen: any; FileSystem: any },
): Promise<boolean> {
  if (!canShareWebpageToInstagramStory()) return false;
  await Clipboard.setStringAsync(page.url);
  let backgroundImage: string | undefined;
  if (backgroundImageUrl && /^https:\/\//i.test(backgroundImageUrl)) {
    const target = `${deps.FileSystem.cacheDirectory}ig_story_${Date.now()}.jpg`;
    try {
      const result = await deps.FileSystem.downloadAsync(backgroundImageUrl, target);
      if (result.status === 200) backgroundImage = result.uri;
      else await deps.FileSystem.deleteAsync(target, { idempotent: true });
    } catch { /* A color background remains usable when the thumbnail is unavailable. */ }
  }
  const result = await deps.ShareOpen.shareSingle({
    social: deps.ShareOpen.Social.INSTAGRAM_STORIES, appId: instagramStoriesAppId(),
    ...(backgroundImage ? { backgroundImage } : { backgroundTopColor: '#111111', backgroundBottomColor: '#7C3AED' }),
    attributionURL: page.url, failOnCancel: false,
  });
  if (result?.success === false && result?.message && !/cancel|dismiss/i.test(String(result.message))) {
    throw new Error(String(result.message));
  }
  return result?.dismissedAction !== true && result?.success !== false;
}
