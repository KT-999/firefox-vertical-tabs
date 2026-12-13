/**
 * 定時備份與匯出路徑設定彈窗元件 (Native <dialog>)
 */
import {
  getBackupSettings,
  saveBackupSettings,
  getBackupStatus,
  getCachedDownloadsRoot,
  resolveFolderInput,
  runMultiWindowBackup,
  pickBackupFolder
} from '../services/backupService.js';
import {
  getAutoDiscardSettings,
  saveAutoDiscardSettings
} from '../services/autoDiscardService.js';
import {
  formatDateFolder,
  formatTimeStamp,
  sanitizeBackupFolder
} from '../services/sessionService.js';
import {
  t,
  getLocalePreference,
  setLocalePreference,
  onLocaleChange
} from '../i18n/index.js';

export class BackupModalComponent {
  constructor({ dialogId, onToast }) {
    this.dialog = document.getElementById(dialogId);
    this.onToast = onToast;

    this.closeBtn = document.getElementById('closeBackupModalBtn');
    this.cancelBtn = document.getElementById('cancelBackupModalBtn');
    this.saveBtn = document.getElementById('saveBackupModalBtn');
    this.backupNowBtn = document.getElementById('backupNowBtn');

    this.askPathCheckbox = document.getElementById('backupAskPathCheckbox');
    this.folderInput = document.getElementById('backupFolderInput');
    this.pickFolderBtn = document.getElementById('pickBackupFolderBtn');
    this.folderNoticeEl = document.getElementById('backupFolderNotice');
    this.pathPreviewEl = document.getElementById('backupPathPreview');
    this.enabledCheckbox = document.getElementById('backupEnabledCheckbox');
    this.intervalSelect = document.getElementById('backupIntervalSelect');
    this.skipUnchangedCheckbox = document.getElementById('backupSkipUnchangedCheckbox');
    this.includePrivateCheckbox = document.getElementById('backupIncludePrivateCheckbox');
    this.maxPerDayInput = document.getElementById('backupMaxPerDayInput');
    this.maxDaysInput = document.getElementById('backupMaxDaysInput');
    this.autoDiscardEnabledCheckbox = document.getElementById('autoDiscardEnabledCheckbox');
    this.autoDiscardMinutesSelect = document.getElementById('autoDiscardMinutesSelect');
    this.languageSelect = document.getElementById('uiLanguageSelect');
    this.statusTextEl = document.getElementById('backupStatusText');

    this.isRunningBackup = false;
    this.isPickingFolder = false;
    this.downloadsRoot = '';
    this._bindEvents();
  }

  _bindEvents() {
    if (!this.dialog) return;

    this.closeBtn?.addEventListener('click', () => this.close());
    this.cancelBtn?.addEventListener('click', () => this.close());

    this.folderInput?.addEventListener('input', () => {
      const resolved = resolveFolderInput(this.folderInput?.value || '', this.downloadsRoot);
      if (resolved.outsideDownloads) {
        this._showFolderNotice(
          t('backupOutsideDownloadsWarning', { root: resolved.downloadsRoot }),
          { warning: true }
        );
      } else {
        this._clearFolderNotice();
      }
      this._updatePathPreview();
    });
    this.pickFolderBtn?.addEventListener('click', () => this._handlePickFolder());
    this.enabledCheckbox?.addEventListener('change', () => this._syncIntervalDisabled());
    this.autoDiscardEnabledCheckbox?.addEventListener('change', () => this._syncIntervalDisabled());
    this.languageSelect?.addEventListener('change', async (e) => {
      await setLocalePreference(e.target.value);
      const status = await getBackupStatus();
      this._renderStatus(status);
      if (this.onToast) this.onToast(t('languageChangedMsg'));
    });

    this.saveBtn?.addEventListener('click', () => this._handleSave());
    this.backupNowBtn?.addEventListener('click', () => this._handleBackupNow());

    // 點擊背景區域關閉 (Native <dialog> backdrop)
    this.dialog.addEventListener('click', (e) => {
      if (e.target === this.dialog && !this.isRunningBackup && !this.isPickingFolder) {
        this.close();
      }
    });

    // 執行備份或選擇路徑期間禁止按 Esc 關閉彈窗
    this.dialog.addEventListener('cancel', (e) => {
      if (this.isRunningBackup || this.isPickingFolder) {
        e.preventDefault();
      }
    });

    // 若外部（如工具選單）切換語系，即時同步彈窗內的語系下拉與狀態文字
    onLocaleChange(async () => {
      if (this.languageSelect) {
        this.languageSelect.value = getLocalePreference();
      }
      if (this.dialog?.open) {
        const status = await getBackupStatus();
        this._renderStatus(status);
      }
    });
  }

  async open() {
    if (!this.dialog) return;

    const [settings, status, autoDiscard, cachedRoot] = await Promise.all([
      getBackupSettings(),
      getBackupStatus(),
      getAutoDiscardSettings(),
      getCachedDownloadsRoot()
    ]);

    this.downloadsRoot = cachedRoot || '';

    if (this.askPathCheckbox) this.askPathCheckbox.checked = Boolean(settings.askPathOnManualExport);
    if (this.folderInput) this.folderInput.value = settings.backupFolder;
    if (this.enabledCheckbox) this.enabledCheckbox.checked = Boolean(settings.enabled);
    if (this.intervalSelect) this.intervalSelect.value = String(settings.intervalMinutes);
    if (this.skipUnchangedCheckbox) this.skipUnchangedCheckbox.checked = Boolean(settings.skipIfUnchanged);
    if (this.includePrivateCheckbox) this.includePrivateCheckbox.checked = Boolean(settings.includePrivateWindows);
    if (this.maxPerDayInput) this.maxPerDayInput.value = String(settings.maxBackupsPerDay ?? 0);
    if (this.maxDaysInput) this.maxDaysInput.value = String(settings.maxBackupDays ?? 0);
    if (this.autoDiscardEnabledCheckbox) this.autoDiscardEnabledCheckbox.checked = Boolean(autoDiscard.enabled);
    if (this.autoDiscardMinutesSelect) this.autoDiscardMinutesSelect.value = String(autoDiscard.idleMinutes);
    if (this.languageSelect) this.languageSelect.value = getLocalePreference();

    this._clearFolderNotice();
    this._syncIntervalDisabled();
    this._updatePathPreview();
    this._renderStatus(status);

    if (!this.dialog.open) {
      this.dialog.showModal();
    }
  }

  close() {
    if (this.dialog?.open) {
      this.dialog.close();
    }
  }

  _collectFormValues() {
    const resolved = resolveFolderInput(this.folderInput?.value || '', this.downloadsRoot);
    return {
      askPathOnManualExport: Boolean(this.askPathCheckbox?.checked),
      backupFolder: resolved.ok ? resolved.folder : sanitizeBackupFolder(this.folderInput?.value || ''),
      enabled: Boolean(this.enabledCheckbox?.checked),
      intervalMinutes: Number(this.intervalSelect?.value || 60),
      skipIfUnchanged: Boolean(this.skipUnchangedCheckbox?.checked),
      includePrivateWindows: Boolean(this.includePrivateCheckbox?.checked),
      maxBackupsPerDay: Number(this.maxPerDayInput?.value || 0),
      maxBackupDays: Number(this.maxDaysInput?.value || 0)
    };
  }

  _collectAutoDiscardValues() {
    return {
      enabled: Boolean(this.autoDiscardEnabledCheckbox?.checked),
      idleMinutes: Number(this.autoDiscardMinutesSelect?.value || 30),
      excludePinned: true,
      excludeAudible: true
    };
  }

  _syncIntervalDisabled() {
    if (this.intervalSelect && this.enabledCheckbox) {
      this.intervalSelect.disabled = !this.enabledCheckbox.checked;
    }
    if (this.autoDiscardMinutesSelect && this.autoDiscardEnabledCheckbox) {
      this.autoDiscardMinutesSelect.disabled = !this.autoDiscardEnabledCheckbox.checked;
    }
  }

  _updatePathPreview() {
    if (!this.pathPreviewEl) return;
    const now = new Date();
    const resolved = resolveFolderInput(this.folderInput?.value || '', this.downloadsRoot);
    const rootLabel = this.downloadsRoot || 'Downloads';
    const safeFolder = resolved.ok ? resolved.folder : sanitizeBackupFolder('');
    const dateFolder = formatDateFolder(now);
    const timeStr = formatTimeStamp(now);
    this.pathPreviewEl.textContent = `${rootLabel}/${safeFolder}/${dateFolder}/backup-${timeStr}-window-1.json`;
  }

  _renderStatus(status) {
    if (!this.statusTextEl) return;

    if (!status || !status.lastBackupAt) {
      this.statusTextEl.textContent = t('backupNeverRun');
      this.statusTextEl.classList.remove('is-error');
      return;
    }

    const timeText = this._formatLocalDateTime(status.lastBackupAt);
    if (status.lastError) {
      this.statusTextEl.textContent = t('backupLastFailed', { time: timeText });
      this.statusTextEl.classList.add('is-error');
      return;
    }

    this.statusTextEl.classList.remove('is-error');
    this.statusTextEl.textContent = t('backupLastSuccess', {
      time: timeText,
      windows: status.lastBackupWindows || 0,
      tabs: status.lastBackupTabs || 0
    });
  }

  _formatLocalDateTime(isoStr) {
    try {
      const d = new Date(isoStr);
      if (Number.isNaN(d.getTime())) return isoStr;
      return d.toLocaleString();
    } catch (_) {
      return isoStr;
    }
  }

  _clearFolderNotice() {
    if (!this.folderNoticeEl) return;
    this.folderNoticeEl.hidden = true;
    this.folderNoticeEl.textContent = '';
    this.folderNoticeEl.classList.remove('is-warning');
  }

  _showFolderNotice(message, { warning = false } = {}) {
    if (!this.folderNoticeEl) return;
    this.folderNoticeEl.textContent = message;
    this.folderNoticeEl.classList.toggle('is-warning', Boolean(warning));
    this.folderNoticeEl.hidden = false;
  }

  async _handlePickFolder() {
    if (this.isPickingFolder || this.isRunningBackup) return;
    this.isPickingFolder = true;
    this._clearFolderNotice();

    if (this.pickFolderBtn) {
      this.pickFolderBtn.disabled = true;
      this.pickFolderBtn.textContent = t('backupBrowsingBtn');
    }

    try {
      const result = await pickBackupFolder(this.folderInput?.value || '');
      if (result.canceled) return;

      if (result.downloadsRoot) {
        this.downloadsRoot = result.downloadsRoot;
      }

      if (result.ok) {
        if (this.folderInput) {
          this.folderInput.value = result.folder;
        }
        this._updatePathPreview();

        if (result.isRoot) {
          const msg = t('backupPickedRootNotice', { folder: result.folder });
          this._showFolderNotice(msg, { warning: false });
          if (this.onToast) this.onToast(msg);
        } else if (this.onToast) {
          this.onToast(t('backupPickedFolderMsg', { folder: result.folder }));
        }
      } else if (result.outsideDownloads) {
        const msg = t('backupOutsideDownloadsWarning', { root: result.downloadsRoot });
        this._showFolderNotice(msg, { warning: true });
        if (this.onToast) this.onToast(msg);
      } else {
        const msg = t('backupPickFolderFailedMsg');
        this._showFolderNotice(msg, { warning: true });
        if (this.onToast) this.onToast(msg);
      }
    } finally {
      this.isPickingFolder = false;
      if (this.pickFolderBtn) {
        this.pickFolderBtn.disabled = false;
        this.pickFolderBtn.textContent = t('backupBrowseBtn');
      }
    }
  }

  async _handleSave() {
    if (this.isRunningBackup || this.isPickingFolder) return;

    const resolved = resolveFolderInput(this.folderInput?.value || '', this.downloadsRoot);
    if (resolved.outsideDownloads) {
      const msg = t('backupOutsideDownloadsWarning', { root: resolved.downloadsRoot });
      this._showFolderNotice(msg, { warning: true });
      if (this.onToast) this.onToast(msg);
      return;
    }

    const formValues = this._collectFormValues();
    const autoDiscardValues = this._collectAutoDiscardValues();
    try {
      const [saved] = await Promise.all([
        saveBackupSettings(formValues),
        saveAutoDiscardSettings(autoDiscardValues)
      ]);
      if (this.folderInput) this.folderInput.value = saved.backupFolder;
      this.close();
      if (this.onToast) {
        this.onToast(saved.enabled ? t('backupSettingsSavedEnabledMsg') : t('backupSettingsSavedMsg'));
      }
    } catch (err) {
      console.error('BackupModal: 儲存設定失敗', err);
      if (this.onToast) this.onToast(t('backupFailedMsg'));
    }
  }

  async _handleBackupNow() {
    if (this.isRunningBackup || this.isPickingFolder) return;

    const resolved = resolveFolderInput(this.folderInput?.value || '', this.downloadsRoot);
    if (resolved.outsideDownloads) {
      const msg = t('backupOutsideDownloadsWarning', { root: resolved.downloadsRoot });
      this._showFolderNotice(msg, { warning: true });
      if (this.onToast) this.onToast(msg);
      return;
    }

    this.isRunningBackup = true;

    if (this.backupNowBtn) {
      this.backupNowBtn.disabled = true;
      this.backupNowBtn.textContent = t('backingUpBtn');
    }
    if (this.saveBtn) this.saveBtn.disabled = true;

    try {
      const formValues = this._collectFormValues();
      const result = await runMultiWindowBackup({
        trigger: 'manual',
        settingsOverride: formValues
      });

      const status = await getBackupStatus();
      this._renderStatus(status);

      if (this.onToast) {
        if (result.empty) {
          this.onToast(t('exportNoTabsMsg'));
        } else if (result.ok) {
          this.onToast(t('backupAllSuccessMsg', {
            windows: result.windowsCount,
            tabs: result.tabsCount,
            folder: result.folderPath
          }));
        } else {
          this.onToast(t('backupFailedMsg'));
        }
      }
    } finally {
      this.isRunningBackup = false;
      if (this.backupNowBtn) {
        this.backupNowBtn.disabled = false;
        this.backupNowBtn.textContent = t('backupNowBtn');
      }
      if (this.saveBtn) this.saveBtn.disabled = false;
    }
  }
}
