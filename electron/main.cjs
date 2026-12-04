const path = require('node:path');
const { spawn } = require('node:child_process');
const { app, BrowserWindow, ipcMain } = require('electron');

let mainWindow = null;
let serverProcess = null;
const PORT = process.env.PORT || '4100';

function startEmbeddedServer() {
  const serverEntry = path.resolve(__dirname, '../server/dist/index.js');
  const dbPath = path.join(app.getPath('userData'), 'pharma_os_desktop.db');

  serverProcess = spawn(process.execPath, [serverEntry], {
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      PORT,
      SQLITE_PATH: dbPath,
      NODE_ENV: 'production',
    },
    stdio: 'pipe',
  });

  serverProcess.stdout?.on('data', (d) => console.log(`[Server] ${d.toString().trim()}`));
  serverProcess.stderr?.on('data', (d) => console.error(`[Server] ${d.toString().trim()}`));
}

async function waitForServer(url, retries = 30) {
  for (let i = 0; i < retries; i++) {
    try {
      const res = await fetch(`${url}/api/v1/health`);
      if (res.ok) return true;
    } catch {
      // Wait for boot
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  return false;
}

async function createWindow() {
  startEmbeddedServer();
  const baseUrl = `http://127.0.0.1:${PORT}`;
  await waitForServer(baseUrl);

  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1024,
    minHeight: 700,
    title: 'PharmaOS Stage 4 Desktop POS',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  await mainWindow.loadURL(baseUrl);
}

ipcMain.on('pharma:print-silent', () => {
  if (mainWindow) {
    mainWindow.webContents.print({ silent: false, printBackground: true });
  }
});

app.whenReady().then(createWindow);

app.on('window-all-closed', () => {
  if (serverProcess) {
    serverProcess.kill();
    serverProcess = null;
  }
  if (process.platform !== 'darwin') app.quit();
});
