import * as FileSystem from "expo-file-system/legacy";

import { Platform } from 'react-native';
import { Buffer } from 'buffer';
import { supabase } from '@/lib/supabase';

const stripUriDecoration = (uri: string) => uri.split("?")[0]?.split("#")[0] ?? uri;

export const getSafeFileExtension = (
  uri: string,
  allowedExtensions: readonly string[],
  fallbackExtension: string
) => {
  const cleanUri = stripUriDecoration(uri);
  const lastSegment = cleanUri.split("/").pop() ?? "";
  const match = lastSegment.match(/\.([a-z0-9]+)$/i);
  const extension = match?.[1]?.toLowerCase();

  if (extension && allowedExtensions.includes(extension)) {
    return extension;
  }

  return fallbackExtension;
};

const ensureReadableUri = async (uri: string, extension: string) => {
  if (
    !uri.startsWith("content://") &&
    !uri.startsWith("ph://") &&
    !uri.startsWith("assets-library://")
  ) {
    return uri;
  }

  const cacheDirectory = FileSystem.cacheDirectory;
  if (!cacheDirectory) {
    throw new Error("Local cache directory is unavailable.");
  }

  const targetUri = `${cacheDirectory}upload_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${extension}`;
  await FileSystem.copyAsync({ from: uri, to: targetUri });
  return targetUri;
};

export const readUriAsArrayBuffer = async (
  uri: string,
  options: {
    allowedExtensions: readonly string[];
    fallbackExtension: string;
  }
) => {
  const extension = getSafeFileExtension(uri, options.allowedExtensions, options.fallbackExtension);
  const readableUri = await ensureReadableUri(uri, extension);

  try {
    const response = await fetch(readableUri);
    if (!response.ok) {
      throw new Error(`Fetch failed with status ${response.status}`);
    }

    return {
      arrayBuffer: await response.arrayBuffer(),
      extension,
      readableUri,
    };
  } catch (fetchError) {
    try {
      const base64 = await FileSystem.readAsStringAsync(readableUri, {
        encoding: FileSystem.EncodingType.Base64,
      });

      return {
        arrayBuffer: Uint8Array.from(Buffer.from(base64, "base64")).buffer,
        extension,
        readableUri,
      };
    } catch (fileSystemError) {
      const message = fetchError instanceof Error ? fetchError.message : String(fetchError);
      const fallbackMessage =
        fileSystemError instanceof Error ? fileSystemError.message : String(fileSystemError);
      throw new Error(`Unable to read media for upload. ${message}. ${fallbackMessage}`);
    }
  }
};

/** Native binary PUT streams from disk without a JavaScript copy of the video. */
export async function uploadVideoFromUri(uri: string, fileName: string, contentType: string) {
  if (Platform.OS === 'web') {
    const response = await fetch(uri);
    if (!response.ok) throw new Error('Unable to read selected video');
    const { data, error } = await supabase.storage.from('videos').upload(fileName, await response.blob(), { contentType, upsert: false });
    if (error) throw error;
    return data;
  }
  const extension = getSafeFileExtension(fileName, ['mp4','mov','m4v','webm'], 'mp4');
  const readableUri = await ensureReadableUri(uri, extension);
  try {
    const { data, error } = await supabase.storage.from('videos').createSignedUploadUrl(fileName);
    if (error) throw error;
    const result = await FileSystem.uploadAsync(data.signedUrl, readableUri, {
      httpMethod: 'PUT', uploadType: FileSystem.FileSystemUploadType.BINARY_CONTENT,
      headers: { 'Content-Type': contentType, 'cache-control': 'max-age=3600', 'x-upsert': 'false' },
    });
    if (result.status < 200 || result.status >= 300) throw new Error(`Video upload failed (${result.status}). Please retry.`);
    return { path: data.path };
  } finally {
    if (readableUri !== uri) await FileSystem.deleteAsync(readableUri, { idempotent: true }).catch(() => {});
  }
}
