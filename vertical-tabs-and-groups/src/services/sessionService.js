/**
 * 分頁工作階段匯出與匯入服務 (Session Export / Import Service)
 */
import { TabService } from './tabService.js';
import { GROUP_COLORS, DEFAULT_GROUP_COLOR, TAB_GROUP_ID_NONE } from '../config/constants.js';

export const EXPORT_FORMAT_VERSION = 1;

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
 * 將目前視窗的分頁與分頁群組整理為匯出 JSON 結構
 */
export function buildExportPayload(store) {
  const sortedTabs = [...(store.allTabs || [])].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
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

    const containerMeta = (tab.cookieStoreId && store.containerMap)
      ? store.containerMap.get(tab.cookieStoreId)
      : null;

    const safeFavicon = (
      tab.favIconUrl &&
      !tab.favIconUrl.startsWith('chrome://') &&
      !tab.favIconUrl.startsWith('moz-icon://')
    ) ? tab.favIconUrl : '';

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
    const meta = store.tabGroupsMap ? store.tabGroupsMap.get(gId) : null;
    const color = (meta?.color && GROUP_COLORS[meta.color]) ? meta.color : DEFAULT_GROUP_COLOR;
    const collapsed = Boolean(
      (store.collapsedGroups && store.collapsedGroups.has(gId)) || meta?.collapsed
    );

    return {
      id: String(gId),
      title: meta?.title || '',
      color,
      collapsed
    };
  });

  return {
    version: EXPORT_FORMAT_VERSION,
    exportedAt: new Date().toISOString(),
    groups: exportedGroups,
    tabs: exportedTabs
  };
}

/**
 * 產生匯出檔案名稱 (本地時間戳記)
 */
export function generateExportFilename(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  const yyyy = date.getFullYear();
  const mm = pad(date.getMonth() + 1);
  const dd = pad(date.getDate());
  const hh = pad(date.getHours());
  const min = pad(date.getMinutes());
  const ss = pad(date.getSeconds());
  return `vertical-tabs-backup-${yyyy}-${mm}-${dd}-${hh}${min}${ss}.json`;
}

/**
 * 觸發瀏覽器下載 JSON 檔案
 */
export function downloadExportFile(payload, filename = generateExportFilename()) {
  const jsonStr = JSON.stringify(payload, null, 2);
  const blob = new Blob([jsonStr], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);

  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);

  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1500);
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
      favIconUrl: typeof tab.favIconUrl === 'string' ? tab.favIconUrl : '',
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
        const newGroupId = await TabService.groupTabs(createdIds);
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
