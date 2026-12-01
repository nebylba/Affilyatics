// Runs the real background worker in Node against a pretend Amazon, to test the first load and the Onsite store rule.
//   node tools/test-first-load.js
const fs = require('fs'), path = require('path'), vm = require('vm');
const root = path.join(__dirname, '..');
let failures = 0;
const check = (name, ok, extra = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? ' ' + extra : ''}`); if (!ok) failures++; };

function makeWorld({ signedOut = false, plan = 'pro', failAll = false, preset = {}, silent = null } = {}) {   // silent(url) = Amazon never answers it
  const store = { ...preset }, session = {}, requests = [], history = [], listeners = [];
  const area = (bag) => ({
    async get(keys) { const list = keys == null ? Object.keys(bag) : Array.isArray(keys) ? keys : [keys]; return Object.fromEntries(list.filter((k) => k in bag).map((k) => [k, JSON.parse(JSON.stringify(bag[k]))])); },
    async set(o) { const ch = {}; for (const [k, v] of Object.entries(o)) { ch[k] = { oldValue: bag[k], newValue: v }; bag[k] = JSON.parse(JSON.stringify(v)); } if (bag === store && o.status) history.push(JSON.parse(JSON.stringify(o.status))); listeners.forEach((f) => f(ch, 'local')); },
    async remove(k) { delete bag[k]; }
  });
  const ev = () => ({ addListener() {}, removeListener() {} });
  const chrome = {
    storage: { local: area(store), session: area(session), onChanged: { addListener: (f) => listeners.push(f) } },
    runtime: { getURL: (p) => 'chrome-extension://x/' + p, getManifest: () => ({ version: 'test' }), onInstalled: ev(), onStartup: ev(), onMessage: ev(), onUpdateAvailable: ev(), setUninstallURL() {}, getContexts: async () => [] },
    alarms: { create() {}, clear: async () => {}, onAlarm: ev() }, action: { setBadgeBackgroundColor() {}, setBadgeText() {}, setTitle() {}, setBadgeTextColor() {}, onClicked: ev() },
    declarativeNetRequest: { updateSessionRules: async () => {} }, permissions: { contains: async () => false, onAdded: ev(), onRemoved: ev() }, notifications: { create() {}, onClicked: ev() },
    windows: { onRemoved: ev(), onFocusChanged: ev(), onBoundsChanged: ev(), create: async () => ({}), update: async () => ({}), getAll: async () => [] }, tabs: { create: async () => ({}), query: async () => [] }, gcm: { onMessage: ev() }, identity: {}, idle: { queryState: async () => 'active', onStateChanged: ev() }
  };
  const page = (storeId) => `<div id="pageState" data-page-state="${JSON.stringify({ storeId, associateIdentityToken: 't', customerId: 'c', programId: '1', locale: 'US', language: 'en', marketplaceId: 'M' }).replace(/"/g, '&quot;')}"></div><meta name="csrf-token" content="x">
    <select id="menu-tab-store-id-picker"><option value="demo-20">demo-20</option><option value="onamzdemo-20">onamzdemo-20</option></select>
    ${['US', 'GB', 'DE'].map((l, i) => `<option value="demo-20__${i + 1}" data-locale="${l}">x</option><option value="onamzdemo-20__${i + 1}" data-locale="${l}">x</option>`).join('')}
    <div data-a-input-name="ac-country" data-url="https://partnernet.amazon.de/home"><input name="ac-country" value="DE"><label data-csa-c-content-id="Germany">Germany</label></div>`;
  const reply = (body, url) => ({ ok: true, status: 200, url, type: 'basic', text: async () => body, json: async () => body });
  async function fetch(url, init) {
    const u = new URL(url);
    if (u.host.endsWith('affilyatics.com') || u.host.includes('googleapis')) return { ok: false, status: 503, url, json: async () => ({}), text: async () => '' };
    requests.push(url);
    if (silent && silent(url)) return new Promise((_, no) => { if (init && init.signal) init.signal.addEventListener('abort', () => no(init.signal.reason)); });
    await new Promise((r) => setTimeout(r, 3));
    if (u.host !== 'affiliate-program.amazon.com') return { type: 'opaqueredirect', ok: false, status: 0, url };
    if (signedOut) return reply('sign in', 'https://www.amazon.com/ap/signin');
    if (u.pathname === '/p/reporting/earnings') return reply(page(u.searchParams.get('store_id') || 'demo-20'), url);
    if (failAll && u.pathname.startsWith('/reporting/')) return { ok: false, status: 500, url, json: async () => ({}), text: async () => '' };
    if (u.pathname === '/reporting/summary') return reply({ records: [{ day: u.searchParams.get('query[end_date]'), clicks: '5', total_earnings: '1.5', ordered_items: '1', shipped_items: '1' }] }, url);
    if (u.pathname === '/reporting/table') return reply({ records: [{ tracking_id: 'tag-20', clicks: '3', total_earnings: '1' }] }, url);
    if (u.pathname === '/creatorRewards') return reply('<html></html>', url);
    return reply({}, url);
  }
  const future = new Date(Date.now() + 86400000).toISOString();
  const license = (p) => ({ account: { token: 't', exp: Date.now() + 86400000, email: 'a@b.test' }, ent: p === 'pro' ? { plan: 'pro', source: 'license', validUntil: future } : { plan: 'free' }, checkedAt: Date.now() });
  store.license = license(plan);
  const ctx = vm.createContext({ chrome, fetch, console: { log() {}, warn() {}, error: console.error }, URL, URLSearchParams, setTimeout, clearTimeout, setInterval: () => 0, clearInterval() {}, crypto: globalThis.crypto, AbortSignal, AbortController, TextEncoder, TextDecoder, atob, btoa, Intl, navigator: { language: 'en-US' } });
  ctx.self = ctx;
  ctx.importScripts = (...files) => files.forEach((f) => vm.runInContext(fs.readFileSync(path.join(root, f), 'utf8'), ctx, { filename: f }));
  vm.runInContext(fs.readFileSync(path.join(root, 'background.js'), 'utf8'), ctx, { filename: 'background.js' });
  return { ctx, store, requests, history, license, load: (req) => vm.runInContext('load', ctx)(req), prewarm: () => vm.runInContext('prewarm', ctx)() };
}
const REQ = { period: 'month', locales: ['US', 'GB', 'DE'], dims: ['day', 'connections', 'rewards'], force: false };

(async () => {
  // 1. first load, Pro
  {
    const w = makeWorld();
    const p = w.load({ ...REQ });
    await new Promise((r) => setTimeout(r, 25));
    await w.load({ ...REQ, force: true });          // the dashboard or an alarm asks again while it runs
    await w.prewarm();
    await p;
    const cache = Object.keys(w.store.cache || {});
    check('first load is marked done', !!w.store.firstLoad);
    check('progress status is cleared at the end', w.store.status.first === null && w.store.status.loading === false);
    const stages = [...new Set(w.history.filter((s) => s.first).map((s) => s.first.stage))];
    check('stages shown in order', stages.join(' ') === 'stores sites numbers sales history done', stages.join(' '));
    const early = w.history.filter((s) => s.first && s.first.stage !== 'done');
    check('the dashboard is never reported loaded before the end', early.every((s) => s.loading !== false));
    for (const dim of ['day', 'connections', 'rewards', 'tag', 'cat', 'product']) check(`"${dim}" is in the cache before the dashboard opens`, cache.some((k) => k.startsWith('demo-20|US|month|' + dim)));
    check('90 days for pending shipments are in', cache.some((k) => k === 'demo-20|US|pending|day'));
    const dayUS = w.requests.filter((u) => u.includes('/reporting/table') && u.includes('storeId%5D=demo-20') && u.includes('locale%5D=US') && u.includes('group_by%5D=tag_id'));
    check('a second load during the first one did not repeat requests', dayUS.length === 1, `(tag table asked ${dayUS.length}x)`);
    const onsite = (w.store.accounts || []).find((a) => a.id === 'onamzdemo-20');
    check('Onsite store gets only its own site country', !!onsite && onsite.locales.join() === 'US', onsite && onsite.locales.join());
    check('Onsite store is never asked for other countries', !w.requests.some((u) => u.includes('storeId%5D=onamzdemo-20') && !u.includes('locale%5D=US')));
    check('the main store keeps its countries', w.store.accounts[0].locales.join() === 'US,GB,DE');
  }
  // 2. signed out of Amazon: not marked done, the sign-in screen can show
  {
    const w = makeWorld({ signedOut: true });
    await w.load({ ...REQ });
    check('signed out: first load stays pending', !w.store.firstLoad && w.store.status.signedOut === true && !w.store.status.first);
  }
  // 3. every report fails: an error with a retry, not an empty "loaded" dashboard
  {
    const w = makeWorld({ failAll: true });
    await w.load({ ...REQ, locales: ['US'] });
    check('all reports failing: stays on the loading screen with the error', !w.store.firstLoad || w.store.status.first?.stage === 'error', JSON.stringify({ first: w.store.status.first?.stage, done: !!w.store.firstLoad }));
  }
  // 4. the plan becomes Pro while the first load runs (trial starts at sign-in)
  {
    const w = makeWorld({ plan: 'free' });
    const p = w.load({ ...REQ });
    await new Promise((r) => setTimeout(r, 20));
    w.store.license = w.license('pro');
    await p;
    check('plan upgraded mid-load: loads again with the Pro tables', !!w.store.firstLoad && Object.keys(w.store.cache).some((k) => k.includes('|product')));
  }
  // 5. someone updating from an earlier version sees no progress screen
  {
    const w = makeWorld({ preset: { status: { checkedAt: Date.now() }, cache: { 'demo-20|US|month|day': { v: 2, at: Date.now(), range: ['2026-01-01', '2026-01-31'], rows: [] } } } });
    await w.load({ ...REQ });
    check('existing user: marked done at once, no progress screen', w.store.firstLoad?.existing === true && !w.history.some((s) => s.first));
  }
  // 6. the real sign-in order: the account is stored first, the plan answers a moment later, the dashboard asks for data in between
  {
    const w = makeWorld();
    w.store.license = { account: w.license('pro').account };           // signed in, plan not known yet
    let asked = 0;
    vm.runInContext('licenseSyncRoute', w.ctx);                         // the real function the stub replaces
    w.ctx.licenseSyncRoute = async () => { asked++; await new Promise((r) => setTimeout(r, 60)); w.store.license = w.license('pro'); return { ok: true, plan: 'pro' }; };
    const signIn = vm.runInContext("licenseSync('status')", w.ctx);     // what signing in does right after storing the account
    await Promise.all([signIn, w.load({ ...REQ, force: true })]);
    const runs = w.history.reduce((n, s, i, a) => n + (s.first && s.first.stage === 'stores' && (!i || !a[i - 1].first || a[i - 1].first.stage !== 'stores') ? 1 : 0), 0);
    check('signing in with a Pro plan shows the loading screen once', runs === 1, `(started ${runs}x)`);
    check('and it loads as Pro from the start', w.history.filter((s) => s.first && s.first.stage !== 'stores').every((s) => s.first.pro) && !!w.store.firstLoad);
    check('the plan is not asked twice', asked === 1, `(asked ${asked}x)`);
  }
  const within = (ms, p) => Promise.race([p.then(() => true), new Promise((r) => setTimeout(() => r(false), ms))]);
  const quick = (w, ms = 60) => vm.runInContext(`NET_TIMEOUT_MS = ${ms}`, w.ctx);
  // 7. one report that Amazon never answers: the load still finishes
  {
    let once = true;
    const w = makeWorld({ silent: (u) => once && u.includes('/reporting/table') && !(once = false) });
    quick(w);
    check('one unanswered request: the first load still finishes', await within(8000, w.load({ ...REQ })) && !!w.store.firstLoad);
  }
  // 8. Amazon stops answering reports: an error with "Try again", and trying again works
  {
    let down = true;
    const w = makeWorld({ silent: (u) => down && u.includes('.com/reporting/') });
    quick(w);
    const ended = await within(8000, w.load({ ...REQ }));
    check('Amazon silent: the load ends with a message', ended && w.store.status.first?.stage === 'error' && /not answering/.test(w.store.status.first.message), JSON.stringify(w.store.status.first));
    check('Amazon silent: it stops after 3 reports', w.requests.filter((u) => u.includes('.com/reporting/')).length === 3, `(${w.requests.filter((u) => u.includes('.com/reporting/')).length})`);
    down = false;
    check('Try again then finishes the first load', await within(8000, w.load({ ...REQ, force: true })) && !!w.store.firstLoad);
  }
  // 9. a silent country site does not count as "no account there"
  {
    const w = makeWorld({ silent: (u) => u.startsWith('https://partnernet.amazon.de') });
    quick(w);
    await within(8000, w.load({ ...REQ }));
    check('silent country site: load finishes and the site is asked again later', !!w.store.firstLoad && !w.store.sitesProbed?.DE);
  }
  // 10. existing account signing in, Chrome never answers the push registration and our server never answers
  {
    const w = makeWorld();
    w.store.license = { account: w.license('pro').account };
    w.ctx.chrome.gcm = { register() {}, onMessage: { addListener() {} } };
    vm.runInContext('PLAN_WAIT_MS = 300', w.ctx);
    const p = w.load({ ...REQ });
    await new Promise((r) => setTimeout(r, 100));
    check('waiting for the plan: progress is already recorded', w.store.status.first?.stage === 'stores' && !!w.store.status.first.at);
    check('push registration and plan never answer: the load still finishes', await within(12000, p) && !!w.store.firstLoad);
  }
  // 11. the counts of finished lines never change
  {
    const w = makeWorld();
    await w.load({ ...REQ });
    const seen = (k) => [...new Set(w.history.filter((s) => s.first && s.first[k] !== undefined).map((s) => JSON.stringify(s.first[k])))];
    check('main-account store count is given once', seen('stores').length === 1, seen('stores').join(' '));
    check('extra stores and totals are given separately', seen('extra').length === 1 && seen('totals').length === 1, `${seen('extra')} ${seen('totals')}`);
  }
  console.log(failures ? `${failures} FAILED` : 'all passed');
  process.exit(failures ? 1 : 0);
})();
