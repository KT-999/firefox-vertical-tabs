/**
 * 多視窗與定時備份服務 (Scheduled & Multi-Window Backup Service)
 * 供背景腳本 (background.js) 與側邊欄 UI 共用
 */
import {
  DEFAULT_BACKUP_FOLDER,
  buildWindowExportPayload,
  buildGroupExportPayload,
  buildBackupRelativePath,
  formatDateFolder,
  generateWindowBackupFilename,
  generateGroupBackupFilename,
  sanitizeBackupFolder,
  downloadExportFile
} from './sessionService.js';

const extApi = typeof browser !== 'undefined' ? browser : (typeof chrome !== 'undefined' ? chrome : null);

export const BACKUP_SETTINGS_KEY = 'vertical_tabs_backup_settings';
export const BACKUP_STATUS_KEY = 'vertical_tabs_backup_status';
export const BACKUP_HISTORY_KEY = 'vertical_tabs_backup_history';
export const DOWNLOADS_ROOT_KEY = 'vertical_tabs_downloads_root';
export const BACKUP_ALARM_NAME = 'vertical-tabs-auto-backup';

export const ALLOWED_INTERVALS = [15, 30, 60, 180, 360, 720, 1440];

export const DEFAULT_BACKUP_SETTINGS = {
  enabled: false,
  intervalMinutes: 60,
  backupFolder: DEFAULT_BACKUP_FOLDER,
  askPathOnManualExport: true,
  includePrivateWindows: false,
  skipIfUnchanged: true,
  maxBackupsPerDay: 0,
  maxBackupDays: 0
};

function normalizeLimit(value, max) {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.min(max, Math.floor(num));
}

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
      : DEFAULT_BACKUP_SETTINGS.skipIfUnchanged,
    maxBackupsPerDay: normalizeLimit(raw.maxBackupsPerDay, 999),
    maxBackupDays: normalizeLimit(raw.maxBackupDays, 3650)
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
 * 讀取備份歷史索引（供單日上限與保留天數自動清理使用）
 */
export async function getBackupHistory() {
  if (!extApi?.storage?.local) return [];
  try {
    const res = await extApi.storage.local.get(BACKUP_HISTORY_KEY);
    return Array.isArray(res?.[BACKUP_HISTORY_KEY]) ? res[BACKUP_HISTORY_KEY] : [];
  } catch (e) {
    return [];
  }
}

/**
 * 儲存備份歷史索引
 */
export async function saveBackupHistory(history) {
  if (!extApi?.storage?.local) return;
  try {
    await extApi.storage.local.set({ [BACKUP_HISTORY_KEY]: Array.isArray(history) ? history : [] });
  } catch (e) {
    console.warn('backupService: 儲存備份歷史失敗', e);
  }
}

/**
 * 依「最大備份天數」與「單日最大備份數」計算應保留與應刪除的最舊備份清單
 */
export function computeRetentionPlan(history = [], { maxBackupsPerDay = 0, maxBackupDays = 0 } = {}) {
  const maxDays = normalizeLimit(maxBackupDays, 3650);
  const maxPerDay = normalizeLimit(maxBackupsPerDay, 999);

  // 依建立時間由舊到新排序
  const sorted = [...(history || [])].sort((a, b) => {
    const ta = String(a?.createdAt || '');
    const tb = String(b?.createdAt || '');
    return ta.localeCompare(tb);
  });

  const deleteIds = new Set();

  // 1. 最大備份天數限制：超過時從最舊的日期開始整日刪除
  if (maxDays > 0) {
    const distinctDates = Array.from(
      new Set(sorted.map((item) => item?.dateFolder).filter(Boolean))
    ).sort();

    if (distinctDates.length > maxDays) {
      const expiredDates = new Set(distinctDates.slice(0, distinctDates.length - maxDays));
      for (const item of sorted) {
        if (expiredDates.has(item?.dateFolder)) {
          deleteIds.add(item.id);
        }
      }
    }
  }

  // 2. 單日最大備份數限制：每日超過上限時從當日最舊的備份開始刪除
  if (maxPerDay > 0) {
    const byDate = new Map();
    for (const item of sorted) {
      if (deleteIds.has(item.id)) continue;
      const key = item?.dateFolder || '';
      if (!byDate.has(key)) byDate.set(key, []);
      byDate.get(key).push(item);
    }

    for (const entries of byDate.values()) {
      if (entries.length > maxPerDay) {
        const excessCount = entries.length - maxPerDay;
        for (let i = 0; i < excessCount; i++) {
          deleteIds.add(entries[i].id);
        }
      }
    }
  }

  const kept = [];
  const toDelete = [];
  for (const item of sorted) {
    if (deleteIds.has(item.id)) {
      toDelete.push(item);
    } else {
      kept.push(item);
    }
  }

  return { kept, toDelete };
}

/**
 * 實際刪除超出上限的最舊備份檔案與下載紀錄，並更新備份歷史索引
 */
export async function pruneBackupHistory(history, { maxBackupsPerDay = 0, maxBackupDays = 0 } = {}) {
  const { kept, toDelete } = computeRetentionPlan(history, { maxBackupsPerDay, maxBackupDays });

  let deletedFiles = 0;
  for (const entry of toDelete) {
    for (const file of entry?.files || []) {
      if (file?.downloadId !== undefined && file?.downloadId !== null) {
        await cleanupProbeDownload(file.downloadId, null);
        deletedFiles++;
      }
    }
  }

  // 若未啟用保留上限，仍僅保留最近 500 筆索引以避免 storage.local 長期膨脹（不刪除實際檔案）
  const storedHistory = (maxBackupsPerDay <= 0 && maxBackupDays <= 0 && kept.length > 500)
    ? kept.slice(kept.length - 500)
    : kept;

  await saveBackupHistory(storedHistory);
  return {
    deletedRuns: toDelete.length,
    deletedFiles,
    keptCount: storedHistory.length
  };
}

/**
 * 單獨備份指定分頁群組為 JSON 檔案
 */
export async function backupSingleGroup(group, groupTabs, store = null) {
  const payload = buildGroupExportPayload(group, groupTabs, store);
  if (payload.tabs.length === 0) {
    return { ok: true, empty: true, canceled: false, tabsCount: 0 };
  }

  const settings = await getBackupSettings();
  const now = new Date();
  const baseFilename = generateGroupBackupFilename(group?.title || '', now);
  const targetFilename = settings.askPathOnManualExport
    ? baseFilename
    : buildBackupRelativePath({
        baseFolder: settings.backupFolder,
        filename: baseFilename,
        date: now,
        includeDateFolder: true
      });

  const result = await downloadExportFile(payload, targetFilename, {
    saveAs: settings.askPathOnManualExport
  });

  if (result?.canceled) {
    return { ok: false, empty: false, canceled: true, tabsCount: payload.tabs.length };
  }

  return {
    ok: Boolean(result?.ok),
    empty: false,
    canceled: false,
    tabsCount: payload.tabs.length,
    filename: targetFilename
  };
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

  // 若現有排程已符合目標設定則直接略過，避免與 storage.onChanged 併發清除/重建造成競態
  try {
    const existing = await extApi.alarms.get(BACKUP_ALARM_NAME);
    if (!cfg.enabled && !existing) return;
    if (cfg.enabled && existing && existing.periodInMinutes === cfg.intervalMinutes) return;
  } catch (_) {
    // ignore
  }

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

    const retentionEnabled = cfg.maxBackupsPerDay > 0 || cfg.maxBackupDays > 0;
    const savedFileRecords = [];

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
        eraseFromHistory: !retentionEnabled
      });
      if (result.ok) {
        exportedWindows++;
        exportedTabs += payload.tabs.length;
        exportedGroups += payload.groups.length;
        savedFiles.push(relativePath);
        savedFileRecords.push({
          downloadId: result.downloadId ?? null,
          filename: relativePath
        });
      }
    }

    let prunedRuns = 0;
    if (savedFileRecords.length > 0) {
      const history = await getBackupHistory();
      history.push({
        id: `${now.toISOString()}-${Math.random().toString(36).slice(2, 8)}`,
        createdAt: now.toISOString(),
        dateFolder,
        folder: safeBaseFolder,
        trigger,
        files: savedFileRecords
      });
      const pruneResult = await pruneBackupHistory(history, {
        maxBackupsPerDay: cfg.maxBackupsPerDay,
        maxBackupDays: cfg.maxBackupDays
      });
      prunedRuns = pruneResult.deletedRuns;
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
      files: savedFiles,
      prunedRuns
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

/**
 * 讀取快取的瀏覽器下載根目錄路徑
 */
export async function getCachedDownloadsRoot() {
  if (!extApi?.storage?.local) return '';
  try {
    const res = await extApi.storage.local.get(DOWNLOADS_ROOT_KEY);
    return typeof res?.[DOWNLOADS_ROOT_KEY] === 'string' ? res[DOWNLOADS_ROOT_KEY] : '';
  } catch (_) {
    return '';
  }
}

/**
 * 儲存偵測到的瀏覽器下載根目錄路徑
 */
export async function saveCachedDownloadsRoot(rootPath) {
  if (!extApi?.storage?.local || !rootPath) return;
  try {
    await extApi.storage.local.set({ [DOWNLOADS_ROOT_KEY]: normalizeFsPath(rootPath) });
  } catch (_) {
    // ignore
  }
}

/**
 * 判斷輸入是否為作業系統絕對路徑（例如 C:\...、D:/...、\\server\... 或 /Users/...）
 */
export function isAbsoluteFsPath(input) {
  if (typeof input !== 'string') return false;
  const trimmed = input.trim();
  return /^[a-zA-Z]:[\\/]/.test(trimmed) || /^\\\\/.test(trimmed) || trimmed.startsWith('/');
}

/**
 * 解析使用者手動輸入的備份資料夾路徑：
 * - 若為相對路徑：清理並回傳
 * - 若為絕對路徑且位於已知下載目錄內：自動轉為相對子資料夾
 * - 若為絕對路徑且不在下載目錄內：回報 outsideDownloads，避免錯誤拼接成 Downloads/D/...
 */
export function resolveFolderInput(rawInput, downloadsRoot = '') {
  const trimmed = typeof rawInput === 'string' ? rawInput.trim() : '';
  if (!trimmed) {
    return { ok: true, isAbsolute: false, converted: false, folder: DEFAULT_BACKUP_FOLDER };
  }

  if (!isAbsoluteFsPath(trimmed)) {
    return { ok: true, isAbsolute: false, converted: false, folder: sanitizeBackupFolder(trimmed) };
  }

  const normalizedRoot = normalizeFsPath(downloadsRoot);
  if (normalizedRoot) {
    const normalizedInput = normalizeFsPath(trimmed);
    const comp = extractRelativeSubfolder(`${normalizedInput}/placeholder.txt`, normalizedRoot);
    if (comp.insideDownloads) {
      return {
        ok: true,
        isAbsolute: true,
        converted: true,
        isRoot: comp.isRoot,
        folder: comp.isRoot ? DEFAULT_BACKUP_FOLDER : comp.relativeFolder,
        downloadsRoot: normalizedRoot
      };
    }
  }

  return {
    ok: false,
    isAbsolute: true,
    outsideDownloads: true,
    downloadsRoot: normalizedRoot || 'Downloads'
  };
}

/**
 * 標準化作業系統路徑（統一轉為正斜線並去除尾端斜線）
 */
function normalizeFsPath(fsPath) {
  if (typeof fsPath !== 'string') return '';
  const unified = fsPath.trim().replace(/\\/g, '/');
  if (unified === '/') return '/';
  return unified.replace(/\/+$/, '');
}

/**
 * 取得檔案所屬的父資料夾路徑
 */
function getParentDir(filePath) {
  const normalized = normalizeFsPath(filePath);
  const idx = normalized.lastIndexOf('/');
  if (idx <= 0) return normalized;
  return normalized.slice(0, idx);
}

/**
 * 計算使用者透過系統視窗選取的檔案路徑，相對於瀏覽器預設下載根目錄的子資料夾路徑
 */
export function extractRelativeSubfolder(pickedFilePath, downloadsRootPath) {
  const pickedDir = getParentDir(pickedFilePath);
  const rootDir = normalizeFsPath(downloadsRootPath);

  if (!pickedDir || !rootDir) {
    return {
      insideDownloads: false,
      isRoot: false,
      relativeFolder: null,
      pickedDir,
      rootDir
    };
  }

  // 先做精確比對，再做不分大小寫比對（相容 Windows / macOS APFS）
  if (pickedDir === rootDir || pickedDir.toLowerCase() === rootDir.toLowerCase()) {
    return {
      insideDownloads: true,
      isRoot: true,
      relativeFolder: '',
      pickedDir,
      rootDir
    };
  }

  const rootPrefix = `${rootDir}/`;
  const matchesExact = pickedDir.startsWith(rootPrefix);
  const matchesCaseInsensitive = !matchesExact && pickedDir.toLowerCase().startsWith(rootPrefix.toLowerCase());

  if (matchesExact || matchesCaseInsensitive) {
    const rawRel = pickedDir.slice(rootPrefix.length);
    return {
      insideDownloads: true,
      isRoot: false,
      relativeFolder: sanitizeBackupFolder(rawRel),
      pickedDir,
      rootDir
    };
  }

  return {
    insideDownloads: false,
    isRoot: false,
    relativeFolder: null,
    pickedDir,
    rootDir
  };
}

/**
 * 等待指定下載 ID 完成或中斷，並回傳 DownloadItem
 */
function waitForDownloadCompletion(downloadId, timeoutMs = 15000) {
  return new Promise((resolve) => {
    let settled = false;
    let listener = null;
    let timer = null;

    const finish = (item) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (listener && extApi?.downloads?.onChanged) {
        try {
          extApi.downloads.onChanged.removeListener(listener);
        } catch (_) {
          // ignore
        }
      }
      resolve(item);
    };

    const queryAndCheck = async () => {
      try {
        const items = await extApi.downloads.search({ id: downloadId });
        const item = items?.[0];
        if (item && (item.state === 'complete' || item.state === 'interrupted')) {
          finish(item);
        }
      } catch (_) {
        finish(null);
      }
    };

    if (extApi?.downloads?.onChanged) {
      listener = (delta) => {
        if (delta.id !== downloadId) return;
        if (delta.state && (delta.state.current === 'complete' || delta.state.current === 'interrupted')) {
          queryAndCheck();
        }
      };
      extApi.downloads.onChanged.addListener(listener);
    }

    // 防止極小檔案在註冊監聽前已完成
    queryAndCheck();

    timer = setTimeout(() => finish(null), timeoutMs);
  });
}

/**
 * 徹底清理路徑探測用的暫存下載（依 Firefox 規範：必須先 removeFile 再 erase）
 */
async function cleanupProbeDownload(downloadId, blobUrl) {
  if (blobUrl) {
    try {
      URL.revokeObjectURL(blobUrl);
    } catch (_) {
      // ignore
    }
  }
  if (downloadId === undefined || downloadId === null) return;

  if (extApi?.downloads?.removeFile) {
    try {
      await extApi.downloads.removeFile(downloadId);
    } catch (_) {
      // 檔案若未建立或已被移除可安全略過
    }
  }
  if (extApi?.downloads?.erase) {
    try {
      await extApi.downloads.erase({ id: downloadId });
    } catch (_) {
      // ignore
    }
  }
}

/**
 * 開啟系統選擇路徑視窗，讓使用者挑選自動備份資料夾（需位於瀏覽器下載目錄內）
 */
export async function pickBackupFolder(currentFolder = DEFAULT_BACKUP_FOLDER) {
  if (!extApi?.downloads?.download || !extApi?.downloads?.search) {
    return { ok: false, canceled: false, error: 'NO_DOWNLOADS_API' };
  }

  const markerBlob = new Blob(
    ['Vertical Tabs backup folder location check (safe to delete)'],
    { type: 'text/plain;charset=utf-8' }
  );
  const markerUrl = URL.createObjectURL(markerBlob);
  let pickerId = null;

  try {
    pickerId = await extApi.downloads.download({
      url: markerUrl,
      filename: 'backup-folder-check.txt',
      saveAs: true,
      conflictAction: 'overwrite'
    });
  } catch (err) {
    URL.revokeObjectURL(markerUrl);
    const msg = String(err?.message || err || '').toLowerCase();
    if (msg.includes('cancel')) {
      return { ok: false, canceled: true };
    }
    console.warn('backupService: 開啟路徑選擇視窗失敗', err);
    return { ok: false, canceled: false, error: err?.message || 'PICKER_FAILED' };
  }

  const pickedItem = await waitForDownloadCompletion(pickerId, 120000);
  await cleanupProbeDownload(pickerId, markerUrl);

  if (!pickedItem || pickedItem.state !== 'complete' || !pickedItem.filename) {
    const isCanceled = pickedItem?.error === 'USER_CANCELED';
    return { ok: false, canceled: Boolean(isCanceled), error: isCanceled ? null : 'PICKER_INCOMPLETE' };
  }

  // 取得 Firefox 目前實際的預設下載根目錄路徑（注意：Firefox 禁止檔名以 "." 開頭）
  const probeBlob = new Blob(['ok'], { type: 'text/plain;charset=utf-8' });
  const probeUrl = URL.createObjectURL(probeBlob);
  let probeId = null;
  let downloadsRoot = '';

  try {
    probeId = await extApi.downloads.download({
      url: probeUrl,
      filename: `vtab-root-probe-${Date.now()}.txt`,
      saveAs: false,
      conflictAction: 'overwrite'
    });
    const probeItem = await waitForDownloadCompletion(probeId, 15000);
    if (probeItem?.filename) {
      downloadsRoot = getParentDir(probeItem.filename);
    }
  } catch (err) {
    console.warn('backupService: 探測下載根目錄失敗', err);
  } finally {
    await cleanupProbeDownload(probeId, probeUrl);
  }

  if (!downloadsRoot) {
    return { ok: false, canceled: false, error: 'ROOT_DETECT_FAILED' };
  }

  await saveCachedDownloadsRoot(downloadsRoot);

  const comparison = extractRelativeSubfolder(pickedItem.filename, downloadsRoot);
  if (comparison.insideDownloads) {
    return {
      ok: true,
      canceled: false,
      isRoot: comparison.isRoot,
      folder: comparison.isRoot ? DEFAULT_BACKUP_FOLDER : comparison.relativeFolder,
      pickedDir: comparison.pickedDir,
      downloadsRoot: comparison.rootDir
    };
  }

  return {
    ok: false,
    canceled: false,
    outsideDownloads: true,
    pickedDir: comparison.pickedDir,
    downloadsRoot: comparison.rootDir
  };
}
