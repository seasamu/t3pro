import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import type * as FsModule from "node:fs";
import { createLogger } from "../core/logger.js";
import { atomicRestoreOriginalBundleSync } from "../patcher/asarPatcher.js";
import { findPendingHostUpdate, resolveAppBundleFromResources } from "../patcher/hostUpdater.js";
import { inspectInstallationPath } from "../patcher/locator.js";
import { isT3ProStubAsar, writeStubAsar } from "../patcher/stubAsar.js";
import type { ElectronModule } from "./electronTypes.js";

const log = createLogger("update-persistence");

function getOriginalFs(): typeof FsModule {
  try {
    const req = createRequire(typeof __filename !== "undefined" ? __filename : import.meta.url);
    return req("original-fs") as typeof FsModule;
  } catch {
    const req = createRequire(typeof __filename !== "undefined" ? __filename : import.meta.url);
    return req("node:fs") as typeof FsModule;
  }
}

export function spawnUpdateWatcher(options: {
  resourcesDir: string;
  homeDir: string;
  parentPid: number;
  prevAsarSize?: number;
  prevAsarMtimeMs?: number;
}): boolean {
  try {
    const watcherScript = path.join(options.homeDir, "dist", "updateWatcher.cjs");
    if (!fs.existsSync(watcherScript)) {
      log.warn("updateWatcher.cjs not found; skipping detached watcher spawn", { watcherScript });
      return false;
    }

    const env = { ...process.env, ELECTRON_RUN_AS_NODE: "1" };

    const child = spawn(
      process.execPath,
      [
        watcherScript,
        String(options.parentPid),
        options.resourcesDir,
        options.homeDir,
        String(options.prevAsarSize ?? 0),
        String(options.prevAsarMtimeMs ?? 0),
      ],
      {
        detached: true,
        stdio: "ignore",
        env,
      },
    );
    child.unref();
    log.info("Spawned detached post-update watcher", {
      pid: child.pid,
      parentPid: options.parentPid,
      resourcesDir: options.resourcesDir,
    });
    return true;
  } catch (err) {
    log.error("Failed to spawn update watcher", { error: String(err) });
    return false;
  }
}

export function spawnPendingZipApplier(options: {
  homeDir: string;
  parentPid: number;
  zipPath: string;
  sha512: string;
  appBundlePath: string;
}): boolean {
  try {
    const watcherScript = path.join(options.homeDir, "dist", "updateWatcher.cjs");
    if (!fs.existsSync(watcherScript)) {
      log.warn("updateWatcher.cjs not found; cannot apply pending zip", { watcherScript });
      return false;
    }

    const env = { ...process.env, ELECTRON_RUN_AS_NODE: "1" };
    const child = spawn(
      process.execPath,
      [
        watcherScript,
        "--apply-zip",
        String(options.parentPid),
        options.homeDir,
        options.zipPath,
        options.sha512,
        options.appBundlePath,
      ],
      {
        detached: true,
        stdio: "ignore",
        env,
      },
    );
    child.unref();
    log.info("Spawned detached pending-zip updater", {
      pid: child.pid,
      zipPath: options.zipPath,
      appBundlePath: options.appBundlePath,
    });
    return true;
  } catch (err) {
    log.error("Failed to spawn pending-zip updater", { error: String(err) });
    return false;
  }
}

function drainLocalProxyFeed(feedUrl: string, headers?: Record<string, string>): Promise<void> {
  return new Promise((resolve) => {
    const req = http.get(feedUrl, { headers }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => {
        body += chunk;
      });
      res.on("end", () => {
        try {
          const parsed = JSON.parse(body) as { url?: unknown };
          if (typeof parsed.url === "string" && parsed.url.startsWith("http://127.0.0.1")) {
            const zipReq = http.get(parsed.url, { headers }, (zipRes) => {
              zipRes.resume();
              zipRes.on("end", resolve);
              zipRes.on("error", () => resolve());
            });
            zipReq.on("error", () => resolve());
            return;
          }
        } catch {
          // Ignore parse errors
        }
        resolve();
      });
    });
    req.on("error", () => resolve());
  });
}

/**
 * Manages atomic restoration and autonomous re-patching across official T3 Code desktop updates.
 */
export function registerUpdatePersistence(electron: ElectronModule, resourcesDir: string, homeDir: string): void {
  if (process.env.T3PRO_DISABLE_UPDATE_PERSISTENCE === "1") return;

  let updateRestorationExecuted = false;
  let pendingZipHandled = false;
  let localProxyFeedUrl: string | null = null;
  let localProxyHeaders: Record<string, string> | undefined;

  const prepareForOfficialUpdate = () => {
    if (updateRestorationExecuted) return;
    updateRestorationExecuted = true;

    if (process.platform === "darwin") {
      const pending = findPendingHostUpdate(resourcesDir);
      const appBundlePath = resolveAppBundleFromResources(resourcesDir);
      if (pending && appBundlePath) {
        log.info("Applying verified pending host update via detached updater", {
          fileName: pending.fileName,
          appBundlePath,
        });
        const spawned = spawnPendingZipApplier({
          homeDir,
          parentPid: process.pid,
          zipPath: pending.zipPath,
          sha512: pending.sha512,
          appBundlePath,
        });
        if (spawned) {
          pendingZipHandled = true;
          electron.app.quit?.();
          return;
        }
      }
    }

    log.info("Preparing stock bundle and spawning watcher for official update", { resourcesDir });

    let prevAsarSize = 0;
    let prevAsarMtimeMs = 0;
    try {
      const installation = inspectInstallationPath(resourcesDir);
      if (installation) {
        atomicRestoreOriginalBundleSync(installation);
        if (installation.appAsarPath && fs.existsSync(installation.appAsarPath)) {
          const stat = fs.statSync(installation.appAsarPath);
          prevAsarSize = stat.size;
          prevAsarMtimeMs = stat.mtimeMs;
        }
      }
    } catch (err) {
      log.error("Failed during atomic update restoration", { error: String(err) });
    }

    spawnUpdateWatcher({
      resourcesDir,
      homeDir,
      parentPid: process.pid,
      prevAsarSize,
      prevAsarMtimeMs,
    });
  };

  // 1. Hook electron.autoUpdater (macOS Squirrel.Mac / MacUpdater proxy)
  const autoUpdater = electron.autoUpdater;
  if (autoUpdater) {
    const origSetFeedURL = autoUpdater.setFeedURL?.bind(autoUpdater);
    if (typeof origSetFeedURL === "function") {
      autoUpdater.setFeedURL = function patchedSetFeedURL(options: { url: string; headers?: Record<string, string> }) {
        if (typeof options?.url === "string" && options.url.startsWith("http://127.0.0.1")) {
          localProxyFeedUrl = options.url;
          localProxyHeaders = options.headers;
        } else {
          localProxyFeedUrl = null;
          localProxyHeaders = undefined;
        }
        return origSetFeedURL(options);
      };
    }

    const origCheckForUpdates = autoUpdater.checkForUpdates?.bind(autoUpdater);
    if (typeof origCheckForUpdates === "function") {
      autoUpdater.checkForUpdates = function patchedCheckForUpdates() {
        if (process.platform === "darwin" && localProxyFeedUrl && findPendingHostUpdate(resourcesDir)) {
          const proxyUrl = localProxyFeedUrl;
          const headers = localProxyHeaders;
          log.info("Bypassing Squirrel.Mac SecCodeCopySelf check; pending zip verified locally");
          void drainLocalProxyFeed(proxyUrl, headers).then(() => {
            autoUpdater.emit?.("update-downloaded");
          });
          return;
        }
        return origCheckForUpdates();
      };
    }

    const origQuitAndInstall = autoUpdater.quitAndInstall?.bind(autoUpdater);
    if (typeof origQuitAndInstall === "function") {
      autoUpdater.quitAndInstall = function patchedQuitAndInstall(...args: unknown[]) {
        prepareForOfficialUpdate();
        if (pendingZipHandled) {
          return;
        }
        return (origQuitAndInstall as (...a: unknown[]) => void)(...args);
      };
    }

    autoUpdater.on("before-quit-for-update", () => {
      prepareForOfficialUpdate();
    });
  }

  // 2. Windows and Linux in-place update handler
  if (process.platform === "win32" || process.platform === "linux") {
    const repatchIfNeeded = () => {
      try {
        const ofs = getOriginalFs();
        const appAsar = path.join(resourcesDir, "app.asar");
        const origAsar = path.join(resourcesDir, "_app.asar");
        if (!ofs.existsSync(appAsar) || isT3ProStubAsar(appAsar)) return;

        const appUnpacked = `${appAsar}.unpacked`;
        const origUnpacked = `${origAsar}.unpacked`;
        const stubTmp = `${appAsar}.t3pro-stub-tmp`;

        if (ofs.existsSync(origAsar)) ofs.rmSync(origAsar, { force: true });
        if (ofs.existsSync(origUnpacked)) ofs.rmSync(origUnpacked, { recursive: true, force: true });

        ofs.renameSync(appAsar, origAsar);
        if (ofs.existsSync(appUnpacked)) {
          ofs.renameSync(appUnpacked, origUnpacked);
        }

        writeStubAsar(stubTmp, {
          entryCode: `const path=require("node:path"),os=require("node:os");require(path.join(process.env.T3PRO_HOME||${JSON.stringify(homeDir)}||path.join(os.homedir(),".t3pro"),"dist","patcher.js"));\n`,
          packageName: "t3code",
        });
        ofs.renameSync(stubTmp, appAsar);
      } catch {
        // Best-effort persistence across host auto-updates
      }
    };

    electron.app.on("before-quit", repatchIfNeeded);
  }
}
