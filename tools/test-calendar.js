// Amazon's calendar (which day is "today") and the recent days of long reports. Runs the real code in Node.
//   node tools/test-calendar.js
const fs = require('fs'), path = require('path'), vm = require('vm');
const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8').replace(/\r\n/g, '\n');
let failures = 0;
const check = (name, got, want) => {
  const g = JSON.stringify(got), w = JSON.stringify(want), ok = g === w;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : `\n       got  ${g}\n       want ${w}`}`);
  if (!ok) failures++;
};
const between = (src, from, to) => { const a = src.indexOf(from), b = src.indexOf(to, a); if (a < 0 || b < 0) throw new Error('cannot find: ' + from); return src.slice(a, b); };

// a context whose clock is stopped at `iso`
function world(iso) {
  let now = Date.parse(iso);
  class FakeDate extends Date {
    constructor(...a) { if (a.length) super(...a); else super(now); }
    static now() { return now; }
  }
  const ctx = vm.createContext({ Date: FakeDate, Intl, console });
  vm.runInContext(read('shared.js'), ctx);
  const run = (code) => JSON.parse(JSON.stringify(vm.runInContext(code, ctx) ?? null));
  return { ctx, run, setNow: (x) => { now = Date.parse(x); } };
}
const US = "['US','CA','GB','FR','DE']";

// ---- 1. the moment of the bug report: 00:30 in Paris on Dec 1 -------------------------------------------
{
  const w = world('2026-11-30T23:30:00Z');
  check('each site has its own day', w.run("['US','GB','FR','DE'].map((l) => todayIn(l))"), ['2026-11-30', '2026-11-30', '2026-12-01', '2026-12-01']);
  check('with the US selected, This month is November', w.run(`rangeFor('month', todayFor(${US}))`), ['2026-11-01', '2026-11-30']);
  check('with the US selected, Today is Nov 30', w.run(`rangeFor('today', todayFor(${US}))`), ['2026-11-30', '2026-11-30']);
  check('UK only: November', w.run("rangeFor('month', todayFor(['GB']))"), ['2026-11-01', '2026-11-30']);
  check('UK and France: November', w.run("rangeFor('month', todayFor(['GB','FR']))"), ['2026-11-01', '2026-11-30']);
  check('France and Germany only: December', w.run("rangeFor('month', todayFor(['FR','DE']))"), ['2026-12-01', '2026-12-01']);
  check('no country given counts as the US', w.run('todayFor([])'), '2026-11-30');
  check('an unknown country counts as the US', w.run("todayIn('ZZ')"), '2026-11-30');
  check('last month (US selected) is October', w.run(`rangeFor('lastMonth', todayFor(${US}))`), ['2026-10-01', '2026-10-31']);
  check('last 30 days (US selected)', w.run(`rangeFor('last30', todayFor(${US}))`), ['2026-11-01', '2026-11-30']);
}
// ---- 2. midnight, month, quarter, year and daylight saving changes ------------------------------------------
for (const [name, iso, loc, day] of [
  ['US: one minute before Dec 1', '2026-12-01T07:59:00Z', 'US', '2026-11-30'], ['US: Dec 1 begins at 09:00 Paris', '2026-12-01T08:00:00Z', 'US', '2026-12-01'],
  ['UK: Dec 1 begins at 01:00 Paris', '2026-12-01T00:00:00Z', 'GB', '2026-12-01'], ['UK: not before', '2026-11-30T23:59:00Z', 'GB', '2026-11-30'],
  ['US summer time, before midnight', '2027-07-01T06:59:00Z', 'US', '2027-06-30'], ['US summer time, after midnight', '2027-07-01T07:00:00Z', 'US', '2027-07-01'],
  ['UK summer time', '2027-06-30T23:00:00Z', 'GB', '2027-07-01'], ['France summer time', '2027-06-30T22:00:00Z', 'FR', '2027-07-01'],
  ['US clocks changed, Europe not yet (March 2027)', '2027-03-20T06:59:00Z', 'US', '2027-03-19'], ['same week, after US midnight', '2027-03-20T07:00:00Z', 'US', '2027-03-20'],
  ['new year in France', '2026-12-31T23:00:00Z', 'FR', '2027-01-01'], ['not yet in the US', '2026-12-31T23:00:00Z', 'US', '2026-12-31']
]) check(name, world(iso).run(`todayIn('${loc}')`), day);
{
  const w = world('2027-01-01T01:00:00Z');                       // New Year in Europe, Dec 31 in the US
  check('This year stays on 2026 while the US is selected', w.run(`rangeFor('year', todayFor(${US}))`), ['2026-01-01', '2026-12-31']);
  check('This quarter stays on Q4', w.run(`rangeFor('quarter', todayFor(${US}))`), ['2026-10-01', '2026-12-31']);
  check('France alone is in 2027', w.run("rangeFor('year', todayFor(['FR']))"), ['2027-01-01', '2027-01-01']);
  check('last quarter from Jan 1', w.run("rangeFor('lastQuarter', '2027-01-01')"), ['2026-10-01', '2026-12-31']);
  check('yesterday across a month', w.run("rangeFor('yesterday', '2027-03-01')"), ['2027-02-28', '2027-02-28']);
  check('last 7 days across the clock change', w.run("rangeFor('last7', '2027-03-30')"), ['2027-03-24', '2027-03-30']);
}
// ---- 3. cutting long reports ---------------------------------------------------------------------------
{
  const w = world('2026-12-01T00:30:00Z');
  const chunks = (a, b, today = '2026-12-01') => w.run(`dayChunks(['${a}','${b}'], '${today}')`);
  check('90 days: older part + the last 14 days', chunks('2026-09-03', '2026-12-01'), [['2026-09-03', '2026-11-17'], ['2026-11-18', '2026-12-01']]);
  check('a start 29 days back is one request', chunks('2026-11-02', '2026-12-01').length, 2);
  check('a start 28 days back is one request', chunks('2026-11-03', '2026-12-01'), [['2026-11-03', '2026-12-01']]);
  check('This month on the 15th is one request', chunks('2026-12-01', '2026-12-15', '2026-12-15'), [['2026-12-01', '2026-12-15']]);
  check('an old closed range is not cut', chunks('2026-08-01', '2026-08-31'), [['2026-08-01', '2026-08-31']]);
  check('last month on the 1st is cut', chunks('2026-11-01', '2026-11-30'), [['2026-11-01', '2026-11-17'], ['2026-11-18', '2026-11-30']]);
  // whatever the range: the parts cover every day exactly once, in order, each at most 90 days
  let bad = 0;
  for (let len = 1; len <= 400; len += 1) for (const back of [0, 1, 12, 13, 14, 20, 45]) {
    const e = w.run(`addDays('2026-12-01', ${-back})`), s = w.run(`addDays('${e}', ${1 - len})`);
    const parts = chunks(s, e);
    const days = parts.flatMap((p) => w.run(`listDays(['${p[0]}','${p[1]}'])`));
    if (JSON.stringify(days) !== JSON.stringify(w.run(`listDays(['${s}','${e}'])`)) || parts.some((p) => w.run(`listDays(['${p[0]}','${p[1]}'])`).length > 90)) bad++;
  }
  check('2,800 ranges: every day once, no part over 90 days', bad, 0);
}
// ---- 4. an Amazon that leaves the newest day out of reports starting 30+ days back -------------------------------
(async () => {
  const bg = read('background.js');
  const w = world('2026-12-01T00:36:00Z');                       // 01:36 Paris, when it was measured
  const requests = [], events = [], bag = {};
  const DATA = {};                                               // Nov 30 has 82 clicks, every other day 10
  for (const d of w.run("listDays(['2026-08-01','2026-11-30'])")) DATA[d] = d === '2026-11-30' ? 82 : 10;
  let lose = null;                                               // a day that really disappears, whatever is asked
  Object.assign(w.ctx, {
    summaryChunk: async (c, a, loc, type, [s, e]) => {
      requests.push([s, e]);
      const days = Object.keys(DATA).filter((d) => d >= s && d <= e && d !== lose && !(d === '2026-11-30' && s <= '2026-11-01'));
      return { records: days.map((d) => ({ day: d, clicks: String(DATA[d]) })), lu: 'lu' };
    },
    chrome: { storage: { local: { get: async () => JSON.parse(JSON.stringify(bag)), set: async (o) => Object.assign(bag, JSON.parse(JSON.stringify(o))) } } },
    isPro: async () => true, pushEvent: (type, title) => events.push(title), money: (n) => String(n),
    num: (v) => parseFloat(v) || 0, hasData: (r) => r.clicks || r.ordered || r.shipped || r.returned || r.orderedRevenue || r.revenue || r.earnings
  });
  vm.runInContext(between(bg, 'async function fetchDay(', '// Daily clicks per tracking ID'), w.ctx);
  vm.runInContext(between(bg, '// ---- Amazon report gaps', 'function detectRewards'), w.ctx);
  const load = (range) => vm.runInContext(`(async () => { const r = [${range.map((x) => `'${x}'`)}]; const res = await fetchDay({}, 'a-20', 'GB', r); await guardDays({ acct: 'a-20', loc: 'GB' }, res, r); return res.rows; })()`, w.ctx);
  const total = (rows) => rows.reduce((a, r) => a + r.clicks, 0);
  const expect = (a, b) => Object.keys(DATA).filter((d) => d >= a && d <= b).reduce((n, d) => n + DATA[d], 0);

  const pretend = await w.ctx.summaryChunk({}, '', 'GB', 'earning', ['2026-09-03', '2026-12-01']);
  check('the pretend Amazon drops Nov 30 from a plain 90-day request', pretend.records.some((r) => r.day === '2026-11-30'), false);

  await load(['2026-11-24', '2026-11-30']);                      // the extension sees Nov 30 once
  for (const range of [['2026-09-03', '2026-12-01'], ['2026-11-01', '2026-11-30'], ['2026-10-01', '2026-12-01']]) {
    const rows = await load(range);
    check(`${range.join(' .. ')}: Nov 30 is there`, (rows.find((r) => r.name === '2026-11-30') || {}).clicks, 82);
    check(`${range.join(' .. ')}: total is exact`, total(rows), expect(...range));
    check(`${range.join(' .. ')}: nothing marked held`, rows.filter((r) => r.held).length, 0);
  }
  check('no false "report is missing" alert', events, []);

  // an alert already raised by the old version clears itself
  bag.ledger['a-20|GB']['2026-11-30'].heldSince = Date.parse('2026-11-30T23:30:00Z');
  await load(['2026-09-03', '2026-12-01']);
  check('an old false alert ends with one "report is back"', events.splice(0).map((t) => /is back/.test(t)), [true]);

  // a day that Amazon really drops is still reported and held
  lose = '2026-11-30';
  const rows = await load(['2026-09-03', '2026-12-01']);
  check('a real gap is still reported', events.splice(0).map((t) => /is missing Nov 30/.test(t)), [true]);
  check('and its last known values are held', [(rows.find((r) => r.name === '2026-11-30') || {}).clicks, !!(rows.find((r) => r.name === '2026-11-30') || {}).held], [82, true]);

  // ---- 5. the "no activity yet" message ---------------------------------------------------------------
  const pop = read('popup.js');
  const w2 = world('2026-12-01T09:00:00Z');                      // Dec 1 has begun everywhere, nothing published yet
  Object.assign(w2.ctx, { isLoading: () => false, haveData: () => true, amazonStamps: () => ['US 04:30 Nov 30 2026 PST'], esc: (s) => s, range: ['2026-12-01', '2026-12-01'] });
  vm.runInContext("const curRange = () => range; const todayStr = () => todayFor(['US','FR']);", w2.ctx);
  vm.runInContext(between(pop, 'function noActivityBannerHTML', 'function mainHTML'), w2.ctx);
  const banner = (code) => w2.run(code);
  check('empty today: message with Amazon\'s last update', /no activity.*US 04:30 Nov 30 2026 PST/.test(banner('noActivityBannerHTML([])')), true);
  check('with activity: no message', banner('noActivityBannerHTML([{ clicks: 3 }])'), '');
  check('an old empty period: no message', banner("range = ['2026-10-01', '2026-10-31']; noActivityBannerHTML([])"), '');

  console.log(failures ? `${failures} FAILED` : 'all passed');
  process.exit(failures ? 1 : 0);
})();
