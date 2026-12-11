// Which Storage object a video's URL points at, so a rejected video's files can be deleted.
// Only the uploader's own objects are ever touched: their folder in the "videos" bucket
// (<user id>/...) and their covers in "images" (thumbnails/<user id>_...). A URL an uploader
// pointed at someone else's file is skipped, so rejecting a video cannot delete other people's media.

export const DELETABLE_BUCKETS = ['videos', 'images'] as const;
export type StorageObject = { bucket: string; path: string };
export type VideoFile = { url: string; kind: 'video' | 'thumbnail' };

/**
 * Accepts the forms the app stores: a full public or signed Storage URL of this project,
 * or a bare object path (videos go in "videos", covers in "images").
 */
export function storageObject(file: VideoFile, projectUrl: string, ownerId: string): StorageObject | null {
  const object = locate(file, projectUrl);
  if (!object || !ownerId) return null;
  const parts = object.path.split('/');
  if (object.bucket === 'videos' && parts.length >= 2 && parts[0] === ownerId) return object;
  if (object.bucket === 'images' && parts.length === 2 && parts[0] === 'thumbnails' && parts[1].startsWith(`${ownerId}_`)) return object;
  return null;
}

function locate(file: VideoFile, projectUrl: string): StorageObject | null {
  const raw = (file.url || '').trim();
  if (!raw) return null;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(raw)) {
    const path = raw.replace(/^\/+/, '');
    if (!path || path.split('/').some(part => part === '..' || part === '.')) return null;
    return { bucket: file.kind === 'thumbnail' ? 'images' : 'videos', path };
  }
  let url: URL, project: URL;
  try { url = new URL(raw); project = new URL(projectUrl); } catch { return null; }
  if (url.host !== project.host) return null; // a link somewhere else is not ours to delete
  const match = url.pathname.match(/^\/storage\/v1\/(?:object|render\/image)\/(?:public|sign|authenticated)\/([^/]+)\/(.+)$/);
  if (!match) return null;
  const bucket = decodeURIComponent(match[1]);
  const path = match[2].split('/').map(decodeURIComponent).join('/');
  if (!(DELETABLE_BUCKETS as readonly string[]).includes(bucket)) return null;
  if (path.split('/').some(part => part === '..' || part === '.' || part === '')) return null;
  return { bucket, path };
}

/** Groups objects by bucket, without duplicates, for Storage's bulk remove. */
export function groupByBucket(files: VideoFile[], projectUrl: string, ownerId: string): Map<string, string[]> {
  const groups = new Map<string, string[]>();
  for (const file of files) {
    const object = storageObject(file, projectUrl, ownerId);
    if (!object) continue;
    const paths = groups.get(object.bucket) || [];
    if (!paths.includes(object.path)) paths.push(object.path);
    groups.set(object.bucket, paths);
  }
  return groups;
}
