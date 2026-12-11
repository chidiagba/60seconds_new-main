const { test } = require('node:test');
const assert = require('node:assert/strict');
const ts = require('typescript');
const fs = require('node:fs');
const vm = require('node:vm');
function load(file, requireModule) {
  const exports = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file,'utf8'), {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText,{exports,require:requireModule,Date});
  return exports;
}
const types = load('features/tables/types.ts');
const {withinBookingWindow, buildSlotsForNight} = load('features/tables/format.ts',()=>types);
test('a whole booking must fit within the business date window',()=>{
  const table={available_from:'2026-12-01T12:00:00Z',available_until:'2026-12-01T18:00:00Z',booking_duration_minutes:120};
  assert.equal(withinBookingWindow(table,new Date('2026-12-01T12:00:00Z')),true);
  assert.equal(withinBookingWindow(table,new Date('2026-12-01T16:00:00Z')),true);
  assert.equal(withinBookingWindow(table,new Date('2026-12-01T16:30:00Z')),false);
  assert.equal(withinBookingWindow(table,new Date('2026-12-01T11:30:00Z')),false);
});
test('customers can choose daytime and 17:30 arrivals, with past slots excluded',()=>{
  const slots=buildSlotsForNight(new Date(2026,11,1),new Date(2026,11,1,10,0));
  assert.ok(slots.some(d=>d.getHours()===17 && d.getMinutes()===30));
  assert.ok(slots.some(d=>d.getHours()===12));
  assert.ok(slots.every(d=>d>=new Date(2026,11,1,10,30)));
});
test('the first avatar change triggers sync and supports synchronous callbacks',async()=>{
  let version=0, count=0, ref;
  const {useAvatarSync}=load('hooks/useAvatarSync.ts',name=> name==='@/lib/logger' ? {logger:require('./logger-fixture.cjs')} : name==='react' ? {
    useRef: initial=>ref || (ref={current:initial}),
    useEffect: effect=>effect(),
  } : {useAuthStore: selector=>selector({avatarVersion:version})});
  useAvatarSync(()=>{count++;});
  version=1;
  useAvatarSync(()=>{count++;});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(count,1);
});

const {eventTableSlots} = load('utils/event-booking.ts');
test('event slots include the first and last event days, regardless of creation day',()=>{
  const event={timezone:Intl.DateTimeFormat().resolvedOptions().timeZone,start_date:new Date(2026,11,3).toISOString(),end_date:new Date(2026,11,10,23,59).toISOString()};
  const now=new Date(2026,11,1);
  assert.equal(eventTableSlots(event,new Date(2026,11,2),now).length,0);
  assert.equal(eventTableSlots(event,new Date(2026,11,3),now).length,48);
  assert.ok(eventTableSlots(event,new Date(2026,11,10),now).length>0);
  assert.equal(eventTableSlots(event,new Date(2026,11,11),now).length,0);
});
test('ongoing events retain future arrivals and stop at the event end time',()=>{
  const event={timezone:Intl.DateTimeFormat().resolvedOptions().timeZone,start_date:new Date(2026,11,3,14).toISOString(),end_date:new Date(2026,11,10,20).toISOString()};
  const slots=eventTableSlots(event,new Date(2026,11,10),new Date(2026,11,10,16));
  assert.equal(slots[0].getHours(),16);
  assert.equal(slots[0].getMinutes(),30);
  assert.equal(slots.at(-1).getHours(),18);
  assert.equal(slots.at(-1).getMinutes(),0);
  assert.equal(eventTableSlots(event,new Date(2026,11,10),new Date(2026,11,10,18)).length,0);
});
