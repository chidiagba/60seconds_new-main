const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
function load(file, extras = {}) {
  const exports = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, { exports, Date, Intl, ...extras });
  return exports;
}
const { eventTableSlots, eventBookingBounds } = load('utils/event-booking.ts');
test('missing end dates allow a six-hour window and two-hour bookings', () => {
  const event = { start_date: '2027-01-01T18:00:00Z', timezone: 'UTC' };
  assert.equal(eventBookingBounds(event).end.toISOString(), '2027-01-02T00:00:00.000Z');
  const slots = eventTableSlots(event, new Date(2027, 0, 1), new Date('2026-12-01'));
  assert.equal(slots[0].toISOString(), '2027-01-01T18:00:00.000Z');
  assert.equal(slots.at(-1).toISOString(), '2027-01-01T22:00:00.000Z');
});
test('Zurich spring transition has 46 unique instants; autumn has 50', () => {
  for (const [month, day, count] of [[2, 28, 46], [9, 31, 50]]) {
    const event = { start_date: '2027-01-01T00:00Z', end_date: '2028-01-01T00:00Z', timezone: 'Europe/Zurich' };
    const slots = eventTableSlots(event, new Date(2027, month, day), new Date('2026-01-01'), 30);
    assert.equal(slots.length, count);
    assert.equal(new Set(slots.map(slot => slot.toISOString())).size, count);
  }
});
test('Nepal grid follows event wall time independently of device time zone', () => {
  const event = { start_date: '2027-01-01T00:00Z', end_date: '2027-01-04T00:00Z', timezone: 'Asia/Kathmandu' };
  const slots = eventTableSlots(event, new Date(2027, 0, 2), new Date('2026-01-01'));
  assert.equal(slots.length, 48);
  assert.ok(slots.every(slot => [15, 45].includes(slot.getUTCMinutes())));
  assert.equal(slots[0].toISOString(), '2027-01-01T18:15:00.000Z');
});
test('date-only end timestamps are interpreted consistently without adding a day', () => {
  assert.equal(eventBookingBounds({ start_date: '2027-01-01', end_date: '2027-01-02' }).end.toISOString(), '2027-01-02T00:00:00.000Z');
});
test('safe business errors are returned, internal database details are hidden', () => {
  const { reservationError } = load('supabase/functions/_shared/reservation-errors.ts');
  assert.equal(reservationError({ code: 'P0001', message: 'Not enough seats available at VIP' }), 'Not enough seats available at VIP');
  assert.ok(!reservationError({ code: '42501', message: 'secret internal table' }).includes('secret'));
  assert.ok(!reservationError({ code: 'P0001', message: 'unexpected internal implementation' }).includes('implementation'));
});
test('request wrapper preserves cancellation and leaves storage uploads unbounded', async () => {
  const calls = [];
  const timers = [];
  const client = { auth: {} };
  const { fetchWithTimeout } = load('lib/supabase.ts', {
    process: { env: { EXPO_PUBLIC_SUPABASE_URL: 'https://test.invalid', EXPO_PUBLIC_SUPABASE_ANON_KEY: 'test' } },
    require: name => name === '@supabase/supabase-js' ? { createClient: () => client } : {},
    AbortController,
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearTimeout: () => {},
    fetch: async (url, options) => { calls.push({ url, options }); return {}; },
  });
  const caller = new AbortController();
  caller.abort();
  await fetchWithTimeout('https://test.invalid/rest/v1/videos', { signal: caller.signal });
  assert.equal(calls[0].options.signal.aborted, true);
  assert.equal(timers[0].ms, 15000);
  await fetchWithTimeout('https://test.invalid/storage/v1/object/videos/file', { method: 'POST', signal: caller.signal });
  assert.equal(calls[1].options.signal, caller.signal);
  assert.equal(timers.length, 1);
});
test('native videos stream to the signed PUT URL without reading a JS payload', async () => {
  const uploads = [];
  const fileSystem = {
    FileSystemUploadType: { BINARY_CONTENT: 0 },
    uploadAsync: async (...args) => { uploads.push(args); return { status: 200 }; },
    readAsStringAsync: () => { throw new Error('A video must not be read into JS'); },
  };
  const { uploadVideoFromUri } = load('utils/media-upload.ts', {
    require: name => name === 'expo-file-system/legacy' ? fileSystem
      : name === 'react-native' ? { Platform: { OS: 'ios' } }
      : name === 'buffer' ? { Buffer }
      : { supabase: { storage: { from: () => ({ createSignedUploadUrl: async path => ({ data: { signedUrl: 'https://storage.invalid/signed', path }, error: null }) }) } } },
  });
  const result = await uploadVideoFromUri('file:///video.mov', 'owner/video.mov', 'video/quicktime');
  assert.equal(result.path, 'owner/video.mov');
  assert.equal(uploads[0][1], 'file:///video.mov');
  assert.equal(uploads[0][2].httpMethod, 'PUT');
  assert.equal(uploads[0][2].headers['Content-Type'], 'video/quicktime');
});
