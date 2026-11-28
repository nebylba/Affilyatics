// Languages of the interface. Shared by the dashboard (<script>) and the background worker (importScripts).
//
// The code and its texts are written in English. For another language, this file translates the text that is about to be
// shown: whole texts from STRINGS, texts with numbers or names in them from PATTERNS (lang-strings.js). A MutationObserver
// does it for everything the dashboard draws, before it is painted. Anything without a translation stays in English;
// the website repo tool chrome-store/tools/i18n-check.mjs lists such texts. Figures, store ids, tracking IDs and product names are never changed.

const UI_LANGS = { en: 'English', fr: 'Français', de: 'Deutsch', es: 'Español' };
const UI_LOCALE = { fr: 'fr-FR', de: 'de-DE', es: 'es-ES' };
const I18N = { lang: 'en', miss: null };      // miss: set to a Set to collect untranslated texts (tests)

const browserLang = () => String((typeof navigator !== 'undefined' && navigator.language) || 'en').slice(0, 2).toLowerCase();
// pref: 'auto' (follow the browser) or a language code
function setLang(pref) {
  I18N.lang = UI_LANGS[pref] ? pref : (UI_LANGS[browserLang()] ? browserLang() : 'en');
  return I18N.lang;
}
// the locale for dates and numbers: the chosen language; for English, the browser's own English locale if it has one
const uiLocale = () => UI_LOCALE[I18N.lang] || (browserLang() === 'en' ? undefined : 'en-US');

function lookup(text, depth) {
  const i = ['fr', 'de', 'es'].indexOf(I18N.lang);
  if (i < 0 || depth > 4) return null;
  const strings = typeof STRINGS !== 'undefined' ? STRINGS : {};
  if (Object.prototype.hasOwnProperty.call(strings, text)) return strings[text][i];
  for (const [re, out] of (typeof PATTERNS !== 'undefined' ? PATTERNS : [])) {
    const m = text.match(re);
    if (m) return out[i].replace(/\$(\d)/g, (_, n) => { const part = m[Number(n)] || ''; const t = lookup(part, depth + 1); return t === null ? part : t; });
  }
  // several sentences, or "a · b · c": translate the parts
  for (const [split, join] of [[/ · /, ' · '], [/(?<=[.!?])\s+(?=[A-ZÀ-Ü"“(~])/, ' ']]) {
    const parts = text.split(split);
    if (parts.length < 2) continue;
    const done = parts.map((p) => lookup(p, depth + 1));
    if (join === ' ' ? done.every((d) => d !== null) : done.some((d) => d !== null)) return done.map((d, n) => (d === null ? parts[n] : d)).join(join);
  }
  return null;
}

// translate one piece of text, keeping the spaces around it
function tr(s) {
  if (I18N.lang === 'en' || !s) return s;
  const m = String(s).match(/^(\s*)([\s\S]*?)(\s*)$/);
  const core = m[2].replace(/\s+/g, ' ');
  if (!/[A-Za-z]{2}/.test(core)) return s;
  const out = lookup(core, 0);
  if (out === null) { if (I18N.miss) I18N.miss.add(core); return s; }
  return m[1] + out + m[3];
}

// ---- the dashboard: translate what is drawn ----------------------------------------------------------------
const I18N_ATTRS = ['title', 'aria-label', 'placeholder', 'data-tip', 'alt'];
const I18N_SKIP = 'script, style, [translate="no"], td.wrap, .gcode';
const i18nDone = new WeakMap();                     // text node -> the text we wrote, so we never translate twice

function translateTextNode(node) {
  if (i18nDone.get(node) === node.nodeValue) return;
  const out = tr(node.nodeValue);
  i18nDone.set(node, out);
  if (out !== node.nodeValue) node.nodeValue = out;
}
function translateAttrs(el) {
  for (const a of I18N_ATTRS) {
    const v = el.getAttribute(a);
    if (!v) continue;
    const mark = el.i18nAttrs || (el.i18nAttrs = {});
    if (mark[a] === v) continue;
    const out = tr(v);
    mark[a] = out;
    if (out !== v) el.setAttribute(a, out);
  }
}
function translateDOM(root) {
  if (I18N.lang === 'en' || !root) return;
  if (root.nodeType === 3) { if (!(root.parentElement && root.parentElement.closest(I18N_SKIP))) translateTextNode(root); return; }
  if (root.nodeType !== 1 || root.closest(I18N_SKIP)) return;
  translateAttrs(root);
  for (const child of [...root.childNodes]) translateDOM(child);
}
function startTranslating() {
  if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') return;
  document.documentElement.lang = I18N.lang;
  if (I18N.lang === 'en') return;
  translateDOM(document.body);
  new MutationObserver((records) => {
    for (const r of records) {
      if (r.type === 'childList') r.addedNodes.forEach(translateDOM);
      else if (r.type === 'characterData') translateDOM(r.target);
      else if (r.target.closest && !r.target.closest(I18N_SKIP)) translateAttrs(r.target);
    }
  }).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: I18N_ATTRS });
}
