/**
 * 多視窗與定時備份服務 (Scheduled & Multi-Window Backup Service)
 * 供背景腳本 (background.js) 與側邊欄 UI 共用
 */
import {
  DEFAULT_BACKUP_FOLDER,
  buildWindowExportPayload,
  buildBackupRelativePath,
  formatDateFolder,
  generateWindowBackupFilename,
  sanitizeBackupFolder,
  downloadExportFile
} from './sessionService.js';

const extApi = typeof browser !== 'undefined' ? browser : (typeof chrome !== 'undefined' ? chrome : null);

export const BACKUP_SETTINGS_KEY = 'vertical_tabs_backup_settings';
export const BACKUP_STATUS_KEY = 'vertical_tabs_backup_status';
export const BACKUP_ALARM_NAME = 'vertical-tabs-auto-backup';

export const ALLOWED_INTERVALS = [15, 30, 60, 180, 360, 720, 1440];

export const DEFAULT_BACKUP_SETTINGS = {
  enabled: false,
  intervalMinutes: 60,
  backupFolder: DEFAULT_BACKUP_FOLDER,
  askPathOnManualExport: true,
  includePrivateWindows: false,
  skipIfUnchanged: true
};

/**
 * 規範化備份設定，確保數值與路徑有效
 */
export function normalizeBackupSettings(raw = {}) {
  const intervalNum = Number(raw.intervalMinutes);
  const intervalMinutes = ALLOWED_INTERVALS.includes(intervalNum)
    ? intervalNum
    : DEFAULT_BACKUP_SETTINGS.intervalMinutes;

  return {
    enabled: Boolean(raw.enabled),
    intervalMinutes,
    backupFolder: sanitizeBackupFolder(raw.backupFolder || DEFAULT_BACKUP_FOLDER),
    askPathOnManualExport: raw.askPathOnManualExport !== undefined
      ? Boolean(raw.askPathOnManualExport)
      : DEFAULT_BACKUP_SETTINGS.askPathOnManualExport,
    includePrivateWindows: Boolean(raw.includePrivateWindows),
    skipIfUnchanged: raw.skipIfUnchanged !== undefined
      ? Boolean(raw.skipIfUnchanged)
      : DEFAULT_BACKUP_SETTINGS.skipIfUnchanged
  };
}

/**
 * 計算所有視窗分頁與群組的穩定指紋，用於判斷自上次備份以來是否有變動
 */
function computeSnapshotHash(preparedWindows) {
  const normalized = preparedWindows.map(({ payload }) => ({
    groups: (payload.groups || []).map((g) => [g.id, g.title, g.color]),
    tabs: (payload.tabs || []).map((tab) => [tab.url, tab.pinned, tab.groupId, tab.cookieStoreId])
  }));
  const str = JSON.stringify(normalized);
  let hash = 2166136261;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `${str.length}:${(hash >>> 0).toString(16)}`;
}

/**
 * 讀取備份設定
 */
export async function getBackupSettings() {
  if (!extApi?.storage?.local) return { ...DEFAULT_BACKUP_SETTINGS };
  try {
    const res = await extApi.storage.local.get(BACKUP_SETTINGS_KEY);
    return normalizeBackupSettings(res?.[BACKUP_SETTINGS_KEY] || {});
  } catch (e) {
    console.warn('backupService: 讀取設定失敗', e);
    return { ...DEFAULT_BACKUP_SETTINGS };
  }
}

/**
 * 儲存備份設定並同步定時排程
 */
export async function saveBackupSettings(partialSettings) {
  const current = await getBackupSettings();
  const next = normalizeBackupSettings({ ...current, ...partialSettings });

  if (extApi?.storage?.local) {
    await extApi.storage.local.set({ [BACKUP_SETTINGS_KEY]: next });
  }

  await syncBackupAlarm(next);
  return next;
}

/**
 * 讀取最近一次備份狀態
 */
export async function getBackupStatus() {
  if (!extApi?.storage?.local) return null;
  try {
    const res = await extApi.storage.local.get(BACKUP_STATUS_KEY);
    return res?.[BACKUP_STATUS_KEY] || null;
  } catch (e) {
    return null;
  }
}

/**
 * 儲存最近一次備份狀態
 */
export async function saveBackupStatus(status) {
  if (!extApi?.storage?.local) return;
  try {
    await extApi.storage.local.set({ [BACKUP_STATUS_KEY]: status });
  } catch (e) {
    console.warn('backupService: 儲存備份狀態失敗', e);
  }
}

/**
 * 依據設定同步 browser.alarms 定時排程
 */
export async function syncBackupAlarm(settings = null) {
  if (!extApi?.alarms) return;

  const cfg = settings ? normalizeBackupSettings(settings) : await getBackupSettings();
  try {
    await extApi.alarms.clear(BACKUP_ALARM_NAME);
  } catch (e) {
    // ignore
  }

  if (cfg.enabled) {
    extApi.alarms.create(BACKUP_ALARM_NAME, {
      delayInMinutes: cfg.intervalMinutes,
      periodInMinutes: cfg.intervalMinutes
    });
  }
}

/**
 * 取得所有容器資訊 Map
 */
async function loadContainerMap() {
  const containerMap = new Map();
  if (!extApi?.contextualIdentities?.query) return containerMap;
  try {
    const identities = await extApi.contextualIdentities.query({});
    for (const c of identities || []) {
      containerMap.set(c.cookieStoreId, c);
    }
  } catch (e) {
    // 容器功能可能未啟用
  }
  return containerMap;
}

/**
 * 取得指定視窗的分頁群組 Map
 */
async function loadTabGroupsMap(windowId) {
  const groupsMap = new Map();
  if (!extApi?.tabGroups?.query) return groupsMap;
  try {
    const groups = await extApi.tabGroups.query({ windowId });
    for (const g of groups || []) {
      groupsMap.set(g.id, g);
    }
  } catch (e) {
    // 視窗可能無群組或瀏覽器版本不支援
  }
  return groupsMap;
}

/**
 * 執行所有視窗的分頁與群組備份
 * 每個視窗會依日期建立子資料夾：<backupFolder>/<YYYY-MM-DD>/backup-<HHMMSS>-window-<n>.json
 */
export async function runMultiWindowBackup({
  trigger = 'scheduled',
  settingsOverride = null
} = {}) {
  const cfg = settingsOverride
    ? normalizeBackupSettings(settingsOverride)
    : await getBackupSettings();

  if (!extApi?.windows?.getAll) {
    return { ok: false, windowsCount: 0, tabsCount: 0, groupsCount: 0, error: 'NO_WINDOWS_API' };
  }

  const now = new Date();
  const dateFolder = formatDateFolder(now);
  const safeBaseFolder = sanitizeBackupFolder(cfg.backupFolder);
  const folderPath = `${safeBaseFolder}/${dateFolder}`;

  try {
    const allWindows = await extApi.windows.getAll({
      populate: true,
      windowTypes: ['normal']
    });

    const targetWindows = (allWindows || []).filter((win) => {
      if (!cfg.includePrivateWindows && win.incognito) return false;
      return Array.isArray(win.tabs) && win.tabs.length > 0;
    });

    const containerMap = await loadContainerMap();

    let exportedWindows = 0;
    let exportedTabs = 0;
    let exportedGroups = 0;
    const savedFiles = [];

    // 先整理所有有有效分頁的視窗，以計算準確的 totalWindows
    const preparedWindows = [];
    for (const win of targetWindows) {
      const tabGroupsMap = await loadTabGroupsMap(win.id);
      const payload = buildWindowExportPayload(win.tabs, {
        tabGroupsMap,
        containerMap
      });
      if (payload.tabs.length > 0) {
        preparedWindows.push({ win, payload });
      }
    }

    const totalWindows = preparedWindows.length;
    if (totalWindows === 0) {
      return {
        ok: true,
        empty: true,
        skipped: false,
        windowsCount: 0,
        tabsCount: 0,
        groupsCount: 0,
        folderPath
      };
    }

    const snapshotHash = computeSnapshotHash(preparedWindows);
    if (trigger === 'scheduled' && cfg.skipIfUnchanged) {
      const prevStatus = await getBackupStatus();
      if (prevStatus && !prevStatus.lastError && prevStatus.lastSnapshotHash === snapshotHash) {
        return {
          ok: true,
          empty: false,
          skipped: true,
          windowsCount: 0,
          tabsCount: 0,
          groupsCount: 0,
          folderPath
        };
      }
    }

    for (let i = 0; i < totalWindows; i++) {
      const { win, payload } = preparedWindows[i];
      const windowIndex = i + 1;

      payload.window = {
        index: windowIndex,
        totalWindows,
        id: win.id,
        focused: Boolean(win.focused),
        incognito: Boolean(win.incognito),
        backupTrigger: trigger
      };

      const filename = generateWindowBackupFilename(windowIndex, now);
      const relativePath = buildBackupRelativePath({
        baseFolder: safeBaseFolder,
        filename,
        date: now,
        includeDateFolder: true
      });

      const result = await downloadExportFile(payload, relativePath, {
        saveAs: false,
        eraseFromHistory: true
      });
      if (result.ok) {
        exportedWindows++;
        exportedTabs += payload.tabs.length;
        exportedGroups += payload.groups.length;
        savedFiles.push(relativePath);
      }
    }

    const status = {
      lastBackupAt: now.toISOString(),
      lastBackupWindows: exportedWindows,
      lastBackupTabs: exportedTabs,
      lastBackupGroups: exportedGroups,
      lastBackupFolder: folderPath,
      lastTrigger: trigger,
      lastSnapshotHash: exportedWindows > 0 ? snapshotHash : null,
      lastError: exportedWindows === 0 ? 'DOWNLOAD_FAILED' : null
    };
    await saveBackupStatus(status);

    return {
      ok: exportedWindows > 0,
      empty: false,
      windowsCount: exportedWindows,
      tabsCount: exportedTabs,
      groupsCount: exportedGroups,
      folderPath,
      files: savedFiles
    };
  } catch (err) {
    console.error('backupService: 多視窗備份失敗', err);
    await saveBackupStatus({
      lastBackupAt: now.toISOString(),
      lastBackupWindows: 0,
      lastBackupTabs: 0,
      lastBackupGroups: 0,
      lastBackupFolder: folderPath,
      lastTrigger: trigger,
      lastError: err?.message || 'BACKUP_ERROR'
    });
    return {
      ok: false,
      windowsCount: 0,
      tabsCount: 0,
      groupsCount: 0,
      folderPath,
      error: err?.message || 'BACKUP_ERROR'
    };
  }
}
