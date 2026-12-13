/**
 * 瀏覽器分頁與群組 API 封裝服務
 */
import { TAB_GROUP_ID_NONE } from '../config/constants.js';
import { t } from '../i18n/index.js';

const extApi = typeof browser !== 'undefined' ? browser : (typeof chrome !== 'undefined' ? chrome : null);

export class TabService {
  /**
   * 檢查當前瀏覽器是否支援 tabGroups API
   */
  static hasTabGroupsSupport() {
    return Boolean(extApi && extApi.tabGroups && typeof extApi.tabGroups.query === 'function');
  }

  /**
   * 取得當前視窗資訊
   */
  static async getCurrentWindow() {
    if (!extApi || !extApi.windows) return null;
    try {
      return await extApi.windows.getCurrent();
    } catch (e) {
      console.warn('TabService: 取得當前視窗失敗', e);
      return null;
    }
  }

  /**
   * 取得所有一般視窗與其分頁列表
   */
  static async getAllWindows({ populate = true, includePrivate = false } = {}) {
    if (!extApi?.windows?.getAll) return [];
    try {
      const windows = await extApi.windows.getAll({
        populate,
        windowTypes: ['normal']
      });
      return includePrivate ? windows : windows.filter((w) => !w.incognito);
    } catch (e) {
      console.warn('TabService: 取得所有視窗失敗', e);
      return [];
    }
  }

  /**
   * 聚焦指定視窗
   */
  static async focusWindow(windowId) {
    if (!extApi?.windows?.update || windowId === null || windowId === undefined) return null;
    try {
      return await extApi.windows.update(windowId, { focused: true });
    } catch (e) {
      console.warn('TabService: 聚焦視窗失敗', e);
      return null;
    }
  }

  /**
   * 查詢當前視窗的所有分頁
   */
  static async getTabs(currentWindow = true) {
    if (!extApi || !extApi.tabs) return [];
    try {
      return await extApi.tabs.query({ currentWindow });
    } catch (e) {
      console.error('TabService: 查詢分頁失敗', e);
      return [];
    }
  }

  /**
   * 查詢指定視窗或所有視窗的分頁群組
   */
  static async getTabGroups(windowId) {
    if (!this.hasTabGroupsSupport()) return [];
    try {
      const query = windowId !== undefined && windowId !== null ? { windowId } : {};
      return await extApi.tabGroups.query(query);
    } catch (e) {
      console.debug('TabService: tabGroups.query 失敗或無群組', e);
      return [];
    }
  }

  /**
   * 切換至指定分頁
   */
  static async activateTab(tabId) {
    return extApi?.tabs?.update(tabId, { active: true });
  }

  /**
   * 關閉單一分頁
   */
  static async closeTab(tabId) {
    return extApi?.tabs?.remove(tabId);
  }

  /**
   * 關閉多個分頁
   */
  static async closeTabs(tabIds) {
    if (!tabIds || tabIds.length === 0) return;
    return extApi?.tabs?.remove(tabIds);
  }

  /**
   * 建立新分頁
   */
  static async createTab(options = { active: true }) {
    return extApi?.tabs?.create(options);
  }

  /**
   * 建立休眠狀態的新分頁 (Discarded Tab)
   * Firefox 規定 discarded: true 時必須 active: false，並可指定 title 以避免載入頁面。
   */
  static async createDiscardedTab({ url, title, pinned = false, windowId = null, cookieStoreId = null }) {
    if (!extApi?.tabs?.create || !url) return null;

    const baseProps = {
      url,
      active: false,
      discarded: true
    };

    if (title) baseProps.title = title;
    if (windowId !== null && windowId !== undefined) baseProps.windowId = windowId;
    if (cookieStoreId) baseProps.cookieStoreId = cookieStoreId;

    const createProps = pinned ? { ...baseProps, pinned: true } : baseProps;

    try {
      return await extApi.tabs.create(createProps);
    } catch (e) {
      // 若指定容器不存在導致失敗，移除 cookieStoreId 後重試
      if (createProps.cookieStoreId) {
        const withoutContainer = { ...createProps };
        delete withoutContainer.cookieStoreId;
        try {
          return await extApi.tabs.create(withoutContainer);
        } catch (_) {
          // 繼續嘗試 pinned fallback
        }
      }

      // 部分 Firefox 版本不允許在 tabs.create 同時指定 pinned: true 與 discarded: true
      if (pinned) {
        try {
          const unpinnedDiscarded = { ...baseProps };
          delete unpinnedDiscarded.cookieStoreId;
          const tab = await extApi.tabs.create(unpinnedDiscarded);
          if (tab && tab.id !== undefined) {
            await extApi.tabs.update(tab.id, { pinned: true });
          }
          return tab;
        } catch (err2) {
          try {
            const fallbackProps = { url, active: false, pinned: true };
            if (windowId !== null && windowId !== undefined) fallbackProps.windowId = windowId;
            const tab = await extApi.tabs.create(fallbackProps);
            if (tab && tab.id !== undefined) {
              await this.discardTab(tab.id);
            }
            return tab;
          } catch (err3) {
            console.warn('TabService createDiscardedTab pinned fallback error:', url, err3);
            return null;
          }
        }
      }

      console.warn('TabService createDiscardedTab error:', url, e);
      return null;
    }
  }

  /**
   * 移動分頁順序（可選跨視窗移動）
   */
  static async moveTab(tabId, index, windowId = null) {
    const moveProps = { index };
    if (windowId !== null && windowId !== undefined) {
      moveProps.windowId = windowId;
    }
    return extApi?.tabs?.move(tabId, moveProps);
  }

  /**
   * 批次移動多個分頁至指定視窗
   */
  static async moveTabsToWindow(tabIds, windowId, index = -1) {
    if (!extApi?.tabs?.move || !tabIds || tabIds.length === 0) return [];
    const ids = Array.isArray(tabIds) ? tabIds : [tabIds];
    return extApi.tabs.move(ids, { windowId, index });
  }

  /**
   * 將多個分頁移至新建立的視窗（新視窗會自動繼承首個分頁的隱私模式狀態）
   */
  static async createWindowWithTabs(tabIds) {
    if (!extApi?.windows?.create || !tabIds || tabIds.length === 0) return null;
    const ids = Array.isArray(tabIds) ? tabIds : [tabIds];
    const [firstId, ...restIds] = ids;
    const newWin = await extApi.windows.create({
      tabId: firstId,
      focused: true
    });
    if (newWin && restIds.length > 0) {
      await this.moveTabsToWindow(restIds, newWin.id, -1);
    }
    return newWin;
  }

  /**
   * 複製分頁
   */
  static async duplicateTab(tabId) {
    return extApi?.tabs?.duplicate(tabId);
  }

  /**
   * 重新載入分頁
   */
  static async reloadTab(tabId) {
    return extApi?.tabs?.reload(tabId);
  }

  /**
   * 固定/取消固定分頁
   */
  static async setTabPinned(tabId, pinned) {
    return extApi?.tabs?.update(tabId, { pinned });
  }

  /**
   * 靜音/取消靜音分頁
   */
  static async setTabMuted(tabId, muted) {
    return extApi?.tabs?.update(tabId, { muted });
  }

  /**
   * 休眠單一分頁 (釋放記憶體)
   * @returns {Promise<boolean>} 是否成功執行休眠
   */
  static async discardTab(tabId) {
    if (!extApi?.tabs?.discard) return false;
    try {
      await extApi.tabs.discard(tabId);
      return true;
    } catch (e) {
      console.debug('TabService discardTab error:', e);
      return false;
    }
  }

  /**
   * 批次休眠多個分頁
   */
  static async discardTabs(tabIds) {
    if (!extApi?.tabs?.discard || !tabIds || tabIds.length === 0) return 0;
    let count = 0;
    for (const id of tabIds) {
      try {
        await extApi.tabs.discard(id);
        count++;
      } catch (e) {
        // 活躍中的分頁或無法休眠的頁面會報錯，略過即可
      }
    }
    return count;
  }

  /**
   * 復原最近關閉的分頁 (Undo Close Tab)
   */
  static async restoreClosedTab() {
    if (!extApi?.sessions?.restore) return null;
    try {
      return await extApi.sessions.restore();
    } catch (e) {
      console.warn('TabService restoreClosedTab error:', e);
      return null;
    }
  }

  /**
   * 查詢 Firefox 容器資訊 (Multi-Account Containers)
   */
  static async getContainers() {
    if (!extApi?.contextualIdentities?.query) return [];
    try {
      return await extApi.contextualIdentities.query({});
    } catch (e) {
      console.debug('TabService getContainers error:', e);
      return [];
    }
  }

  /**
   * 將群組儲存為書籤資料夾
   */
  static async saveGroupToBookmarks(groupTitle, tabs) {
    if (!extApi?.bookmarks?.create) return false;
    try {
      // 建立書籤資料夾
      const folder = await extApi.bookmarks.create({
        title: groupTitle || t('defaultGroupTitle')
      });

      // 在該資料夾內建立所有有效網頁分頁的書籤（單筆失敗不中斷整體流程）
      for (const tab of tabs) {
        if (tab.url && (tab.url.startsWith('http://') || tab.url.startsWith('https://'))) {
          try {
            await extApi.bookmarks.create({
              parentId: folder.id,
              title: tab.title || tab.url,
              url: tab.url
            });
          } catch (itemErr) {
            console.debug('TabService saveGroupToBookmarks skip tab:', tab.url, itemErr);
          }
        }
      }
      return true;
    } catch (e) {
      console.error('TabService saveGroupToBookmarks error:', e);
      return false;
    }
  }

  /**
   * 讀取 Local Storage 設定
   */
  static async getStorage(key, defaultValue = null) {
    if (!extApi?.storage?.local) return defaultValue;
    try {
      const res = await extApi.storage.local.get(key);
      return res[key] !== undefined ? res[key] : defaultValue;
    } catch (e) {
      return defaultValue;
    }
  }

  /**
   * 寫入 Local Storage 設定
   */
  static async setStorage(key, value) {
    if (!extApi?.storage?.local) return;
    try {
      await extApi.storage.local.set({ [key]: value });
    } catch (e) {
      console.warn('TabService setStorage error:', e);
    }
  }

  /**
   * 將分頁加入群組（若無 groupId 則建立新群組，可指定 windowId）
   */
  static async groupTabs(tabIds, groupId = null, windowId = null) {
    if (!extApi?.tabs?.group) return null;
    const options = { tabIds: Array.isArray(tabIds) ? tabIds : [tabIds] };
    if (groupId !== null && groupId !== undefined && groupId !== TAB_GROUP_ID_NONE) {
      options.groupId = groupId;
    } else if (windowId !== null && windowId !== undefined) {
      options.createProperties = { windowId };
    }
    return extApi.tabs.group(options);
  }

  /**
   * 將整個群組移至另一個視窗（若不支援 tabGroups.move 則改為移分頁並重建群組）
   */
  static async moveGroupToWindow(groupMeta, tabIds, targetWindowId) {
    if (!tabIds || tabIds.length === 0 || targetWindowId === null || targetWindowId === undefined) {
      return null;
    }
    if (extApi?.tabGroups?.move && groupMeta?.id !== undefined) {
      try {
        await extApi.tabGroups.move(groupMeta.id, { windowId: targetWindowId, index: -1 });
        return groupMeta.id;
      } catch (e) {
        console.debug('TabService: tabGroups.move fallback to move+regroup', e);
      }
    }
    await this.moveTabsToWindow(tabIds, targetWindowId, -1);
    const newGroupId = await this.groupTabs(tabIds, null, targetWindowId);
    if (newGroupId !== null && newGroupId !== undefined && groupMeta) {
      await this.updateGroup(newGroupId, {
        title: groupMeta.title || '',
        color: groupMeta.color || 'blue'
      });
    }
    return newGroupId;
  }

  /**
   * 將分頁從群組中移出
   */
  static async ungroupTabs(tabIds) {
    if (!extApi?.tabs?.ungroup) return;
    const ids = Array.isArray(tabIds) ? tabIds : [tabIds];
    return extApi.tabs.ungroup(ids);
  }

  /**
   * 更新群組屬性 (名稱、色彩、收合狀態)
   */
  static async updateGroup(groupId, updateProps) {
    if (!extApi?.tabGroups || !extApi.tabGroups.update) return;
    return extApi.tabGroups.update(groupId, updateProps);
  }

  /**
   * 註冊視窗變更事件監聽器
   */
  static subscribeWindowEvents(callback) {
    if (!extApi?.windows) return;
    if (extApi.windows.onCreated) extApi.windows.onCreated.addListener(callback);
    if (extApi.windows.onRemoved) extApi.windows.onRemoved.addListener(callback);
    if (extApi.windows.onFocusChanged) extApi.windows.onFocusChanged.addListener(callback);
  }

  /**
   * 註冊分頁變更事件監聽器
   */
  static subscribeTabsEvents(callback) {
    if (!extApi?.tabs) return;
    extApi.tabs.onCreated.addListener(callback);
    extApi.tabs.onUpdated.addListener(callback);
    extApi.tabs.onMoved.addListener(callback);
    extApi.tabs.onActivated.addListener(callback);
    extApi.tabs.onRemoved.addListener(callback);
    if (extApi.tabs.onAttached) extApi.tabs.onAttached.addListener(callback);
    if (extApi.tabs.onDetached) extApi.tabs.onDetached.addListener(callback);
  }

  /**
   * 註冊分頁群組變更事件監聽器
   */
  static subscribeGroupEvents(callback) {
    if (extApi?.tabGroups) {
      if (extApi.tabGroups.onCreated) extApi.tabGroups.onCreated.addListener(callback);
      if (extApi.tabGroups.onUpdated) extApi.tabGroups.onUpdated.addListener(callback);
      if (extApi.tabGroups.onRemoved) extApi.tabGroups.onRemoved.addListener(callback);
      if (extApi.tabGroups.onMoved) extApi.tabGroups.onMoved.addListener(callback);
    }
  }
}
