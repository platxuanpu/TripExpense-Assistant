const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('desk', {
  pickFiles: () => ipcRenderer.invoke('file:pick'),
  pickFolder: () => ipcRenderer.invoke('file:pickFolder'),
  expandPaths: (paths) => ipcRenderer.invoke('file:expandPaths', paths),
  filePath: (file) => {
    try { return webUtils.getPathForFile(file) || ''; } catch { return ''; }
  },
  readFile: (p) => ipcRenderer.invoke('file:read', p),
  extractDocText: (b64, name) => ipcRenderer.invoke('file:extractDoc', b64, name),

  preview: (html, orientation, title, exportName) => ipcRenderer.invoke('doc:preview', html, orientation, title, exportName),
  print: (html, orientation, title) => ipcRenderer.invoke('doc:print', html, orientation, title),
  toPdf: (html, orientation, name) => ipcRenderer.invoke('doc:toPdf', html, orientation, name),
  exportBatch: (docs, folderSuggestion, originalExports) => ipcRenderer.invoke('doc:exportBatch', docs, folderSuggestion, originalExports),
  exportOrganizerFolder: (folderSuggestion, payload) => ipcRenderer.invoke('organizer:exportFolder', folderSuggestion, payload),
  exportCsv: (defaultName, csvText) => ipcRenderer.invoke('organizer:exportCsv', defaultName, csvText),

  showItem: (p) => ipcRenderer.invoke('shell:showItem', p),
  openPath: (p) => ipcRenderer.invoke('shell:openPath', p),
  openExternal: (url) => ipcRenderer.invoke('shell:openExternal', url),
  info: () => ipcRenderer.invoke('app:info'),

  // 草稿与历史记录本地持久化（含原票二进制主进程托管、草稿回收与跨单全局查重）
  loadDraft: () => ipcRenderer.invoke('records:loadDraft'),
  saveDraft: (payload) => ipcRenderer.invoke('records:saveDraft', payload),
  saveDraftFile: (fileId, dataUrl) => ipcRenderer.invoke('records:saveDraftFile', fileId, dataUrl),
  loadDraftFile: (fileId) => ipcRenderer.invoke('records:loadDraftFile', fileId),
  saveDraftRaw: (rawFileId, b64) => ipcRenderer.invoke('records:saveDraftRaw', rawFileId, b64),
  loadDraftRaw: (rawFileId) => ipcRenderer.invoke('records:loadDraftRaw', rawFileId),
  gcDraftFiles: (activeIds) => ipcRenderer.invoke('records:gcDraftFiles', activeIds),
  clearDraftFiles: () => ipcRenderer.invoke('records:clearDraftFiles'),
  listRecords: () => ipcRenderer.invoke('records:list'),
  saveRecord: (record, attachments) => ipcRenderer.invoke('records:save', record, attachments),
  updateRecordMeta: (id, patch) => ipcRenderer.invoke('records:updateMeta', id, patch),
  loadRecord: (id) => ipcRenderer.invoke('records:load', id),
  deleteRecord: (id) => ipcRenderer.invoke('records:delete', id),
  getClaimedFingerprints: () => ipcRenderer.invoke('records:getClaimedFingerprints'),
  clearAllData: () => ipcRenderer.invoke('records:clearAll'),

  // 待整理票夹独立物理目录（userData/inbox/，与 records/draft_files/ 严格隔离）
  loadInbox: () => ipcRenderer.invoke('inbox:load'),
  saveInbox: (payload) => ipcRenderer.invoke('inbox:save', payload),
  saveInboxRaw: (rawFileId, b64) => ipcRenderer.invoke('inbox:saveRaw', rawFileId, b64),
  loadInboxRaw: (rawFileId) => ipcRenderer.invoke('inbox:loadRaw', rawFileId),
  gcInboxFiles: (activeIds) => ipcRenderer.invoke('inbox:gcFiles', activeIds),
  clearInbox: () => ipcRenderer.invoke('inbox:clear'),
  copyInboxRawToDraft: (inboxRawId, draftRawId) => ipcRenderer.invoke('inbox:copyRawToDraft', inboxRawId, draftRawId),
  copyDraftRawToInbox: (draftRawId, inboxRawId) => ipcRenderer.invoke('inbox:copyDraftRawToInbox', draftRawId, inboxRawId),

  // .teapkg.zip 跨电脑便携工程包导入导出
  exportTeapkg: (recordIds, defaultName) => ipcRenderer.invoke('teapkg:export', recordIds, defaultName),
  pickAndImportTeapkg: (conflictStrategy) => ipcRenderer.invoke('teapkg:pickAndImport', conflictStrategy),
  importTeapkgBase64: (b64, conflictStrategy) => ipcRenderer.invoke('teapkg:importBase64', b64, conflictStrategy),

  // 外部校内政策更新包 (.json) 持久化与恢复
  loadCustomPolicy: () => ipcRenderer.invoke('policy:loadCustom'),
  importPolicyPack: () => ipcRenderer.invoke('policy:importFile'),
  resetPolicyPack: () => ipcRenderer.invoke('policy:reset'),

  // 原生菜单动作监听
  onMenuAction: (cb) => {
    const handler = (_e, action) => cb(action);
    ipcRenderer.on('menu:action', handler);
    return () => ipcRenderer.removeListener('menu:action', handler);
  },
});
