/**
 * 背景事件腳本 (Background Event Page)
 * 負責管理定時自動備份排程 (browser.alarms) 與執行多視窗分頁備份
 */
import {
  BACKUP_ALARM_NAME,
  BACKUP_SETTINGS_KEY,
  getBackupSettings,
  syncBackupAlarm,
  runMultiWindowBackup
} from './services/backupService.js';

const extApi = typeof browser !== 'undefined' ? browser : (typeof chrome !== 'undefined' ? chrome : null);

async function initBackupSchedule() {
  const settings = await getBackupSettings();
  await syncBackupAlarm(settings);
}

if (extApi?.runtime?.onInstalled) {
  extApi.runtime.onInstalled.addListener(() => {
    initBackupSchedule();
  });
}

if (extApi?.runtime?.onStartup) {
  extApi.runtime.onStartup.addListener(() => {
    initBackupSchedule();
  });
}

if (extApi?.storage?.onChanged) {
  extApi.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === 'local' && changes[BACKUP_SETTINGS_KEY]) {
      syncBackupAlarm(changes[BACKUP_SETTINGS_KEY].newValue);
    }
  });
}

if (extApi?.alarms?.onAlarm) {
  extApi.alarms.onAlarm.addListener((alarm) => {
    if (alarm?.name === BACKUP_ALARM_NAME) {
      runMultiWindowBackup({ trigger: 'scheduled' });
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
