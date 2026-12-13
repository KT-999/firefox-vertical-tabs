/**
 * 自動休眠閒置分頁服務 (Auto-Discard Idle Tabs Service)
 * 定期將超過指定閒置時間的背景分頁設為休眠，釋放 Firefox 記憶體
 */
const extApi = typeof browser !== 'undefined' ? browser : (typeof chrome !== 'undefined' ? chrome : null);

export const AUTODISCARD_SETTINGS_KEY = 'vertical_tabs_autodiscard_settings';
export const AUTODISCARD_ALARM_NAME = 'vertical-tabs-auto-discard';
export const ALLOWED_IDLE_MINUTES = [15, 30, 60, 120, 240];

export const DEFAULT_AUTODISCARD_SETTINGS = {
  enabled: false,
  idleMinutes: 30,
  excludePinned: true,
  excludeAudible: true
};

export function normalizeAutoDiscardSettings(raw = {}) {
  const mins = Number(raw.idleMinutes);
  const idleMinutes = ALLOWED_IDLE_MINUTES.includes(mins)
    ? mins
    : DEFAULT_AUTODISCARD_SETTINGS.idleMinutes;

  return {
    enabled: Boolean(raw.enabled),
    idleMinutes,
    excludePinned: raw.excludePinned !== undefined ? Boolean(raw.excludePinned) : true,
    excludeAudible: raw.excludeAudible !== undefined ? Boolean(raw.excludeAudible) : true
  };
}

export async function getAutoDiscardSettings() {
  if (!extApi?.storage?.local) return { ...DEFAULT_AUTODISCARD_SETTINGS };
  try {
    const res = await extApi.storage.local.get(AUTODISCARD_SETTINGS_KEY);
    return normalizeAutoDiscardSettings(res?.[AUTODISCARD_SETTINGS_KEY] || {});
  } catch (e) {
    return { ...DEFAULT_AUTODISCARD_SETTINGS };
  }
}

export async function saveAutoDiscardSettings(partial) {
  const current = await getAutoDiscardSettings();
  const next = normalizeAutoDiscardSettings({ ...current, ...partial });

  if (extApi?.storage?.local) {
    await extApi.storage.local.set({ [AUTODISCARD_SETTINGS_KEY]: next });
  }
  await syncAutoDiscardAlarm(next);
  return next;
}

export async function syncAutoDiscardAlarm(settings = null) {
  if (!extApi?.alarms) return;
  const cfg = settings ? normalizeAutoDiscardSettings(settings) : await getAutoDiscardSettings();

  try {
    const existing = await extApi.alarms.get(AUTODISCARD_ALARM_NAME);
    if (!cfg.enabled && !existing) return;
    if (cfg.enabled && existing && existing.periodInMinutes === 5) return;
  } catch (_) {
    // ignore
  }

  try {
    await extApi.alarms.clear(AUTODISCARD_ALARM_NAME);
  } catch (_) {
    // ignore
  }

  if (cfg.enabled) {
    extApi.alarms.create(AUTODISCARD_ALARM_NAME, {
      delayInMinutes: 5,
      periodInMinutes: 5
    });
  }
}

function isDiscardableUrl(url) {
  if (typeof url !== 'string') return false;
  return url.startsWith('http://') || url.startsWith('https://');
}

/**
 * 掃描並休眠所有超過閒置時間門檻的背景分頁
 */
export async function runAutoDiscardSweep(settingsOverride = null) {
  const cfg = settingsOverride
    ? normalizeAutoDiscardSettings(settingsOverride)
    : await getAutoDiscardSettings();

  if (!cfg.enabled || !extApi?.tabs?.query || !extApi?.tabs?.discard) {
    return 0;
  }

  try {
    const allTabs = await extApi.tabs.query({});
    const now = Date.now();
    const thresholdMs = cfg.idleMinutes * 60 * 1000;

    const targetIds = [];
    for (const tab of allTabs || []) {
      if (!tab || tab.id === undefined) continue;
      if (tab.active || tab.discarded) continue;
      if (cfg.excludePinned && tab.pinned) continue;
      if (cfg.excludeAudible && tab.audible) continue;
      if (!isDiscardableUrl(tab.url)) continue;

      if (typeof tab.lastAccessed === 'number' && (now - tab.lastAccessed) >= thresholdMs) {
        targetIds.push(tab.id);
      }
    }

    if (targetIds.length === 0) return 0;

    try {
      await extApi.tabs.discard(targetIds);
      return targetIds.length;
    } catch (_) {
      // 若批次失敗則逐一嘗試
      let count = 0;
      for (const id of targetIds) {
        try {
          await extApi.tabs.discard(id);
          count++;
        } catch (__) {
          // ignore
        }
      }
      return count;
    }
  } catch (err) {
    console.warn('autoDiscardService: 掃描休眠失敗', err);
    return 0;
  }
}
