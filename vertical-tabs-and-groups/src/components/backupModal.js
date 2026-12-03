/**
 * 定時備份與匯出路徑設定彈窗元件 (Native <dialog>)
 */
import {
  getBackupSettings,
  saveBackupSettings,
  getBackupStatus,
  runMultiWindowBackup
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
import { t } from '../i18n/index.js';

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
    this.pathPreviewEl = document.getElementById('backupPathPreview');
    this.enabledCheckbox = document.getElementById('backupEnabledCheckbox');
    this.intervalSelect = document.getElementById('backupIntervalSelect');
    this.skipUnchangedCheckbox = document.getElementById('backupSkipUnchangedCheckbox');
    this.includePrivateCheckbox = document.getElementById('backupIncludePrivateCheckbox');
    this.autoDiscardEnabledCheckbox = document.getElementById('autoDiscardEnabledCheckbox');
    this.autoDiscardMinutesSelect = document.getElementById('autoDiscardMinutesSelect');
    this.statusTextEl = document.getElementById('backupStatusText');

    this.isRunningBackup = false;
    this._bindEvents();
  }

  _bindEvents() {
    if (!this.dialog) return;

    this.closeBtn?.addEventListener('click', () => this.close());
    this.cancelBtn?.addEventListener('click', () => this.close());

    this.folderInput?.addEventListener('input', () => this._updatePathPreview());
    this.enabledCheckbox?.addEventListener('change', () => this._syncIntervalDisabled());
    this.autoDiscardEnabledCheckbox?.addEventListener('change', () => this._syncIntervalDisabled());

    this.saveBtn?.addEventListener('click', () => this._handleSave());
    this.backupNowBtn?.addEventListener('click', () => this._handleBackupNow());

    // 點擊背景區域關閉 (Native <dialog> backdrop)
    this.dialog.addEventListener('click', (e) => {
      if (e.target === this.dialog && !this.isRunningBackup) {
        this.close();
      }
    });
  }

  async open() {
    if (!this.dialog) return;

    const [settings, status, autoDiscard] = await Promise.all([
      getBackupSettings(),
      getBackupStatus(),
      getAutoDiscardSettings()
    ]);

    if (this.askPathCheckbox) this.askPathCheckbox.checked = Boolean(settings.askPathOnManualExport);
    if (this.folderInput) this.folderInput.value = settings.backupFolder;
    if (this.enabledCheckbox) this.enabledCheckbox.checked = Boolean(settings.enabled);
    if (this.intervalSelect) this.intervalSelect.value = String(settings.intervalMinutes);
    if (this.skipUnchangedCheckbox) this.skipUnchangedCheckbox.checked = Boolean(settings.skipIfUnchanged);
    if (this.includePrivateCheckbox) this.includePrivateCheckbox.checked = Boolean(settings.includePrivateWindows);
    if (this.autoDiscardEnabledCheckbox) this.autoDiscardEnabledCheckbox.checked = Boolean(autoDiscard.enabled);
    if (this.autoDiscardMinutesSelect) this.autoDiscardMinutesSelect.value = String(autoDiscard.idleMinutes);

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
    return {
      askPathOnManualExport: Boolean(this.askPathCheckbox?.checked),
      backupFolder: sanitizeBackupFolder(this.folderInput?.value || ''),
      enabled: Boolean(this.enabledCheckbox?.checked),
      intervalMinutes: Number(this.intervalSelect?.value || 60),
      skipIfUnchanged: Boolean(this.skipUnchangedCheckbox?.checked),
      includePrivateWindows: Boolean(this.includePrivateCheckbox?.checked)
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
    const safeFolder = sanitizeBackupFolder(this.folderInput?.value || '');
    const dateFolder = formatDateFolder(now);
    const timeStr = formatTimeStamp(now);
    this.pathPreviewEl.textContent = `Downloads/${safeFolder}/${dateFolder}/backup-${timeStr}-window-1.json`;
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

  async _handleSave() {
    if (this.isRunningBackup) return;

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
    if (this.isRunningBackup) return;
    this.isRunningBackup = true;

    const origText = this.backupNowBtn?.textContent;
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
        this.backupNowBtn.textContent = origText || t('backupNowBtn');
      }
      if (this.saveBtn) this.saveBtn.disabled = false;
    }
  }
}
