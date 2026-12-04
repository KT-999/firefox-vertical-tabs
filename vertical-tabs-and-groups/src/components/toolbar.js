/**
 * 頂部工具列與搜尋列元件
 */
import { TabService } from '../services/tabService.js';
import {
  t,
  LOCALE_OPTIONS,
  getLocalePreference,
  setLocalePreference
} from '../i18n/index.js';

/**
 * 找出開啟分頁中的重複項目 (保留固定分頁或當前分頁)
 */
export function findDuplicateTabs(tabs) {
  const seenUrls = new Map();
  const duplicates = [];

  for (const tab of tabs) {
    if (!tab.url) continue;

    const rawUrl = tab.url.trim().toLowerCase();
    // 略過純空白新分頁與內部頁面，避免誤關
    if (
      rawUrl === 'about:blank' ||
      rawUrl === 'about:newtab' ||
      rawUrl === 'about:home' ||
      rawUrl.startsWith('chrome://newtab')
    ) {
      continue;
    }

    let normUrl = tab.url;
    try {
      const u = new URL(tab.url);
      normUrl = `${u.origin}${u.pathname}${u.search}`;
      if (normUrl.endsWith('/') && normUrl.length > 1) {
        normUrl = normUrl.slice(0, -1);
      }
    } catch (e) {
      normUrl = tab.url;
    }

    if (seenUrls.has(normUrl)) {
      const prevTab = seenUrls.get(normUrl);
      if (tab.active && !prevTab.active && !prevTab.pinned) {
        duplicates.push(prevTab.id);
        seenUrls.set(normUrl, tab);
      } else if (!tab.pinned) {
        duplicates.push(tab.id);
      } else if (!prevTab.pinned) {
        duplicates.push(prevTab.id);
        seenUrls.set(normUrl, tab);
      }
    } else {
      seenUrls.set(normUrl, tab);
    }
  }

  return duplicates;
}

export class ToolbarComponent {
  constructor({ store, onSearchChange, onToast, onExportTabs, onImportTabs, onBackupAllWindows, onOpenBackupSettings, onOpenOrganizer }) {
    this.store = store;
    this.onSearchChange = onSearchChange;
    this.onToast = onToast;
    this.onExportTabs = onExportTabs;
    this.onImportTabs = onImportTabs;
    this.onBackupAllWindows = onBackupAllWindows;
    this.onOpenBackupSettings = onOpenBackupSettings;
    this.onOpenOrganizer = onOpenOrganizer;

    this.totalTabCountEl = document.getElementById('totalTabCount');
    this.searchToggleBtn = document.getElementById('searchToggleBtn');
    this.toggleAllGroupsBtn = document.getElementById('toggleAllGroupsBtn');
    this.closeDuplicatesBtn = document.getElementById('closeDuplicatesBtn');
    this.undoCloseBtn = document.getElementById('undoCloseBtn');
    this.organizeTabsBtn = document.getElementById('organizeTabsBtn');
    this.toolsBtn = document.getElementById('toolsBtn');
    this.toolsMenu = document.getElementById('toolsMenu');
    this.newTabTopBtn = document.getElementById('newTabTopBtn');
    this.newTabBottomBtn = document.getElementById('newTabBottomBtn');
    this.searchBarContainer = document.getElementById('searchBarContainer');
    this.searchInput = document.getElementById('searchInput');
    this.clearSearchBtn = document.getElementById('clearSearchBtn');
    this.statusFilterBar = document.getElementById('statusFilterBar');

    this.initEvents();
  }

  initEvents() {
    // 搜尋欄顯示/隱藏切換
    this.searchToggleBtn.addEventListener('click', () => {
      this.toggleSearchBar();
    });

    // 搜尋輸入事件
    this.searchInput.addEventListener('input', (e) => {
      this.onSearchChange(e.target.value);
    });

    // 清除搜尋
    this.clearSearchBtn.addEventListener('click', () => {
      this.clearSearch();
    });

    // 全群組收合/展開
    this.toggleAllGroupsBtn.addEventListener('click', () => {
      this.store.toggleAllGroupsCollapse();
    });

    // 一鍵關閉重複分頁
    if (this.closeDuplicatesBtn) {
      this.closeDuplicatesBtn.addEventListener('click', async () => {
        const duplicates = findDuplicateTabs(this.store.allTabs);
        if (duplicates.length > 0) {
          await TabService.closeTabs(duplicates);
          if (this.onToast) {
            this.onToast(t('closedDuplicatesMsg', { count: duplicates.length }));
          }
        } else {
          if (this.onToast) {
            this.onToast(t('noDuplicatesMsg'));
          }
        }
      });
    }

    // 復原關閉的分頁 (Undo Close)
    if (this.undoCloseBtn) {
      this.undoCloseBtn.addEventListener('click', async () => {
        const session = await TabService.restoreClosedTab();
        if (session) {
          if (this.onToast) this.onToast(t('restoredTabMsg'));
        } else {
          if (this.onToast) this.onToast(t('noTabToRestoreMsg'));
        }
      });
    }

    // 介面化整理分頁工作台按鈕
    if (this.organizeTabsBtn) {
      this.organizeTabsBtn.addEventListener('click', () => {
        if (this.onOpenOrganizer) this.onOpenOrganizer();
      });
    }

    // 工具與智慧排序選單 (Tools Menu)
    if (this.toolsBtn) {
      this.toolsBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.toggleToolsMenu();
      });
    }

    // 狀態快速篩選列 (全部 / 播放聲音 / 休眠中)
    if (this.statusFilterBar) {
      this.statusFilterBar.addEventListener('click', (e) => {
        const btn = e.target.closest('.status-filter-pill');
        if (!btn) return;
        const filter = btn.dataset.filter || 'all';
        this.store.setStatusFilter(filter);
        this.statusFilterBar.querySelectorAll('.status-filter-pill').forEach((el) => {
          el.classList.toggle('active', el.dataset.filter === filter);
        });
      });
    }

    window.addEventListener('click', () => {
      if (this.toolsMenu) this.toolsMenu.style.display = 'none';
    });

    // 新增分頁按鈕 (頂部與底部)
    this.newTabTopBtn.addEventListener('click', () => {
      TabService.createTab({ active: true });
    });
    this.newTabBottomBtn.addEventListener('click', () => {
      TabService.createTab({ active: true });
    });

    // 鍵盤快速鍵監聽
    window.addEventListener('keydown', async (e) => {
      const isCtrlOrCmd = e.ctrlKey || e.metaKey;

      if (isCtrlOrCmd && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        this.openSearchBar();
      } else if (isCtrlOrCmd && e.shiftKey && e.key.toLowerCase() === 't') {
        // Ctrl+Shift+T 復原關閉的分頁
        e.preventDefault();
        const session = await TabService.restoreClosedTab();
        if (session && this.onToast) this.onToast(t('restoredTabMsg'));
      } else if (e.key === 'Escape') {
        if (this.toolsMenu) this.toolsMenu.style.display = 'none';
        if (this.isSearchBarOpen()) {
          this.closeSearchBar();
        }
      }
    });
  }

  toggleToolsMenu() {
    if (!this.toolsMenu) return;
    const isVisible = this.toolsMenu.style.display !== 'none';
    if (isVisible) {
      this.toolsMenu.style.display = 'none';
      return;
    }

    // 渲染工具項目與開關狀態
    this.toolsMenu.replaceChildren();

    const items = [
      {
        icon: '🗂️',
        label: t('organizeTabsMenu'),
        action: () => {
          if (this.onOpenOrganizer) this.onOpenOrganizer();
        }
      },
      { divider: true },
      {
        icon: '🌐',
        label: t('sortByDomain'),
        action: async () => {
          await this.store.sortByDomain();
          if (this.onToast) this.onToast(t('sortedByDomainMsg'));
        }
      },
      {
        icon: '🔤',
        label: t('sortByTitle'),
        action: async () => {
          await this.store.sortByTitle();
          if (this.onToast) this.onToast(t('sortedByTitleMsg'));
        }
      },
      {
        icon: '📁',
        label: t('autoGroupByDomain'),
        action: async () => {
          const count = await this.store.autoGroupByDomain();
          if (this.onToast) {
            this.onToast(count > 0 ? t('autoGroupSuccessMsg') : t('noAutoGroupMsg'));
          }
        }
      },
      { divider: true },
      {
        icon: this.store.isCompact ? '☑️' : '◻️',
        label: t('compactMode'),
        action: () => {
          this.store.toggleCompactMode();
          if (this.onToast) {
            this.onToast(this.store.isCompact ? t('compactModeOnMsg') : t('compactModeOffMsg'));
          }
        }
      },
      {
        icon: this.store.autoCollapseInactive ? '☑️' : '◻️',
        label: t('autoCollapseInactive'),
        action: () => {
          this.store.toggleAutoCollapseInactive();
          if (this.onToast) {
            this.onToast(this.store.autoCollapseInactive ? t('autoCollapseOnMsg') : t('autoCollapseOffMsg'));
          }
        }
      },
      { divider: true },
      {
        icon: '📤',
        label: t('exportTabsMenu'),
        action: () => {
          if (this.onExportTabs) this.onExportTabs();
        }
      },
      {
        icon: '📦',
        label: t('backupAllWindowsMenu'),
        action: () => {
          if (this.onBackupAllWindows) this.onBackupAllWindows();
        }
      },
      {
        icon: '⏰',
        label: t('backupSettingsMenu'),
        action: () => {
          if (this.onOpenBackupSettings) this.onOpenBackupSettings();
        }
      },
      {
        icon: '📥',
        label: t('importTabsMenu'),
        action: () => {
          if (this.onImportTabs) this.onImportTabs();
        }
      }
    ];

    items.forEach(it => {
      if (it.divider) {
        const div = document.createElement('div');
        div.className = 'menu-divider';
        this.toolsMenu.appendChild(div);
      } else {
        const itemEl = document.createElement('div');
        itemEl.className = 'menu-item tools-item';
        const iconSpan = document.createElement('span');
        iconSpan.textContent = it.icon;
        const labelSpan = document.createElement('span');
        labelSpan.textContent = it.label;
        itemEl.append(iconSpan, ' ', labelSpan);
        itemEl.addEventListener('click', (e) => {
          e.stopPropagation();
          this.toolsMenu.style.display = 'none';
          it.action();
        });
        this.toolsMenu.appendChild(itemEl);
      }
    });

    // 語系快速切換列
    const langDivider = document.createElement('div');
    langDivider.className = 'menu-divider';
    this.toolsMenu.appendChild(langDivider);

    const langRow = document.createElement('div');
    langRow.className = 'tools-language-row';
    langRow.addEventListener('click', (e) => e.stopPropagation());

    const langLabel = document.createElement('span');
    langLabel.className = 'tools-language-label';
    langLabel.textContent = `🌍 ${t('languageLabel')}`;

    const langSelect = document.createElement('select');
    langSelect.className = 'tools-language-select';
    langSelect.setAttribute('aria-label', t('languageLabel'));

    const currentPref = getLocalePreference();
    for (const opt of LOCALE_OPTIONS) {
      const optionEl = document.createElement('option');
      optionEl.value = opt.value;
      optionEl.textContent = opt.labelKey ? t(opt.labelKey) : opt.label;
      if (opt.value === currentPref) optionEl.selected = true;
      langSelect.appendChild(optionEl);
    }

    langSelect.addEventListener('change', async (e) => {
      e.stopPropagation();
      await setLocalePreference(e.target.value);
      this.toolsMenu.style.display = 'none';
      if (this.onToast) this.onToast(t('languageChangedMsg'));
    });

    langRow.append(langLabel, langSelect);
    this.toolsMenu.appendChild(langRow);

    this.toolsMenu.style.display = 'block';
  }

  updateCount(count) {
    if (this.totalTabCountEl) {
      this.totalTabCountEl.textContent = count;
    }
  }

  isSearchBarOpen() {
    return this.searchBarContainer.style.display !== 'none';
  }

  openSearchBar() {
    this.searchBarContainer.style.display = 'block';
    this.searchInput.focus();
    this.searchInput.select();
  }

  closeSearchBar() {
    this.searchBarContainer.style.display = 'none';
    this.clearSearch();
  }

  toggleSearchBar() {
    if (this.isSearchBarOpen()) {
      this.closeSearchBar();
    } else {
      this.openSearchBar();
    }
  }

  resetStatusFilter() {
    this.store.setStatusFilter('all');
    this.statusFilterBar?.querySelectorAll('.status-filter-pill').forEach((el) => {
      el.classList.toggle('active', el.dataset.filter === 'all');
    });
  }

  clearSearch() {
    this.searchInput.value = '';
    this.onSearchChange('');
    this.resetStatusFilter();
  }
}
