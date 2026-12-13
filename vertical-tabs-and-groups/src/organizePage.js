/**
 * 全頁分頁整理工作台 (organize.html 主程式)
 * 支援單視窗 / 多視窗即時切換整理、跨視窗拖曳與批次搬移、
 * 群組管理、重複分頁偵測與清理、智慧排序、休眠釋放記憶體。
 * 遵循 Mozilla AMO 安全規範，全程不使用 .innerHTML。
 */
import { GROUP_COLORS, DEFAULT_GROUP_COLOR, TAB_GROUP_ID_NONE, getColorName } from './config/constants.js';
import { TabService } from './services/tabService.js';
import { findDuplicateTabs } from './components/toolbar.js';
import { ToastComponent } from './components/toast.js';
import { createSvgIcon } from './utils/dom.js';
import { applyDomTranslations, initI18n, onLocaleChange, t } from './i18n/index.js';

const extApi = typeof browser !== 'undefined' ? browser : (typeof chrome !== 'undefined' ? chrome : null);

const CHEVRON_PATH = 'M7.41 8.59L12 13.17l4.59-4.58L18 10l-6 6-6-6z';
const GLOBE_PATH = 'M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-1 17.93c-3.95-.49-7-3.85-7-7.93 0-.62.08-1.21.21-1.79L9 15v1c0 1.1.9 2 2 2v1.93zm6.9-2.54c-.26-.81-1-1.39-1.9-1.39h-1v-3c0-.55-.45-1-1-1H8v-2h2c.55 0 1-.45 1-1V7h2c1.1 0 2-.9 2-2v-.41c2.93 1.19 5 4.06 5 7.41 0 2.08-.8 3.97-2.1 5.39z';
const COLOR_KEYS = Object.keys(GROUP_COLORS);

function getDomainFromUrl(url) {
  if (!url) return '';
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

class OrganizePageApp {
  constructor() {
    this.toast = new ToastComponent('toastContainer');

    // 頂部控制元件
    this.scopeSwitch = document.getElementById('scopeSwitch');
    this.singleWindowSelect = document.getElementById('singleWindowSelect');
    this.includePrivateWrap = document.getElementById('includePrivateWrap');
    this.includePrivateCheckbox = document.getElementById('includePrivateCheckbox');
    this.viewModeSwitch = document.getElementById('viewModeSwitch');
    this.refreshBtn = document.getElementById('refreshBtn');

    // 統計元件
    this.statTotalEl = document.getElementById('statTotalTabs');
    this.statSelectedEl = document.getElementById('statSelectedTabs');
    this.statGroupsEl = document.getElementById('statGroupsCount');
    this.statDupesEl = document.getElementById('statDuplicatesCount');
    this.statDupesCard = document.getElementById('statDupesCard');

    // 左側篩選與工具
    this.searchInput = document.getElementById('organizeSearchInput');
    this.categoryPillsEl = document.getElementById('categoryFilterPills');
    this.selectAllBtn = document.getElementById('selectAllBtn');
    this.deselectAllBtn = document.getElementById('deselectAllBtn');
    this.invertSelectBtn = document.getElementById('invertSelectBtn');
    this.selectDupesBtn = document.getElementById('selectDupesBtn');

    this.smartAutoGroupBtn = document.getElementById('smartAutoGroupBtn');
    this.smartCloseDupesBtn = document.getElementById('smartCloseDupesBtn');
    this.smartSortDomainBtn = document.getElementById('smartSortDomainBtn');
    this.smartSortTitleBtn = document.getElementById('smartSortTitleBtn');
    this.smartDiscardAllBtn = document.getElementById('smartDiscardAllBtn');
    this.smartMergeWindowsBtn = document.getElementById('smartMergeWindowsBtn');
    this.navListEl = document.getElementById('navList');

    // 主清單與空狀態
    this.windowsListEl = document.getElementById('windowsList');
    this.emptyStateEl = document.getElementById('emptyState');

    // 底部批次操作列
    this.selectedSummaryEl = document.getElementById('selectedSummary');
    this.batchNewGroupBtn = document.getElementById('batchNewGroupBtn');
    this.batchGroupTargetSelect = document.getElementById('batchGroupTargetSelect');
    this.batchMoveGroupBtn = document.getElementById('batchMoveGroupBtn');
    this.batchWindowTargetSelect = document.getElementById('batchWindowTargetSelect');
    this.batchMoveWindowBtn = document.getElementById('batchMoveWindowBtn');
    this.batchDiscardBtn = document.getElementById('batchDiscardBtn');
    this.batchCloseBtn = document.getElementById('batchCloseBtn');

    // 群組彈窗
    this.groupDialog = document.getElementById('groupDialog');
    this.groupDialogTitle = document.getElementById('groupDialogTitle');
    this.closeGroupDialogBtn = document.getElementById('closeGroupDialogBtn');
    this.cancelGroupDialogBtn = document.getElementById('cancelGroupDialogBtn');
    this.confirmGroupDialogBtn = document.getElementById('confirmGroupDialogBtn');
    this.groupNameInput = document.getElementById('groupNameInput');
    this.groupColorGrid = document.getElementById('groupColorGrid');

    // 確認彈窗
    this.confirmDialog = document.getElementById('confirmDialog');
    this.confirmDialogTitle = document.getElementById('confirmDialogTitle');
    this.confirmDialogMessage = document.getElementById('confirmDialogMessage');
    this.closeConfirmDialogBtn = document.getElementById('closeConfirmDialogBtn');
    this.cancelConfirmBtn = document.getElementById('cancelConfirmBtn');
    this.okConfirmBtn = document.getElementById('okConfirmBtn');

    // 應用狀態
    this.selfTabId = null;
    this.launchedWindowId = null;
    this.scope = 'single'; // 'single' | 'all'
    this.activeSingleWindowId = null;
    this.includePrivate = false;
    this.viewMode = 'list'; // 'list' | 'grid'
    this.searchQuery = '';
    this.categoryFilter = 'all';

    // 瀏覽器即時資料
    this.allWindows = []; // 含所有一般視窗 (依 includePrivate 決定是否含隱私)
    this.hasPrivateWindows = false;
    this.groupsById = new Map(); // groupId -> TabGroup
    this.groupsByWindow = new Map(); // windowId -> TabGroup[]
    this.tabsById = new Map(); // tabId -> Tab
    this.containerMap = new Map(); // cookieStoreId -> Container
    this.duplicateTabIds = new Set();

    // UI 互動狀態
    this.selectedTabIds = new Set();
    this.collapsedSections = new Set(); // sectionKey
    this.draggedTabId = null;
    this.mutatingCount = 0;
    this.refreshTimer = null;

    // 彈窗狀態
    this.groupDialogMode = 'create'; // 'create' | 'edit'
    this.editingGroupId = null;
    this.selectedGroupColor = DEFAULT_GROUP_COLOR;
    this.pendingConfirmAction = null;

    this.init();
  }

  async init() {
    await initI18n();
    applyDomTranslations();
    document.title = t('organizePageTitle');

    onLocaleChange(() => {
      applyDomTranslations();
      document.title = t('organizePageTitle');
      this.renderAll();
    });

    const version = extApi?.runtime?.getManifest?.()?.version;
    const versionBadge = document.getElementById('organizeVersionBadge');
    if (version && versionBadge) {
      versionBadge.textContent = `v${version}`;
      versionBadge.hidden = false;
    }

    await this.detectContext();
    this.bindEvents();
    this.installDialogLightDismissFallback();
    this.subscribeLiveUpdates();
    await this.refreshData();
  }

  async detectContext() {
    const params = new URLSearchParams(window.location.search);
    const paramWinId = Number(params.get('windowId'));
    const paramScope = params.get('scope');
    if (paramScope === 'all' || paramScope === 'single') {
      this.scope = paramScope;
    }

    if (extApi?.tabs?.getCurrent) {
      try {
        const curTab = await extApi.tabs.getCurrent();
        if (curTab) {
          this.selfTabId = curTab.id;
          this.launchedWindowId = Number.isFinite(paramWinId) && paramWinId > 0
            ? paramWinId
            : curTab.windowId;
        }
      } catch (_) {}
    }

    if (!this.launchedWindowId) {
      const curWin = await TabService.getCurrentWindow();
      this.launchedWindowId = curWin?.id ?? null;
    }

    this.activeSingleWindowId = this.launchedWindowId;
  }

  /**
   * 為不支援 closedby 屬性的瀏覽器提供點擊背景關閉的降級方案
   */
  installDialogLightDismissFallback() {
    if ('closedBy' in HTMLDialogElement.prototype) return;
    const isOutside = (e, dialog) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    for (const dialog of document.querySelectorAll('dialog[closedby="any"]')) {
      let pressedOutside = false;
      dialog.addEventListener('pointerdown', (e) => {
        pressedOutside = isOutside(e, dialog);
      });
      dialog.addEventListener('pointerup', (e) => {
        if (pressedOutside && isOutside(e, dialog)) {
          dialog.close();
        }
      });
    }
  }

  subscribeLiveUpdates() {
    const scheduleRefresh = () => {
      if (this.mutatingCount > 0) return;
      clearTimeout(this.refreshTimer);
      this.refreshTimer = setTimeout(() => {
        this.refreshData();
      }, 180);
    };

    TabService.subscribeTabsEvents(scheduleRefresh);
    TabService.subscribeGroupEvents(scheduleRefresh);
    TabService.subscribeWindowEvents(scheduleRefresh);
  }

  async runMutation(fn) {
    this.mutatingCount++;
    try {
      return await fn();
    } finally {
      this.mutatingCount = Math.max(0, this.mutatingCount - 1);
      if (this.mutatingCount === 0) {
        await this.refreshData();
      }
    }
  }

  async refreshData() {
    const [rawWindows, allGroups, containers] = await Promise.all([
      TabService.getAllWindows({ populate: true, includePrivate: true }),
      TabService.getTabGroups(null),
      TabService.getContainers()
    ]);

    this.containerMap.clear();
    for (const c of containers) {
      this.containerMap.set(c.cookieStoreId, c);
    }

    this.hasPrivateWindows = rawWindows.some((w) => w.incognito);

    // 整理每個視窗的分頁（排除分頁整理工作台自身，避免誤關/誤移）
    const filteredWindows = rawWindows
      .filter((w) => this.includePrivate || !w.incognito)
      .map((w) => ({
        ...w,
        tabs: (w.tabs || [])
          .filter((tab) => tab.id !== this.selfTabId)
          .sort((a, b) => a.index - b.index)
      }));

    // 讓啟動來源視窗排在最前面，方便辨識
    filteredWindows.sort((a, b) => {
      if (a.id === this.launchedWindowId) return -1;
      if (b.id === this.launchedWindowId) return 1;
      return a.id - b.id;
    });

    this.allWindows = filteredWindows;

    // 確認單視窗目標仍然存在
    if (!this.allWindows.some((w) => w.id === this.activeSingleWindowId)) {
      this.activeSingleWindowId = this.allWindows[0]?.id ?? null;
    }

    // 索引群組與分頁
    this.groupsById.clear();
    this.groupsByWindow.clear();
    for (const g of allGroups) {
      this.groupsById.set(g.id, g);
      if (!this.groupsByWindow.has(g.windowId)) {
        this.groupsByWindow.set(g.windowId, []);
      }
      this.groupsByWindow.get(g.windowId).push(g);
    }

    this.tabsById.clear();
    for (const w of this.allWindows) {
      for (const tab of w.tabs) {
        this.tabsById.set(tab.id, tab);
      }
    }

    // 清理已不存在的選取 ID
    const scopedTabIds = new Set(this.getScopedTabs().map((tab) => tab.id));
    for (const id of Array.from(this.selectedTabIds)) {
      if (!scopedTabIds.has(id)) {
        this.selectedTabIds.delete(id);
      }
    }

    // 計算目前範圍內的重複分頁
    const dupes = findDuplicateTabs(this.getScopedTabs());
    this.duplicateTabIds = new Set(dupes);

    this.renderAll();
  }

  getScopedWindows() {
    if (this.scope === 'all') {
      return this.allWindows;
    }
    const target = this.allWindows.find((w) => w.id === this.activeSingleWindowId);
    return target ? [target] : [];
  }

  getScopedTabs() {
    const result = [];
    for (const w of this.getScopedWindows()) {
      result.push(...w.tabs);
    }
    return result;
  }

  getWindowDisplayName(win, index) {
    const num = index + 1;
    if (win.id === this.launchedWindowId) {
      return t('organizeWindowCurrent', { num });
    }
    return t('organizeWindowNumber', { num });
  }

  matchesFilter(tab) {
    // 分類篩選
    if (this.categoryFilter === 'pinned' && !tab.pinned) return false;
    if (this.categoryFilter === 'grouped' && (tab.pinned || tab.groupId === undefined || tab.groupId === TAB_GROUP_ID_NONE)) {
      return false;
    }
    if (this.categoryFilter === 'ungrouped' && (tab.pinned || (tab.groupId !== undefined && tab.groupId !== TAB_GROUP_ID_NONE))) {
      return false;
    }
    if (this.categoryFilter === 'duplicates' && !this.duplicateTabIds.has(tab.id)) return false;
    if (this.categoryFilter === 'discarded' && !tab.discarded) return false;
    if (this.categoryFilter === 'audible' && !(tab.audible || tab.mutedInfo?.muted)) return false;

    // 關鍵字篩選
    if (this.searchQuery) {
      const q = this.searchQuery.toLowerCase();
      const titleMatch = (tab.title || '').toLowerCase().includes(q);
      const urlMatch = (tab.url || '').toLowerCase().includes(q);
      const groupTitle = tab.groupId !== undefined && tab.groupId !== TAB_GROUP_ID_NONE
        ? (this.groupsById.get(tab.groupId)?.title || '').toLowerCase()
        : '';
      if (!titleMatch && !urlMatch && !groupTitle.includes(q)) return false;
    }

    return true;
  }

  getFilteredScopedTabs() {
    return this.getScopedTabs().filter((tab) => this.matchesFilter(tab));
  }

  bindEvents() {
    // 單視窗 / 多視窗切換
    this.scopeSwitch?.addEventListener('click', (e) => {
      const btn = e.target.closest('.scope-btn');
      if (!btn) return;
      const nextScope = btn.dataset.scope;
      if (nextScope === this.scope) return;
      this.scope = nextScope;
      this.selectedTabIds.clear();
      this.refreshData();
    });

    // 單視窗下拉選擇
    this.singleWindowSelect?.addEventListener('change', (e) => {
      const winId = Number(e.target.value);
      if (Number.isFinite(winId)) {
        this.activeSingleWindowId = winId;
        this.selectedTabIds.clear();
        this.refreshData();
      }
    });

    // 包含隱私視窗切換
    this.includePrivateCheckbox?.addEventListener('change', (e) => {
      this.includePrivate = Boolean(e.target.checked);
      this.selectedTabIds.clear();
      this.refreshData();
    });

    // 清單 / 圖示檢視切換
    this.viewModeSwitch?.addEventListener('click', (e) => {
      const btn = e.target.closest('.view-mode-btn');
      if (!btn) return;
      this.viewMode = btn.dataset.view || 'list';
      this.renderAll();
    });

    // 重新整理按鈕
    this.refreshBtn?.addEventListener('click', async () => {
      await this.refreshData();
      this.toast.show(t('organizeRefreshedMsg'));
    });

    // 搜尋輸入
    this.searchInput?.addEventListener('input', (e) => {
      this.searchQuery = (e.target.value || '').trim();
      this.renderMainAndNav();
    });

    // 分類篩選
    this.categoryPillsEl?.addEventListener('click', (e) => {
      const pill = e.target.closest('.filter-pill');
      if (!pill) return;
      this.categoryFilter = pill.dataset.category || 'all';
      this.renderAll();
    });

    // 點擊重複分頁統計卡快速篩選重複分頁
    this.statDupesCard?.addEventListener('click', () => {
      if (this.duplicateTabIds.size === 0) return;
      this.categoryFilter = this.categoryFilter === 'duplicates' ? 'all' : 'duplicates';
      this.renderAll();
    });

    // 快速選取
    this.selectAllBtn?.addEventListener('click', () => {
      for (const tab of this.getFilteredScopedTabs()) {
        this.selectedTabIds.add(tab.id);
      }
      this.renderAll();
    });

    this.deselectAllBtn?.addEventListener('click', () => {
      this.selectedTabIds.clear();
      this.renderAll();
    });

    this.invertSelectBtn?.addEventListener('click', () => {
      for (const tab of this.getFilteredScopedTabs()) {
        if (this.selectedTabIds.has(tab.id)) {
          this.selectedTabIds.delete(tab.id);
        } else {
          this.selectedTabIds.add(tab.id);
        }
      }
      this.renderAll();
    });

    this.selectDupesBtn?.addEventListener('click', () => {
      this.selectedTabIds.clear();
      for (const id of this.duplicateTabIds) {
        this.selectedTabIds.add(id);
      }
      this.renderAll();
      if (this.duplicateTabIds.size === 0) {
        this.toast.show(t('noDuplicatesMsg'));
      }
    });

    // 智慧整理工具
    this.smartAutoGroupBtn?.addEventListener('click', () => this.handleSmartAutoGroup());
    this.smartCloseDupesBtn?.addEventListener('click', () => this.handleSmartCloseDuplicates());
    this.smartSortDomainBtn?.addEventListener('click', () => this.handleSmartSort('domain'));
    this.smartSortTitleBtn?.addEventListener('click', () => this.handleSmartSort('title'));
    this.smartDiscardAllBtn?.addEventListener('click', () => this.handleSmartDiscardAll());
    this.smartMergeWindowsBtn?.addEventListener('click', () => this.handleMergeAllWindowsPrompt());

    // 底部批次操作
    this.batchNewGroupBtn?.addEventListener('click', () => this.openCreateGroupDialog());
    this.batchMoveGroupBtn?.addEventListener('click', () => this.handleBatchMoveToGroup());
    this.batchMoveWindowBtn?.addEventListener('click', () => this.handleBatchMoveToWindow());
    this.batchDiscardBtn?.addEventListener('click', () => this.handleBatchDiscardSelected());
    this.batchCloseBtn?.addEventListener('click', () => this.handleBatchCloseSelected());

    // 群組彈窗事件
    this.closeGroupDialogBtn?.addEventListener('click', () => this.groupDialog.close());
    this.cancelGroupDialogBtn?.addEventListener('click', () => this.groupDialog.close());
    this.confirmGroupDialogBtn?.addEventListener('click', () => this.handleGroupDialogConfirm());
    this.groupNameInput?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        this.handleGroupDialogConfirm();
      }
    });

    // 確認彈窗事件
    this.closeConfirmDialogBtn?.addEventListener('click', () => this.confirmDialog.close());
    this.cancelConfirmBtn?.addEventListener('click', () => this.confirmDialog.close());
    this.okConfirmBtn?.addEventListener('click', async () => {
      const action = this.pendingConfirmAction;
      this.pendingConfirmAction = null;
      this.confirmDialog.close();
      if (action) await action();
    });
    this.confirmDialog?.addEventListener('close', () => {
      this.pendingConfirmAction = null;
    });
  }

  // ==================== 繪製邏輯 ====================

  renderAll() {
    this.renderTopControls();
    this.renderStats();
    this.renderFilterPills();
    this.renderMainAndNav();
    this.renderFooter();
  }

  renderTopControls() {
    this.scopeSwitch?.querySelectorAll('.scope-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.scope === this.scope);
    });

    this.viewModeSwitch?.querySelectorAll('.view-mode-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.view === this.viewMode);
    });

    // 單視窗下拉選單
    if (this.singleWindowSelect) {
      this.singleWindowSelect.hidden = this.scope !== 'single' || this.allWindows.length <= 1;
      this.singleWindowSelect.replaceChildren();
      this.allWindows.forEach((win, idx) => {
        const opt = document.createElement('option');
        opt.value = String(win.id);
        const label = this.getWindowDisplayName(win, idx);
        opt.textContent = `${label} (${win.tabs.length})`;
        if (win.id === this.activeSingleWindowId) opt.selected = true;
        this.singleWindowSelect.appendChild(opt);
      });
    }

    // 隱私視窗開關
    if (this.includePrivateWrap) {
      this.includePrivateWrap.hidden = !this.hasPrivateWindows;
      if (this.includePrivateCheckbox) {
        this.includePrivateCheckbox.checked = this.includePrivate;
      }
    }

    // 多視窗模式且有多個一般視窗時顯示合併視窗按鈕
    if (this.smartMergeWindowsBtn) {
      const normalWindowsCount = this.allWindows.filter((w) => !w.incognito).length;
      this.smartMergeWindowsBtn.hidden = !(this.scope === 'all' && normalWindowsCount >= 2);
    }
  }

  renderStats() {
    const scopedWindows = this.getScopedWindows();
    const scopedTabs = this.getScopedTabs();
    const scopedGroupIds = new Set();
    for (const tab of scopedTabs) {
      if (tab.groupId !== undefined && tab.groupId !== TAB_GROUP_ID_NONE) {
        scopedGroupIds.add(tab.groupId);
      }
    }

    if (this.statTotalEl) this.statTotalEl.textContent = String(scopedTabs.length);
    if (this.statSelectedEl) this.statSelectedEl.textContent = String(this.selectedTabIds.size);
    if (this.statGroupsEl) this.statGroupsEl.textContent = String(scopedGroupIds.size);
    if (this.statDupesEl) this.statDupesEl.textContent = String(this.duplicateTabIds.size);
    if (this.statDupesCard) {
      this.statDupesCard.classList.toggle('has-dupes', this.duplicateTabIds.size > 0);
    }

    // 若多視窗無分頁或單視窗無分頁，停用部分按鈕
    const hasTabs = scopedTabs.length > 0;
    if (this.smartAutoGroupBtn) this.smartAutoGroupBtn.disabled = !hasTabs || !TabService.hasTabGroupsSupport();
    if (this.smartCloseDupesBtn) this.smartCloseDupesBtn.disabled = this.duplicateTabIds.size === 0;
    if (this.smartSortDomainBtn) this.smartSortDomainBtn.disabled = !hasTabs;
    if (this.smartSortTitleBtn) this.smartSortTitleBtn.disabled = !hasTabs;
    if (this.smartDiscardAllBtn) this.smartDiscardAllBtn.disabled = !hasTabs;
    if (this.selectDupesBtn) this.selectDupesBtn.disabled = this.duplicateTabIds.size === 0;

    // 隱藏無用的視窗計數避免干擾
    void scopedWindows;
  }

  renderFilterPills() {
    this.categoryPillsEl?.querySelectorAll('.filter-pill').forEach((pill) => {
      pill.classList.toggle('active', pill.dataset.category === this.categoryFilter);
    });
  }

  renderMainAndNav() {
    if (!this.windowsListEl || !this.navListEl) return;
    this.windowsListEl.replaceChildren();
    this.navListEl.replaceChildren();

    const scopedWindows = this.getScopedWindows();
    let totalRenderedTabs = 0;

    scopedWindows.forEach((win, winIndex) => {
      const filteredTabs = win.tabs.filter((tab) => this.matchesFilter(tab));
      const hasActiveFilter = Boolean(this.searchQuery || this.categoryFilter !== 'all');
      if (hasActiveFilter && filteredTabs.length === 0) return;

      totalRenderedTabs += filteredTabs.length;
      const winLabel = this.getWindowDisplayName(win, winIndex);

      // 左側導覽列：視窗標題
      const navWinBtn = document.createElement('button');
      navWinBtn.type = 'button';
      navWinBtn.className = 'nav-window-heading';
      const navWinName = document.createElement('span');
      navWinName.textContent = `🪟 ${winLabel}`;
      const navWinCount = document.createElement('span');
      navWinCount.className = 'group-nav-count';
      navWinCount.textContent = String(filteredTabs.length);
      navWinBtn.append(navWinName, navWinCount);
      navWinBtn.addEventListener('click', () => {
        document.getElementById(`window-card-${win.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
      this.bindDropTarget(navWinBtn, {
        dragOverClass: 'drag-over',
        onDropTab: (tabId) => this.handleDropTabToWindow(tabId, win.id)
      });
      this.navListEl.appendChild(navWinBtn);

      // 建立視窗卡片
      const winCard = document.createElement('section');
      winCard.className = 'window-card';
      winCard.id = `window-card-${win.id}`;

      const winHeader = this.buildWindowHeader(win, winLabel, filteredTabs);
      winCard.appendChild(winHeader);

      const winBody = document.createElement('div');
      winBody.className = 'window-body';

      // 分類：固定分頁、各群組、未分組分頁
      const pinnedTabs = filteredTabs.filter((tab) => tab.pinned);
      const unpinnedTabs = filteredTabs.filter((tab) => !tab.pinned);

      if (pinnedTabs.length > 0) {
        const pinnedSection = this.buildSectionCard({
          sectionKey: `win-${win.id}-pinned`,
          title: `📌 ${t('pinnedTabsSection')}`,
          tabs: pinnedTabs,
          win,
          kind: 'pinned'
        });
        winBody.appendChild(pinnedSection);
      }

      // 依出現順序整理群組
      const groupOrder = [];
      const groupTabsMap = new Map();
      const ungroupedTabs = [];

      for (const tab of unpinnedTabs) {
        const gId = tab.groupId !== undefined ? tab.groupId : TAB_GROUP_ID_NONE;
        if (gId !== TAB_GROUP_ID_NONE) {
          if (!groupTabsMap.has(gId)) {
            groupTabsMap.set(gId, []);
            groupOrder.push(gId);
          }
          groupTabsMap.get(gId).push(tab);
        } else {
          ungroupedTabs.push(tab);
        }
      }

      for (const gId of groupOrder) {
        const groupMeta = this.groupsById.get(gId) || {
          id: gId,
          title: '',
          color: DEFAULT_GROUP_COLOR,
          windowId: win.id
        };
        const gTabs = groupTabsMap.get(gId) || [];
        const colorConf = GROUP_COLORS[groupMeta.color] || GROUP_COLORS[DEFAULT_GROUP_COLOR];
        const groupDisplayTitle = groupMeta.title || t('defaultGroupTitle');
        const sectionKey = `win-${win.id}-group-${gId}`;

        // 左側導覽列：群組項目
        const navItem = document.createElement('button');
        navItem.type = 'button';
        navItem.className = 'group-nav-item';
        const dot = document.createElement('span');
        dot.className = 'group-nav-dot';
        dot.style.backgroundColor = colorConf.main;
        const nameEl = document.createElement('span');
        nameEl.className = 'group-nav-name';
        nameEl.textContent = groupDisplayTitle;
        const countEl = document.createElement('span');
        countEl.className = 'group-nav-count';
        countEl.textContent = String(gTabs.length);
        navItem.append(dot, nameEl, countEl);
        navItem.addEventListener('click', () => {
          document.getElementById(`section-${sectionKey}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        });
        this.bindDropTarget(navItem, {
          dragOverClass: 'drag-over',
          onDropTab: (tabId) => this.handleDropTabToGroup(tabId, gId, win.id)
        });
        this.navListEl.appendChild(navItem);

        const groupSection = this.buildSectionCard({
          sectionKey,
          title: groupDisplayTitle,
          tabs: gTabs,
          win,
          kind: 'group',
          groupMeta
        });
        winBody.appendChild(groupSection);
      }

      if (ungroupedTabs.length > 0 || (pinnedTabs.length === 0 && groupOrder.length === 0)) {
        const sectionKey = `win-${win.id}-ungrouped`;
        const ungroupedSection = this.buildSectionCard({
          sectionKey,
          title: t('importUngroupedSection'),
          tabs: ungroupedTabs,
          win,
          kind: 'ungrouped'
        });
        winBody.appendChild(ungroupedSection);
      }

      winCard.appendChild(winBody);
      this.windowsListEl.appendChild(winCard);
    });

    if (this.emptyStateEl) {
      this.emptyStateEl.hidden = totalRenderedTabs > 0;
    }
  }

  buildWindowHeader(win, winLabel, filteredTabs) {
    const header = document.createElement('div');
    header.className = 'window-header';

    this.bindDropTarget(header, {
      dragOverClass: 'drag-over-window',
      onDropTab: (tabId) => this.handleDropTabToWindow(tabId, win.id)
    });

    const left = document.createElement('div');
    left.className = 'window-header-left';

    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    const selectableIds = filteredTabs.map((tab) => tab.id);
    const selectedCount = selectableIds.filter((id) => this.selectedTabIds.has(id)).length;
    checkbox.checked = selectableIds.length > 0 && selectedCount === selectableIds.length;
    checkbox.indeterminate = selectedCount > 0 && selectedCount < selectableIds.length;
    checkbox.setAttribute('aria-label', winLabel);
    checkbox.addEventListener('change', () => {
      if (checkbox.checked) {
        selectableIds.forEach((id) => this.selectedTabIds.add(id));
      } else {
        selectableIds.forEach((id) => this.selectedTabIds.delete(id));
      }
      this.renderAll();
    });

    const titleEl = document.createElement('span');
    titleEl.className = 'window-title';
    titleEl.textContent = `🪟 ${winLabel}`;

    left.append(checkbox, titleEl);

    if (win.incognito) {
      const privBadge = document.createElement('span');
      privBadge.className = 'window-badge window-badge-private';
      privBadge.textContent = t('organizePrivateBadge');
      left.appendChild(privBadge);
    }

    const metaEl = document.createElement('span');
    metaEl.className = 'window-meta';
    metaEl.textContent = t('organizeWindowTabCount', { count: filteredTabs.length });
    left.appendChild(metaEl);

    const actions = document.createElement('div');
    actions.className = 'window-header-actions';

    const focusBtn = document.createElement('button');
    focusBtn.type = 'button';
    focusBtn.className = 'mini-icon-btn';
    focusBtn.textContent = t('organizeFocusWindowBtn');
    focusBtn.addEventListener('click', () => TabService.focusWindow(win.id));
    actions.appendChild(focusBtn);

    header.append(left, actions);
    return header;
  }

  buildSectionCard({ sectionKey, title, tabs, win, kind, groupMeta = null }) {
    const card = document.createElement('div');
    card.className = 'section-card';
    card.id = `section-${sectionKey}`;

    if (kind === 'group' && groupMeta) {
      this.bindDropTarget(card, {
        dragOverClass: 'drag-over-section',
        onDropTab: (tabId) => this.handleDropTabToGroup(tabId, groupMeta.id, win.id)
      });
    } else if (kind === 'ungrouped') {
      this.bindDropTarget(card, {
        dragOverClass: 'drag-over-section',
        onDropTab: (tabId) => this.handleDropTabToUngrouped(tabId, win.id)
      });
    }

    const isCollapsed = this.collapsedSections.has(sectionKey);

    const header = document.createElement('div');
    header.className = 'section-header';

    const headerLeft = document.createElement('div');
    headerLeft.className = 'section-header-left';

    const collapseBtn = document.createElement('button');
    collapseBtn.type = 'button';
    collapseBtn.className = `section-collapse-btn${isCollapsed ? ' collapsed' : ''}`;
    collapseBtn.setAttribute('aria-label', title);
    collapseBtn.appendChild(createSvgIcon(CHEVRON_PATH, 16, 16));
    collapseBtn.addEventListener('click', () => {
      if (this.collapsedSections.has(sectionKey)) {
        this.collapsedSections.delete(sectionKey);
      } else {
        this.collapsedSections.add(sectionKey);
      }
      this.renderMainAndNav();
    });

    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    const tabIds = tabs.map((tab) => tab.id);
    const selectedInSec = tabIds.filter((id) => this.selectedTabIds.has(id)).length;
    checkbox.checked = tabIds.length > 0 && selectedInSec === tabIds.length;
    checkbox.indeterminate = selectedInSec > 0 && selectedInSec < tabIds.length;
    checkbox.setAttribute('aria-label', title);
    checkbox.addEventListener('change', () => {
      if (checkbox.checked) {
        tabIds.forEach((id) => this.selectedTabIds.add(id));
      } else {
        tabIds.forEach((id) => this.selectedTabIds.delete(id));
      }
      this.renderAll();
    });

    headerLeft.append(collapseBtn, checkbox);

    if (kind === 'group' && groupMeta) {
      const colorConf = GROUP_COLORS[groupMeta.color] || GROUP_COLORS[DEFAULT_GROUP_COLOR];
      const dot = document.createElement('span');
      dot.className = 'section-color-dot';
      dot.style.backgroundColor = colorConf.main;
      headerLeft.appendChild(dot);
    }

    const titleSpan = document.createElement('span');
    titleSpan.className = 'section-title';
    titleSpan.textContent = title;

    const countBadge = document.createElement('span');
    countBadge.className = 'section-count-badge';
    countBadge.textContent = String(tabs.length);

    headerLeft.append(titleSpan, countBadge);

    const actions = document.createElement('div');
    actions.className = 'section-actions';

    if (kind === 'group' && groupMeta) {
      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'mini-icon-btn';
      editBtn.textContent = `✏️ ${t('editGroup')}`;
      editBtn.addEventListener('click', () => this.openEditGroupDialog(groupMeta));
      actions.appendChild(editBtn);

      // 多視窗模式下允許直接將整個群組移至其他視窗
      const otherCompatibleWins = this.allWindows.filter((w) => w.id !== win.id && w.incognito === win.incognito);
      if (otherCompatibleWins.length > 0) {
        const moveSelect = document.createElement('select');
        moveSelect.className = 'page-select page-select-sm';
        moveSelect.setAttribute('aria-label', t('organizeMoveGroupToWindow'));

        const placeholder = document.createElement('option');
        placeholder.value = '';
        placeholder.textContent = t('organizeMoveGroupToWindow');
        moveSelect.appendChild(placeholder);

        otherCompatibleWins.forEach((targetWin) => {
          const idx = this.allWindows.findIndex((w) => w.id === targetWin.id);
          const opt = document.createElement('option');
          opt.value = String(targetWin.id);
          opt.textContent = this.getWindowDisplayName(targetWin, idx);
          moveSelect.appendChild(opt);
        });

        moveSelect.addEventListener('change', async () => {
          const targetId = Number(moveSelect.value);
          if (!Number.isFinite(targetId)) return;
          await this.runMutation(async () => {
            await TabService.moveGroupToWindow(groupMeta, tabIds, targetId);
          });
          this.toast.show(t('organizeGroupMovedMsg', { title }));
        });
        actions.appendChild(moveSelect);
      }

      const ungroupBtn = document.createElement('button');
      ungroupBtn.type = 'button';
      ungroupBtn.className = 'mini-icon-btn';
      ungroupBtn.textContent = t('ungroupAll');
      ungroupBtn.addEventListener('click', async () => {
        await this.runMutation(async () => {
          await TabService.ungroupTabs(tabIds);
        });
        this.toast.show(t('organizeUngroupedMsg', { count: tabIds.length }));
      });
      actions.appendChild(ungroupBtn);

      const closeGroupBtn = document.createElement('button');
      closeGroupBtn.type = 'button';
      closeGroupBtn.className = 'mini-icon-btn mini-icon-btn-danger';
      closeGroupBtn.textContent = `✕ ${t('closeGroup')}`;
      closeGroupBtn.addEventListener('click', () => {
        this.openConfirmDialog({
          title: t('closeGroup'),
          message: t('organizeConfirmCloseGroup', { title, count: tabIds.length }),
          onConfirm: async () => {
            await this.runMutation(async () => {
              await TabService.closeTabs(tabIds);
            });
            this.toast.show(t('organizeClosedTabsMsg', { count: tabIds.length }));
          }
        });
      });
      actions.appendChild(closeGroupBtn);
    }

    header.append(headerLeft, actions);
    card.appendChild(header);

    if (!isCollapsed && tabs.length > 0) {
      const container = document.createElement('div');
      container.className = this.viewMode === 'grid' ? 'tabs-container-grid' : 'tabs-container-list';

      for (const tab of tabs) {
        const el = this.viewMode === 'grid'
          ? this.buildTabCard(tab, win)
          : this.buildTabRow(tab, win);
        container.appendChild(el);
      }
      card.appendChild(container);
    }

    return card;
  }

  buildFaviconElement(tab) {
    if (tab.favIconUrl && !tab.favIconUrl.startsWith('chrome://')) {
      const img = document.createElement('img');
      img.className = 'tab-favicon';
      img.src = tab.favIconUrl;
      img.alt = '';
      img.addEventListener('error', () => {
        const fallback = createSvgIcon(GLOBE_PATH, 16, 16);
        fallback.classList.add('tab-favicon-fallback');
        img.replaceWith(fallback);
      }, { once: true });
      return img;
    }
    const fallback = createSvgIcon(GLOBE_PATH, 16, 16);
    fallback.classList.add('tab-favicon-fallback');
    return fallback;
  }

  buildTabBadges(tab) {
    const badges = document.createElement('div');
    badges.className = 'tab-badges';

    if (tab.active) {
      const b = document.createElement('span');
      b.className = 'tab-badge tab-badge-active';
      b.textContent = t('organizeBadgeActive');
      badges.appendChild(b);
    }
    if (this.duplicateTabIds.has(tab.id)) {
      const b = document.createElement('span');
      b.className = 'tab-badge tab-badge-dup';
      b.textContent = t('organizeBadgeDuplicate');
      badges.appendChild(b);
    }
    if (tab.discarded) {
      const b = document.createElement('span');
      b.className = 'tab-badge';
      b.textContent = '🌙';
      b.title = t('filterDiscarded');
      badges.appendChild(b);
    }
    if (tab.audible) {
      const b = document.createElement('span');
      b.className = 'tab-badge';
      b.textContent = '🔊';
      b.title = t('filterAudible');
      badges.appendChild(b);
    }
    if (tab.cookieStoreId && this.containerMap.has(tab.cookieStoreId)) {
      const c = this.containerMap.get(tab.cookieStoreId);
      const b = document.createElement('span');
      b.className = 'tab-badge';
      b.textContent = c.name;
      if (c.colorCode) {
        b.style.borderColor = c.colorCode;
      }
      badges.appendChild(b);
    }
    return badges;
  }

  buildTabRow(tab, win) {
    const row = document.createElement('div');
    row.className = 'tab-row';
    if (this.selectedTabIds.has(tab.id)) row.classList.add('selected');
    if (tab.active) row.classList.add('is-active-tab');
    if (tab.discarded) row.classList.add('is-discarded');
    row.draggable = true;

    this.bindTabDragEvents(row, tab, win);

    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.checked = this.selectedTabIds.has(tab.id);
    checkbox.setAttribute('aria-label', tab.title || tab.url || '');
    checkbox.addEventListener('change', () => {
      if (checkbox.checked) this.selectedTabIds.add(tab.id);
      else this.selectedTabIds.delete(tab.id);
      this.renderAll();
    });

    const favicon = this.buildFaviconElement(tab);

    const info = document.createElement('div');
    info.className = 'tab-info';

    const titleLine = document.createElement('div');
    titleLine.className = 'tab-title-line';

    const titleEl = document.createElement('span');
    titleEl.className = 'tab-title';
    titleEl.textContent = tab.title || tab.url || t('untitledTab');
    titleEl.title = tab.title || '';
    titleEl.addEventListener('click', () => this.focusTab(tab));

    titleLine.append(titleEl, this.buildTabBadges(tab));

    const urlEl = document.createElement('div');
    urlEl.className = 'tab-url';
    urlEl.textContent = tab.url || '';
    urlEl.title = tab.url || '';

    info.append(titleLine, urlEl);

    const actions = document.createElement('div');
    actions.className = 'tab-row-actions';

    const pinBtn = document.createElement('button');
    pinBtn.type = 'button';
    pinBtn.className = 'mini-icon-btn';
    pinBtn.textContent = '📌';
    pinBtn.title = tab.pinned ? t('unpinTab') : t('pinTab');
    pinBtn.addEventListener('click', async () => {
      await this.runMutation(() => TabService.setTabPinned(tab.id, !tab.pinned));
    });

    const sleepBtn = document.createElement('button');
    sleepBtn.type = 'button';
    sleepBtn.className = 'mini-icon-btn';
    sleepBtn.textContent = '🌙';
    sleepBtn.title = t('discardTab');
    sleepBtn.disabled = Boolean(tab.active || tab.discarded);
    sleepBtn.addEventListener('click', async () => {
      await this.runMutation(() => TabService.discardTab(tab.id));
    });

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'mini-icon-btn mini-icon-btn-danger';
    closeBtn.textContent = '✕';
    closeBtn.title = t('closeTab');
    closeBtn.addEventListener('click', async () => {
      await this.runMutation(() => TabService.closeTab(tab.id));
    });

    actions.append(pinBtn, sleepBtn, closeBtn);

    row.append(checkbox, favicon, info, actions);
    return row;
  }

  buildTabCard(tab, win) {
    const card = document.createElement('div');
    card.className = 'tab-card';
    if (this.selectedTabIds.has(tab.id)) card.classList.add('selected');
    card.draggable = true;

    this.bindTabDragEvents(card, tab, win);

    const top = document.createElement('div');
    top.className = 'tab-card-top';

    const topLeft = document.createElement('div');
    topLeft.className = 'tab-card-top-left';

    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.checked = this.selectedTabIds.has(tab.id);
    checkbox.setAttribute('aria-label', tab.title || tab.url || '');
    checkbox.addEventListener('change', () => {
      if (checkbox.checked) this.selectedTabIds.add(tab.id);
      else this.selectedTabIds.delete(tab.id);
      this.renderAll();
    });

    const favicon = this.buildFaviconElement(tab);

    const hostEl = document.createElement('span');
    hostEl.className = 'tab-card-host';
    hostEl.textContent = getDomainFromUrl(tab.url) || tab.url || '';

    topLeft.append(checkbox, favicon, hostEl);

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'mini-icon-btn mini-icon-btn-danger';
    closeBtn.textContent = '✕';
    closeBtn.title = t('closeTab');
    closeBtn.addEventListener('click', async () => {
      await this.runMutation(() => TabService.closeTab(tab.id));
    });

    top.append(topLeft, closeBtn);

    const titleEl = document.createElement('div');
    titleEl.className = 'tab-card-title';
    titleEl.textContent = tab.title || tab.url || t('untitledTab');
    titleEl.title = tab.title || '';
    titleEl.addEventListener('click', () => this.focusTab(tab));

    const bottom = document.createElement('div');
    bottom.className = 'tab-card-bottom';
    bottom.appendChild(this.buildTabBadges(tab));

    card.append(top, titleEl, bottom);
    return card;
  }

  renderFooter() {
    const count = this.selectedTabIds.size;
    const hasSelection = count > 0;

    if (this.selectedSummaryEl) {
      this.selectedSummaryEl.textContent = hasSelection
        ? t('organizeSelectedSummary', { count })
        : t('organizeNoSelectionHint');
    }

    const canGroup = hasSelection && TabService.hasTabGroupsSupport();
    if (this.batchNewGroupBtn) this.batchNewGroupBtn.disabled = !canGroup;
    if (this.batchGroupTargetSelect) this.batchGroupTargetSelect.disabled = !canGroup;
    if (this.batchMoveGroupBtn) this.batchMoveGroupBtn.disabled = !canGroup;
    if (this.batchWindowTargetSelect) this.batchWindowTargetSelect.disabled = !hasSelection;
    if (this.batchMoveWindowBtn) this.batchMoveWindowBtn.disabled = !hasSelection;
    if (this.batchDiscardBtn) this.batchDiscardBtn.disabled = !hasSelection;
    if (this.batchCloseBtn) this.batchCloseBtn.disabled = !hasSelection;

    // 填充目標群組下拉選單
    if (this.batchGroupTargetSelect) {
      const prevVal = this.batchGroupTargetSelect.value;
      this.batchGroupTargetSelect.replaceChildren();

      const ungroupOpt = document.createElement('option');
      ungroupOpt.value = '__ungroup__';
      ungroupOpt.textContent = t('organizeTargetUngroup');
      this.batchGroupTargetSelect.appendChild(ungroupOpt);

      const scopedWins = this.getScopedWindows();
      scopedWins.forEach((win, idx) => {
        const groups = this.groupsByWindow.get(win.id) || [];
        for (const g of groups) {
          const opt = document.createElement('option');
          opt.value = `${win.id}:${g.id}`;
          const gTitle = g.title || t('defaultGroupTitle');
          opt.textContent = this.scope === 'all'
            ? `${this.getWindowDisplayName(win, idx)} · ${gTitle}`
            : gTitle;
          this.batchGroupTargetSelect.appendChild(opt);
        }
      });

      if (prevVal && Array.from(this.batchGroupTargetSelect.options).some((o) => o.value === prevVal)) {
        this.batchGroupTargetSelect.value = prevVal;
      }
    }

    // 填充目標視窗下拉選單
    if (this.batchWindowTargetSelect) {
      const prevVal = this.batchWindowTargetSelect.value;
      this.batchWindowTargetSelect.replaceChildren();

      const newWinOpt = document.createElement('option');
      newWinOpt.value = '__new__';
      newWinOpt.textContent = `＋ ${t('importTargetNewWindow')}`;
      this.batchWindowTargetSelect.appendChild(newWinOpt);

      this.allWindows.forEach((win, idx) => {
        const opt = document.createElement('option');
        opt.value = String(win.id);
        opt.textContent = this.getWindowDisplayName(win, idx);
        this.batchWindowTargetSelect.appendChild(opt);
      });

      if (prevVal && Array.from(this.batchWindowTargetSelect.options).some((o) => o.value === prevVal)) {
        this.batchWindowTargetSelect.value = prevVal;
      }
    }
  }

  // ==================== 拖曳與放置邏輯 ====================

  bindTabDragEvents(el, tab, win) {
    el.addEventListener('dragstart', (e) => {
      this.draggedTabId = tab.id;
      el.classList.add('dragging');
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', String(tab.id));
      }
    });

    el.addEventListener('dragend', () => {
      this.draggedTabId = null;
      el.classList.remove('dragging');
      document.querySelectorAll('.drag-over-before, .drag-over-after, .drag-over-section, .drag-over-window, .drag-over').forEach((n) => {
        n.classList.remove('drag-over-before', 'drag-over-after', 'drag-over-section', 'drag-over-window', 'drag-over');
      });
    });

    el.addEventListener('dragover', (e) => {
      if (this.draggedTabId === null || this.draggedTabId === tab.id) return;
      e.preventDefault();
      e.stopPropagation();
      const rect = el.getBoundingClientRect();
      const isBefore = this.viewMode === 'grid'
        ? e.clientX < rect.left + rect.width / 2
        : e.clientY < rect.top + rect.height / 2;
      el.classList.toggle('drag-over-before', isBefore);
      el.classList.toggle('drag-over-after', !isBefore);
    });

    el.addEventListener('dragleave', () => {
      el.classList.remove('drag-over-before', 'drag-over-after');
    });

    el.addEventListener('drop', async (e) => {
      if (this.draggedTabId === null || this.draggedTabId === tab.id) return;
      e.preventDefault();
      e.stopPropagation();
      const rect = el.getBoundingClientRect();
      const isBefore = this.viewMode === 'grid'
        ? e.clientX < rect.left + rect.width / 2
        : e.clientY < rect.top + rect.height / 2;
      el.classList.remove('drag-over-before', 'drag-over-after');
      await this.handleDropTabOntoTab(this.draggedTabId, tab, win, isBefore);
    });
  }

  bindDropTarget(el, { dragOverClass, onDropTab }) {
    el.addEventListener('dragover', (e) => {
      if (this.draggedTabId === null) return;
      e.preventDefault();
      el.classList.add(dragOverClass);
    });
    el.addEventListener('dragleave', () => {
      el.classList.remove(dragOverClass);
    });
    el.addEventListener('drop', async (e) => {
      if (this.draggedTabId === null) return;
      e.preventDefault();
      e.stopPropagation();
      el.classList.remove(dragOverClass);
      await onDropTab(this.draggedTabId);
    });
  }

  isIncognitoCompatible(tab, targetWindowId) {
    const targetWin = this.allWindows.find((w) => w.id === targetWindowId);
    if (!tab || !targetWin) return false;
    return Boolean(tab.incognito) === Boolean(targetWin.incognito);
  }

  async handleDropTabOntoTab(draggedTabId, targetTab, targetWin, isBefore) {
    const draggedTab = this.tabsById.get(draggedTabId);
    if (!draggedTab) return;

    if (!this.isIncognitoCompatible(draggedTab, targetWin.id)) {
      this.toast.show(t('organizePrivateMoveBlockedMsg'));
      return;
    }

    await this.runMutation(async () => {
      // 固定狀態需與目標相容
      if (draggedTab.pinned !== targetTab.pinned) {
        await TabService.setTabPinned(draggedTab.id, Boolean(targetTab.pinned));
      }

      let targetIndex = isBefore ? targetTab.index : targetTab.index + 1;
      if (
        draggedTab.windowId === targetWin.id &&
        draggedTab.pinned === targetTab.pinned &&
        draggedTab.index < targetTab.index
      ) {
        targetIndex = Math.max(0, targetIndex - 1);
      }
      await TabService.moveTab(draggedTab.id, targetIndex, targetWin.id);

      // 同步群組歸屬
      if (!targetTab.pinned) {
        const targetGroupId = targetTab.groupId !== undefined ? targetTab.groupId : TAB_GROUP_ID_NONE;
        if (targetGroupId !== TAB_GROUP_ID_NONE) {
          await TabService.groupTabs([draggedTab.id], targetGroupId);
        } else if (draggedTab.groupId !== undefined && draggedTab.groupId !== TAB_GROUP_ID_NONE) {
          await TabService.ungroupTabs([draggedTab.id]);
        }
      }
    });
  }

  async handleDropTabToGroup(draggedTabId, targetGroupId, targetWindowId) {
    const draggedTab = this.tabsById.get(draggedTabId);
    if (!draggedTab) return;

    if (!this.isIncognitoCompatible(draggedTab, targetWindowId)) {
      this.toast.show(t('organizePrivateMoveBlockedMsg'));
      return;
    }

    await this.runMutation(async () => {
      if (draggedTab.pinned) {
        await TabService.setTabPinned(draggedTab.id, false);
      }
      if (draggedTab.windowId !== targetWindowId) {
        await TabService.moveTabsToWindow([draggedTab.id], targetWindowId, -1);
      }
      await TabService.groupTabs([draggedTab.id], targetGroupId);
    });
  }

  async handleDropTabToUngrouped(draggedTabId, targetWindowId) {
    const draggedTab = this.tabsById.get(draggedTabId);
    if (!draggedTab) return;

    if (!this.isIncognitoCompatible(draggedTab, targetWindowId)) {
      this.toast.show(t('organizePrivateMoveBlockedMsg'));
      return;
    }

    await this.runMutation(async () => {
      if (draggedTab.pinned) {
        await TabService.setTabPinned(draggedTab.id, false);
      }
      if (draggedTab.windowId !== targetWindowId) {
        await TabService.moveTabsToWindow([draggedTab.id], targetWindowId, -1);
      }
      if (draggedTab.groupId !== undefined && draggedTab.groupId !== TAB_GROUP_ID_NONE) {
        await TabService.ungroupTabs([draggedTab.id]);
      }
    });
  }

  async handleDropTabToWindow(draggedTabId, targetWindowId) {
    const draggedTab = this.tabsById.get(draggedTabId);
    if (!draggedTab || draggedTab.windowId === targetWindowId) return;

    if (!this.isIncognitoCompatible(draggedTab, targetWindowId)) {
      this.toast.show(t('organizePrivateMoveBlockedMsg'));
      return;
    }

    await this.runMutation(async () => {
      await TabService.moveTabsToWindow([draggedTab.id], targetWindowId, -1);
    });
  }

  // ==================== 智慧整理操作 ====================

  async handleSmartAutoGroup() {
    if (!TabService.hasTabGroupsSupport()) return;
    const scopedWins = this.getScopedWindows();
    let createdCount = 0;

    await this.runMutation(async () => {
      for (const win of scopedWins) {
        const unpinned = win.tabs.filter((tab) => !tab.pinned);
        const domainMap = new Map();

        for (const tab of unpinned) {
          const host = getDomainFromUrl(tab.url);
          if (host && !host.includes('newtab') && !host.includes('blank')) {
            if (!domainMap.has(host)) domainMap.set(host, []);
            domainMap.get(host).push(tab.id);
          }
        }

        for (const [domain, tabIds] of domainMap.entries()) {
          if (tabIds.length >= 2) {
            try {
              const gId = await TabService.groupTabs(tabIds, null, win.id);
              if (gId !== null && gId !== undefined) {
                await TabService.updateGroup(gId, {
                  title: domain,
                  color: DEFAULT_GROUP_COLOR
                });
                createdCount++;
              }
            } catch (e) {
              console.debug('organize autoGroup error:', e);
            }
          }
        }
      }
    });

    this.toast.show(createdCount > 0 ? t('autoGroupSuccessMsg') : t('noAutoGroupMsg'));
  }

  async handleSmartCloseDuplicates() {
    const dupeIds = Array.from(this.duplicateTabIds);
    if (dupeIds.length === 0) {
      this.toast.show(t('noDuplicatesMsg'));
      return;
    }

    await this.runMutation(async () => {
      await TabService.closeTabs(dupeIds);
    });
    this.toast.show(t('closedDuplicatesMsg', { count: dupeIds.length }));
  }

  async handleSmartSort(mode) {
    const scopedWins = this.getScopedWindows();

    await this.runMutation(async () => {
      for (const win of scopedWins) {
        const pinnedCount = win.tabs.filter((tab) => tab.pinned).length;
        const unpinned = win.tabs.filter((tab) => !tab.pinned);

        const sorted = [...unpinned].sort((a, b) => {
          if (mode === 'domain') {
            const cmp = getDomainFromUrl(a.url).localeCompare(getDomainFromUrl(b.url));
            if (cmp !== 0) return cmp;
          }
          return (a.title || '').localeCompare(b.title || '');
        });

        for (let i = 0; i < sorted.length; i++) {
          await TabService.moveTab(sorted[i].id, pinnedCount + i, win.id);
        }
      }
    });

    this.toast.show(mode === 'domain' ? t('sortedByDomainMsg') : t('sortedByTitleMsg'));
  }

  async handleSmartDiscardAll() {
    const candidates = this.getScopedTabs()
      .filter((tab) => !tab.active && !tab.pinned && !tab.audible && !tab.discarded)
      .map((tab) => tab.id);

    if (candidates.length === 0) {
      this.toast.show(t('organizeNoDiscardCandidatesMsg'));
      return;
    }

    let count = 0;
    await this.runMutation(async () => {
      count = await TabService.discardTabs(candidates);
    });

    this.toast.show(t('discardedTabsMsg', { count }));
  }

  handleMergeAllWindowsPrompt() {
    const normalWins = this.allWindows.filter((w) => !w.incognito);
    if (normalWins.length < 2) return;

    const targetWin = normalWins.find((w) => w.id === this.launchedWindowId) || normalWins[0];
    const sourceWins = normalWins.filter((w) => w.id !== targetWin.id);
    const totalMoveTabs = sourceWins.reduce((acc, w) => acc + w.tabs.length, 0);

    this.openConfirmDialog({
      title: t('organizeMergeWindowsBtn'),
      message: t('organizeConfirmMergeWindows', {
        windows: sourceWins.length,
        tabs: totalMoveTabs
      }),
      onConfirm: async () => {
        await this.runMutation(async () => {
          for (const srcWin of sourceWins) {
            const handledTabIds = new Set();

            // 先搬移群組（保留群組名稱與色彩）
            const srcGroups = this.groupsByWindow.get(srcWin.id) || [];
            for (const g of srcGroups) {
              const gTabIds = srcWin.tabs
                .filter((tab) => !tab.pinned && tab.groupId === g.id)
                .map((tab) => tab.id);
              if (gTabIds.length > 0) {
                await TabService.moveGroupToWindow(g, gTabIds, targetWin.id);
                gTabIds.forEach((id) => handledTabIds.add(id));
              }
            }

            // 搬移剩餘分頁
            const remainingTabs = srcWin.tabs.filter((tab) => !handledTabIds.has(tab.id));
            if (remainingTabs.length > 0) {
              const pinnedIds = remainingTabs.filter((tab) => tab.pinned).map((tab) => tab.id);
              const unpinnedIds = remainingTabs.filter((tab) => !tab.pinned).map((tab) => tab.id);

              if (pinnedIds.length > 0) {
                await TabService.moveTabsToWindow(pinnedIds, targetWin.id, 0);
                for (const id of pinnedIds) {
                  await TabService.setTabPinned(id, true);
                }
              }
              if (unpinnedIds.length > 0) {
                await TabService.moveTabsToWindow(unpinnedIds, targetWin.id, -1);
              }
            }
          }
        });

        this.toast.show(t('organizeMergedWindowsMsg', {
          windows: sourceWins.length,
          tabs: totalMoveTabs
        }));
      }
    });
  }

  // ==================== 批次操作 ====================

  getSelectedTabObjects() {
    return Array.from(this.selectedTabIds)
      .map((id) => this.tabsById.get(id))
      .filter(Boolean);
  }

  async handleBatchMoveToGroup() {
    const val = this.batchGroupTargetSelect?.value;
    const selectedTabs = this.getSelectedTabObjects();
    if (!val || selectedTabs.length === 0) return;

    if (val === '__ungroup__') {
      const groupedIds = selectedTabs
        .filter((tab) => !tab.pinned && tab.groupId !== undefined && tab.groupId !== TAB_GROUP_ID_NONE)
        .map((tab) => tab.id);
      if (groupedIds.length === 0) return;

      await this.runMutation(() => TabService.ungroupTabs(groupedIds));
      this.toast.show(t('organizeUngroupedMsg', { count: groupedIds.length }));
      return;
    }

    const [winIdStr, groupIdStr] = val.split(':');
    const targetWindowId = Number(winIdStr);
    const targetGroupId = Number(groupIdStr);
    if (!Number.isFinite(targetWindowId) || !Number.isFinite(targetGroupId)) return;

    const compatibleTabs = selectedTabs.filter((tab) => this.isIncognitoCompatible(tab, targetWindowId));
    if (compatibleTabs.length === 0) {
      this.toast.show(t('organizePrivateMoveBlockedMsg'));
      return;
    }

    await this.runMutation(async () => {
      for (const tab of compatibleTabs) {
        if (tab.pinned) {
          await TabService.setTabPinned(tab.id, false);
        }
      }
      const crossWinIds = compatibleTabs.filter((tab) => tab.windowId !== targetWindowId).map((tab) => tab.id);
      if (crossWinIds.length > 0) {
        await TabService.moveTabsToWindow(crossWinIds, targetWindowId, -1);
      }
      await TabService.groupTabs(compatibleTabs.map((tab) => tab.id), targetGroupId);
    });

    this.selectedTabIds.clear();
    this.toast.show(t('organizeMovedToGroupMsg', { count: compatibleTabs.length }));
  }

  async handleBatchMoveToWindow() {
    const val = this.batchWindowTargetSelect?.value;
    const selectedTabs = this.getSelectedTabObjects();
    if (!val || selectedTabs.length === 0) return;

    if (val === '__new__') {
      const baseIncognito = Boolean(selectedTabs[0].incognito);
      const compatibleIds = selectedTabs
        .filter((tab) => Boolean(tab.incognito) === baseIncognito)
        .map((tab) => tab.id);

      await this.runMutation(async () => {
        await TabService.createWindowWithTabs(compatibleIds, { incognito: baseIncognito });
      });

      this.selectedTabIds.clear();
      this.toast.show(t('organizeMovedToNewWindowMsg', { count: compatibleIds.length }));
      return;
    }

    const targetWindowId = Number(val);
    if (!Number.isFinite(targetWindowId)) return;

    const compatibleIds = selectedTabs
      .filter((tab) => tab.windowId !== targetWindowId && this.isIncognitoCompatible(tab, targetWindowId))
      .map((tab) => tab.id);

    if (compatibleIds.length === 0) {
      this.toast.show(t('organizeNoTabsMovedMsg'));
      return;
    }

    await this.runMutation(async () => {
      await TabService.moveTabsToWindow(compatibleIds, targetWindowId, -1);
    });

    this.selectedTabIds.clear();
    this.toast.show(t('organizeMovedToWindowMsg', { count: compatibleIds.length }));
  }

  async handleBatchDiscardSelected() {
    const ids = this.getSelectedTabObjects()
      .filter((tab) => !tab.active && !tab.discarded)
      .map((tab) => tab.id);

    if (ids.length === 0) {
      this.toast.show(t('organizeNoDiscardCandidatesMsg'));
      return;
    }

    let count = 0;
    await this.runMutation(async () => {
      count = await TabService.discardTabs(ids);
    });

    this.toast.show(t('discardedTabsMsg', { count }));
  }

  handleBatchCloseSelected() {
    const ids = Array.from(this.selectedTabIds);
    if (ids.length === 0) return;

    const executeClose = async () => {
      await this.runMutation(async () => {
        await TabService.closeTabs(ids);
      });
      this.selectedTabIds.clear();
      this.toast.show(t('organizeClosedTabsMsg', { count: ids.length }));
    };

    if (ids.length >= 5) {
      this.openConfirmDialog({
        title: t('organizeCloseSelectedBtn'),
        message: t('organizeConfirmCloseSelected', { count: ids.length }),
        onConfirm: executeClose
      });
    } else {
      executeClose();
    }
  }

  async focusTab(tab) {
    await TabService.focusWindow(tab.windowId);
    await TabService.activateTab(tab.id);
  }

  // ==================== 彈窗控制 ====================

  renderColorGrid() {
    if (!this.groupColorGrid) return;
    this.groupColorGrid.replaceChildren();

    for (const colorKey of COLOR_KEYS) {
      const conf = GROUP_COLORS[colorKey];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `dialog-color-swatch${colorKey === this.selectedGroupColor ? ' selected' : ''}`;
      btn.style.backgroundColor = conf.main;
      btn.title = getColorName(colorKey);
      btn.setAttribute('aria-label', getColorName(colorKey));
      btn.addEventListener('click', () => {
        this.selectedGroupColor = colorKey;
        this.renderColorGrid();
      });
      this.groupColorGrid.appendChild(btn);
    }
  }

  openCreateGroupDialog() {
    if (this.selectedTabIds.size === 0) return;
    this.groupDialogMode = 'create';
    this.editingGroupId = null;
    this.selectedGroupColor = DEFAULT_GROUP_COLOR;
    if (this.groupDialogTitle) this.groupDialogTitle.textContent = t('importNewGroupModalTitle');
    if (this.confirmGroupDialogBtn) this.confirmGroupDialogBtn.textContent = t('create');
    if (this.groupNameInput) this.groupNameInput.value = '';
    this.renderColorGrid();
    this.groupDialog?.showModal();
  }

  openEditGroupDialog(groupMeta) {
    this.groupDialogMode = 'edit';
    this.editingGroupId = groupMeta.id;
    this.selectedGroupColor = groupMeta.color || DEFAULT_GROUP_COLOR;
    if (this.groupDialogTitle) this.groupDialogTitle.textContent = t('editGroupTitle');
    if (this.confirmGroupDialogBtn) this.confirmGroupDialogBtn.textContent = t('save');
    if (this.groupNameInput) this.groupNameInput.value = groupMeta.title || '';
    this.renderColorGrid();
    this.groupDialog?.showModal();
  }

  async handleGroupDialogConfirm() {
    const title = (this.groupNameInput?.value || '').trim();
    const color = this.selectedGroupColor || DEFAULT_GROUP_COLOR;

    if (this.groupDialogMode === 'edit' && this.editingGroupId !== null) {
      await this.runMutation(async () => {
        await TabService.updateGroup(this.editingGroupId, { title, color });
      });
      this.groupDialog?.close();
      this.toast.show(t('organizeGroupUpdatedMsg'));
      return;
    }

    const selectedTabs = this.getSelectedTabObjects();
    if (selectedTabs.length === 0) {
      this.groupDialog?.close();
      return;
    }

    // 以第一個已選分頁所在視窗作為目標視窗，將相容的跨視窗分頁一併搬移並建組
    const targetWindowId = selectedTabs[0].windowId;
    const compatibleTabs = selectedTabs.filter((tab) => this.isIncognitoCompatible(tab, targetWindowId));

    await this.runMutation(async () => {
      for (const tab of compatibleTabs) {
        if (tab.pinned) {
          await TabService.setTabPinned(tab.id, false);
        }
      }
      const crossWinIds = compatibleTabs.filter((tab) => tab.windowId !== targetWindowId).map((tab) => tab.id);
      if (crossWinIds.length > 0) {
        await TabService.moveTabsToWindow(crossWinIds, targetWindowId, -1);
      }
      const newGroupId = await TabService.groupTabs(
        compatibleTabs.map((tab) => tab.id),
        null,
        targetWindowId
      );
      if (newGroupId !== null && newGroupId !== undefined) {
        await TabService.updateGroup(newGroupId, { title, color });
      }
    });

    this.selectedTabIds.clear();
    this.groupDialog?.close();
    this.toast.show(t('organizeGroupCreatedMsg', { count: compatibleTabs.length }));
  }

  openConfirmDialog({ title, message, onConfirm }) {
    if (!this.confirmDialog) return;
    this.pendingConfirmAction = onConfirm;
    if (this.confirmDialogTitle) this.confirmDialogTitle.textContent = title;
    if (this.confirmDialogMessage) this.confirmDialogMessage.textContent = message;
    this.confirmDialog.showModal();
  }
}

document.addEventListener('DOMContentLoaded', () => {
  new OrganizePageApp();
});
