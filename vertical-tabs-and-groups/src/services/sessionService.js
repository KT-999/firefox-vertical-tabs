/**
 * 分頁工作階段匯出與匯入服務 (Session Export / Import Service)
 */
import { TabService } from './tabService.js';
import { GROUP_COLORS, DEFAULT_GROUP_COLOR, TAB_GROUP_ID_NONE } from '../config/constants.js';

const extApi = typeof browser !== 'undefined' ? browser : (typeof chrome !== 'undefined' ? chrome : null);

export const EXPORT_FORMAT_VERSION = 1;
export const DEFAULT_BACKUP_FOLDER = 'vertical-tabs-backups';

/**
 * 檢查 URL 是否可安全匯出與休眠匯入 (僅允許 http / https)
 */
export function isValidWebUrl(url) {
  if (typeof url !== 'string' || !url.trim()) return false;
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch (e) {
    return false;
  }
}

/**
 * 清理並驗證 Favicon URL（僅允許 http / https 或安全的點陣圖 data:image/ URI）
 */
export function sanitizeFaviconUrl(url) {
  if (typeof url !== 'string') return '';
  const trimmed = url.trim();
  if (!trimmed) return '';
  if (/^data:image\/(png|jpeg|jpg|gif|webp|x-icon|vnd\.microsoft\.icon);base64,/i.test(trimmed)) {
    return trimmed;
  }
  return isValidWebUrl(trimmed) ? trimmed : '';
}

/**
 * 將單一視窗的分頁與分頁群組整理為匯出 JSON 結構 (可供側邊欄與背景定時備份共用)
 */
export function buildWindowExportPayload(tabs, {
  tabGroupsMap = null,
  containerMap = null,
  collapsedGroups = null,
  windowMeta = null
} = {}) {
  const sortedTabs = [...(tabs || [])].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
  const exportedTabs = [];
  const referencedGroupIds = [];
  const seenGroups = new Set();

  for (const tab of sortedTabs) {
    if (!isValidWebUrl(tab.url)) continue;

    const gId = tab.groupId !== undefined ? tab.groupId : TAB_GROUP_ID_NONE;
    const isGrouped = !tab.pinned && gId !== TAB_GROUP_ID_NONE;
    const groupKey = isGrouped ? String(gId) : null;

    if (groupKey && !seenGroups.has(groupKey)) {
      seenGroups.add(groupKey);
      referencedGroupIds.push(gId);
    }

    const containerMeta = (tab.cookieStoreId && containerMap)
      ? containerMap.get(tab.cookieStoreId)
      : null;

    const safeFavicon = sanitizeFaviconUrl(tab.favIconUrl);

    exportedTabs.push({
      title: tab.title || tab.url,
      url: tab.url,
      pinned: Boolean(tab.pinned),
      groupId: groupKey,
      favIconUrl: safeFavicon,
      cookieStoreId: (tab.cookieStoreId && tab.cookieStoreId !== 'firefox-default') ? tab.cookieStoreId : null,
      containerName: containerMeta ? containerMeta.name : null
    });
  }

  const exportedGroups = referencedGroupIds.map((gId) => {
    const meta = tabGroupsMap ? tabGroupsMap.get(gId) : null;
    const color = (meta?.color && GROUP_COLORS[meta.color]) ? meta.color : DEFAULT_GROUP_COLOR;
    const collapsed = Boolean(
      (collapsedGroups && collapsedGroups.has(gId)) || meta?.collapsed
    );

    return {
      id: String(gId),
      title: meta?.title || '',
      color,
      collapsed
    };
  });

  const payload = {
    version: EXPORT_FORMAT_VERSION,
    exportedAt: new Date().toISOString(),
    groups: exportedGroups,
    tabs: exportedTabs
  };

  if (windowMeta && typeof windowMeta === 'object') {
    payload.window = windowMeta;
  }

  return payload;
}

/**
 * 將目前視窗的分頁與分頁群組整理為匯出 JSON 結構
 */
export function buildExportPayload(store) {
  return buildWindowExportPayload(store.allTabs || [], {
    tabGroupsMap: store.tabGroupsMap,
    containerMap: store.containerMap,
    collapsedGroups: store.collapsedGroups
  });
}

/**
 * 將單一分頁群組及其內部分頁整理為匯出 JSON 結構
 */
export function buildGroupExportPayload(group, groupTabs, store = null) {
  const groupsMap = new Map();
  if (group && group.id !== undefined) {
    groupsMap.set(group.id, group);
  }
  const payload = buildWindowExportPayload(groupTabs || [], {
    tabGroupsMap: groupsMap,
    containerMap: store?.containerMap || null,
    collapsedGroups: store?.collapsedGroups || null
  });
  payload.scope = 'single-group';
  return payload;
}

/**
 * 產生本地日期資料夾名稱 (YYYY-MM-DD)
 */
export function formatDateFolder(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/**
 * 產生本地時間戳記 (HHMMSS)
 */
export function formatTimeStamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

/**
 * 清理使用者輸入的備份子資料夾路徑 (Firefox downloads API 僅允許相對路徑且禁止 ..)
 */
export function sanitizeBackupFolder(folderInput) {
  if (typeof folderInput !== 'string') return DEFAULT_BACKUP_FOLDER;

  const segments = folderInput
    .replace(/\\/g, '/')
    .split('/')
    .map((seg) => seg.trim().replace(/[<>:"|?*\x00-\x1F]/g, '').replace(/^\.+|\.+$/g, ''))
    .filter((seg) => seg.length > 0 && seg !== '.' && seg !== '..');

  return segments.length > 0 ? segments.join('/') : DEFAULT_BACKUP_FOLDER;
}

/**
 * 產生匯出檔案名稱 (本地時間戳記)
 */
export function generateExportFilename(date = new Date()) {
  return `vertical-tabs-backup-${formatDateFolder(date)}-${formatTimeStamp(date)}.json`;
}

/**
 * 清理單一檔名片段，移除作業系統不允許的字元
 */
export function sanitizeFilenameSegment(text, fallback = 'group') {
  if (typeof text !== 'string') return fallback;
  const cleaned = text
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, '')
    .replace(/\s+/g, '-')
    .replace(/^[.-]+|[.-]+$/g, '')
    .slice(0, 48);
  return cleaned || fallback;
}

/**
 * 產生單一群組備份檔案名稱
 */
export function generateGroupBackupFilename(groupTitle, date = new Date()) {
  const safeName = sanitizeFilenameSegment(groupTitle, 'group');
  return `group-${safeName}-${formatDateFolder(date)}-${formatTimeStamp(date)}.json`;
}

/**
 * 產生多視窗備份單一視窗檔案名稱
 */
export function generateWindowBackupFilename(windowIndex = 1, date = new Date()) {
  return `backup-${formatTimeStamp(date)}-window-${windowIndex}.json`;
}

/**
 * 組合含日期子資料夾層級的相對下載路徑 (<baseFolder>/<YYYY-MM-DD>/<filename>)
 */
export function buildBackupRelativePath({
  baseFolder = DEFAULT_BACKUP_FOLDER,
  filename,
  date = new Date(),
  includeDateFolder = true
}) {
  const safeBase = sanitizeBackupFolder(baseFolder);
  const safeName = filename || generateExportFilename(date);
  if (includeDateFolder) {
    return `${safeBase}/${formatDateFolder(date)}/${safeName}`;
  }
  return `${safeBase}/${safeName}`;
}

/**
 * 監聽下載完成後釋放 Blob ObjectURL，並可選擇從下載清單/歷史中清除紀錄（不刪除硬碟檔案）
 */
function scheduleDownloadCleanup(downloadId, url, { eraseFromHistory = false } = {}) {
  let cleaned = false;
  const finalize = (isComplete = false) => {
    if (cleaned) return;
    cleaned = true;
    try {
      URL.revokeObjectURL(url);
    } catch (_) {
      // ignore
    }
    if (extApi?.downloads?.onChanged && listener) {
      try {
        extApi.downloads.onChanged.removeListener(listener);
      } catch (_) {
        // ignore
      }
    }
    if (eraseFromHistory && isComplete && extApi?.downloads?.erase && downloadId !== undefined && downloadId !== null) {
      extApi.downloads.erase({ id: downloadId }).catch(() => {
        // ignore
      });
    }
  };

  let listener = null;
  if (extApi?.downloads?.onChanged && downloadId !== undefined && downloadId !== null) {
    listener = (delta) => {
      if (delta.id !== downloadId) return;
      if (delta.state && (delta.state.current === 'complete' || delta.state.current === 'interrupted')) {
        finalize(delta.state.current === 'complete');
      }
    };
    extApi.downloads.onChanged.addListener(listener);

    // 防止極小檔案在註冊監聽前就已完成下載
    if (extApi?.downloads?.search) {
      extApi.downloads.search({ id: downloadId }).then((items) => {
        const item = items?.[0];
        if (item && (item.state === 'complete' || item.state === 'interrupted')) {
          finalize(item.state === 'complete');
        }
      }).catch(() => {
        // ignore
      });
    }
  }

  // 最長 60 秒後強制回收，避免記憶體外洩
  setTimeout(() => finalize(false), 60000);
}

/**
 * 觸發瀏覽器下載 JSON 檔案
 * - saveAs: true 時會跳出作業系統「另存新檔」對話框，讓使用者自由選擇任意匯出路徑
 * - saveAs: false 時會直接儲存至 Firefox 下載目錄下的相對路徑 (自動建立子資料夾)
 * - eraseFromHistory: true 時於下載完成後自動從下載清單與歷史中隱藏紀錄（不刪除實際檔案）
 */
export async function downloadExportFile(payload, filename = generateExportFilename(), options = {}) {
  const { saveAs = true, eraseFromHistory = false } = options;
  const jsonStr = JSON.stringify(payload, null, 2);
  const blob = new Blob([jsonStr], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);

  if (extApi?.downloads?.download) {
    try {
      const downloadId = await extApi.downloads.download({
        url,
        filename,
        saveAs: Boolean(saveAs),
        conflictAction: 'uniquify'
      });
      scheduleDownloadCleanup(downloadId, url, { eraseFromHistory: Boolean(eraseFromHistory) });
      return { ok: true, canceled: false, downloadId, filename };
    } catch (err) {
      try {
        URL.revokeObjectURL(url);
      } catch (_) {
        // ignore
      }
      const msg = String(err?.message || err || '').toLowerCase();
      if (msg.includes('cancel')) {
        return { ok: false, canceled: true, filename };
      }
      console.warn('sessionService: downloads.download 失敗，嘗試降級下載', err);
      // 若為非靜默手動匯出，才降級使用 <a download>
      if (!saveAs) {
        return { ok: false, canceled: false, error: err?.message || 'DOWNLOAD_FAILED', filename };
      }
    }
  }

  // 降級方案 (無 downloads 權限或非擴充環境時，於 DOM 環境透過 <a download> 下載)
  if (typeof document !== 'undefined') {
    const fallbackUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = fallbackUrl;
    link.download = filename.split('/').pop() || generateExportFilename();
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);

    setTimeout(() => {
      URL.revokeObjectURL(fallbackUrl);
    }, 1500);
    return { ok: true, canceled: false, filename: link.download };
  }

  return { ok: false, canceled: false, error: 'NO_DOWNLOAD_API', filename };
}

/**
 * 解析並驗證匯入檔案 JSON 內容
 */
export function parseImportJson(jsonText) {
  let raw;
  try {
    raw = JSON.parse(jsonText);
  } catch (e) {
    throw new Error('INVALID_JSON');
  }

  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.tabs)) {
    throw new Error('INVALID_FORMAT');
  }

  const rawGroups = Array.isArray(raw.groups) ? raw.groups : [];
  const groupMap = new Map();

  for (const g of rawGroups) {
    if (!g || g.id === undefined || g.id === null) continue;
    const id = String(g.id);
    groupMap.set(id, {
      id,
      title: typeof g.title === 'string' ? g.title : '',
      color: (typeof g.color === 'string' && GROUP_COLORS[g.color]) ? g.color : DEFAULT_GROUP_COLOR,
      collapsed: Boolean(g.collapsed)
    });
  }

  const tabs = [];
  let skippedCount = 0;
  const usedGroupIds = new Set();

  raw.tabs.forEach((tab, idx) => {
    if (!tab || !isValidWebUrl(tab.url)) {
      skippedCount++;
      return;
    }

    const pinned = Boolean(tab.pinned);
    const rawGroupId = (tab.groupId !== undefined && tab.groupId !== null && tab.groupId !== TAB_GROUP_ID_NONE)
      ? String(tab.groupId)
      : null;
    const validGroupId = (!pinned && rawGroupId && groupMap.has(rawGroupId)) ? rawGroupId : null;

    if (validGroupId) {
      usedGroupIds.add(validGroupId);
    }

    tabs.push({
      _uid: `import-tab-${idx}`,
      title: (typeof tab.title === 'string' && tab.title.trim()) ? tab.title.trim() : tab.url.trim(),
      url: tab.url.trim(),
      pinned,
      groupId: validGroupId,
      favIconUrl: sanitizeFaviconUrl(tab.favIconUrl),
      cookieStoreId: typeof tab.cookieStoreId === 'string' ? tab.cookieStoreId : null,
      containerName: typeof tab.containerName === 'string' ? tab.containerName : null
    });
  });

  if (tabs.length === 0) {
    throw new Error('NO_VALID_TABS');
  }

  // 只保留確實包含有效分頁的群組，維持原順序
  const groups = Array.from(groupMap.values()).filter((g) => usedGroupIds.has(g.id));

  return {
    exportedAt: typeof raw.exportedAt === 'string' ? raw.exportedAt : null,
    groups,
    tabs,
    skippedCount
  };
}

/**
 * 嘗試對應目前瀏覽器已存在的容器 ID
 */
function resolveContainerId(tab, containerMap) {
  if (!containerMap || containerMap.size === 0) return null;

  if (tab.cookieStoreId && containerMap.has(tab.cookieStoreId)) {
    return tab.cookieStoreId;
  }

  if (tab.containerName) {
    for (const [storeId, meta] of containerMap.entries()) {
      if (meta && meta.name === tab.containerName) {
        return storeId;
      }
    }
  }

  return null;
}

/**
 * 執行匯入所選分頁與群組 (所有匯入的分頁皆為休眠狀態)
 */
export async function importSelectedTabs({
  parsedData,
  selectedUids,
  windowId = null,
  containerMap = null
}) {
  const selectedSet = selectedUids instanceof Set ? selectedUids : new Set(selectedUids);
  const selectedTabs = parsedData.tabs.filter((t) => selectedSet.has(t._uid));

  const pinnedTabs = [];
  const groupedTabsMap = new Map();
  const ungroupedTabs = [];

  for (const tab of selectedTabs) {
    if (tab.pinned) {
      pinnedTabs.push(tab);
    } else if (tab.groupId) {
      if (!groupedTabsMap.has(tab.groupId)) {
        groupedTabsMap.set(tab.groupId, []);
      }
      groupedTabsMap.get(tab.groupId).push(tab);
    } else {
      ungroupedTabs.push(tab);
    }
  }

  const groupMetaById = new Map(parsedData.groups.map((g) => [g.id, g]));

  let importedTabsCount = 0;
  let importedGroupsCount = 0;
  let failedCount = 0;

  // 1. 匯入固定分頁 (休眠)
  for (const tab of pinnedTabs) {
    const cookieStoreId = resolveContainerId(tab, containerMap);
    const created = await TabService.createDiscardedTab({
      url: tab.url,
      title: tab.title,
      pinned: true,
      windowId,
      cookieStoreId
    });
    if (created) {
      importedTabsCount++;
    } else {
      failedCount++;
    }
  }

  // 2. 匯入分頁群組與群組內分頁 (休眠)
  for (const [origGroupId, tabsInGroup] of groupedTabsMap.entries()) {
    const createdIds = [];

    for (const tab of tabsInGroup) {
      const cookieStoreId = resolveContainerId(tab, containerMap);
      const created = await TabService.createDiscardedTab({
        url: tab.url,
        title: tab.title,
        pinned: false,
        windowId,
        cookieStoreId
      });
      if (created && created.id !== undefined) {
        createdIds.push(created.id);
        importedTabsCount++;
      } else {
        failedCount++;
      }
    }

    if (createdIds.length > 0 && TabService.hasTabGroupsSupport()) {
      const meta = groupMetaById.get(origGroupId);
      try {
        const newGroupId = await TabService.groupTabs(createdIds, null, windowId);
        if (newGroupId !== null && newGroupId !== undefined) {
          await TabService.updateGroup(newGroupId, {
            title: meta?.title || '',
            color: meta?.color || DEFAULT_GROUP_COLOR,
            collapsed: Boolean(meta?.collapsed)
          });
          importedGroupsCount++;
        }
      } catch (e) {
        console.warn('sessionService: 建立匯入群組失敗', e);
      }
    }
  }

  // 3. 匯入未分組分頁 (休眠)
  for (const tab of ungroupedTabs) {
    const cookieStoreId = resolveContainerId(tab, containerMap);
    const created = await TabService.createDiscardedTab({
      url: tab.url,
      title: tab.title,
      pinned: false,
      windowId,
      cookieStoreId
    });
    if (created) {
      importedTabsCount++;
    } else {
      failedCount++;
    }
  }

  return {
    importedTabsCount,
    importedGroupsCount,
    failedCount
  };
}
