// Preserve the user-requested page URL alongside Instagram's Story assets.
// react-native-share 12.x replaces UIPasteboard items and returns a legacy array,
// while its JS wrapper expects { success, message }.
const fs = require('node:fs');
const path = require('node:path');
const file = path.join(__dirname, '..', 'node_modules', 'react-native-share', 'ios', 'InstagramStories.m');
if (!fs.existsSync(file)) process.exit(0);
let source = fs.readFileSync(file, 'utf8');
if (!source.includes('60Seconds: preserve a pasteable Story page URL')) {
  const anchor = '[items setObject: attrURL forKey: @"com.instagram.sharedSticker.contentURL"];';
  if (!source.includes(anchor)) throw new Error('Instagram Stories clipboard patch no longer matches the installed SDK');
  source = source.replace(anchor, `${anchor}
        // 60Seconds: preserve a pasteable Story page URL in the same item as the image.
        [items setObject: attrURL forKey: @"public.utf8-plain-text"];`);
}
if (source.includes('resolve(@[@true, @""]);')) {
  const legacy = '[[UIApplication sharedApplication] openURL:urlScheme options:@{} completionHandler:nil];\n\n    resolve(@[@true, @""]);';
  if (!source.includes(legacy)) throw new Error('Instagram Stories result patch no longer matches the installed SDK');
  source = source.replace(legacy, `[[UIApplication sharedApplication] openURL:urlScheme options:@{} completionHandler:^(BOOL success) {
        resolve(@{@"success": @(success), @"message": success ? @"" : @"Instagram could not be opened"});
    }];`);
}
fs.writeFileSync(file, source);
