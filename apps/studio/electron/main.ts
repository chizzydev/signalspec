import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import { app, BrowserWindow, session } from 'electron';
import { bindSmartSpectraIpc } from '@smartspectra/node-sdk/main';

const require = createRequire(import.meta.url);
const moduleDir = path.dirname(fileURLToPath(import.meta.url));

function isTrustedAppUrl(url: string): boolean {
  return (
    url.startsWith('file://') ||
    url.startsWith('http://127.0.0.1:5173/')
  );
}

function configurePermissions(): void {
  session.defaultSession.setPermissionCheckHandler(
    (webContents, permission, requestingOrigin) => {
      const currentUrl = webContents?.getURL() ?? requestingOrigin ?? '';
      return permission === 'media' && isTrustedAppUrl(currentUrl);
    },
  );

  session.defaultSession.setPermissionRequestHandler(
    (webContents, permission, callback, details) => {
      const url =
        details?.requestingUrl ||
        webContents?.getURL() ||
        '';

      callback(permission === 'media' && isTrustedAppUrl(url));
    },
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
      preload: require.resolve('@smartspectra/node-sdk/preload'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      // SmartSpectra's renderer path pumps camera frames from this renderer.
      // Electron throttles background/minimized pages by default; that can
      // turn a transient low-FPS condition into kSustainedLowFrameRate (14).
      backgroundThrottling: false,
    },
  });

  bindSmartSpectraIpc(win);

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
  configurePermissions();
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

