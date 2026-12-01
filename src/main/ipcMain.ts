import fs from "node:fs";
import path from "node:path";
import { config } from "../core/config.js";
import {
  createDirectory,
  createFile,
  deleteEntry,
  getTreeMarkdown,
  renameEntry,
} from "../ide/filesystemService.js";
import { pluginManager } from "../plugins/pluginManager.js";
import { findPendingHostUpdate, resolveAppBundleFromResources } from "../patcher/hostUpdater.js";
import type { ElectronModule } from "./electronTypes.js";
import { spawnPendingZipApplier } from "./persistAfterUpdates.js";

function broadcastToRenderers(electron: ElectronModule, channel: string, payload: unknown): void {
  for (const win of electron.BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      try {
        win.webContents.send("t3pro:event", { channel, payload });
      } catch {
        // Ignore closed renderer frames
      }
    }
  }
}

export function getRuntimeAssets(runtimeDir: string): { js: string; css: string } {
  const jsPath = path.join(runtimeDir, "renderer.js");
  const cssPath = path.join(runtimeDir, "renderer.css");
  return {
    js: fs.existsSync(jsPath) ? fs.readFileSync(jsPath, "utf8") : "",
    css: fs.existsSync(cssPath) ? fs.readFileSync(cssPath, "utf8") : "",
  };
}

export function registerIpcHandlers(electron: ElectronModule, runtimeDir: string): void {
  const { ipcMain } = electron;
  const fetchFn =
    electron.net && typeof electron.net.fetch === "function"
      ? electron.net.fetch.bind(electron.net)
      : fetch;

  ipcMain.on("t3pro:preload:getRenderer", (event) => {
    event.returnValue = getRuntimeAssets(runtimeDir);
  });

  ipcMain.handle("t3pro:plugins:list", () => {
    pluginManager.scan();
    return pluginManager.getRendererBundles();
  });

  ipcMain.handle("t3pro:plugins:toggle", async (_e, payload: unknown) => {
    const p = payload as { pluginId?: unknown; enabled?: unknown } | null;
    if (!p || typeof p.pluginId !== "string") return null;
    await pluginManager.togglePlugin(p.pluginId, Boolean(p.enabled));
    const bundles = pluginManager.getRendererBundles();
    broadcastToRenderers(electron, "t3pro:plugins:updated", bundles);
    return bundles;
  });

  ipcMain.handle("t3pro:plugins:delete", async (_e, payload: unknown) => {
    const p = payload as { pluginId?: unknown } | null;
    if (!p || typeof p.pluginId !== "string") return null;
    await pluginManager.deletePlugin(p.pluginId);
    const bundles = pluginManager.getRendererBundles();
    broadcastToRenderers(electron, "t3pro:plugins:updated", bundles);
    return bundles;
  });

  ipcMain.handle("t3pro:plugins:setSetting", (_e, payload: unknown) => {
    const p = payload as { pluginId?: unknown; key?: unknown; value?: unknown } | null;
    if (!p || typeof p.pluginId !== "string" || typeof p.key !== "string") return false;
    pluginManager.setPluginSetting(p.pluginId, p.key, p.value);
    return true;
  });

  ipcMain.handle("t3pro:plugins:rpc", async (_e, payload: unknown) => {
    const p = payload as { pluginId?: unknown; method?: unknown; payload?: unknown } | null;
    if (!p || typeof p.pluginId !== "string" || typeof p.method !== "string") {
      throw new Error("Invalid RPC payload");
    }
    return pluginManager.invokeRpc(`${p.pluginId}.${p.method}`, p.payload);
  });

  ipcMain.handle("t3pro:plugins:openFolder", async () => {
    const dir = pluginManager.getPluginsDir();
    if (electron.shell) await electron.shell.openPath(dir);
    return dir;
  });

  ipcMain.handle("t3pro:plugins:installArchive", async (_e, payload: unknown) => {
    const p = payload as { path?: unknown } | null;
    if (!p || typeof p.path !== "string") throw new Error("Invalid archive path");
    const rec = pluginManager.installFromArchive(p.path);
    await pluginManager.loadPlugin(rec.manifest.id);
    const bundles = pluginManager.getRendererBundles();
    broadcastToRenderers(electron, "t3pro:plugins:updated", bundles);
    return bundles;
  });

  ipcMain.handle("t3pro:plugins:installGit", async (_e, payload: unknown) => {
    const p = payload as { url?: unknown } | null;
    if (!p || typeof p.url !== "string") throw new Error("Invalid git URL");
    const rec = await pluginManager.installFromGit(p.url);
    await pluginManager.loadPlugin(rec.manifest.id);
    const bundles = pluginManager.getRendererBundles();
    broadcastToRenderers(electron, "t3pro:plugins:updated", bundles);
    return bundles;
  });

  ipcMain.handle("t3pro:plugins:readReadme", async (_e, payload: unknown) => {
    const p = payload as { pluginId?: unknown } | null;
    if (!p || typeof p.pluginId !== "string") return "";
    const pluginsDir = path.resolve(pluginManager.getPluginsDir());
    const candidate = path.resolve(pluginsDir, p.pluginId, "README.md");
    const rel = path.relative(pluginsDir, candidate);
    if (rel && !rel.startsWith("..") && !path.isAbsolute(rel) && fs.existsSync(candidate)) {
      return fs.readFileSync(candidate, "utf8");
    }
    return "";
  });

  ipcMain.handle("t3pro:openExternal", async (_e, url: unknown) => {
    if (
      electron.shell &&
      typeof url === "string" &&
      (url.startsWith("https://") || url.startsWith("http://"))
    ) {
      await electron.shell.openExternal(url);
      return true;
    }
    return false;
  });

  ipcMain.handle("t3pro:checkUpdates", async () => {
    try {
      const repoSlug = config.get<string>("updater.repo", "N1N4U/t3pro");
      const res = await fetchFn(`https://github.com/${repoSlug}/releases/download/latest/latest.json`, {
        headers: { "User-Agent": "t3pro-updater" },
      });
      if (!res.ok) return { error: `HTTP ${res.status}` };
      return await res.json();
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  });

  ipcMain.handle("t3pro:hostUpdate:status", () => {
    const resourcesDir =
      (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath || path.dirname(electron.app.getAppPath());
    const pending = findPendingHostUpdate(resourcesDir);
    if (!pending) return { available: false };
    return {
      available: true,
      fileName: pending.fileName,
      zipPath: pending.zipPath,
    };
  });

  ipcMain.handle("t3pro:hostUpdate:apply", () => {
    const resourcesDir =
      (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath || path.dirname(electron.app.getAppPath());
    const pending = findPendingHostUpdate(resourcesDir);
    const appBundlePath = resolveAppBundleFromResources(resourcesDir);
    if (!pending || !appBundlePath) {
      return { ok: false, error: "No verified pending T3 Code update found." };
    }
    const homeDir = config.get<string>("paths.homeDir");
    const spawned = spawnPendingZipApplier({
      homeDir,
      parentPid: process.pid,
      zipPath: pending.zipPath,
      sha512: pending.sha512,
      appBundlePath,
    });
    if (!spawned) {
      return { ok: false, error: "Failed to start detached host updater." };
    }
    setTimeout(() => electron.app.quit?.(), 150);
    return { ok: true, fileName: pending.fileName };
  });

  ipcMain.handle("t3pro:workspace:emit", (_e, payload: unknown) => {
    const p = payload as { event?: unknown; payload?: unknown } | null;
    if (p && typeof p.event === "string") {
      pluginManager.events.emit(p.event, p.payload);
    }
    return true;
  });

  // Native workspace FS IPCs (replaces patched Server WorkspaceFileSystem RPCs)
  ipcMain.handle("t3pro:fs:createFile", (_e, payload: unknown) =>
    createFile(payload as { cwd: string; relativePath: string; contents?: string }),
  );
  ipcMain.handle("t3pro:fs:createDirectory", (_e, payload: unknown) =>
    createDirectory(payload as { cwd: string; relativePath: string }),
  );
  ipcMain.handle("t3pro:fs:deleteEntry", (_e, payload: unknown) =>
    deleteEntry(payload as { cwd: string; relativePath: string; recursive?: boolean }),
  );
  ipcMain.handle("t3pro:fs:renameEntry", (_e, payload: unknown) =>
    renameEntry(payload as { cwd: string; oldRelativePath: string; newRelativePath: string }),
  );
  ipcMain.handle("t3pro:fs:getTreeMarkdown", (_e, payload: unknown) =>
    getTreeMarkdown(payload as { cwd: string; subPath?: string; maxDepth?: number; includeIgnored?: boolean }),
  );

  // Native OS notification IPC (replaces patched desktop notificationBadge.ts)
  ipcMain.handle("t3pro:notify:show", (_e, payload: unknown) => {
    const p = payload as {
      title?: string;
      body?: string;
      silent?: boolean;
      threadId?: string;
      environmentId?: string;
      category?: string;
    } | null;
    if (!p || typeof p.title !== "string" || typeof p.body !== "string") return false;
    if (!electron.Notification?.isSupported()) return false;

    const notification = new electron.Notification({
      title: p.title,
      body: p.body,
      silent: p.silent === true,
    });
    notification.on("click", () => {
      const targetWindow = electron.BrowserWindow.getAllWindows().find((w) => !w.isDestroyed());
      if (targetWindow) {
        if (targetWindow.isMinimized()) targetWindow.restore();
        targetWindow.show();
        electron.app.focus({ steal: true });
        if (process.platform === "win32") {
          targetWindow.setAlwaysOnTop(true);
          targetWindow.focus();
          targetWindow.setAlwaysOnTop(false);
        } else {
          targetWindow.focus();
        }
        targetWindow.webContents.send("t3pro:event", {
          channel: "t3pro:notify:click",
          payload: {
            ...(p.threadId ? { threadId: p.threadId } : {}),
            ...(p.environmentId ? { environmentId: p.environmentId } : {}),
            ...(p.category ? { category: p.category } : {}),
          },
        });
      }
    });
    notification.show();
    return true;
  });

  // Forward PluginManager host events to renderer windows
  pluginManager.events.on("t3pro.plugins_changed", (bundles) => {
    broadcastToRenderers(electron, "t3pro:plugins:updated", bundles);
  });
  pluginManager.events.on("t3pro.plugin_event", (data) => {
    broadcastToRenderers(electron, "t3pro:plugin:event", data);
  });
  pluginManager.events.on("t3pro.plugin_faulted", (data) => {
    broadcastToRenderers(electron, "t3pro:plugin:fault", data);
  });
  pluginManager.events.on("t3pro.plugin_notify", (data) => {
    broadcastToRenderers(electron, "t3pro:plugin:notify", data);
  });

  config.reload();
}
