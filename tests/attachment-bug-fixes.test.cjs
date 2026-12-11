const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
function compile(source, context) {
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, context);
}
function moduleAt(path, context = {}) {
  const exports = {};
  compile(fs.readFileSync(path, 'utf8'), { exports, ...context });
  return exports;
}
async function loadOrder(failures = {}) {
  const source = fs.readFileSync('app/order/[id].tsx', 'utf8');
  const start = source.indexOf(' const load=');
  const end = source.indexOf('\n useFocusEffect', start);
  const states = {}, warnings = [];
  const order = { id: 'order', business_id: 'seller', user_id: 'buyer', items: [{ name: 'Product' }] };
  const rows = { ticket_receipts: [{ id: 'receipt' }], event_table_bookings: [{ id: 'booking', event_id: 'event', qr_code: 'qr' }], events: [{ id: 'event', event_name: 'Event' }], profiles: { full_name: 'Buyer' } };
  const context = { id: 'order', React: { useCallback: fn => fn }, logger: { warn: (...args) => warnings.push(args), error() {} },
    orderService: { getOrder: async () => { if (failures.order) throw failures.order; return order; } },
    loadTicketSellers: async () => { if (failures.seller) throw failures.seller; return new Map([['seller', { name: 'Seller' }]]); },
    supabase: { from: table => { const q = { then: resolve => resolve({ data: failures[table] ? null : rows[table], error: failures[table] }), select: () => q, eq: () => q, in: () => q, order: () => q, maybeSingle: () => q }; return q; } },
  };
  for (const name of ['Order', 'Receipts', 'TableBookings', 'Seller', 'Buyer', 'Loading', 'Error']) context[`set${name}`] = value => states[name] = value;
  compile(source.slice(start, end) + '\nglobalThis.runLoad=load;', context);
  await context.runLoad();
  return { states, warnings };
}
for (const table of ['ticket_receipts', 'event_table_bookings', 'events', 'profiles', 'seller']) {
  test(`order remains visible when ${table} enrichment fails`, async () => {
    const { states, warnings } = await loadOrder({ [table]: { code: '42P01', message: 'Unavailable' } });
    assert.equal(states.Order.id, 'order'); assert.equal(states.Error, ''); assert.equal(states.Loading, false); assert.equal(warnings.length, 1);
    if (table === 'events') assert.equal(states.TableBookings[0].qr_code, 'qr');
  });
}
test('required order query exposes plain PostgREST error message', async () => {
  const { states } = await loadOrder({ order: { message: 'Order access denied' } });
  assert.equal(states.Error, 'Order access denied'); assert.equal(states.Order, null);
});
test('fully available order retains receipts, reservations, seller and buyer', async () => {
  const { states } = await loadOrder();
  assert.equal(states.Receipts[0].id, 'receipt'); assert.equal(states.TableBookings[0].event.event_name, 'Event');
  assert.equal(states.Buyer.full_name, 'Buyer'); assert.equal(states.Seller.name, 'Seller');
});
function preview(fetch) {
  return moduleAt('api/share-preview.ts', { Request, Response, URL, URLSearchParams, AbortSignal, fetch,
    process: { env: { EXPO_PUBLIC_SUPABASE_URL: 'https://example.supabase.co', EXPO_PUBLIC_SUPABASE_ANON_KEY: 'anon' } } }).default;
}
const id = '12345678-1234-1234-1234-123456789abc';
for (const kind of ['video', 'event']) test(`${kind} preview renders escaped metadata and image using anon RLS`, async () => {
  const handler = preview(async (url, options) => {
    assert.ok(url.includes(`/rest/v1/${kind === 'video' ? 'videos' : 'events'}?`));
    assert.equal(options.headers.Authorization, 'Bearer anon');
    return Response.json([{ event_name: '<script>"Title"</script>', description: 'A & B', thumbnail_url: 'https://cdn.example/image.png', image_url: 'https://cdn.example/image.png' }]);
  });
  const response = await handler(new Request(`https://example/api/share-preview?kind=${kind}&id=${id}`));
  const html = await response.text();
  assert.ok(html.includes('og:image')); assert.ok(html.includes('https://cdn.example/image.png')); assert.ok(html.includes('&lt;script&gt;&quot;Title&quot;')); assert.ok(!html.includes('<script>'));
  assert.equal(response.headers.get('vary'), 'User-Agent');
});
test('preview safely falls back on network failure or invalid parameters', async () => {
  let calls = 0;
  const handler = preview(async () => { calls++; throw new Error('offline'); });
  for (const params of [`kind=event&id=${id}`, 'kind=video&id=bad', `kind=private&id=${id}`]) {
    const response = await handler(new Request(`https://example/api/share-preview?${params}`));
    assert.equal(response.status, 200); assert.ok((await response.text()).includes('/og-default.png'));
  }
  assert.equal(calls, 1);
});
test('preview rejects unsafe image protocols', async () => {
  const handler = preview(async () => Response.json([{ title: 'Video', thumbnail_url: 'javascript:alert(1)' }]));
  const html = await (await handler(new Request(`https://example/api/share-preview?kind=video&id=${id}`))).text();
  assert.ok(!html.includes('javascript:')); assert.ok(html.includes('/og-default.png'));
});
test('preview rewrite precedes SPA and leaves API routes intact', () => {
  const config = JSON.parse(fs.readFileSync('vercel.json', 'utf8'));
  assert.equal(config.rewrites[0].destination, '/api/share-preview?kind=video&id=:id');
  assert.equal(config.rewrites[1].destination, '/api/share-preview?kind=event&id=:id');
  assert.ok(config.rewrites.at(-1).source.includes('api/'));
});
function story(env, options = {}) {
  const calls = [];
  const api = moduleAt('lib/share-webpage.ts', { process: { env }, require: name => name === 'react-native' ? { Platform: { OS: 'ios' } } : { setStringAsync: async url => calls.push(['clipboard', url]) } });
  const deps = { ShareOpen: { Social: { INSTAGRAM_STORIES: 'story' }, shareSingle: async value => { calls.push(['share', value]); return options.unavailable ? { success: false, message: 'Instagram could not be opened' } : options.cancel ? { success: false, message: 'cancelled' } : {}; } }, FileSystem: { cacheDirectory: 'file:///cache/', downloadAsync: async () => { if (options.downloadFail) throw new Error('offline'); return { status: 200, uri: 'file:///cache/image.jpg' }; } } };
  return { api, deps, calls };
}
test('Story action requires configured Meta app ID', async () => {
  const f = story({}); assert.equal(f.api.canShareWebpageToInstagramStory(), false);
  assert.equal(await f.api.shareWebpageToInstagramStory({ url: 'https://example' }, undefined, f.deps), false); assert.equal(f.calls.length, 0);
});
test('Story action copies page link and passes downloaded image to composer', async () => {
  const f = story({ EXPO_PUBLIC_FACEBOOK_APP_ID: '123' });
  assert.equal(await f.api.shareWebpageToInstagramStory({ url: 'https://example' }, 'https://cdn.example/image.jpg', f.deps), true);
  assert.equal(f.calls[0][0], 'clipboard'); assert.equal(f.calls[1][1].appId, '123'); assert.equal(f.calls[1][1].backgroundImage, 'file:///cache/image.jpg');
});
test('Story image failure uses color background and cancellation is not success', async () => {
  const f = story({ EXPO_PUBLIC_FACEBOOK_APP_ID: '123' }, { downloadFail: true, cancel: true });
  assert.equal(await f.api.shareWebpageToInstagramStory({ url: 'https://example' }, 'https://cdn.example/image.jpg', f.deps), false);
  assert.equal(f.calls[1][1].backgroundTopColor, '#111111');
});
for (const platform of ['ios', 'android']) test(`${platform} fallback encodes even MP4 frames and AAC, retrying unavailable encoder`, async () => {
  const commands = [], deleted = [];
  const layout = moduleAt('utils/watermark-layout.ts');
  const api = moduleAt('utils/video-watermark.ts', { require: name => {
    if (name === './watermark-layout') return layout;
    if (name === 'react-native') return { Platform: { OS: platform }, NativeModules: { FFmpegKitReactNativeModule: { ffmpegSession() {} } } };
    if (name === 'expo-asset') return { Asset: { fromModule: () => ({ downloadAsync: async () => {}, localUri: 'file:///logo.png' }) } };
    if (name === 'expo-file-system/legacy') return { cacheDirectory: 'file:///cache/', getInfoAsync: async () => ({ exists: true, size: 4096 }), deleteAsync: async uri => deleted.push(uri) };
    if (name === '@/lib/logger') return { logger: { warn() {}, error() {} } };
    if (name === 'ffmpeg-kit-react-native') return {
      FFprobeKit: { getMediaInformation: async () => ({ getMediaInformation: () => ({ getDuration: () => 10, getStreams: () => [{ getType: () => 'video', getWidth: () => 1079, getHeight: () => 1919, getBitrate: () => 6000000 }] }) }) },
      ReturnCode: { isSuccess: code => code === 0 },
      FFmpegKit: { executeWithArguments: async args => { commands.push(args); return { getReturnCode: async () => commands.length === 1 ? 1 : 0, getAllLogsAsString: async () => 'encoder unavailable' }; } },
    };
    return 1;
  } });
  await api.videoWatermarkService.initializeWatermark();
  const output = await api.videoWatermarkService.addWatermarkWithFFmpeg('file:///source.mp4', { scale: 0.28, opacity: 0.72 }, 'file:///brand.png');
  assert.equal(commands.length, 2); assert.ok(output.endsWith('.mp4'));
  assert.equal(commands[0][commands[0].indexOf('-c:v') + 1], platform === 'ios' ? 'h264_videotoolbox' : 'libx264');
  for (const args of commands) {
    assert.equal(args[args.indexOf('-c:a') + 1], 'aac');
    assert.ok(args[args.indexOf('-filter_complex') + 1].includes('pad=ceil(iw/2)*2:ceil(ih/2)*2'));
    assert.ok(args.includes('0:a?'));
  }
  assert.ok(deleted.length >= 3);
});
test('installed iOS Story bridge preserves pasteable URL and returns the JS result contract', () => {
  const source = fs.readFileSync('node_modules/react-native-share/ios/InstagramStories.m', 'utf8');
  assert.ok(source.includes('[items setObject: attrURL forKey: @"public.utf8-plain-text"]'));
  assert.ok(source.includes('@"success": @(success)'));
  assert.ok(!source.includes('resolve(@[@true, @""]);'));
  assert.ok(JSON.parse(fs.readFileSync('package.json','utf8')).scripts.postinstall.includes('patch-instagram-stories.js'));
});
test('Instagram in-app browsers receive the app while preview crawlers receive metadata', () => {
  const config = JSON.parse(fs.readFileSync('vercel.json','utf8'));
  for (const rewrite of config.rewrites.slice(0,2)) {
    const matcher = new RegExp(rewrite.has[0].value);
    for (const ua of ['facebookexternalhit/1.1', 'WhatsApp/2.25.1', 'Instagram 1.0', 'Twitterbot/1.0']) assert.ok(matcher.test(ua), ua);
    for (const ua of ['Mozilla/5.0 (iPhone) AppleWebKit/605.1.15 Instagram 400.0', 'Mozilla/5.0 Chrome/120.0 Safari/537.36']) assert.ok(!matcher.test(ua), ua);
  }
});

test('failed native Story launch reports an error while preserving copied page link', async () => {
  const f = story({ EXPO_PUBLIC_FACEBOOK_APP_ID: '123' }, { unavailable: true });
  await assert.rejects(f.api.shareWebpageToInstagramStory({url:'https://example'}, undefined, f.deps), /Instagram could not be opened/);
  assert.equal(f.calls[0][0], 'clipboard');
});
