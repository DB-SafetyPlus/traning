/* ============================================================
   A secure bridge between the exam page and the Electron main process,
   allowing only enabling/disabling "lockdown mode" during the exam (kiosk
   + blocking common exit shortcuts) — grants the page no access to the
   file system or Node.js.
   ============================================================ */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('examSecurity', {
  enterLockdown: () => ipcRenderer.send('exam:lockdown', true),
  exitLockdown: () => ipcRenderer.send('exam:lockdown', false),
});
