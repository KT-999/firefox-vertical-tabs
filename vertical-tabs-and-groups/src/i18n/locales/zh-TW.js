/**
 * 繁體中文語系檔 (zh-TW)
 */
export default {
  title: '垂直分頁與分頁群組',
  tabs: '分頁',
  newTab: '新增分頁',
  defaultTabTitle: '新分頁',
  defaultGroupTitle: '群組',

  // 頂部工具列與搜尋列
  searchPlaceholder: '搜尋已開啟分頁...',
  searchTooltip: '搜尋分頁 (Ctrl+F)',
  toggleAllGroupsTooltip: '收合/展開所有群組',
  newTabTooltip: '新增分頁 (Ctrl+T)',
  clearSearchTooltip: '清除搜尋',
  noMatchingTabs: '找不到相符的分頁',

  // 復原關閉分頁與工具選單
  undoCloseBtn: '復原關閉的分頁',
  undoCloseTooltip: '復原最近關閉的分頁 (Ctrl+Shift+T)',
  restoredTabMsg: '已成功復原最近關閉的分頁',
  noTabToRestoreMsg: '沒有可復原的分頁',
  toolsBtn: '工具與設定',
  toolsTooltip: '分頁智慧排序與檢視設定',

  // 智慧排序與進階設定選單
  sortByDomain: '依網站網域排序 (Domain)',
  sortByTitle: '依分頁標題排序 (A-Z)',
  autoGroupByDomain: '依網站自動建立分頁群組',
  autoGroupSuccessMsg: '已自動將相同網站歸納為群組！',
  compactMode: '緊湊檢視模式 (Compact View)',
  autoCollapseInactive: '自動收合非活躍群組',

  // 匯出與匯入分頁
  exportTabsMenu: '匯出當前分頁至檔案...',
  importTabsMenu: '從檔案匯入分頁...',
  exportSuccessMsg: '已匯出 {tabs} 個分頁（含 {groups} 個群組）至檔案',
  exportNoTabsMsg: '目前沒有可匯出的網頁分頁',
  importModalTitle: '匯入分頁',
  importSleepingBadge: '🌙 休眠狀態匯入',
  importChooseAnotherFile: '重新選擇檔案',
  importFilterPlaceholder: '篩選要匯入的分頁或群組...',
  importSelectAll: '全選',
  importDeselectAll: '取消全選',
  importOnlyThisGroup: '僅選此群組',
  importPinnedSection: '固定分頁',
  importUngroupedSection: '未分組分頁',
  importSelectedSummary: '已選取 {count} 個分頁',
  importConfirmBtn: '匯入所選 ({count})',
  importingBtn: '匯入中...',
  importNoFilterMatch: '找不到相符的匯入項目',
  importSuccessMsg: '已以休眠狀態匯入 {tabs} 個分頁',
  importSuccessWithGroupsMsg: '已以休眠狀態匯入 {tabs} 個分頁（{groups} 個群組）',
  importInvalidFileMsg: '無法解析檔案，請選擇有效的分頁匯出 JSON 檔',
  importNoValidTabsMsg: '此檔案中沒有可匯入的有效網頁分頁',
  importFailedMsg: '匯入分頁時發生錯誤',

  // 分頁項目控制
  muteTab: '將分頁靜音',
  unmuteTab: '取消分頁靜音',
  closeTabTooltip: '關閉分頁 (Ctrl+W)',
  discardTab: '休眠此分頁 (釋放記憶體)',
  discardGroup: '休眠群組內所有分頁',
  discardSelectedTabs: '休眠所選的 {count} 個分頁',
  discardedTooltip: '分頁休眠中，點擊即喚醒',
  discardSuccessMsg: '已成功休眠 {count} 個分頁以釋放記憶體',

  // 多選批次操作
  selectedCount: '已選取 {count} 個分頁',
  closeSelectedTabs: '關閉所選的 {count} 個分頁',
  groupSelectedTabs: '將所選分頁加入新群組',
  clearSelection: '取消選取',

  // 書籤整合
  saveGroupToBookmarks: '將群組存為書籤資料夾...',
  savedGroupToBookmarksMsg: '已將群組「{title}」({count} 個分頁) 存入書籤！',

  // 容器整合
  containerLabel: '容器: {name}',

  // 右鍵選單 - 分頁
  switchToTab: '切換至此分頁',
  pinTab: '固定分頁',
  unpinTab: '取消固定分頁',
  duplicateTab: '複製分頁',
  reloadTab: '重新載入分頁',
  removeFromGroup: '從群組中移出',
  addToNewGroup: '加入新群組',
  addToGroup: '加入群組「{name}」',
  closeThisTab: '關閉此分頁',
  closeOtherTabs: '關閉其他分頁',

  // 右鍵選單 - 群組
  editGroup: '編輯群組 (名稱與色彩)...',
  newTabInGroup: '在群組中新增分頁',
  collapseGroup: '收合群組',
  expandGroup: '展開群組',
  ungroupTabs: '解散群組 (保留分頁)',
  closeGroupTabs: '關閉群組中所有分頁',

  // 編輯群組彈窗
  editGroupTitle: '編輯分頁群組',
  createGroupTitle: '新增分頁群組',
  groupNameLabel: '群組名稱',
  groupNamePlaceholder: '輸入群組名稱...',
  groupColorLabel: '群組色彩',
  cancel: '取消',
  save: '儲存',
  create: '建立',

  // 頂部群組導覽與快速操作
  topGroupsBarTitle: '群組導覽',
  createGroupBtn: '新增群組',
  closeDuplicatesBtn: '關閉重複分頁',
  closeDuplicatesTooltip: '一鍵關閉所有重複開啟的分頁',
  closedDuplicatesMsg: '已成功關閉 {count} 個重複分頁',
  noDuplicatesMsg: '太棒了！目前沒有發現重複分頁',
  noGroupsPrompt: '尚無群組',

  // 色彩名稱
  colorGrey: '灰色',
  colorBlue: '藍色',
  colorRed: '紅色',
  colorYellow: '黃色',
  colorGreen: '綠色',
  colorPink: '粉紅色',
  colorPurple: '紫色',
  colorCyan: '青色',
  colorOrange: '橘色'
};
