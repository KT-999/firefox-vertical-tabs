/**
 * 固定分頁元件 (Pinned Tabs Grid)
 */
import { TabService } from '../services/tabService.js';
import { t } from '../i18n/index.js';

export class PinnedTabsComponent {
  constructor({ containerId, gridId, onContextMenu, onDragStart, onDragEnd, getDraggedTabId }) {
    this.container = document.getElementById(containerId);
    this.grid = document.getElementById(gridId);
    this.onContextMenu = onContextMenu;
    this.onDragStart = onDragStart;
    this.onDragEnd = onDragEnd;
    this.getDraggedTabId = getDraggedTabId;
  }

  render(pinnedTabs) {
    if (!this.container || !this.grid) return;
    this.grid.replaceChildren();

    if (pinnedTabs.length === 0) {
      this.container.style.display = 'none';
      return;
    }

    this.container.style.display = 'block';

    pinnedTabs.forEach(tab => {
      const btn = document.createElement('button');
      btn.className = `pinned-tab-btn ${tab.active ? 'active' : ''}`;
      const tabTitle = tab.title || t('defaultTabTitle');
      btn.title = `${tabTitle}\n${tab.url || ''}`;
      btn.setAttribute('aria-label', tabTitle);
      btn.draggable = true;

      // Favicon
      const icon = this.createFavicon(tab);
      btn.appendChild(icon);

      // 點擊切換分頁
      btn.addEventListener('click', () => {
        TabService.activateTab(tab.id);
      });

      // 右鍵選單
      btn.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        this.onContextMenu(e, tab);
      });

      // 拖曳處理
      btn.addEventListener('dragstart', (e) => {
        this.onDragStart(tab.id, e);
        btn.style.opacity = '0.5';
      });

      btn.addEventListener('dragend', () => {
        this.onDragEnd();
        btn.style.opacity = '1';
      });

      btn.addEventListener('dragover', (e) => {
        const draggedId = this.getDraggedTabId ? this.getDraggedTabId() : null;
        if (draggedId === null || draggedId === tab.id) return;
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
        btn.classList.add('drag-over');
      });

      btn.addEventListener('dragleave', () => {
        btn.classList.remove('drag-over');
      });

      btn.addEventListener('drop', async (e) => {
        e.preventDefault();
        btn.classList.remove('drag-over');
        const draggedId = this.getDraggedTabId ? this.getDraggedTabId() : null;
        if (draggedId === null || draggedId === tab.id) return;
        try {
          await TabService.moveTab(draggedId, tab.index);
        } catch (err) {
          console.debug('PinnedTabsComponent drop error:', err);
        }
      });

      this.grid.appendChild(btn);
    });
  }

  createFavicon(tab) {
    if (tab.favIconUrl && !tab.favIconUrl.startsWith('chrome://') && !tab.favIconUrl.startsWith('moz-icon://')) {
      const img = document.createElement('img');
      img.src = tab.favIconUrl;
      img.alt = '';
      img.onerror = () => {
        img.replaceWith(this.createFallbackIcon(tab.title));
      };
      return img;
    }
    return this.createFallbackIcon(tab.title);
  }

  createFallbackIcon(title) {
    const div = document.createElement('div');
    div.className = 'fallback-favicon';
    div.textContent = title ? title.trim().charAt(0) : '?';
    return div;
  }
}
