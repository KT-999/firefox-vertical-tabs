/**
 * 分頁匯入選擇彈窗元件 (ImportModal)
 * 使用原生 <dialog> (showModal) 支援選擇單一/多個分頁或特定分頁群組，並以休眠狀態匯入。
 * 遵循 Mozilla AMO 安全規範，全程不使用 innerHTML。
 */
import { GROUP_COLORS, DEFAULT_GROUP_COLOR } from '../config/constants.js';
import { importSelectedTabs } from '../services/sessionService.js';
import { createSvgIcon } from '../utils/dom.js';
import { t } from '../i18n/index.js';

const CHEVRON_PATH = 'M7.41 8.59L12 13.17l4.59-4.58L18 10l-6 6-6-6z';

export class ImportModalComponent {
  constructor({ dialogId = 'importModal', onImported, onRequestChooseFile, onToast }) {
    this.dialogEl = document.getElementById(dialogId);
    this.titleEl = document.getElementById('importModalTitle');
    this.closeBtn = document.getElementById('closeImportModalBtn');
    this.fileNameEl = document.getElementById('importFileName');
    this.changeFileBtn = document.getElementById('importChangeFileBtn');
    this.filterInput = document.getElementById('importFilterInput');
    this.selectAllBtn = document.getElementById('importSelectAllBtn');
    this.deselectAllBtn = document.getElementById('importDeselectAllBtn');
    this.listContainer = document.getElementById('importItemsList');
    this.emptyFilterEl = document.getElementById('importEmptyFilter');
    this.selectedSummaryEl = document.getElementById('importSelectedSummary');
    this.cancelBtn = document.getElementById('cancelImportModalBtn');
    this.confirmBtn = document.getElementById('confirmImportModalBtn');

    this.onImported = onImported;
    this.onRequestChooseFile = onRequestChooseFile;
    this.onToast = onToast;

    this.parsedData = null;
    this.fileName = '';
    this.storeRef = null;
    this.selectedUids = new Set();
    this.collapsedSections = new Set();
    this.filterQuery = '';
    this.isImporting = false;

    this.initEvents();
  }

  initEvents() {
    if (!this.dialogEl) return;

    // 漸進增強：若瀏覽器不支援 closedby="any" (Firefox < 141)，補上點擊背景關閉機制
    if (!('closedBy' in HTMLDialogElement.prototype)) {
      const isOutside = (e) => {
        const r = this.dialogEl.getBoundingClientRect();
        return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
      };
      let pressedOutside = false;
      this.dialogEl.addEventListener('pointerdown', (e) => {
        pressedOutside = isOutside(e);
      });
      this.dialogEl.addEventListener('pointerup', (e) => {
        if (!this.isImporting && pressedOutside && isOutside(e)) {
          this.close();
        }
      });
    }

    this.dialogEl.addEventListener('cancel', (e) => {
      if (this.isImporting) {
        e.preventDefault();
      }
    });

    this.dialogEl.addEventListener('close', () => {
      this.dialogEl.returnValue = '';
    });

    this.closeBtn?.addEventListener('click', () => {
      if (!this.isImporting) this.close();
    });

    this.cancelBtn?.addEventListener('click', () => {
      if (!this.isImporting) this.close();
    });

    this.changeFileBtn?.addEventListener('click', () => {
      if (!this.isImporting && this.onRequestChooseFile) {
        this.onRequestChooseFile();
      }
    });

    this.filterInput?.addEventListener('input', (e) => {
      this.filterQuery = (e.target.value || '').trim().toLowerCase();
      this.renderList();
    });

    this.selectAllBtn?.addEventListener('click', () => {
      if (!this.parsedData) return;
      const visibleTabs = this.getFilteredTabs();
      for (const tab of visibleTabs) {
        this.selectedUids.add(tab._uid);
      }
      this.renderList();
      this.updateFooter();
    });

    this.deselectAllBtn?.addEventListener('click', () => {
      if (!this.parsedData) return;
      const visibleTabs = this.getFilteredTabs();
      for (const tab of visibleTabs) {
        this.selectedUids.delete(tab._uid);
      }
      this.renderList();
      this.updateFooter();
    });

    this.confirmBtn?.addEventListener('click', () => {
      this.executeImport();
    });
  }

  /**
   * 開啟匯入選擇彈窗
   */
  open(parsedData, fileName, store) {
    if (!this.dialogEl || !parsedData) return;

    this.parsedData = parsedData;
    this.fileName = fileName || '';
    this.storeRef = store;
    this.selectedUids = new Set(parsedData.tabs.map((tab) => tab._uid));
    this.collapsedSections = new Set();
    this.filterQuery = '';
    this.isImporting = false;

    if (this.filterInput) {
      this.filterInput.value = '';
    }
    if (this.fileNameEl) {
      this.fileNameEl.textContent = this.fileName;
      this.fileNameEl.title = this.fileName;
    }

    this.renderList();
    this.updateFooter();

    if (!this.dialogEl.open) {
      this.dialogEl.showModal();
    }
  }

  close() {
    if (this.dialogEl && this.dialogEl.open) {
      this.dialogEl.close();
    }
  }

  getFilteredTabs() {
    if (!this.parsedData) return [];
    if (!this.filterQuery) return this.parsedData.tabs;

    const groupTitleById = new Map(
      this.parsedData.groups.map((g) => [g.id, (g.title || t('defaultGroupTitle')).toLowerCase()])
    );

    return this.parsedData.tabs.filter((tab) => {
      const titleMatch = (tab.title || '').toLowerCase().includes(this.filterQuery);
      const urlMatch = (tab.url || '').toLowerCase().includes(this.filterQuery);
      const groupTitle = tab.groupId ? (groupTitleById.get(tab.groupId) || '') : '';
      const groupMatch = groupTitle.includes(this.filterQuery);
      return titleMatch || urlMatch || groupMatch;
    });
  }

  buildSections() {
    const filteredTabs = this.getFilteredTabs();
    const sections = [];

    // 1. 固定分頁區塊
    const pinnedTabs = filteredTabs.filter((tab) => tab.pinned);
    if (pinnedTabs.length > 0) {
      sections.push({
        key: '__pinned__',
        type: 'pinned',
        title: t('importPinnedSection'),
        color: null,
        tabs: pinnedTabs
      });
    }

    // 2. 分頁群組區塊 (維持匯出檔原始順序)
    for (const group of this.parsedData.groups) {
      const groupTabs = filteredTabs.filter((tab) => !tab.pinned && tab.groupId === group.id);
      if (groupTabs.length > 0) {
        sections.push({
          key: `group:${group.id}`,
          type: 'group',
          groupId: group.id,
          title: group.title || t('defaultGroupTitle'),
          color: group.color || DEFAULT_GROUP_COLOR,
          tabs: groupTabs
        });
      }
    }

    // 3. 未分組分頁區塊
    const ungroupedTabs = filteredTabs.filter((tab) => !tab.pinned && !tab.groupId);
    if (ungroupedTabs.length > 0) {
      sections.push({
        key: '__ungrouped__',
        type: 'ungrouped',
        title: t('importUngroupedSection'),
        color: null,
        tabs: ungroupedTabs
      });
    }

    return sections;
  }

  renderList() {
    if (!this.listContainer || !this.parsedData) return;
    this.listContainer.replaceChildren();

    const sections = this.buildSections();

    if (sections.length === 0) {
      if (this.emptyFilterEl) this.emptyFilterEl.style.display = 'flex';
      return;
    }
    if (this.emptyFilterEl) this.emptyFilterEl.style.display = 'none';

    for (const section of sections) {
      const sectionEl = this.createSectionElement(section);
      this.listContainer.appendChild(sectionEl);
    }
  }

  createSectionElement(section) {
    const wrapper = document.createElement('div');
    wrapper.className = 'import-section';

    const isCollapsed = !this.filterQuery && this.collapsedSections.has(section.key);
    const selectedInSection = section.tabs.filter((tab) => this.selectedUids.has(tab._uid)).length;
    const allSelected = selectedInSection === section.tabs.length;
    const someSelected = selectedInSection > 0 && !allSelected;

    // 區塊標頭
    const header = document.createElement('div');
    header.className = 'import-section-header';

    // 收合展開箭頭
    const toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = `import-chevron-btn ${isCollapsed ? 'collapsed' : ''}`;
    toggleBtn.setAttribute('aria-expanded', String(!isCollapsed));
    toggleBtn.appendChild(createSvgIcon(CHEVRON_PATH, 14, 14));
    toggleBtn.addEventListener('click', () => {
      if (this.collapsedSections.has(section.key)) {
        this.collapsedSections.delete(section.key);
      } else {
        this.collapsedSections.add(section.key);
      }
      this.renderList();
    });
    header.appendChild(toggleBtn);

    // 區塊全選 Checkbox (支援 indeterminate 狀態)
    const sectionCheckbox = document.createElement('input');
    sectionCheckbox.type = 'checkbox';
    sectionCheckbox.className = 'import-checkbox';
    sectionCheckbox.checked = allSelected;
    sectionCheckbox.indeterminate = someSelected;
    sectionCheckbox.addEventListener('change', () => {
      const shouldSelect = sectionCheckbox.checked;
      for (const tab of section.tabs) {
        if (shouldSelect) {
          this.selectedUids.add(tab._uid);
        } else {
          this.selectedUids.delete(tab._uid);
        }
      }
      this.renderList();
      this.updateFooter();
    });
    header.appendChild(sectionCheckbox);

    // 標題與色彩標記
    const titleBox = document.createElement('div');
    titleBox.className = 'import-section-title-box';

    if (section.type === 'group') {
      const colorConf = GROUP_COLORS[section.color] || GROUP_COLORS[DEFAULT_GROUP_COLOR];
      const dot = document.createElement('span');
      dot.className = 'import-group-dot';
      dot.style.backgroundColor = colorConf.main;
      titleBox.appendChild(dot);
    } else if (section.type === 'pinned') {
      const pinIcon = document.createElement('span');
      pinIcon.className = 'import-section-icon';
      pinIcon.textContent = '📌';
      titleBox.appendChild(pinIcon);
    }

    const titleSpan = document.createElement('span');
    titleSpan.className = 'import-section-title';
    titleSpan.textContent = section.title;
    titleSpan.title = section.title;
    titleBox.appendChild(titleSpan);

    const countBadge = document.createElement('span');
    countBadge.className = 'import-section-count';
    countBadge.textContent = `${selectedInSection}/${section.tabs.length}`;
    titleBox.appendChild(countBadge);

    // 點擊標題區也可切換收合
    titleBox.addEventListener('click', () => {
      if (this.collapsedSections.has(section.key)) {
        this.collapsedSections.delete(section.key);
      } else {
        this.collapsedSections.add(section.key);
      }
      this.renderList();
    });
    header.appendChild(titleBox);

    // 群組專屬：一鍵「僅選此群組」按鈕
    if (section.type === 'group') {
      const onlyBtn = document.createElement('button');
      onlyBtn.type = 'button';
      onlyBtn.className = 'import-only-group-btn';
      onlyBtn.textContent = t('importOnlyThisGroup');
      onlyBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.selectedUids.clear();
        for (const tab of section.tabs) {
          this.selectedUids.add(tab._uid);
        }
        this.collapsedSections.delete(section.key);
        this.renderList();
        this.updateFooter();
      });
      header.appendChild(onlyBtn);
    }

    wrapper.appendChild(header);

    // 區塊內分頁清單
    if (!isCollapsed) {
      const itemsBox = document.createElement('div');
      itemsBox.className = 'import-section-items';

      for (const tab of section.tabs) {
        itemsBox.appendChild(this.createTabRowElement(tab));
      }

      wrapper.appendChild(itemsBox);
    }

    return wrapper;
  }

  createTabRowElement(tab) {
    const row = document.createElement('label');
    row.className = 'import-tab-row';
    row.title = `${tab.title}\n${tab.url}`;

    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.className = 'import-checkbox';
    checkbox.checked = this.selectedUids.has(tab._uid);
    checkbox.addEventListener('change', () => {
      if (checkbox.checked) {
        this.selectedUids.add(tab._uid);
      } else {
        this.selectedUids.delete(tab._uid);
      }
      this.renderList();
      this.updateFooter();
    });
    row.appendChild(checkbox);

    // Favicon 或首字圖示
    const iconBox = document.createElement('span');
    iconBox.className = 'import-tab-favicon';
    if (tab.favIconUrl && !tab.favIconUrl.startsWith('chrome://') && !tab.favIconUrl.startsWith('moz-icon://')) {
      const img = document.createElement('img');
      img.src = tab.favIconUrl;
      img.alt = '';
      img.onerror = () => {
        img.replaceWith(this.createFallbackFavicon(tab.title));
      };
      iconBox.appendChild(img);
    } else {
      iconBox.appendChild(this.createFallbackFavicon(tab.title));
    }
    row.appendChild(iconBox);

    // 標題與網域
    const textBox = document.createElement('div');
    textBox.className = 'import-tab-text';

    const titleEl = document.createElement('div');
    titleEl.className = 'import-tab-title';
    titleEl.textContent = tab.title || tab.url;
    textBox.appendChild(titleEl);

    const urlEl = document.createElement('div');
    urlEl.className = 'import-tab-url';
    urlEl.textContent = this.formatShortUrl(tab.url);
    textBox.appendChild(urlEl);

    row.appendChild(textBox);
    return row;
  }

  createFallbackFavicon(title) {
    const span = document.createElement('span');
    span.className = 'fallback-favicon';
    span.textContent = title ? title.trim().charAt(0).toUpperCase() : '?';
    return span;
  }

  formatShortUrl(url) {
    try {
      const u = new URL(url);
      const path = u.pathname === '/' ? '' : u.pathname;
      return `${u.hostname}${path}`;
    } catch (e) {
      return url;
    }
  }

  updateFooter() {
    const count = this.selectedUids.size;
    if (this.selectedSummaryEl) {
      this.selectedSummaryEl.textContent = t('importSelectedSummary', { count });
    }
    if (this.confirmBtn) {
      this.confirmBtn.disabled = this.isImporting || count === 0;
      this.confirmBtn.textContent = this.isImporting
        ? t('importingBtn')
        : t('importConfirmBtn', { count });
    }
    if (this.cancelBtn) {
      this.cancelBtn.disabled = this.isImporting;
    }
    if (this.changeFileBtn) {
      this.changeFileBtn.disabled = this.isImporting;
    }
  }

  async executeImport() {
    if (this.isImporting || !this.parsedData || this.selectedUids.size === 0) return;

    this.isImporting = true;
    this.updateFooter();

    try {
      const result = await importSelectedTabs({
        parsedData: this.parsedData,
        selectedUids: this.selectedUids,
        windowId: this.storeRef?.currentWindowId ?? null,
        containerMap: this.storeRef?.containerMap ?? null
      });

      this.isImporting = false;
      this.close();

      if (this.onImported) {
        await this.onImported(result);
      }

      if (this.onToast) {
        if (result.importedTabsCount === 0) {
          this.onToast(t('importFailedMsg'));
        } else if (result.importedGroupsCount > 0) {
          this.onToast(t('importSuccessWithGroupsMsg', {
            tabs: result.importedTabsCount,
            groups: result.importedGroupsCount
          }));
        } else {
          this.onToast(t('importSuccessMsg', { tabs: result.importedTabsCount }));
        }
      }
    } catch (err) {
      console.error('ImportModal executeImport error:', err);
      this.isImporting = false;
      this.updateFooter();
      if (this.onToast) {
        this.onToast(t('importFailedMsg'));
      }
    }
  }
}
