import { fileURLToPath } from 'node:url';
import path from 'node:path';

import { app, BrowserWindow } from 'electron';

import { bindSignalSpecNative } from './nativeSmartSpectra.js';

const moduleDir = path.dirname(fileURLToPath(import.meta.url));

function isTrustedAppUrl(url: string): boolean {
  return (
    url.startsWith('file://') ||
    url.startsWith('http://127.0.0.1:5173/')
  );
}

async function createWindow(): Promise<void> {
  const win = new BrowserWindow({
    width: 1440,
    height: 940,
    minWidth: 1100,
    minHeight: 720,
    backgroundColor: '#080b10',
    show: false,
    title: 'SignalSpec',
    webPreferences: {
      preload: path.join(moduleDir, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });

  bindSignalSpecNative(win);

  win.webContents.setWindowOpenHandler(({ url }) => {
    return isTrustedAppUrl(url) ? { action: 'allow' } : { action: 'deny' };
  });

  win.once('ready-to-show', () => win.show());

  const devUrl = process.env.SIGNALSPEC_DEV_SERVER_URL;
  if (devUrl) {
    await win.loadURL(devUrl);
  } else {
    await win.loadFile(
      path.join(moduleDir, '..', 'dist-renderer', 'index.html'),
    );
  }
}

app.setName('SignalSpec');

app.whenReady().then(async () => {
  await createWindow();

  app.on('activate', async () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      await createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
