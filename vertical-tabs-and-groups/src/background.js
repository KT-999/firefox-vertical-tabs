/**
 * 背景事件腳本 (Background Event Page)
 * 負責管理定時自動備份排程、多視窗分頁備份，以及閒置分頁自動休眠
 */
import {
  BACKUP_ALARM_NAME,
  BACKUP_SETTINGS_KEY,
  getBackupSettings,
  syncBackupAlarm,
  runMultiWindowBackup
} from './services/backupService.js';
import {
  AUTODISCARD_ALARM_NAME,
  AUTODISCARD_SETTINGS_KEY,
  getAutoDiscardSettings,
  syncAutoDiscardAlarm,
  runAutoDiscardSweep
} from './services/autoDiscardService.js';
import { initI18n } from './i18n/index.js';

const extApi = typeof browser !== 'undefined' ? browser : (typeof chrome !== 'undefined' ? chrome : null);

async function initBackgroundSchedules() {
  await initI18n();
  const [backupSettings, autoDiscardSettings] = await Promise.all([
    getBackupSettings(),
    getAutoDiscardSettings()
  ]);
  await Promise.all([
    syncBackupAlarm(backupSettings),
    syncAutoDiscardAlarm(autoDiscardSettings)
  ]);
}

if (extApi?.runtime?.onInstalled) {
  extApi.runtime.onInstalled.addListener(() => {
    initBackgroundSchedules();
  });
}

if (extApi?.runtime?.onStartup) {
  extApi.runtime.onStartup.addListener(() => {
    initBackgroundSchedules();
  });
}

if (extApi?.storage?.onChanged) {
  extApi.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local') return;
    if (changes[BACKUP_SETTINGS_KEY]) {
      syncBackupAlarm(changes[BACKUP_SETTINGS_KEY].newValue);
    }
    if (changes[AUTODISCARD_SETTINGS_KEY]) {
      syncAutoDiscardAlarm(changes[AUTODISCARD_SETTINGS_KEY].newValue);
    }
  });
}

if (extApi?.alarms?.onAlarm) {
  extApi.alarms.onAlarm.addListener((alarm) => {
    if (alarm?.name === BACKUP_ALARM_NAME) {
      runMultiWindowBackup({ trigger: 'scheduled' });
    } else if (alarm?.name === AUTODISCARD_ALARM_NAME) {
      runAutoDiscardSweep();
    }
  });
}

if (extApi?.runtime?.onMessage) {
  extApi.runtime.onMessage.addListener((message) => {
    if (!message || typeof message !== 'object') return;

    if (message.type === 'RUN_BACKUP_NOW') {
      return runMultiWindowBackup({
        trigger: 'manual',
        settingsOverride: message.settingsOverride || null
      });
    }

    if (message.type === 'SYNC_BACKUP_ALARM') {
      return syncBackupAlarm(message.settings || null).then(() => ({ ok: true }));
    }
  });
}
