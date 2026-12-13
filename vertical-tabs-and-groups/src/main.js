/**
 * 垂直分頁應用程式主入口 (Entry Point)
 */
import { TabStore } from './state/store.js';
import { TabService } from './services/tabService.js';
import { ToolbarComponent } from './components/toolbar.js';
import { TopGroupsBarComponent } from './components/topGroupsBar.js';
import { PinnedTabsComponent } from './components/pinnedTabs.js';
import { TabGroupComponent } from './components/tabGroup.js';
import { TabItemComponent } from './components/tabItem.js';
import { ContextMenuComponent } from './components/contextMenu.js';
import { GroupModalComponent } from './components/groupModal.js';
import { ImportModalComponent } from './components/importModal.js';
import { BackupModalComponent } from './components/backupModal.js';
import { ToastComponent } from './components/toast.js';
import {
  buildExportPayload,
  buildBackupRelativePath,
  generateExportFilename,
  downloadExportFile,
  parseImportJson
} from './services/sessionService.js';
import { getBackupSettings, runMultiWindowBackup } from './services/backupService.js';
import { TAB_GROUP_ID_NONE } from './config/constants.js';
import { applyDomTranslations, initI18n, onLocaleChange, t } from './i18n/index.js';

class VerticalTabsApp {
  constructor() {
    this.store = new TabStore();
    this.sidebarContainer = document.getElementById('sidebarContainer');
    this.tabsListEl = document.getElementById('tabsList');
    this.tabsScrollArea = document.getElementById('tabsScrollArea');
    this.emptySearchResultsEl = document.getElementById('emptySearchResults');
    this.importFileInput = document.getElementById('importFileInput');
    this.refreshTimer = null;

    this.init();
  }

  async init() {
    // 1. 載入使用者語系偏好並自動翻譯 DOM 靜態文字
    await initI18n();
    applyDomTranslations();
    this.renderVersionBadge();

    // 監聽語系即時切換（同步重繪靜態與動態元件）
    onLocaleChange(() => {
      applyDomTranslations();
      this.render();
    });

    // 2. 初始化輕量級提示條 (Toast)
    this.toast = new ToastComponent('toastContainer');

    // 3. 初始化右鍵選單與彈窗元件
    this.contextMenu = new ContextMenuComponent('contextMenu');

    this.groupModal = new GroupModalComponent({
      modalId: 'groupModal',
      onSaved: () => this.store.refresh()
    });

    this.importModal = new ImportModalComponent({
      dialogId: 'importModal',
      onImported: () => this.store.refresh(),
      onRequestChooseFile: () => this.triggerImportFilePicker(),
      onToast: (msg) => this.toast.show(msg)
    });

    this.backupModal = new BackupModalComponent({
      dialogId: 'backupModal',
      onToast: (msg) => this.toast.show(msg)
    });

    if (this.importFileInput) {
      this.importFileInput.addEventListener('change', (e) => this.handleImportFileSelected(e));
    }

    // 4. 初始化頂部工具列元件 (含復原關閉分頁、關閉重複、工具選單)
    this.toolbar = new ToolbarComponent({
      store: this.store,
      onSearchChange: (query) => this.store.setSearchQuery(query),
      onToast: (msg) => this.toast.show(msg),
      onExportTabs: () => this.exportCurrentTabs(),
      onBackupAllWindows: () => this.backupAllWindows(),
      onOpenBackupSettings: () => this.backupModal.open(),
      onImportTabs: () => this.openImportEditorTab(),
      onOpenOrganizer: () => this.openOrganizerTab()
    });

    // 5. 初始化頂部群組導覽列 (顯示當前群組與一鍵新增)
    this.topGroupsBar = new TopGroupsBarComponent({
      containerId: 'topGroupsBar',
      onCreateGroup: () => this.groupModal.openCreate(this.store),
      onSelectGroup: (groupId) => this.scrollToGroup(groupId)
    });

    // 6. 初始化固定分頁元件
    this.pinnedTabs = new PinnedTabsComponent({
      containerId: 'pinnedSection',
      gridId: 'pinnedGrid',
      onContextMenu: (e, tab) => {
        this.contextMenu.showTabMenu(e.clientX, e.clientY, tab, {
          store: this.store,
          onOpenGroupModal: (groupId) => this.groupModal.openEdit(groupId, this.store),
          onToast: (msg) => this.toast.show(msg)
        });
      },
      onDragStart: (tabId) => this.store.setDraggedTabId(tabId),
      onDragEnd: () => this.store.setDraggedTabId(null),
      getDraggedTabId: () => this.store.draggedTabId
    });

    // 7. 註冊狀態監聽與繪製回呼
    this.store.subscribe(() => this.render());

    // 8. 註冊瀏覽器即時事件監聽（防抖合併短時間內的大量批次分頁異動）
    const scheduleRefresh = () => {
      clearTimeout(this.refreshTimer);
      this.refreshTimer = setTimeout(() => {
        this.store.refresh();
      }, 80);
    };
    TabService.subscribeTabsEvents(scheduleRefresh);
    TabService.subscribeGroupEvents(scheduleRefresh);

    // 9. 載入初始資料
    await this.store.init();
  }

  /**
   * 動態讀取 manifest.json 版號並顯示於頂部工具列
   */
  renderVersionBadge() {
    const badgeEl = document.getElementById('appVersionBadge');
    if (!badgeEl) return;
    const extApi = typeof browser !== 'undefined' ? browser : (typeof chrome !== 'undefined' ? chrome : null);
    const version = extApi?.runtime?.getManifest?.()?.version;
    if (version) {
      badgeEl.textContent = `v${version}`;
      badgeEl.title = `v${version}`;
    }
  }

  /**
   * 匯出當前分頁與分頁群組狀態為 JSON 檔案
   * 依使用者設定跳出「另存新檔」選擇路徑，或自動儲存至自訂備份資料夾與日期子資料夾
   */
  async exportCurrentTabs() {
    const payload = buildExportPayload(this.store);
    if (payload.tabs.length === 0) {
      this.toast.show(t('exportNoTabsMsg'));
      return;
    }

    const settings = await getBackupSettings();
    const now = new Date();
    const baseFilename = generateExportFilename(now);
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

    if (result?.canceled) return;

    if (result?.ok) {
      this.toast.show(t('exportSuccessMsg', {
        tabs: payload.tabs.length,
        groups: payload.groups.length
      }));
    } else {
      this.toast.show(t('exportFailedMsg'));
    }
  }

  /**
   * 立即備份所有視窗的分頁與群組至 <backupFolder>/<YYYY-MM-DD>/
   */
  async backupAllWindows() {
    const result = await runMultiWindowBackup({ trigger: 'manual' });
    if (result.empty) {
      this.toast.show(t('exportNoTabsMsg'));
      return;
    }

    if (result.ok) {
      this.toast.show(t('backupAllSuccessMsg', {
        windows: result.windowsCount,
        tabs: result.tabsCount,
        folder: result.folderPath
      }));
    } else {
      this.toast.show(t('backupFailedMsg'));
    }
  }

  /**
   * 在目前活躍分頁右側開啟全頁「分頁整理工作台」(若已開啟則切換過去)
   */
  async openOrganizerTab() {
    const extApi = typeof browser !== 'undefined' ? browser : (typeof chrome !== 'undefined' ? chrome : null);
    if (!extApi?.tabs?.create || !extApi?.runtime?.getURL) return;

    try {
      const [activeTab] = await extApi.tabs.query({ active: true, currentWindow: true });
      const windowId = activeTab?.windowId ?? this.store.currentWindowId ?? null;
      const baseUrl = extApi.runtime.getURL('organize.html');
      const url = windowId !== null ? `${baseUrl}?windowId=${encodeURIComponent(windowId)}` : baseUrl;

      // 若目前視窗已經有開啟分頁整理工作台，直接聚焦即可
      const existingTabs = await extApi.tabs.query({ currentWindow: true });
      const existingOrganizer = existingTabs.find((tab) => tab.url && tab.url.startsWith(baseUrl));
      if (existingOrganizer) {
        await extApi.tabs.update(existingOrganizer.id, { active: true });
        return;
      }

      const createOptions = {
        url,
        active: true
      };
      if (windowId !== null) createOptions.windowId = windowId;
      if (activeTab && typeof activeTab.index === 'number') {
        createOptions.index = activeTab.index + 1;
      }

      await extApi.tabs.create(createOptions);
    } catch (err) {
      console.warn('VerticalTabsApp: 開啟分頁整理工作台失敗', err);
    }
  }

  /**
   * 在目前活躍分頁右側開啟全頁「分頁匯入工作台」編輯用分頁
   */
  async openImportEditorTab() {
    const extApi = typeof browser !== 'undefined' ? browser : (typeof chrome !== 'undefined' ? chrome : null);
    if (!extApi?.tabs?.create || !extApi?.runtime?.getURL) {
      this.triggerImportFilePicker();
      return;
    }

    try {
      const [activeTab] = await extApi.tabs.query({ active: true, currentWindow: true });
      const windowId = activeTab?.windowId ?? this.store.currentWindowId ?? null;
      const baseUrl = extApi.runtime.getURL('import.html');
      const url = windowId !== null ? `${baseUrl}?windowId=${encodeURIComponent(windowId)}` : baseUrl;

      const createOptions = {
        url,
        active: true
      };
      if (windowId !== null) createOptions.windowId = windowId;
      if (activeTab && typeof activeTab.index === 'number') {
        createOptions.index = activeTab.index + 1;
      }

      await extApi.tabs.create(createOptions);
    } catch (err) {
      console.warn('VerticalTabsApp: 開啟匯入編輯分頁失敗，降級為側邊欄選擇器', err);
      this.triggerImportFilePicker();
    }
  }

  /**
   * 觸發選擇匯入 JSON 檔案
   */
  triggerImportFilePicker() {
    if (!this.importFileInput) return;
    this.importFileInput.value = '';
    this.importFileInput.click();
  }

  /**
   * 處理使用者選擇的匯入檔案並開啟選擇介面
   */
  async handleImportFileSelected(event) {
    const file = event.target?.files?.[0];
    if (!file) return;

    try {
      const text = await file.text();
      const parsedData = parseImportJson(text);
      this.importModal.open(parsedData, file.name, this.store);
    } catch (err) {
      if (err?.message === 'NO_VALID_TABS') {
        this.toast.show(t('importNoValidTabsMsg'));
      } else {
        this.toast.show(t('importInvalidFileMsg'));
      }
    } finally {
      if (event.target) {
        event.target.value = '';
      }
    }
  }

  /**
   * 平滑滾動至指定群組並加入高亮效果
   */
  async scrollToGroup(groupId) {
    // 若該群組處於收合狀態，自動展開
    if (this.store.collapsedGroups.has(groupId)) {
      await this.store.toggleGroupCollapse(groupId);
    }

    requestAnimationFrame(() => {
      const groupEl = document.querySelector(`.tab-group-container[data-group-id="${groupId}"]`);
      if (groupEl) {
        groupEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
        const header = groupEl.querySelector('.tab-group-header');
        if (header) {
          header.classList.remove('group-highlight');
          void header.offsetWidth;
          header.classList.add('group-highlight');
        }
      }
    });
  }

  /**
   * 根據 Store 狀態繪製 UI
   */
  render() {
    // 更新緊湊檢視模式樣式
    if (this.sidebarContainer) {
      this.sidebarContainer.classList.toggle('compact-mode', Boolean(this.store.isCompact));
    }

    // 更新頂部計數
    this.toolbar.updateCount(this.store.totalTabCount);

    // 繪製頂部群組導覽列
    this.topGroupsBar.render(this.store.tabGroupsMap, this.store.allTabs);

    // 繪製固定分頁
    this.pinnedTabs.render(this.store.pinnedTabs);

    // 繪製主要分頁列表 (群組與一般分頁)
    this.renderMainTabsList();
  }

  renderMainTabsList() {
    if (!this.tabsListEl) return;
    this.tabsListEl.replaceChildren();

    const tabsToRender = this.store.filteredUnpinnedTabs;
    const hasActiveFilter = Boolean(this.store.searchQuery || this.store.statusFilter !== 'all');

    // 搜尋或篩選無結果顯示
    if (hasActiveFilter && tabsToRender.length === 0) {
      this.emptySearchResultsEl.style.display = 'flex';
      return;
    }
    this.emptySearchResultsEl.style.display = 'none';

    let currentGroupId = null;
    let currentGroupContainer = null;
    let currentGroupTabsList = null;

    tabsToRender.forEach(tab => {
      const gId = tab.groupId !== undefined ? tab.groupId : TAB_GROUP_ID_NONE;
      const hasGroup = gId !== TAB_GROUP_ID_NONE;
      const isSelected = this.store.isSelected(tab.id);
      const containerMeta = tab.cookieStoreId ? this.store.containerMap.get(tab.cookieStoreId) : null;

      if (hasGroup) {
        if (gId !== currentGroupId) {
          currentGroupId = gId;

          const groupMeta = this.store.tabGroupsMap.get(gId) || {
            id: gId,
            title: '',
            color: 'blue',
            collapsed: false
          };

          const isCollapsed = hasActiveFilter
            ? false
            : this.store.collapsedGroups.has(gId);

          const groupTabCount = this.store.allTabs.filter(t => t.groupId === gId).length;

          // 透過 TabGroupComponent 建立群組 DOM
          const { container, tabsListContainer } = TabGroupComponent.create(groupMeta, {
            isCollapsed,
            tabCount: groupTabCount,
            onToggleCollapse: (id) => this.store.toggleGroupCollapse(id),
            onContextMenu: (e, grp) => {
              this.contextMenu.showGroupMenu(e.clientX, e.clientY, grp, {
                store: this.store,
                onOpenGroupModal: (id) => this.groupModal.openEdit(id, this.store),
                onToast: (msg) => this.toast.show(msg)
              });
            },
            getDraggedTabId: () => this.store.draggedTabId
          });

          currentGroupContainer = container;
          currentGroupTabsList = tabsListContainer;
          this.tabsListEl.appendChild(currentGroupContainer);
        }

        // 透過 TabItemComponent 建立群組內的單一分頁
        const tabEl = TabItemComponent.create(tab, {
          isGrouped: true,
          isSelected,
          containerMeta,
          onContextMenu: (e, t) => {
            this.contextMenu.showTabMenu(e.clientX, e.clientY, t, {
              store: this.store,
              onOpenGroupModal: (id) => this.groupModal.openEdit(id, this.store),
              onToast: (msg) => this.toast.show(msg)
            });
          },
          onTabClick: (e, t) => this.handleTabClick(e, t),
          onDragStart: (tabId) => this.store.setDraggedTabId(tabId),
          onDragEnd: () => this.store.setDraggedTabId(null),
          getDraggedTabId: () => this.store.draggedTabId
        });

        currentGroupTabsList.appendChild(tabEl);
      } else {
        // 未分組分頁
        currentGroupId = null;
        currentGroupContainer = null;
        currentGroupTabsList = null;

        const tabEl = TabItemComponent.create(tab, {
          isGrouped: false,
          isSelected,
          containerMeta,
          onContextMenu: (e, t) => {
            this.contextMenu.showTabMenu(e.clientX, e.clientY, t, {
              store: this.store,
              onOpenGroupModal: (id) => this.groupModal.openEdit(id, this.store),
              onToast: (msg) => this.toast.show(msg)
            });
          },
          onTabClick: (e, t) => this.handleTabClick(e, t),
          onDragStart: (tabId) => this.store.setDraggedTabId(tabId),
          onDragEnd: () => this.store.setDraggedTabId(null),
          getDraggedTabId: () => this.store.draggedTabId
        });

        this.tabsListEl.appendChild(tabEl);
      }
    });
  }

  /**
   * 處理分頁點擊 (支援 Ctrl/Cmd、Shift 多選操作)
   */
  handleTabClick(e, tab) {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      this.store.toggleTabSelect(tab.id);
    } else if (e.shiftKey) {
      e.preventDefault();
      this.store.selectRange(tab.id);
    } else {
      if (this.store.selectedTabIds.size > 0) {
        this.store.clearSelection();
      }
      TabService.activateTab(tab.id);
    }
  }
}

// 啟動應用程式
document.addEventListener('DOMContentLoaded', () => {
  new VerticalTabsApp();
});
