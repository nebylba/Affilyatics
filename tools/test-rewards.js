// Creator Rewards: which readings are saved, and which changes raise an alert. Runs the real code in Node.
//   node tools/test-rewards.js
const fs = require('fs'), path = require('path'), vm = require('vm');
const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8').replace(/\r\n/g, '\n');
const bg = read('background.js');
const between = (from, to) => { const a = bg.indexOf(from), b = bg.indexOf(to, a); if (a < 0 || b < 0) throw new Error('cannot find: ' + from); return bg.slice(a, b); };
let failures = 0;
const check = (name, got, want) => {
  const g = JSON.stringify(got), w = JSON.stringify(want), ok = g === w;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : `\n       got  ${g}\n       want ${w}`}`);
  if (!ok) failures++;
};

// the text of one month's card, as Amazon's page has it
const NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const card = (ym, bonus, shipped) => `<div>Creator Rewards ${NAMES[+ym.slice(5) - 1]} ${ym.slice(0, 4)}</div><p>Total Bonus: $${shipped}</p><p>Shipped revenue Bonus $610 $18 $1,010 $24 $2,000 $60 $2,340 $84</p><p>Your total rewards this period: Bonus: $${bonus}</p> `;
const NOV = card('2026-11', 84, '6,575.74'), OCT = card('2026-10', 60, '2,155.67');

// a pretend Amazon. state[tab] = html, or 'error' / 'silent' for a tab that cannot be read
function world(iso, preset = {}) {
  let now = Date.parse(iso);
  class FakeDate extends Date { constructor(...a) { if (a.length) super(...a); else super(now); } static now() { return now; } }
  const bag = JSON.parse(JSON.stringify(preset)), events = [], asked = [];
  const state = { page: 'Upcoming offers', Current: 'Creator Rewards: Store has no ongoing promotions.', Ended: NOV, Upcoming: 'Creator Rewards: no upcoming promotions.' };
  const ctx = vm.createContext({
    Date: FakeDate, Intl, console: { log() {}, warn() {} }, setTimeout,
    chrome: { storage: { local: {
      get: async (k) => { await new Promise((r) => setTimeout(r, 1)); return k in bag ? { [k]: JSON.parse(JSON.stringify(bag[k])) } : {}; },
      set: async (o) => { await new Promise((r) => setTimeout(r, 1)); Object.assign(bag, JSON.parse(JSON.stringify(o))); } } } },
    pageRequest: async (url, init = {}) => {
      const tab = init.body ? JSON.parse(init.body).tab : 'page';
      asked.push(tab);
      await new Promise((r) => setTimeout(r, 1 + Math.floor(Math.random() * 4)));
      if (state[tab] === 'silent') throw new Error('Amazon did not answer in time');
      const body = tab === 'page' ? `<div data-acp-path="/x/" data-acp-params="p"></div>${state.page}` : state[tab];
      return { ok: state[tab] !== 'error', status: state[tab] === 'error' ? 503 : 200, url, text: async () => body };
    },
    pushEvent: (type, title, text) => events.push(`${title} | ${text}`), persistNotify: async () => {},
    AuthError: class extends Error {}, BASE: 'https://amazon.test',
    decode: (s) => s, attr: (t, n) => (t.match(new RegExp(`${n}="([^"]*)"`)) || [])[1] || null, pad2: (n) => String(n).padStart(2, '0')
  });
  vm.runInContext(read('shared.js').replace(/^const pad2 .*$/m, ''), ctx);
  vm.runInContext(between('// ---- Creator Rewards (Promotions > Creator Rewards)', "// A month's bonus counts toward a period"), ctx);
  vm.runInContext(between('const SYM = ', 'const BASELINE_MAX_AGE_MS'), ctx);
  vm.runInContext(between('function detectRewards', '// Signed-out alerts'), ctx);
  const fetchMonths = async (acct = 'a-20') => { ctx.__a = acct; return JSON.parse(JSON.stringify(await vm.runInContext('fetchRewardMonths(__a, true)', ctx))); };
  const saved = (acct = 'a-20') => ((bag.rewardsMonths || {})[acct]?.months || []).map((m) => `${m.month}:${m.bonus}`);
  const news = () => events.splice(0);
  return { state, bag, asked, fetchMonths, saved, news, setNow: (x) => { now = Date.parse(x); } };
}
const DEC1 = '2026-12-01T13:30:00Z';

(async () => {
  // 1. the reported case: October appears after an earlier reading that did not have it
  {
    const w = world(DEC1);
    await w.fetchMonths();
    w.state.Ended = NOV + OCT;
    await w.fetchMonths();
    check('an old month that appears later: no alert', w.news(), []);
    check('and it is saved', w.saved(), ['2026-11:84', '2026-10:60']);
    check('"Current" is asked for by name', w.asked.includes('Current'), true);
  }
  // 2. the first reading is incomplete (error, then no answer): it is not what later readings are compared with
  for (const how of ['error', 'silent']) {
    const w = world(DEC1);
    w.state.Ended = how;
    await w.fetchMonths();
    check(`first reading, "Ended" ${how}: not a starting point`, w.bag.rewardsMonths['a-20'].base, false);
    w.state.Ended = NOV + OCT;
    await w.fetchMonths();
    check(`first reading, "Ended" ${how}: the next full one raises nothing`, w.news(), []);
    check(`first reading, "Ended" ${how}: then it is the starting point`, w.bag.rewardsMonths['a-20'].base, true);
  }
  // 3. a later failed reading never removes saved months
  {
    const w = world(DEC1);
    w.state.Ended = NOV + OCT;
    await w.fetchMonths();
    w.state.Ended = 'error';
    check('"Ended" fails later: the totals keep both months', (await w.fetchMonths()).map((m) => m.month), ['2026-11', '2026-10']);
    w.state.Ended = '<html>something else</html>';
    await w.fetchMonths();
    w.state.Ended = NOV + OCT;
    await w.fetchMonths();
    check('failed readings, then a good one: no alert', w.news(), []);
    check('starting point kept', w.bag.rewardsMonths['a-20'].base, true);
  }
  // 4. this month: first bonus, then a higher tier
  {
    const w = world('2026-12-10T20:00:00Z');
    await w.fetchMonths();
    w.state.Current = card('2026-12', 24, '1,200.00');
    await w.fetchMonths();
    let n = w.news();
    check('this month, first bonus: one alert with the next tier', [n.length, /tier 2 of 4 reached \(\$24\.00\).*Next tier: \$2,000\.00/.test(n[0])], [1, true]);
    await w.fetchMonths();
    check('unchanged: nothing', w.news(), []);
    w.state.Current = card('2026-12', 60, '2,100.00');
    await w.fetchMonths();
    n = w.news();
    check('this month, higher tier: one alert', [n.length, /tier 3 of 4 reached.*\$24\.00 → \$60\.00.*\$240\.00 to go/.test(n[0])], [1, true]);
    w.state.Current = 'error';
    await w.fetchMonths();
    w.state.Current = card('2026-12', 60, '2,100.00');
    await w.fetchMonths();
    check('"Current" fails then comes back: no repeat', w.news(), []);
  }
  // 5. this month's card on the page itself is used when the tab does not give it
  {
    const w = world('2026-12-10T20:00:00Z');
    w.state.page = card('2026-12', 18, '700.00') + OCT;
    await w.fetchMonths();
    check("the page's own cards: this month only", w.saved(), ['2026-12:18', '2026-11:84']);
  }
  // 6. the month ends
  {
    const w = world('2026-11-30T20:00:00Z');
    w.state.Current = card('2026-11', 60, '2,100.00'); w.state.Ended = OCT;
    await w.fetchMonths();
    w.setNow(DEC1);
    w.state.Current = 'Creator Rewards: Store has no ongoing promotions.'; w.state.Ended = card('2026-11', 60, '2,100.00') + OCT;
    await w.fetchMonths();
    check('month ends with the same bonus: nothing', w.news(), []);
    w.state.Ended = NOV + OCT;
    await w.fetchMonths();
    const n = w.news();
    check('last month raised: "updated", with no next tier', [n.length, /November 2026 bonus updated \(\$84\.00\).*\$60\.00 → \$84\.00/.test(n[0]), /tier/i.test(n[0])], [1, true, false]);
    w.setNow('2027-01-05T20:00:00Z');
    w.state.Ended = card('2026-11', 90, '7,000.00') + OCT;
    await w.fetchMonths();
    check('an older month raised: nothing', w.news(), []);
  }
  // 7. several stores at the same moment, and the same store twice
  {
    const w = world('2026-12-10T20:00:00Z');
    const stores = ['a-20', 'b-20', 'c-21', 'd-21', 'e-21', 'f-20'];
    await Promise.all(stores.map((s) => w.fetchMonths(s)));
    check('six stores at once: all six are saved', Object.keys(w.bag.rewardsMonths).sort(), stores);
    w.state.Current = card('2026-12', 18, '700.00');
    await Promise.all([w.fetchMonths('a-20'), w.fetchMonths('a-20')]);
    check('the same store read twice at once: one alert', w.news().length, 1);
  }
  // 8. a record saved by the previous version still counts as the starting point
  {
    const w = world('2026-12-10T20:00:00Z', { rewardsMonths: { 'a-20': { at: 0, months: [{ month: '2026-11', bonus: 84, tiers: [], shipped: 1, status: 'ended' }] } } });
    w.state.Current = card('2026-12', 18, '700.00'); w.state.Ended = NOV + OCT;
    await w.fetchMonths();
    check('update from the previous version: only this month is news', w.news().map((t) => /tier 1 of 4/.test(t)), [true]);
  }
  // 9. the new alert is translated
  {
    const c = vm.createContext({ navigator: { language: 'en' } });
    vm.runInContext(read('lang-strings.js') + read('i18n.js'), c);
    for (const l of ['fr', 'de', 'es']) {
      const out = vm.runInContext(`setLang('${l}'); tr('Creator Rewards: November 2026 bonus updated ($84.00)')`, c);
      check(`translated (${l})`, /updated|bonus updated/.test(out), false);
    }
  }
  // ---- 10. offers: the layout seen on 2026-12-01 (title in a link, message hidden in data-rich-html) ------------------------
  {
    const esc = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const tabs = '<div>Creator Rewards</div><button class="tab"><span>Current</span></button><button class="tab">Upcoming</button><button class="tab">Ended</button>';
    const head = (title) => `<div class="row"><a href="#" data-action="a-expander-toggle"><i></i><span><span>${title.split(' ').slice(0, -2).join(' ')}</span> <span>${title.split(' ').slice(-2).join(' ')}</span></span></a>`;
    const rich = (msg) => `<div class="content"><span data-rich-html="${esc(msg)}"></span></div>`;
    const ENROLLED = rich('Store ID a-20 has enrolled in this <a href="https://x.test/p?a=1">Merch on Demand rate promotion</a>. Following the promotion, you will receive credit.') + '</div>';
    // the wording of the offer before it was accepted, as it was on screen
    const WAITING = rich('This <a href="https://x.test">Merch on Demand rate promotion</a> will run from December 5, 2026 to December 15, 2026. After you&#39;ve enrolled, you will earn an additional +3% commission rate.')
      + '<span class="a-button a-button-primary"><span class="a-button-inner"><input class="a-button-input" type="submit"><span class="a-button-text">Accept offer</span></span></span><span>Expires in 10 days</span></div>';
    const TITLE = 'Rate Promotion December 2026';
    const run = async (upcoming, current) => {
      const w = world(DEC1);
      w.state.Upcoming = upcoming; if (current) w.state.Current = current;
      await w.fetchMonths();
      return { w, n: w.news() };
    };
    check('accepted offer: no alert', (await run(tabs + head(TITLE) + ENROLLED)).n, []);
    let r = await run(tabs + head(TITLE) + '</div>');
    check('only the title can be read: "new offer", no claim that it must be accepted', r.n, ['New Amazon offer: Rate Promotion · December 2026 | Click to open the page and check it for store a-20.']);
    r = await run(tabs + head(TITLE) + WAITING);
    check('waiting offer: "to accept", with its dates', r.n, ['Amazon offer to accept: Rate Promotion · December 2026 | It runs December 5, 2026 – December 15, 2026. Click to open the page and accept it for store a-20.']);
    await r.w.fetchMonths();
    r.w.bag.rewardsOffers['a-20'].at = 0; r.w.state.Upcoming = 'error';
    await r.w.fetchMonths();
    r.w.bag.rewardsOffers['a-20'].at = 0; r.w.state.Upcoming = 'Creator Rewards: no upcoming promotions.';
    await r.w.fetchMonths();
    r.w.bag.rewardsOffers['a-20'].at = 0; r.w.state.Upcoming = tabs + head(TITLE) + WAITING;
    await r.w.fetchMonths();
    check('announced once, even after failed or empty readings', r.w.news(), []);
    r = await run(tabs + head(TITLE) + ENROLLED + head('Bonus Promotion January 2027') + WAITING);
    check('an accepted offer does not hide the next one', r.n.map((x) => x.split(' | ')[0]), ['Amazon offer to accept: Bonus Promotion · January 2027']);
    check('no upcoming offer: nothing', (await run('Creator RewardsCurrentUpcomingEnded Store ID a-20 has no upcoming promotions.')).n, []);
    check('"Current" with only a running bonus: no offer alert', (await run('Creator Rewards: no upcoming promotions.', NOV)).n.filter((x) => /offer/i.test(x)), []);
    check('"is not enrolled" asks to accept', (await run(tabs + head(TITLE) + rich('Store ID a-20 is not enrolled in this promotion.') + '</div>')).n.map((x) => x.split(':')[0]), ['Amazon offer to accept']);
    // a memory saved by the previous version is read again at once
    const w = world(DEC1, { rewardsOffers: { 'a-20': { at: Date.parse(DEC1), up: null } } });
    w.state.Upcoming = tabs + head(TITLE) + '</div>';
    await w.fetchMonths();
    check('after the update, the upcoming tab is read again', w.news().length, 1);
    const c = vm.createContext({ navigator: { language: 'en' } });
    vm.runInContext(read('lang-strings.js') + read('i18n.js'), c);
    for (const l of ['fr', 'de', 'es']) for (const text of ['Amazon offers: new or to accept', 'Amazon offer to accept: Rate Promotion · December 2026', 'New Amazon offer: Rate Promotion · December 2026',
      'It runs December 5, 2026 – December 15, 2026. Click to open the page and accept it for store a-20.', 'Click to open the page and check it for store a-20.']) {
      c.__t = text;
      const out = vm.runInContext(`setLang('${l}'); tr(__t)`, c);
      if (out === text || /Click to|It runs|Amazon offer/.test(out)) check(`translated (${l}): ${text}`, out, '(a translation)');
    }
    check('offer texts translated in three languages', true, true);
  }
  console.log(failures ? `${failures} FAILED` : 'all passed');
  process.exit(failures ? 1 : 0);
})();
