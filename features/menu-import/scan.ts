// Menu photos are read on the phone; no API key or photo upload is needed.
import * as ImagePicker from 'expo-image-picker';
import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo-modules-core';
import { parseMenuText, type MenuTextLine } from '@/utils/menu-ocr';
import type { ExtractedItem } from '@/utils/menu-import';

export const MAX_MENU_PHOTOS = 5;
export type ScannedMenu = { currency: string | null; items: ExtractedItem[]; notes: string | null };
const ocr = requireOptionalNativeModule<{ recognizeText(uri: string): Promise<MenuTextLine[]> }>('NativeMenuOcr');

function requireOcr() {
  if (Platform.OS === 'web') throw new Error('Menu photo import is available in the Android and iOS app. You can add items by hand here.');
  if (!ocr) throw new Error('Install the latest development build to import menu photos. You can also add items by hand.');
  return ocr;
}

/** Opens the camera or photo library. Returns no photos if the user cancels. */
export async function pickMenuPhotos(source: 'camera' | 'library'): Promise<ImagePicker.ImagePickerAsset[]> {
  requireOcr();
  const permission = source === 'camera'
    ? await ImagePicker.requestCameraPermissionsAsync()
    : await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!permission.granted) throw new Error(source === 'camera' ? 'Allow camera access to photograph your menu.' : 'Allow photo access to choose menu photos.');
  const options: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 1, exif: false };
  const result = source === 'camera'
    ? await ImagePicker.launchCameraAsync(options)
    : await ImagePicker.launchImageLibraryAsync({ ...options, allowsMultipleSelection: true, selectionLimit: MAX_MENU_PHOTOS, orderedSelection: true });
  return result.canceled ? [] : result.assets.slice(0, MAX_MENU_PHOTOS);
}

export async function scanMenuPhotos(photos: ImagePicker.ImagePickerAsset[]): Promise<ScannedMenu> {
  if (!photos.length || photos.length > MAX_MENU_PHOTOS) throw new Error(`Choose 1 to ${MAX_MENU_PHOTOS} menu photos.`);
  const reader = requireOcr();
  const pages: MenuTextLine[][] = [];
  for (const photo of photos) pages.push(await reader.recognizeText(photo.uri));
  const menu = parseMenuText(pages);
  if (!menu.items.length) throw new Error('No item names and prices were found. Photograph one menu column at a time in good light, or add items by hand.');
  return menu;
}
