/**
 * 全頁分頁匯入工作台 (import.html 主程式)
 * 支援清單/圖示雙介面、拖曳調整順序與跨群組分類、新建/重命名/換色群組、
 * 拖曳多檔載入、已開啟重複偵測與休眠匯入。
 * 遵循 Mozilla AMO 安全規範，全程不使用 .innerHTML。
 */
import { GROUP_COLORS, DEFAULT_GROUP_COLOR } from './config/constants.js';
import {
  EXPORT_FORMAT_VERSION,
  parseImportJson,
  importSelectedTabs,
  generateExportFilename,
  downloadExportFile
} from './services/sessionService.js';
import { ToastComponent } from './components/toast.js';
import { createSvgIcon } from './utils/dom.js';
import { applyDomTranslations, initI18n, onLocaleChange, t } from './i18n/index.js';

const extApi = typeof browser !== 'undefined' ? browser : (typeof chrome !== 'undefined' ? chrome : null);

const CHEVRON_PATH = 'M7.41 8.59L12 13.17l4.59-4.58L18 10l-6 6-6-6z';
const GLOBE_PATH = 'M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-1 17.93c-3.95-.49-7-3.85-7-7.93 0-.62.08-1.21.21-1.79L9 15v1c0 1.1.9 2 2 2v1.93zm6.9-2.54c-.26-.81-1-1.39-1.9-1.39h-1v-3c0-.55-.45-1-1-1H8v-2h2c.55 0 1-.45 1-1V7h2c1.1 0 2-.9 2-2v-.41c2.93 1.19 5 4.06 5 7.41 0 2.08-.8 3.97-2.1 5.39z';
const COLOR_KEYS = Object.keys(GROUP_COLORS);

class ImportPageApp {
  constructor() {
    this.toast = new ToastComponent('toastContainer');

    // 頂部與檔案載入 DOM
    this.fileInput = document.getElementById('pageFileInput');
    this.viewModeSwitch = document.getElementById('viewModeSwitch');
    this.newGroupBtn = document.getElementById('newGroupBtn');
    this.exportOrganizedBtn = document.getElementById('exportOrganizedBtn');
    this.addFilesBtn = document.getElementById('addFilesBtn');
    this.clearFilesBtn = document.getElementById('clearFilesBtn');
    this.dropStage = document.getElementById('dropStage');
    this.dropzoneCard = document.getElementById('dropzoneCard');
    this.pickFilesHeroBtn = document.getElementById('pickFilesHeroBtn');
    this.workbench = document.getElementById('workbench');
    this.loadedFilesBar = document.getElementById('loadedFilesBar');
    this.dragOverlay = document.getElementById('dragOverlay');

    // 統計數字 DOM
    this.statTotalEl = document.getElementById('statTotalTabs');
    this.statSelectedEl = document.getElementById('statSelectedTabs');
    this.statGroupsEl = document.getElementById('statGroupsCount');
    this.statOpenDupesEl = document.getElementById('statOpenDupes');

    // 左側篩選與群組整理 DOM
    this.searchInput = document.getElementById('pageSearchInput');
    this.categoryPillsEl = document.getElementById('categoryFilterPills');
    this.selectAllBtn = document.getElementById('pageSelectAllBtn');
    this.deselectAllBtn = document.getElementById('pageDeselectAllBtn');
    this.invertBtn = document.getElementById('pageInvertBtn');
    this.excludeOpenBtn = document.getElementById('pageExcludeOpenBtn');
    this.groupSelectedBtn = document.getElementById('groupSelectedBtn');
    this.moveSelectedTargetSelect = document.getElementById('moveSelectedTargetSelect');
    this.moveSelectedBtn = document.getElementById('moveSelectedBtn');
    this.groupNavList = document.getElementById('groupNavList');

    // 清單與底部操作列 DOM
    this.itemsList = document.getElementById('pageItemsList');
    this.emptyFilterEl = document.getElementById('pageEmptyFilter');
    this.selectedSummaryEl = document.getElementById('pageSelectedSummary');
    this.targetWindowSelect = document.getElementById('targetWindowSelect');
    this.closeAfterImportCheckbox = document.getElementById('closeAfterImportCheckbox');
    this.confirmImportBtn = document.getElementById('pageConfirmImportBtn');

    // 新增群組彈窗 DOM
    this.newGroupDialog = document.getElementById('newGroupDialog');
    this.closeNewGroupDialogBtn = document.getElementById('closeNewGroupDialogBtn');
    this.cancelNewGroupBtn = document.getElementById('cancelNewGroupBtn');
    this.confirmNewGroupBtn = document.getElementById('confirmNewGroupBtn');
    this.newGroupNameInput = document.getElementById('newGroupNameInput');
    this.newGroupColorGrid = document.getElementById('newGroupColorGrid');

    // 應用程式狀態
    this.loadedFiles = []; // [{ id, name, exportedAt, tabCount }]
    this.groups = [];      // [{ id, title, color, collapsed, fileId }]
    this.tabs = [];        // [{ _uid, title, url, pinned, groupId, favIconUrl, cookieStoreId, containerName, fileId, fileName }]
    this.selectedUids = new Set();
    this.collapsedSections = new Set();
    this.editingGroupId = null;

    this.viewMode = 'list'; // 'list' | 'grid'
    this.searchQuery = '';
    this.categoryFilter = 'all';
    this.isImporting = false;
    this.fileSeq = 0;
    this.tabSeq = 0;
    this.customGroupSeq = 0;

    // 拖曳狀態
    this.draggedTabUid = null;
    this.draggedGroupId = null;
    this.dragCounter = 0;

    // 新增群組彈窗狀態
    this.newGroupColor = DEFAULT_GROUP_COLOR;
    this.newGroupAssignSelected = false;

    // 瀏覽器上下文
    this.targetWindowId = null;
    this.currentTabId = null;
    this.openUrls = new Set();
    this.containerMap = new Map();

    this.init();
  }

  async init() {
    await initI18n();
    applyDomTranslations();
    document.title = t('importPageTitle');

    onLocaleChange(() => {
      applyDomTranslations();
      document.title = t('importPageTitle');
      this._renderAll();
    });

    const version = extApi?.runtime?.getManifest?.()?.version;
    const versionBadge = document.getElementById('importVersionBadge');
    if (version && versionBadge) {
      versionBadge.textContent = `v${version}`;
      versionBadge.hidden = false;
    }

    await this._loadBrowserContext();
    this._bindEvents();
    this._renderAll();
  }

  async _loadBrowserContext() {
    const params = new URLSearchParams(window.location.search);
    const paramWinId = Number(params.get('windowId'));

    if (extApi?.tabs?.getCurrent) {
      try {
        const curTab = await extApi.tabs.getCurrent();
        if (curTab) {
          this.currentTabId = curTab.id;
          this.targetWindowId = Number.isFinite(paramWinId) && paramWinId > 0
            ? paramWinId
            : curTab.windowId;
        }
      } catch (_) {
        // ignore
      }
    }

    if (!this.targetWindowId && extApi?.windows?.getCurrent) {
      try {
        const win = await extApi.windows.getCurrent();
        this.targetWindowId = win?.id ?? null;
      } catch (_) {
        // ignore
      }
    }

    await Promise.all([
      this._refreshOpenUrls(),
      this._loadContainers()
    ]);
  }

  async _refreshOpenUrls() {
    this.openUrls.clear();
    if (!extApi?.tabs?.query) return;
    try {
      const query = this.targetWindowId ? { windowId: this.targetWindowId } : { currentWindow: true };
      const existingTabs = await extApi.tabs.query(query);
      for (const tab of existingTabs || []) {
        if (tab.url) this.openUrls.add(tab.url);
      }
    } catch (_) {
      // ignore
    }
  }

  async _loadContainers() {
    this.containerMap.clear();
    if (!extApi?.contextualIdentities?.query) return;
    try {
      const identities = await extApi.contextualIdentities.query({});
      for (const c of identities || []) {
        this.containerMap.set(c.cookieStoreId, c);
      }
    } catch (_) {
      // ignore
    }
  }

  _bindEvents() {
    const openPicker = () => {
      if (this.isImporting || !this.fileInput) return;
      this.fileInput.value = '';
      this.fileInput.click();
    };

    this.addFilesBtn?.addEventListener('click', openPicker);
    this.pickFilesHeroBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      openPicker();
    });
    this.dropzoneCard?.addEventListener('click', openPicker);
    this.dropzoneCard?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openPicker();
      }
    });

    this.fileInput?.addEventListener('change', async (e) => {
      const files = Array.from(e.target?.files || []);
      if (files.length > 0) {
        await this._ingestFiles(files);
      }
      if (e.target) e.target.value = '';
    });

    this.clearFilesBtn?.addEventListener('click', () => {
      if (this.isImporting) return;
      this.loadedFiles = [];
      this.groups = [];
      this.tabs = [];
      this.selectedUids.clear();
      this.collapsedSections.clear();
      this.editingGroupId = null;
      this.searchQuery = '';
      this.categoryFilter = 'all';
      if (this.searchInput) this.searchInput.value = '';
      this._syncCategoryPills();
      this._renderAll();
    });

    // 清單 / 圖示模式切換
    this.viewModeSwitch?.addEventListener('click', (e) => {
      const btn = e.target.closest('.view-mode-btn');
      if (!btn) return;
      const mode = btn.dataset.view;
      if (mode !== 'list' && mode !== 'grid') return;
      this.viewMode = mode;
      this.viewModeSwitch.querySelectorAll('.view-mode-btn').forEach((el) => {
        el.classList.toggle('active', el.dataset.view === mode);
      });
      this._renderList();
    });

    // 新增群組、另存 JSON & 批次整理
    this.newGroupBtn?.addEventListener('click', () => this._openNewGroupDialog(false));
    this.exportOrganizedBtn?.addEventListener('click', () => this._exportOrganizedJson());
    this.groupSelectedBtn?.addEventListener('click', () => {
      if (this.selectedUids.size === 0) {
        this.toast.show(t('importNoSelectedToMoveMsg'));
        return;
      }
      this._openNewGroupDialog(true);
    });

    this.moveSelectedBtn?.addEventListener('click', () => {
      const targetKey = this.moveSelectedTargetSelect?.value;
      if (!targetKey) return;
      if (this.selectedUids.size === 0) {
        this.toast.show(t('importNoSelectedToMoveMsg'));
        return;
      }
      const movedCount = this._moveSelectedTabsToSection(targetKey);
      if (movedCount > 0) {
        this.toast.show(t('importMovedTabsMsg', { count: movedCount }));
      }
    });

    // 新增群組彈窗事件
    this.closeNewGroupDialogBtn?.addEventListener('click', () => this.newGroupDialog?.close());
    this.cancelNewGroupBtn?.addEventListener('click', () => this.newGroupDialog?.close());
    this.confirmNewGroupBtn?.addEventListener('click', () => this._confirmCreateNewGroup());
    this.newGroupNameInput?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        this._confirmCreateNewGroup();
      }
    });
    this.newGroupDialog?.addEventListener('click', (e) => {
      if (e.target === this.newGroupDialog) this.newGroupDialog.close();
    });

    // 全頁拖曳載入外部 JSON 檔案 (忽略內部分頁或群組拖曳)
    window.addEventListener('dragenter', (e) => {
      if (this.draggedTabUid || this.draggedGroupId || !e.dataTransfer?.types?.includes('Files')) return;
      e.preventDefault();
      this.dragCounter++;
      if (this.loadedFiles.length > 0) {
        if (this.dragOverlay) this.dragOverlay.hidden = false;
      } else {
        this.dropzoneCard?.classList.add('is-dragover');
      }
    });

    window.addEventListener('dragover', (e) => {
      if (this.draggedTabUid || this.draggedGroupId || !e.dataTransfer?.types?.includes('Files')) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
    });

    window.addEventListener('dragleave', (e) => {
      if (this.draggedTabUid || this.draggedGroupId || !e.dataTransfer?.types?.includes('Files')) return;
      this.dragCounter = Math.max(0, this.dragCounter - 1);
      if (this.dragCounter === 0) {
        if (this.dragOverlay) this.dragOverlay.hidden = true;
        this.dropzoneCard?.classList.remove('is-dragover');
      }
    });

    window.addEventListener('drop', async (e) => {
      if (this.draggedTabUid || this.draggedGroupId || !e.dataTransfer?.files?.length) return;
      e.preventDefault();
      this.dragCounter = 0;
      if (this.dragOverlay) this.dragOverlay.hidden = true;
      this.dropzoneCard?.classList.remove('is-dragover');
      await this._ingestFiles(Array.from(e.dataTransfer.files));
    });

    // 搜尋與分類篩選
    this.searchInput?.addEventListener('input', (e) => {
      this.searchQuery = (e.target.value || '').trim().toLowerCase();
      this._renderList();
    });

    this.categoryPillsEl?.addEventListener('click', (e) => {
      const btn = e.target.closest('.filter-pill');
      if (!btn) return;
      this.categoryFilter = btn.dataset.category || 'all';
      this._syncCategoryPills();
      this._renderList();
    });

    // 快速選取按鈕
    this.selectAllBtn?.addEventListener('click', () => {
      for (const tab of this._getFilteredTabs()) {
        this.selectedUids.add(tab._uid);
      }
      this._renderWorkbenchData();
    });

    this.deselectAllBtn?.addEventListener('click', () => {
      for (const tab of this._getFilteredTabs()) {
        this.selectedUids.delete(tab._uid);
      }
      this._renderWorkbenchData();
    });

    this.invertBtn?.addEventListener('click', () => {
      for (const tab of this._getFilteredTabs()) {
        if (this.selectedUids.has(tab._uid)) {
          this.selectedUids.delete(tab._uid);
        } else {
          this.selectedUids.add(tab._uid);
        }
      }
      this._renderWorkbenchData();
    });

    this.excludeOpenBtn?.addEventListener('click', () => {
      let excluded = 0;
      for (const tab of this._getFilteredTabs()) {
        if (this.openUrls.has(tab.url) && this.selectedUids.has(tab._uid)) {
          this.selectedUids.delete(tab._uid);
          excluded++;
        }
      }
      this._renderWorkbenchData();
      this.toast.show(
        excluded > 0
          ? t('importExcludedOpenMsg', { count: excluded })
          : t('importNoOpenToExcludeMsg')
      );
    });

    // 執行匯入
    this.confirmImportBtn?.addEventListener('click', () => this._executeImport());
  }

  /* ==================== 檔案載入與群組建立 ==================== */

  async _ingestFiles(files) {
    let addedFiles = 0;
    let addedTabs = 0;
    let failedFiles = 0;

    for (const file of files) {
      try {
        const text = await file.text();
        const parsed = parseImportJson(text);
        const fileId = `file-${++this.fileSeq}`;

        const groupIdMap = new Map();
        for (const g of parsed.groups) {
          const namespacedId = `${fileId}:${g.id}`;
          groupIdMap.set(g.id, namespacedId);
          this.groups.push({
            id: namespacedId,
            title: g.title || '',
            color: g.color || DEFAULT_GROUP_COLOR,
            collapsed: Boolean(g.collapsed),
            fileId
          });
        }

        for (const tab of parsed.tabs) {
          const uid = `tab-${++this.tabSeq}`;
          this.tabs.push({
            ...tab,
            _uid: uid,
            groupId: tab.groupId ? (groupIdMap.get(tab.groupId) || null) : null,
            fileId,
            fileName: file.name
          });
          this.selectedUids.add(uid);
          addedTabs++;
        }

        this.loadedFiles.push({
          id: fileId,
          name: file.name,
          exportedAt: parsed.exportedAt,
          tabCount: parsed.tabs.length
        });
        addedFiles++;
      } catch (err) {
        failedFiles++;
      }
    }

    await this._refreshOpenUrls();
    this._renderAll();

    if (addedFiles > 0) {
      this.toast.show(t('importLoadedFilesMsg', { files: addedFiles, tabs: addedTabs }));
    }
    if (failedFiles > 0) {
      this.toast.show(t('importInvalidFileMsg'));
    }
  }

  _removeFile(fileId) {
    this.loadedFiles = this.loadedFiles.filter((f) => f.id !== fileId);
    this.groups = this.groups.filter((g) => g.fileId !== fileId);
    const removedTabUids = new Set(
      this.tabs.filter((tab) => tab.fileId === fileId).map((tab) => tab._uid)
    );
    this.tabs = this.tabs.filter((tab) => tab.fileId !== fileId);
    for (const uid of removedTabUids) {
      this.selectedUids.delete(uid);
    }
    this._renderAll();
  }

  _removeTab(uid) {
    this.tabs = this.tabs.filter((tab) => tab._uid !== uid);
    this.selectedUids.delete(uid);

    for (const f of this.loadedFiles) {
      f.tabCount = this.tabs.filter((tab) => tab.fileId === f.id).length;
    }
    this.loadedFiles = this.loadedFiles.filter((f) => f.tabCount > 0);

    this._renderAll();
  }

  _openNewGroupDialog(assignSelected = false) {
    if (!this.newGroupDialog) return;
    this.newGroupAssignSelected = assignSelected;
    this.newGroupColor = COLOR_KEYS[this.groups.length % COLOR_KEYS.length] || DEFAULT_GROUP_COLOR;

    if (this.newGroupNameInput) {
      this.newGroupNameInput.value = '';
    }
    this._renderNewGroupColorGrid();

    if (!this.newGroupDialog.open) {
      this.newGroupDialog.showModal();
    }
    setTimeout(() => this.newGroupNameInput?.focus(), 0);
  }

  _renderNewGroupColorGrid() {
    if (!this.newGroupColorGrid) return;
    this.newGroupColorGrid.replaceChildren();

    for (const [colorKey, hex] of Object.entries(GROUP_COLORS)) {
      const swatch = document.createElement('button');
      swatch.type = 'button';
      swatch.className = `dialog-color-swatch${this.newGroupColor === colorKey ? ' is-selected' : ''}`;
      swatch.style.backgroundColor = hex;
      swatch.title = colorKey;
      swatch.addEventListener('click', () => {
        this.newGroupColor = colorKey;
        this._renderNewGroupColorGrid();
      });
      this.newGroupColorGrid.appendChild(swatch);
    }
  }

  _confirmCreateNewGroup() {
    const title = (this.newGroupNameInput?.value || '').trim() || t('defaultGroupTitle');
    const newGroupId = `custom-group-${++this.customGroupSeq}`;

    this.groups.push({
      id: newGroupId,
      title,
      color: this.newGroupColor || DEFAULT_GROUP_COLOR,
      collapsed: false,
      fileId: null
    });

    if (this.newGroupAssignSelected && this.selectedUids.size > 0) {
      this._moveSelectedTabsToSection(`group:${newGroupId}`);
    } else {
      this._renderWorkbenchData();
    }

    this.newGroupDialog?.close();
    this.toast.show(t('importGroupCreatedMsg', { title }));
    this._scrollToSection(`group:${newGroupId}`);
  }

  _cycleGroupColor(groupObj) {
    const idx = COLOR_KEYS.indexOf(groupObj.color);
    const nextIdx = (idx + 1) % COLOR_KEYS.length;
    groupObj.color = COLOR_KEYS[nextIdx];
    this._renderWorkbenchData();
  }

  _ungroupOrDeleteGroup(groupObj) {
    for (const tab of this.tabs) {
      if (tab.groupId === groupObj.id) {
        tab.groupId = null;
      }
    }
    this.groups = this.groups.filter((g) => g.id !== groupObj.id);
    this._renderWorkbenchData();
    this.toast.show(t('importGroupRemovedMsg', { title: groupObj.title || t('defaultGroupTitle') }));
  }

  /* ==================== 拖曳排序與跨群組轉移 ==================== */

  _applySectionToTab(tab, sectionKey) {
    if (sectionKey === 'pinned') {
      tab.pinned = true;
      tab.groupId = null;
    } else if (sectionKey === 'ungrouped') {
      tab.pinned = false;
      tab.groupId = null;
    } else if (sectionKey.startsWith('group:')) {
      tab.pinned = false;
      tab.groupId = sectionKey.slice('group:'.length);
    }
  }

  _getTabSectionKey(tab) {
    if (tab.pinned) return 'pinned';
    if (tab.groupId) return `group:${tab.groupId}`;
    return 'ungrouped';
  }

  _moveTabToSection(uid, sectionKey) {
    const fromIdx = this.tabs.findIndex((tab) => tab._uid === uid);
    if (fromIdx === -1) return;

    const [moved] = this.tabs.splice(fromIdx, 1);
    this._applySectionToTab(moved, sectionKey);
    this.tabs.push(moved);
    this._renderWorkbenchData();
  }

  _moveTabRelativeTo(draggedUid, targetUid, position) {
    if (!draggedUid || !targetUid || draggedUid === targetUid) return;

    const fromIdx = this.tabs.findIndex((tab) => tab._uid === draggedUid);
    const targetTab = this.tabs.find((tab) => tab._uid === targetUid);
    if (fromIdx === -1 || !targetTab) return;

    const [moved] = this.tabs.splice(fromIdx, 1);
    moved.pinned = targetTab.pinned;
    moved.groupId = targetTab.groupId;

    const newTargetIdx = this.tabs.findIndex((tab) => tab._uid === targetUid);
    const insertIdx = position === 'after' ? newTargetIdx + 1 : newTargetIdx;
    this.tabs.splice(insertIdx, 0, moved);

    this._renderWorkbenchData();
  }

  _moveSelectedTabsToSection(sectionKey) {
    let count = 0;
    for (const tab of this.tabs) {
      if (this.selectedUids.has(tab._uid)) {
        this._applySectionToTab(tab, sectionKey);
        count++;
      }
    }
    this._renderWorkbenchData();
    return count;
  }

  _clearAllDragIndicators() {
    document.querySelectorAll('.is-dragging, .drop-before, .drop-after, .is-drag-target, .is-group-dragging, .group-drop-before, .group-drop-after').forEach((el) => {
      el.classList.remove('is-dragging', 'drop-before', 'drop-after', 'is-drag-target', 'is-group-dragging', 'group-drop-before', 'group-drop-after');
    });
  }

  _reorderGroup(draggedGroupId, targetGroupId, position) {
    if (!draggedGroupId || !targetGroupId || draggedGroupId === targetGroupId) return;
    const fromIdx = this.groups.findIndex((g) => g.id === draggedGroupId);
    if (fromIdx === -1) return;

    const [moved] = this.groups.splice(fromIdx, 1);
    const newTargetIdx = this.groups.findIndex((g) => g.id === targetGroupId);
    if (newTargetIdx === -1) {
      this.groups.push(moved);
    } else {
      const insertIdx = position === 'after' ? newTargetIdx + 1 : newTargetIdx;
      this.groups.splice(insertIdx, 0, moved);
    }
    this._renderWorkbenchData();
  }

  async _exportOrganizedJson() {
    const orderedTabs = this._buildOrderedTabsForImport();
    const targetTabs = this.selectedUids.size > 0
      ? orderedTabs.filter((tab) => this.selectedUids.has(tab._uid))
      : orderedTabs;

    if (targetTabs.length === 0) {
      this.toast.show(t('exportNoTabsMsg'));
      return;
    }

    const usedGroupIds = new Set(targetTabs.filter((tab) => !tab.pinned && tab.groupId).map((tab) => tab.groupId));
    const exportedGroups = this.groups
      .filter((g) => usedGroupIds.has(g.id))
      .map((g) => ({
        id: g.id,
        title: g.title || '',
        color: g.color || DEFAULT_GROUP_COLOR,
        collapsed: Boolean(g.collapsed)
      }));

    const exportedTabs = targetTabs.map((tab) => ({
      title: tab.title || tab.url,
      url: tab.url,
      pinned: Boolean(tab.pinned),
      groupId: (!tab.pinned && tab.groupId && usedGroupIds.has(tab.groupId)) ? tab.groupId : null,
      favIconUrl: tab.favIconUrl || '',
      cookieStoreId: tab.cookieStoreId || null,
      containerName: tab.containerName || null
    }));

    const payload = {
      version: EXPORT_FORMAT_VERSION,
      exportedAt: new Date().toISOString(),
      groups: exportedGroups,
      tabs: exportedTabs
    };

    const result = await downloadExportFile(payload, generateExportFilename(), { saveAs: true });
    if (result?.canceled) return;
    if (result?.ok) {
      this.toast.show(t('exportSuccessMsg', {
        tabs: exportedTabs.length,
        groups: exportedGroups.length
      }));
    } else {
      this.toast.show(t('exportFailedMsg'));
    }
  }

  _attachTabDragEvents(el, tab) {
    el.draggable = true;

    el.addEventListener('dragstart', (e) => {
      this.draggedTabUid = tab._uid;
      el.classList.add('is-dragging');
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', tab._uid);
      }
    });

    el.addEventListener('dragend', () => {
      this.draggedTabUid = null;
      this._clearAllDragIndicators();
    });

    el.addEventListener('dragover', (e) => {
      if (!this.draggedTabUid || this.draggedTabUid === tab._uid) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';

      const rect = el.getBoundingClientRect();
      const isAfter = this.viewMode === 'grid'
        ? e.clientX > rect.left + rect.width / 2
        : e.clientY > rect.top + rect.height / 2;

      el.classList.toggle('drop-before', !isAfter);
      el.classList.toggle('drop-after', isAfter);
    });

    el.addEventListener('dragleave', () => {
      el.classList.remove('drop-before', 'drop-after');
    });

    el.addEventListener('drop', (e) => {
      if (!this.draggedTabUid || this.draggedTabUid === tab._uid) return;
      e.preventDefault();
      e.stopPropagation();

      const position = el.classList.contains('drop-after') ? 'after' : 'before';
      const draggedUid = this.draggedTabUid;
      this.draggedTabUid = null;
      this._clearAllDragIndicators();
      this._moveTabRelativeTo(draggedUid, tab._uid, position);
    });
  }

  _attachSectionDropEvents(el, sectionKey) {
    el.addEventListener('dragover', (e) => {
      if (!this.draggedTabUid) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
      el.classList.add('is-drag-target');
    });

    el.addEventListener('dragleave', (e) => {
      if (!el.contains(e.relatedTarget)) {
        el.classList.remove('is-drag-target');
      }
    });

    el.addEventListener('drop', (e) => {
      if (!this.draggedTabUid) return;
      e.preventDefault();
      e.stopPropagation();
      const draggedUid = this.draggedTabUid;
      this.draggedTabUid = null;
      this._clearAllDragIndicators();
      this._moveTabToSection(draggedUid, sectionKey);
    });
  }

  /* ==================== 篩選與畫面繪製 ==================== */

  _syncCategoryPills() {
    if (!this.categoryPillsEl) return;
    this.categoryPillsEl.querySelectorAll('.filter-pill').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.category === this.categoryFilter);
    });
  }

  _getFilteredTabs() {
    const groupTitleById = new Map(
      this.groups.map((g) => [g.id, (g.title || t('defaultGroupTitle')).toLowerCase()])
    );

    return this.tabs.filter((tab) => {
      if (this.categoryFilter === 'pinned' && !tab.pinned) return false;
      if (this.categoryFilter === 'grouped' && (tab.pinned || !tab.groupId)) return false;
      if (this.categoryFilter === 'ungrouped' && (tab.pinned || tab.groupId)) return false;

      if (!this.searchQuery) return true;
      const q = this.searchQuery;
      const titleMatch = (tab.title || '').toLowerCase().includes(q);
      const urlMatch = (tab.url || '').toLowerCase().includes(q);
      const groupMatch = tab.groupId && (groupTitleById.get(tab.groupId) || '').includes(q);
      const fileMatch = (tab.fileName || '').toLowerCase().includes(q);
      return titleMatch || urlMatch || groupMatch || fileMatch;
    });
  }

  _renderAll() {
    const hasFiles = this.loadedFiles.length > 0 && this.tabs.length > 0;
    if (this.dropStage) this.dropStage.hidden = hasFiles;
    if (this.workbench) this.workbench.hidden = !hasFiles;
    if (this.clearFilesBtn) this.clearFilesBtn.hidden = !hasFiles;
    if (this.viewModeSwitch) this.viewModeSwitch.hidden = !hasFiles;
    if (this.newGroupBtn) this.newGroupBtn.hidden = !hasFiles;
    if (this.exportOrganizedBtn) this.exportOrganizedBtn.hidden = !hasFiles;

    if (!hasFiles) return;

    this._renderLoadedFilesBar();
    this._renderWorkbenchData();
  }

  _renderWorkbenchData() {
    this._renderStats();
    this._renderMoveTargetOptions();
    this._renderGroupNav();
    this._renderList();
    this._renderFooter();
  }

  _renderLoadedFilesBar() {
    if (!this.loadedFilesBar) return;
    this.loadedFilesBar.replaceChildren();

    for (const f of this.loadedFiles) {
      const chip = document.createElement('div');
      chip.className = 'file-chip';

      const nameSpan = document.createElement('span');
      nameSpan.className = 'file-chip-name';
      nameSpan.textContent = `📄 ${f.name}`;
      nameSpan.title = f.name;
      chip.appendChild(nameSpan);

      const metaSpan = document.createElement('span');
      metaSpan.className = 'file-chip-meta';
      metaSpan.textContent = `(${f.tabCount})`;
      chip.appendChild(metaSpan);

      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'file-chip-remove';
      removeBtn.textContent = '×';
      removeBtn.title = t('importRemoveFileTooltip');
      removeBtn.addEventListener('click', () => this._removeFile(f.id));
      chip.appendChild(removeBtn);

      this.loadedFilesBar.appendChild(chip);
    }
  }

  _renderStats() {
    const total = this.tabs.length;
    const selected = this.selectedUids.size;
    const groupsCount = this.groups.length;
    const openDupes = this.tabs.filter((tab) => this.openUrls.has(tab.url)).length;

    if (this.statTotalEl) this.statTotalEl.textContent = String(total);
    if (this.statSelectedEl) this.statSelectedEl.textContent = String(selected);
    if (this.statGroupsEl) this.statGroupsEl.textContent = String(groupsCount);
    if (this.statOpenDupesEl) this.statOpenDupesEl.textContent = String(openDupes);
  }

  _populateDestinationSelect(selectEl, currentValue = null) {
    if (!selectEl) return;
    const prevValue = currentValue !== null ? currentValue : selectEl.value;
    selectEl.replaceChildren();

    const pinnedOpt = document.createElement('option');
    pinnedOpt.value = 'pinned';
    pinnedOpt.textContent = `📌 ${t('importPinnedSection')}`;
    selectEl.appendChild(pinnedOpt);

    for (const g of this.groups) {
      const opt = document.createElement('option');
      opt.value = `group:${g.id}`;
      opt.textContent = `📁 ${g.title || t('defaultGroupTitle')}`;
      selectEl.appendChild(opt);
    }

    const ungroupedOpt = document.createElement('option');
    ungroupedOpt.value = 'ungrouped';
    ungroupedOpt.textContent = `📄 ${t('importUngroupedSection')}`;
    selectEl.appendChild(ungroupedOpt);

    if (prevValue && Array.from(selectEl.options).some((o) => o.value === prevValue)) {
      selectEl.value = prevValue;
    } else if (this.groups.length > 0) {
      selectEl.value = `group:${this.groups[0].id}`;
    } else {
      selectEl.value = 'ungrouped';
    }
  }

  _renderMoveTargetOptions() {
    this._populateDestinationSelect(this.moveSelectedTargetSelect);
  }

  _renderGroupNav() {
    if (!this.groupNavList) return;
    this.groupNavList.replaceChildren();

    const pinnedTabs = this.tabs.filter((tab) => tab.pinned);
    const pinnedSel = pinnedTabs.filter((tab) => this.selectedUids.has(tab._uid)).length;
    this.groupNavList.appendChild(this._createNavItem({
      sectionKey: 'pinned',
      color: '#64748b',
      title: `📌 ${t('importPinnedSection')}`,
      countText: `${pinnedSel}/${pinnedTabs.length}`
    }));

    for (const g of this.groups) {
      const gTabs = this.tabs.filter((tab) => !tab.pinned && tab.groupId === g.id);
      const selCount = gTabs.filter((tab) => this.selectedUids.has(tab._uid)).length;
      const colorHex = GROUP_COLORS[g.color] || GROUP_COLORS[DEFAULT_GROUP_COLOR];
      this.groupNavList.appendChild(this._createNavItem({
        sectionKey: `group:${g.id}`,
        color: colorHex,
        title: g.title || t('defaultGroupTitle'),
        countText: `${selCount}/${gTabs.length}`
      }));
    }

    const ungroupedTabs = this.tabs.filter((tab) => !tab.pinned && !tab.groupId);
    const ungroupedSel = ungroupedTabs.filter((tab) => this.selectedUids.has(tab._uid)).length;
    this.groupNavList.appendChild(this._createNavItem({
      sectionKey: 'ungrouped',
      color: '#9aa0a6',
      title: t('importUngroupedSection'),
      countText: `${ungroupedSel}/${ungroupedTabs.length}`
    }));
  }

  _createNavItem({ sectionKey, color, title, countText }) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'group-nav-item';

    const dot = document.createElement('span');
    dot.className = 'group-nav-dot';
    dot.style.backgroundColor = color;
    btn.appendChild(dot);

    const titleEl = document.createElement('span');
    titleEl.className = 'group-nav-title';
    titleEl.textContent = title;
    titleEl.title = title;
    btn.appendChild(titleEl);

    const countEl = document.createElement('span');
    countEl.className = 'group-nav-count';
    countEl.textContent = countText;
    btn.appendChild(countEl);

    btn.addEventListener('click', () => this._scrollToSection(sectionKey));
    this._attachSectionDropEvents(btn, sectionKey);
    return btn;
  }

  _scrollToSection(sectionKey) {
    if (this.collapsedSections.has(sectionKey)) {
      this.collapsedSections.delete(sectionKey);
      this._renderList();
    }

    requestAnimationFrame(() => {
      const el = this.itemsList?.querySelector(`.section-card[data-section-key="${CSS.escape(sectionKey)}"]`);
      if (!el) return;
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      el.classList.remove('is-highlighted');
      void el.offsetWidth;
      el.classList.add('is-highlighted');
      setTimeout(() => el.classList.remove('is-highlighted'), 1200);
    });
  }

  _renderList() {
    if (!this.itemsList) return;
    this.itemsList.replaceChildren();

    const visibleTabs = this._getFilteredTabs();
    const showEmptyGroups = !this.searchQuery && (this.categoryFilter === 'all' || this.categoryFilter === 'grouped');

    if (visibleTabs.length === 0 && !(showEmptyGroups && this.groups.length > 0)) {
      if (this.emptyFilterEl) this.emptyFilterEl.hidden = false;
      return;
    }
    if (this.emptyFilterEl) this.emptyFilterEl.hidden = true;

    const pinnedTabs = visibleTabs.filter((tab) => tab.pinned);
    const ungroupedTabs = visibleTabs.filter((tab) => !tab.pinned && !tab.groupId);
    const tabsByGroup = new Map();
    for (const tab of visibleTabs) {
      if (!tab.pinned && tab.groupId) {
        if (!tabsByGroup.has(tab.groupId)) tabsByGroup.set(tab.groupId, []);
        tabsByGroup.get(tab.groupId).push(tab);
      }
    }

    if (pinnedTabs.length > 0) {
      this.itemsList.appendChild(this._buildSectionCard({
        sectionKey: 'pinned',
        title: `📌 ${t('importPinnedSection')}`,
        colorHex: '#64748b',
        tabs: pinnedTabs,
        groupObj: null
      }));
    }

    for (const g of this.groups) {
      const gTabs = tabsByGroup.get(g.id) || [];
      if (gTabs.length === 0 && !showEmptyGroups) continue;
      this.itemsList.appendChild(this._buildSectionCard({
        sectionKey: `group:${g.id}`,
        title: g.title || t('defaultGroupTitle'),
        colorHex: GROUP_COLORS[g.color] || GROUP_COLORS[DEFAULT_GROUP_COLOR],
        tabs: gTabs,
        groupObj: g
      }));
    }

    if (ungroupedTabs.length > 0 || (!this.searchQuery && this.categoryFilter === 'all')) {
      this.itemsList.appendChild(this._buildSectionCard({
        sectionKey: 'ungrouped',
        title: t('importUngroupedSection'),
        colorHex: '#9aa0a6',
        tabs: ungroupedTabs,
        groupObj: null
      }));
    }
  }

  _buildSectionCard({ sectionKey, title, colorHex, tabs, groupObj }) {
    const card = document.createElement('section');
    card.className = 'section-card';
    card.dataset.sectionKey = sectionKey;

    const isCollapsed = !this.searchQuery && this.collapsedSections.has(sectionKey);
    const selectedCount = tabs.filter((tab) => this.selectedUids.has(tab._uid)).length;
    const allSelected = selectedCount === tabs.length && tabs.length > 0;
    const someSelected = selectedCount > 0 && selectedCount < tabs.length;

    const header = document.createElement('div');
    header.className = `section-header${isCollapsed ? ' is-collapsed' : ''}`;

    if (groupObj) {
      const groupHandle = document.createElement('span');
      groupHandle.className = 'group-drag-handle';
      groupHandle.textContent = '⋮⋮';
      groupHandle.title = t('importDragGroupTooltip');
      header.appendChild(groupHandle);

      header.draggable = true;
      header.addEventListener('dragstart', (e) => {
        if (this.editingGroupId === groupObj.id) {
          e.preventDefault();
          return;
        }
        this.draggedGroupId = groupObj.id;
        card.classList.add('is-group-dragging');
        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', `group:${groupObj.id}`);
        }
      });
      header.addEventListener('dragend', () => {
        this.draggedGroupId = null;
        this._clearAllDragIndicators();
      });

      card.addEventListener('dragover', (e) => {
        if (!this.draggedGroupId || this.draggedGroupId === groupObj.id) return;
        e.preventDefault();
        e.stopPropagation();
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
        const rect = card.getBoundingClientRect();
        const isAfter = e.clientY > rect.top + rect.height / 2;
        card.classList.toggle('group-drop-before', !isAfter);
        card.classList.toggle('group-drop-after', isAfter);
      });
      card.addEventListener('dragleave', (e) => {
        if (!card.contains(e.relatedTarget)) {
          card.classList.remove('group-drop-before', 'group-drop-after');
        }
      });
      card.addEventListener('drop', (e) => {
        if (!this.draggedGroupId || this.draggedGroupId === groupObj.id) return;
        e.preventDefault();
        e.stopPropagation();
        const position = card.classList.contains('group-drop-after') ? 'after' : 'before';
        const draggedId = this.draggedGroupId;
        this.draggedGroupId = null;
        this._clearAllDragIndicators();
        this._reorderGroup(draggedId, groupObj.id, position);
      });
    }

    const chevronBtn = document.createElement('button');
    chevronBtn.type = 'button';
    chevronBtn.className = `section-chevron-btn${isCollapsed ? ' is-collapsed' : ''}`;
    chevronBtn.appendChild(createSvgIcon(CHEVRON_PATH, { width: 16, height: 16 }));
    chevronBtn.addEventListener('click', () => {
      if (this.collapsedSections.has(sectionKey)) {
        this.collapsedSections.delete(sectionKey);
      } else {
        this.collapsedSections.add(sectionKey);
      }
      this._renderList();
    });
    header.appendChild(chevronBtn);

    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.className = 'section-checkbox';
    checkbox.checked = allSelected;
    checkbox.indeterminate = someSelected;
    checkbox.disabled = tabs.length === 0;
    checkbox.addEventListener('change', () => {
      if (checkbox.checked) {
        tabs.forEach((tab) => this.selectedUids.add(tab._uid));
      } else {
        tabs.forEach((tab) => this.selectedUids.delete(tab._uid));
      }
      this._renderWorkbenchData();
    });
    header.appendChild(checkbox);

    const dot = document.createElement('span');
    dot.className = `section-color-dot${groupObj ? ' is-clickable' : ''}`;
    dot.style.backgroundColor = colorHex;
    if (groupObj) {
      dot.title = t('importCycleColorTooltip');
      dot.addEventListener('click', () => this._cycleGroupColor(groupObj));
    }
    header.appendChild(dot);

    const titleWrap = document.createElement('div');
    titleWrap.className = 'section-title-wrap';

    if (groupObj && this.editingGroupId === groupObj.id) {
      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'section-title-input';
      input.value = groupObj.title;
      input.placeholder = t('groupNamePlaceholder');
      const commitRename = () => {
        groupObj.title = input.value.trim();
        this.editingGroupId = null;
        this._renderWorkbenchData();
      };
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          commitRename();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          this.editingGroupId = null;
          this._renderList();
        }
      });
      input.addEventListener('blur', commitRename);
      titleWrap.appendChild(input);
      setTimeout(() => {
        input.focus();
        input.select();
      }, 0);
    } else {
      const titleText = document.createElement('span');
      titleText.className = 'section-title-text';
      titleText.textContent = title;
      titleText.title = title;
      if (groupObj) {
        titleText.addEventListener('dblclick', () => {
          this.editingGroupId = groupObj.id;
          this._renderList();
        });
      }
      titleWrap.appendChild(titleText);
    }

    const countBadge = document.createElement('span');
    countBadge.className = 'section-count-badge';
    countBadge.textContent = `${selectedCount} / ${tabs.length}`;
    titleWrap.appendChild(countBadge);
    header.appendChild(titleWrap);

    const actions = document.createElement('div');
    actions.className = 'section-header-actions';

    if (groupObj && this.editingGroupId !== groupObj.id) {
      const renameBtn = document.createElement('button');
      renameBtn.type = 'button';
      renameBtn.className = 'section-action-btn';
      renameBtn.textContent = `✏️ ${t('importRenameGroupBtn')}`;
      renameBtn.addEventListener('click', () => {
        this.editingGroupId = groupObj.id;
        this._renderList();
      });
      actions.appendChild(renameBtn);

      const ungroupBtn = document.createElement('button');
      ungroupBtn.type = 'button';
      ungroupBtn.className = 'section-action-btn';
      ungroupBtn.textContent = t('importUngroupBtn');
      ungroupBtn.addEventListener('click', () => this._ungroupOrDeleteGroup(groupObj));
      actions.appendChild(ungroupBtn);
    }

    if (tabs.length > 0) {
      const onlyBtn = document.createElement('button');
      onlyBtn.type = 'button';
      onlyBtn.className = 'section-action-btn';
      onlyBtn.textContent = t('importOnlyThisGroup');
      onlyBtn.addEventListener('click', () => {
        this.selectedUids.clear();
        tabs.forEach((tab) => this.selectedUids.add(tab._uid));
        this._renderWorkbenchData();
      });
      actions.appendChild(onlyBtn);
    }

    header.appendChild(actions);
    card.appendChild(header);

    // 內容區：支援清單模式或圖示模式
    if (tabs.length === 0) {
      const emptyDrop = document.createElement('div');
      emptyDrop.className = 'section-empty-drop';
      emptyDrop.hidden = isCollapsed;
      emptyDrop.textContent = t('importEmptySectionDropHint');
      card.appendChild(emptyDrop);
    } else {
      const tabsWrap = document.createElement('div');
      tabsWrap.className = this.viewMode === 'grid' ? 'section-tabs is-grid-view' : 'section-tabs';
      tabsWrap.hidden = isCollapsed;

      const showFileBadge = this.loadedFiles.length > 1;
      for (const tab of tabs) {
        tabsWrap.appendChild(
          this.viewMode === 'grid'
            ? this._buildTabTile(tab, showFileBadge)
            : this._buildTabRow(tab, showFileBadge)
        );
      }
      card.appendChild(tabsWrap);
    }

    this._attachSectionDropEvents(card, sectionKey);
    return card;
  }

  _extractDomain(url) {
    try {
      return new URL(url).hostname.replace(/^www\./, '');
    } catch (_) {
      return url;
    }
  }

  /**
   * 清單模式單一分頁列 (支援拖曳排序、拖曳轉移群組與下拉快速轉移)
   */
  _buildTabRow(tab, showFileBadge) {
    const isChecked = this.selectedUids.has(tab._uid);
    const isAlreadyOpen = this.openUrls.has(tab.url);

    const row = document.createElement('div');
    row.className = `tab-row${isChecked ? '' : ' is-unchecked'}`;

    const dragHandle = document.createElement('span');
    dragHandle.className = 'drag-handle';
    dragHandle.textContent = '⋮⋮';
    dragHandle.title = t('importDragHandleTooltip');
    row.appendChild(dragHandle);

    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.className = 'tab-checkbox';
    checkbox.checked = isChecked;
    checkbox.addEventListener('click', (e) => e.stopPropagation());
    checkbox.addEventListener('change', () => {
      if (checkbox.checked) {
        this.selectedUids.add(tab._uid);
      } else {
        this.selectedUids.delete(tab._uid);
      }
      this._renderWorkbenchData();
    });
    row.appendChild(checkbox);

    row.addEventListener('click', () => {
      if (this.selectedUids.has(tab._uid)) {
        this.selectedUids.delete(tab._uid);
      } else {
        this.selectedUids.add(tab._uid);
      }
      this._renderWorkbenchData();
    });

    const favWrap = document.createElement('div');
    favWrap.className = 'tab-favicon-wrap';
    if (tab.favIconUrl) {
      const img = document.createElement('img');
      img.className = 'tab-favicon-img';
      img.src = tab.favIconUrl;
      img.alt = '';
      img.loading = 'lazy';
      img.draggable = false;
      img.addEventListener('error', () => {
        favWrap.replaceChildren(createSvgIcon(GLOBE_PATH, { width: 15, height: 15 }));
      });
      favWrap.appendChild(img);
    } else {
      favWrap.appendChild(createSvgIcon(GLOBE_PATH, { width: 15, height: 15 }));
    }
    row.appendChild(favWrap);

    const info = document.createElement('div');
    info.className = 'tab-info';

    const titleLine = document.createElement('div');
    titleLine.className = 'tab-title-line';
    const titleEl = document.createElement('span');
    titleEl.className = 'tab-title';
    titleEl.textContent = tab.title || tab.url;
    titleEl.title = tab.title || tab.url;
    titleLine.appendChild(titleEl);
    info.appendChild(titleLine);

    const urlEl = document.createElement('div');
    urlEl.className = 'tab-url';
    urlEl.textContent = tab.url;
    urlEl.title = tab.url;
    info.appendChild(urlEl);
    row.appendChild(info);

    const badges = document.createElement('div');
    badges.className = 'tab-badges';

    if (isAlreadyOpen) {
      const openBadge = document.createElement('span');
      openBadge.className = 'tab-badge tab-badge-open';
      openBadge.textContent = t('importAlreadyOpenBadge');
      badges.appendChild(openBadge);
    }

    if (tab.containerName) {
      const containerBadge = document.createElement('span');
      containerBadge.className = 'tab-badge';
      containerBadge.textContent = tab.containerName;
      badges.appendChild(containerBadge);
    }

    if (showFileBadge && tab.fileName) {
      const fileBadge = document.createElement('span');
      fileBadge.className = 'tab-badge';
      fileBadge.textContent = tab.fileName;
      badges.appendChild(fileBadge);
    }

    if (badges.childElementCount > 0) {
      row.appendChild(badges);
    }

    // 快速轉移群組下拉選單
    const moveSelect = document.createElement('select');
    moveSelect.className = 'tab-move-select';
    moveSelect.title = t('importMoveToGroupTooltip');
    this._populateDestinationSelect(moveSelect, this._getTabSectionKey(tab));
    moveSelect.addEventListener('click', (e) => e.stopPropagation());
    moveSelect.addEventListener('change', (e) => {
      e.stopPropagation();
      this._moveTabToSection(tab._uid, moveSelect.value);
    });
    row.appendChild(moveSelect);

    const rowActions = document.createElement('div');
    rowActions.className = 'tab-row-actions';

    const openLinkBtn = document.createElement('button');
    openLinkBtn.type = 'button';
    openLinkBtn.className = 'tab-icon-btn';
    openLinkBtn.textContent = '↗';
    openLinkBtn.title = t('importPreviewOpenTooltip');
    openLinkBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (extApi?.tabs?.create) {
        extApi.tabs.create({ url: tab.url, active: false });
      }
    });
    rowActions.appendChild(openLinkBtn);

    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.className = 'tab-icon-btn';
    removeBtn.textContent = '×';
    removeBtn.title = t('importRemoveTabTooltip');
    removeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this._removeTab(tab._uid);
    });
    rowActions.appendChild(removeBtn);

    row.appendChild(rowActions);
    this._attachTabDragEvents(row, tab);
    return row;
  }

  /**
   * 圖示模式視覺卡片 (支援直接拖曳排序與拖曳轉移至其他群組)
   */
  _buildTabTile(tab, showFileBadge) {
    const isChecked = this.selectedUids.has(tab._uid);
    const isAlreadyOpen = this.openUrls.has(tab.url);

    const tile = document.createElement('div');
    tile.className = `tab-tile${isChecked ? '' : ' is-unchecked'}`;
    tile.title = `${tab.title || tab.url}\n${tab.url}`;

    const topBar = document.createElement('div');
    topBar.className = 'tab-tile-top';

    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.className = 'tab-checkbox';
    checkbox.checked = isChecked;
    checkbox.addEventListener('click', (e) => e.stopPropagation());
    checkbox.addEventListener('change', () => {
      if (checkbox.checked) {
        this.selectedUids.add(tab._uid);
      } else {
        this.selectedUids.delete(tab._uid);
      }
      this._renderWorkbenchData();
    });
    topBar.appendChild(checkbox);

    const tileActions = document.createElement('div');
    tileActions.className = 'tab-tile-actions';

    const openLinkBtn = document.createElement('button');
    openLinkBtn.type = 'button';
    openLinkBtn.className = 'tab-icon-btn';
    openLinkBtn.textContent = '↗';
    openLinkBtn.title = t('importPreviewOpenTooltip');
    openLinkBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (extApi?.tabs?.create) {
        extApi.tabs.create({ url: tab.url, active: false });
      }
    });
    tileActions.appendChild(openLinkBtn);

    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.className = 'tab-icon-btn';
    removeBtn.textContent = '×';
    removeBtn.title = t('importRemoveTabTooltip');
    removeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this._removeTab(tab._uid);
    });
    tileActions.appendChild(removeBtn);

    topBar.appendChild(tileActions);
    tile.appendChild(topBar);

    const iconBox = document.createElement('div');
    iconBox.className = 'tab-tile-icon-box';
    if (tab.favIconUrl) {
      const img = document.createElement('img');
      img.className = 'tab-tile-icon-img';
      img.src = tab.favIconUrl;
      img.alt = '';
      img.loading = 'lazy';
      img.draggable = false;
      img.addEventListener('error', () => {
        iconBox.replaceChildren(createSvgIcon(GLOBE_PATH, { width: 22, height: 22 }));
      });
      iconBox.appendChild(img);
    } else {
      iconBox.appendChild(createSvgIcon(GLOBE_PATH, { width: 22, height: 22 }));
    }
    tile.appendChild(iconBox);

    const titleEl = document.createElement('div');
    titleEl.className = 'tab-tile-title';
    titleEl.textContent = tab.title || tab.url;
    tile.appendChild(titleEl);

    const domainEl = document.createElement('div');
    domainEl.className = 'tab-tile-domain';
    domainEl.textContent = this._extractDomain(tab.url);
    tile.appendChild(domainEl);

    const badges = document.createElement('div');
    badges.className = 'tab-tile-badges';
    if (isAlreadyOpen) {
      const openBadge = document.createElement('span');
      openBadge.className = 'tab-badge tab-badge-open';
      openBadge.textContent = t('importAlreadyOpenBadge');
      badges.appendChild(openBadge);
    }
    if (tab.containerName) {
      const containerBadge = document.createElement('span');
      containerBadge.className = 'tab-badge';
      containerBadge.textContent = tab.containerName;
      badges.appendChild(containerBadge);
    }
    if (showFileBadge && tab.fileName) {
      const fileBadge = document.createElement('span');
      fileBadge.className = 'tab-badge';
      fileBadge.textContent = tab.fileName;
      badges.appendChild(fileBadge);
    }
    if (badges.childElementCount > 0) {
      tile.appendChild(badges);
    }

    tile.addEventListener('click', () => {
      if (this.selectedUids.has(tab._uid)) {
        this.selectedUids.delete(tab._uid);
      } else {
        this.selectedUids.add(tab._uid);
      }
      this._renderWorkbenchData();
    });

    this._attachTabDragEvents(tile, tab);
    return tile;
  }

  _renderFooter() {
    const selectedCount = this.selectedUids.size;
    const selectedGroupIds = new Set();
    for (const tab of this.tabs) {
      if (this.selectedUids.has(tab._uid) && !tab.pinned && tab.groupId) {
        selectedGroupIds.add(tab.groupId);
      }
    }

    if (this.selectedSummaryEl) {
      this.selectedSummaryEl.textContent = selectedGroupIds.size > 0
        ? t('importSelectedSummaryWithGroups', { count: selectedCount, groups: selectedGroupIds.size })
        : t('importSelectedSummary', { count: selectedCount });
    }

    if (this.confirmImportBtn) {
      this.confirmImportBtn.disabled = this.isImporting || selectedCount === 0;
      this.confirmImportBtn.textContent = this.isImporting
        ? t('importingBtn')
        : t('importConfirmBtn', { count: selectedCount });
    }
  }

  /**
   * 依畫面排列順序整理待匯入分頁 (固定 → 各群組依序 → 未分組)
   */
  _buildOrderedTabsForImport() {
    const ordered = [];
    for (const tab of this.tabs) {
      if (tab.pinned) ordered.push(tab);
    }
    for (const g of this.groups) {
      for (const tab of this.tabs) {
        if (!tab.pinned && tab.groupId === g.id) ordered.push(tab);
      }
    }
    for (const tab of this.tabs) {
      if (!tab.pinned && !tab.groupId) ordered.push(tab);
    }
    return ordered;
  }

  async _executeImport() {
    if (this.isImporting || this.selectedUids.size === 0) return;

    this.isImporting = true;
    this._renderFooter();

    try {
      const targetMode = this.targetWindowSelect?.value || 'current';
      let destWindowId = this.targetWindowId;
      let blankTabToCloseId = null;

      if (targetMode === 'new' && extApi?.windows?.create) {
        const newWin = await extApi.windows.create({ focused: true });
        if (newWin?.id !== undefined) {
          destWindowId = newWin.id;
          if (newWin.tabs && newWin.tabs.length === 1) {
            blankTabToCloseId = newWin.tabs[0].id;
          }
        }
      }

      const result = await importSelectedTabs({
        parsedData: {
          groups: this.groups,
          tabs: this._buildOrderedTabsForImport()
        },
        selectedUids: this.selectedUids,
        windowId: destWindowId,
        containerMap: this.containerMap
      });

      if (blankTabToCloseId !== null && result.importedTabsCount > 0 && extApi?.tabs?.remove) {
        try {
          await extApi.tabs.remove(blankTabToCloseId);
        } catch (_) {
          // ignore
        }
      }

      const msg = result.importedGroupsCount > 0
        ? t('importSuccessWithGroupsMsg', {
            tabs: result.importedTabsCount,
            groups: result.importedGroupsCount
          })
        : t('importSuccessMsg', { tabs: result.importedTabsCount });

      this.toast.show(msg);

      const shouldClose = Boolean(this.closeAfterImportCheckbox?.checked);
      if (shouldClose && this.currentTabId !== null && extApi?.tabs?.remove) {
        setTimeout(() => {
          extApi.tabs.remove(this.currentTabId);
        }, 450);
      } else {
        await this._refreshOpenUrls();
        this.isImporting = false;
        this._renderWorkbenchData();
      }
    } catch (err) {
      console.error('importPage: 匯入分頁失敗', err);
      this.isImporting = false;
      this._renderFooter();
      this.toast.show(t('importFailedMsg'));
    }
  }
}

document.addEventListener('DOMContentLoaded', () => {
  new ImportPageApp();
});
