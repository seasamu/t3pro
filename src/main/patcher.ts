import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import type { ElectronBrowserWindowOptions, ElectronModule } from "./electronTypes.js";
import { getRuntimeAssets, registerIpcHandlers } from "./ipcMain.js";
import { registerUpdatePersistence } from "./persistAfterUpdates.js";

const localRequire = createRequire(typeof __filename !== "undefined" ? __filename : import.meta.url);

function isMainRendererPreload(preloadPath: unknown): preloadPath is string {
  if (typeof preloadPath !== "string" || preloadPath.length === 0) return false;
  const base = path.basename(preloadPath);
  if (base.includes("permission") || base.includes("preview-")) return false;
  return base === "preload.cjs" || base === "preload.js";
}

export function bootstrapMainPatcher(): { electron: ElectronModule; resourcesDir: string; homeDir: string } {
  const electronPath = localRequire.resolve("electron");
  const electron = localRequire(electronPath) as ElectronModule;

  const runtimeDir = typeof __dirname !== "undefined" ? __dirname : path.dirname(localRequire.resolve("./index.js"));
  const homeDir = process.env.T3PRO_HOME || path.dirname(runtimeDir) || path.join(os.homedir(), ".t3pro");
  process.env.T3PRO_HOME = homeDir;
  process.env.T3PRO_ACTIVE = "1";

  const injectorEntry = require.main?.filename ?? "";
  const asarName = require.main?.path?.endsWith("app.asar") ? "_app.asar" : "app.asar";
  const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath ?? "";
  const resourcesDir = injectorEntry
    ? path.resolve(path.dirname(injectorEntry), "..")
    : resourcesPath;
  const origAsarPath = path.join(resourcesDir, asarName);

  const origPkg = localRequire(path.join(origAsarPath, "package.json")) as { main?: string };
  const origMain = path.join(origAsarPath, origPkg.main ?? "apps/desktop/dist-electron/boot.cjs");

  if (require.main) {
    require.main.filename = origMain;
  }
  electron.app.setAppPath(origAsarPath);

  const preloadBundlePath = path.join(runtimeDir, "preload.js");
  const OriginalBrowserWindow = electron.BrowserWindow;

  class PatchedBrowserWindow extends OriginalBrowserWindow {
    constructor(options?: ElectronBrowserWindowOptions) {
      if (options?.webPreferences && isMainRendererPreload(options.webPreferences.preload)) {
        process.env.T3PRO_ORIGINAL_PRELOAD = options.webPreferences.preload;
        options.webPreferences.preload = preloadBundlePath;
        options.webPreferences.sandbox = false;
      }
      super(options);
    }
  }

  Object.assign(PatchedBrowserWindow, OriginalBrowserWindow);
  Object.defineProperty(PatchedBrowserWindow, "name", {
    value: "BrowserWindow",
    configurable: true,
  });

  const patchedElectron = {
    ...electron,
    BrowserWindow: PatchedBrowserWindow,
  };

  const cachedElectron = localRequire.cache[electronPath];
  if (cachedElectron) {
    try {
      delete cachedElectron.exports;
      cachedElectron.exports = patchedElectron;
    } catch {
      try {
        Object.defineProperty(cachedElectron, "exports", {
          value: patchedElectron,
          configurable: true,
          writable: true,
        });
      } catch {}
    }
  }

  const nodeModule = localRequire("node:module") as {
    _load?: (request: string, parent: unknown, isMain: boolean) => unknown;
  };
  if (typeof nodeModule._load === "function") {
    const originalLoad = nodeModule._load;
    nodeModule._load = function patchedLoad(request: string, parent: unknown, isMain: boolean) {
      if (request === "electron") return patchedElectron;
      return originalLoad.call(this, request, parent, isMain);
    };
  }

  registerIpcHandlers(electron, runtimeDir);
  registerUpdatePersistence(patchedElectron, resourcesDir, homeDir);

  // Fallback CSS injection for windows where preload executed before document.head existed
  electron.app.on("browser-window-created", (_event: unknown, winArg: unknown) => {
    const win = winArg as { webContents: { getURL(): string; insertCSS(css: string): Promise<string>; on(ev: string, cb: () => void): void } };
    win.webContents.on("did-finish-load", () => {
      try {
        const url = win.webContents.getURL() || "";
        if (!url || url.startsWith("data:") || url.startsWith("devtools:")) return;
        const { css } = getRuntimeAssets(runtimeDir);
        if (css) void win.webContents.insertCSS(css);
      } catch {
        // Ignore transient navigation errors
      }
    });
  });

  // Boot untouched original T3 Code main process
  if (fs.existsSync(origMain) || fs.existsSync(origAsarPath)) {
    localRequire(origMain);
  }

  return { electron, resourcesDir, homeDir };
}
