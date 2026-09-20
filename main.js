/* ============================================================
   Electron main process — desktop app for the Exam Platform.
   Auto-grants camera/microphone and screen-sharing permissions because
   this is a trusted local app that shouldn't need manual confirmation
   every time.
   ============================================================ */
const { app, BrowserWindow, session, desktopCapturer, ipcMain, globalShortcut } = require('electron');
const path = require('path');
const fs = require('fs');
const debugLogPath = path.join(__dirname, 'debug.log');
function debugLog(line) {
  try { fs.appendFileSync(debugLogPath, `[${new Date().toISOString()}] ${line}\n`); } catch (e) {}
}

/* Disables the GPU-memory-accelerated camera capture path (a simple
   precautionary tweak, not actually needed to fix the core camera issue).
   The real cause of the NotReadableError we hit was neither this tweak nor
   any Chromium setting, but Electron's own default asar packaging (see the
   "asar": false setting in package.json) — loading the page from inside an
   asar archive broke camera activation via Media Foundation on this
   specific machine, while it worked normally when loaded as plain
   unpacked files. */
app.commandLine.appendSwitch('disable-features', 'AllowGpuMemoryBufferVideoCapture');

function createWindow() {
  const win = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1000,
    minHeight: 650,
    title: 'Exam Platform',
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      preload: path.join(__dirname, 'preload.js'),
    },
  });

  win.webContents.on('console-message', (event, level, message, line, sourceId) => {
    debugLog(`CONSOLE[${level}] ${message} (${sourceId}:${line})`);
  });
  win.webContents.session.setPermissionRequestHandler((webContents, permission, callback, details) => {
    debugLog(`PERMISSION REQUEST: ${permission} details=${JSON.stringify(details)}`);
    callback(['media', 'display-capture', 'fullscreen'].includes(permission));
  });

  win.loadFile('index.html');
  return win;
}

app.whenReady().then(() => {
  // Auto-allow camera/microphone permissions within the app itself
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
    const allowed = ['media', 'display-capture', 'fullscreen'];
    callback(allowed.includes(permission));
  });
  session.defaultSession.setPermissionCheckHandler((webContents, permission) => {
    return ['media', 'display-capture', 'fullscreen'].includes(permission);
  });

  // Enable getDisplayMedia inside Electron: auto-selects the main screen
  // with no picker dialog (the system is built for exam proctoring, not optional sharing)
  session.defaultSession.setDisplayMediaRequestHandler((request, callback) => {
    desktopCapturer.getSources({ types: ['screen'] }).then((sources) => {
      callback({ video: sources[0], audio: 'loopback' });
    }).catch(() => callback({}));
  }, { useSystemPicker: false });

  /* Save any exported file (PDF certificates, PDF proctoring reports...)
     straight to the Downloads folder without showing a "Save As" dialog
     every time — this is the default behavior of a regular browser, while
     Electron without this handler shows a manual save dialog that stalls
     the download until the user intervenes. On a filename collision, we
     append a number automatically to avoid overwriting a previous file. */
  session.defaultSession.on('will-download', (event, item) => {
    const downloadsDir = app.getPath('downloads');
    let target = path.join(downloadsDir, item.getFilename());
    let n = 1;
    while (fs.existsSync(target)) {
      const ext = path.extname(item.getFilename());
      const base = path.basename(item.getFilename(), ext);
      target = path.join(downloadsDir, `${base} (${n})${ext}`);
      n++;
    }
    item.setSavePath(target);
  });

  const win = createWindow();

  /* "Lockdown mode" while taking an exam: enabled automatically by the
     candidate when the exam starts and disabled on submit (via preload.js
     and a secure IPC channel, without ever giving the web page any direct
     access to Electron). It combines Kiosk mode, which hides the title bar
     and prevents minimizing/moving the window, with blocking a number of
     common keyboard shortcuts used to exit the app.
     Honesty note: this is a real deterrent, not an absolute guarantee —
     some core Windows shortcuts (like Alt+Tab, the Windows key, or
     Ctrl+Alt+Delete) are reserved at the OS level itself and cannot be
     fully and reliably blocked by any regular app (without a system driver
     or special admin privileges similar to dedicated commercial lockdown
     software). */
  let lockdownActive = false;
  function setLockdown(targetWin, enable) {
    if (enable === lockdownActive) return;
    lockdownActive = enable;
    if (enable) {
      try { targetWin.setKiosk(true); } catch (e) {}
      ['Alt+F4', 'F11', 'CommandOrControl+W', 'CommandOrControl+N', 'CommandOrControl+Q', 'CommandOrControl+R', 'F5'].forEach(accel => {
        try { globalShortcut.register(accel, () => {}); } catch (e) {}
      });
    } else {
      try { targetWin.setKiosk(false); } catch (e) {}
      globalShortcut.unregisterAll();
    }
  }
  ipcMain.on('exam:lockdown', (event, enable) => {
    const targetWin = BrowserWindow.fromWebContents(event.sender);
    if (targetWin) setLockdown(targetWin, !!enable);
  });
  app.on('will-quit', () => globalShortcut.unregisterAll());

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

/* Forces localStorage data to flush to disk before the app actually
   closes — Windows/Chromium can naturally delay writing the latest
   localStorage changes by a few seconds, and closing the window (or
   killing the process manually from Task Manager) before that write
   completes could lose the last saved exam result. */
app.on('window-all-closed', async () => {
  try { await session.defaultSession.flushStorageData(); } catch (e) {}
  if (process.platform !== 'darwin') app.quit();
});
