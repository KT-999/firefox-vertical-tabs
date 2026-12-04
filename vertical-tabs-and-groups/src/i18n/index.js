/**
 * 國際化語系模組 (i18n Module)
 * 支援自動偵測 Firefox 介面語言或由使用者手動切換：
 * 繁體中文 (zh-TW)、簡體中文 (zh-CN)、日語 (ja)、英文 (en)
 */
import zhTW from './locales/zh-TW.js';
import zhCN from './locales/zh-CN.js';
import ja from './locales/ja.js';
import ko from './locales/ko.js';
import en from './locales/en.js';

const extApi = typeof browser !== 'undefined' ? browser : (typeof chrome !== 'undefined' ? chrome : null);

export const LOCALE_STORAGE_KEY = 'vertical_tabs_ui_locale';

export const LOCALE_OPTIONS = [
  { value: 'auto', labelKey: 'languageAuto' },
  { value: 'zh-TW', label: '繁體中文' },
  { value: 'zh-CN', label: '简体中文' },
  { value: 'ja', label: '日本語' },
  { value: 'ko', label: '한국어' },
  { value: 'en', label: 'English' }
];

const localeMap = {
  'zh-TW': zhTW,
  'zh-CN': zhCN,
  'ja': ja,
  'ko': ko,
  'en': en
};

/**
 * 偵測 Firefox 語言環境
 * @returns {'zh-TW' | 'zh-CN' | 'ja' | 'en'}
 */
export function detectLocale() {
  let lang = '';

  try {
    if (extApi && extApi.i18n && typeof extApi.i18n.getUILanguage === 'function') {
      lang = extApi.i18n.getUILanguage();
    }
  } catch (e) {
    console.debug('i18n: 無法取得 extApi.i18n.getUILanguage()', e);
  }

  if (!lang) {
    lang = (navigator.languages && navigator.languages[0]) || navigator.language || 'en';
  }

  const normalized = lang.toLowerCase().replace('_', '-');

  // 判斷簡體中文環境 (zh-CN, zh-SG, zh-Hans 等)
  if (
    normalized === 'zh-cn' ||
    normalized === 'zh-sg' ||
    normalized.startsWith('zh-hans') ||
    normalized.startsWith('zh-cn-') ||
    normalized.startsWith('zh-sg-')
  ) {
    return 'zh-CN';
  }

  // 判斷繁體中文環境 (zh-TW, zh-HK, zh-MO, zh-Hant, 通用 zh 等)
  const isTraditionalChinese =
    normalized === 'zh-tw' ||
    normalized === 'zh-hk' ||
    normalized === 'zh-mo' ||
    normalized.startsWith('zh-hant') ||
    normalized.startsWith('zh-tw-') ||
    normalized.startsWith('zh-hk-') ||
    normalized.startsWith('zh-mo-') ||
    normalized === 'zh';

  if (isTraditionalChinese) {
    return 'zh-TW';
  }

  // 判斷日語環境 (ja, ja-JP 等)
  if (normalized === 'ja' || normalized.startsWith('ja-')) {
    return 'ja';
  }

  // 判斷韓語環境 (ko, ko-KR 等)
  if (normalized === 'ko' || normalized.startsWith('ko-')) {
    return 'ko';
  }

  return 'en';
}

export let currentLocale = detectLocale();
let currentPreference = 'auto';
let messages = localeMap[currentLocale] || en;
let storageListenerBound = false;
const localeListeners = new Set();

function normalizePreference(pref) {
  if (pref === 'auto') return 'auto';
  if (typeof pref === 'string' && localeMap[pref]) return pref;
  return 'auto';
}

/**
 * 同步更新 Firefox 側邊欄頂部標題 (sidebarAction.setTitle)
 */
export function syncSidebarTitle() {
  if (extApi?.sidebarAction?.setTitle) {
    try {
      extApi.sidebarAction.setTitle({ title: t('title') });
    } catch (e) {
      console.debug('i18n: sidebarAction.setTitle 失敗', e);
    }
  }
}

function applyLocaleState(pref, { notify = true } = {}) {
  const normalizedPref = normalizePreference(pref);
  const resolvedLocale = normalizedPref === 'auto' ? detectLocale() : normalizedPref;
  const changed = normalizedPref !== currentPreference || resolvedLocale !== currentLocale;

  currentPreference = normalizedPref;
  currentLocale = resolvedLocale;
  messages = localeMap[currentLocale] || en;

  if (typeof document !== 'undefined' && document.documentElement) {
    document.documentElement.lang = currentLocale;
  }

  syncSidebarTitle();

  if (notify && changed) {
    for (const listener of localeListeners) {
      try {
        listener(currentLocale, currentPreference);
      } catch (err) {
        console.error('i18n listener error:', err);
      }
    }
  }
}

/**
 * 初始化語系設定（讀取使用者已儲存的偏好並監聽跨分頁變更）
 */
export async function initI18n() {
  if (extApi?.storage?.local) {
    try {
      const res = await extApi.storage.local.get(LOCALE_STORAGE_KEY);
      if (res && res[LOCALE_STORAGE_KEY] !== undefined) {
        applyLocaleState(res[LOCALE_STORAGE_KEY], { notify: false });
      } else {
        applyLocaleState('auto', { notify: false });
      }
    } catch (e) {
      applyLocaleState('auto', { notify: false });
    }
  }

  if (!storageListenerBound && extApi?.storage?.onChanged) {
    storageListenerBound = true;
    extApi.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== 'local' || !changes[LOCALE_STORAGE_KEY]) return;
      applyLocaleState(changes[LOCALE_STORAGE_KEY].newValue, { notify: true });
    });
  }

  return currentLocale;
}

/**
 * 切換並持久化介面語系偏好 ('auto' | 'zh-TW' | 'zh-CN' | 'ja' | 'en')
 */
export async function setLocalePreference(pref) {
  const normalizedPref = normalizePreference(pref);
  if (extApi?.storage?.local) {
    try {
      await extApi.storage.local.set({ [LOCALE_STORAGE_KEY]: normalizedPref });
    } catch (e) {
      console.warn('i18n: 儲存語系偏好失敗', e);
    }
  }
  applyLocaleState(normalizedPref, { notify: true });
  return currentLocale;
}

/**
 * 取得目前儲存的語系偏好 ('auto' | 'zh-TW' | 'zh-CN' | 'ja' | 'en')
 */
export function getLocalePreference() {
  return currentPreference;
}

/**
 * 取得目前實際生效的語系代碼
 */
export function getCurrentLocale() {
  return currentLocale;
}

/**
 * 訂閱語系變更事件
 */
export function onLocaleChange(listener) {
  localeListeners.add(listener);
  return () => localeListeners.delete(listener);
}

/**
 * 取得多國語系翻譯字串
 * @param {string} key - 詞條鍵名
 * @param {Record<string, string | number>} [params] - 變數替換參數
 * @returns {string}
 */
export function t(key, params = {}) {
  let text = messages[key] || en[key] || key;
  for (const [k, v] of Object.entries(params)) {
    text = text.replace(new RegExp(`\\{${k}\\}`, 'g'), String(v));
  }
  return text;
}

/**
 * 自動翻譯 DOM 節點中帶有 data-i18n 屬性的靜態元素
 */
export function applyDomTranslations() {
  if (typeof document === 'undefined') return;
  document.title = t('title');

  document.querySelectorAll('[data-i18n]').forEach(el => {
    const key = el.getAttribute('data-i18n');
    if (key) el.textContent = t(key);
  });

  document.querySelectorAll('[data-i18n-title]').forEach(el => {
    const key = el.getAttribute('data-i18n-title');
    if (key) {
      const val = t(key);
      el.setAttribute('title', val);
      el.setAttribute('aria-label', val);
    }
  });

  document.querySelectorAll('[data-i18n-placeholder]').forEach(el => {
    const key = el.getAttribute('data-i18n-placeholder');
    if (key) el.setAttribute('placeholder', t(key));
  });

  document.querySelectorAll('[data-i18n-aria]').forEach(el => {
    const key = el.getAttribute('data-i18n-aria');
    if (key) el.setAttribute('aria-label', t(key));
  });
}
