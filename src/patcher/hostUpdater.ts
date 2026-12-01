import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createLogger } from "../core/logger.js";
import { installPatch, resolveMacAppBundlePath } from "./asarPatcher.js";
import { inspectInstallationPath } from "./locator.js";

const log = createLogger("host-updater");

export interface PendingHostUpdate {
  readonly fileName: string;
  readonly zipPath: string;
  readonly sha512: string;
  readonly cacheDir: string;
  readonly updaterCacheDirName: string;
}

/**
 * Reads `updaterCacheDirName` from `Resources/app-update.yml` (defaults to `t3code-updater`).
 */
export function readUpdaterCacheDirName(resourcesDir: string): string {
  const ymlPath = path.join(resourcesDir, "app-update.yml");
  if (!fs.existsSync(ymlPath)) return "t3code-updater";
  try {
    const content = fs.readFileSync(ymlPath, "utf8");
    const match = /^updaterCacheDirName:\s*(.+)$/m.exec(content);
    if (match?.[1]) {
      return match[1].trim().replace(/^["']|["']$/g, "");
    }
  } catch {
    // Fall back to default
  }
  return "t3code-updater";
}

export function getUpdaterCacheDir(resourcesDir: string): string {
  const dirName = readUpdaterCacheDirName(resourcesDir);
  if (os.platform() === "darwin") {
    return path.join(os.homedir(), "Library", "Caches", dirName);
  }
  if (os.platform() === "win32") {
    return path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"), dirName);
  }
  return path.join(process.env.XDG_CACHE_HOME || path.join(os.homedir(), ".cache"), dirName);
}

/**
 * Computes base64-encoded SHA-512 digest of a file (matching electron-builder's `update-info.json`).
 */
export function computeFileSha512Base64(filePath: string): string {
  const hash = crypto.createHash("sha512");
  const fd = fs.openSync(filePath, "r");
  try {
    const buf = Buffer.allocUnsafe(1024 * 1024);
    let bytesRead = 0;
    while ((bytesRead = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
      hash.update(bytesRead === buf.length ? buf : buf.subarray(0, bytesRead));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest("base64");
}

/**
 * Checks if electron-updater has a verified pending `.zip` update waiting in the local cache.
 */
export function findPendingHostUpdate(resourcesDir: string): PendingHostUpdate | null {
  const updaterCacheDirName = readUpdaterCacheDirName(resourcesDir);
  const cacheDir = getUpdaterCacheDir(resourcesDir);
  const pendingDir = path.join(cacheDir, "pending");
  const infoPath = path.join(pendingDir, "update-info.json");
  if (!fs.existsSync(infoPath)) return null;

  try {
    const raw = JSON.parse(fs.readFileSync(infoPath, "utf8")) as {
      fileName?: unknown;
      sha512?: unknown;
    };
    if (typeof raw.fileName !== "string" || typeof raw.sha512 !== "string" || !raw.fileName.endsWith(".zip")) {
      return null;
    }

    const zipPath = path.resolve(pendingDir, raw.fileName);
    const rel = path.relative(pendingDir, zipPath);
    if (!rel || rel.startsWith("..") || path.isAbsolute(rel) || !fs.existsSync(zipPath)) {
      return null;
    }

    const actualSha512 = computeFileSha512Base64(zipPath);
    if (actualSha512 !== raw.sha512) {
      log.warn("Pending update zip failed SHA-512 check", { zipPath });
      return null;
    }

    return {
      fileName: raw.fileName,
      zipPath,
      sha512: raw.sha512,
      cacheDir,
      updaterCacheDirName,
    };
  } catch (err) {
    log.warn("Failed to inspect pending host update", { error: String(err) });
    return null;
  }
}

function findExtractedAppBundle(dir: string): string | null {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory() && entry.name.endsWith(".app")) {
      return path.join(dir, entry.name);
    }
  }
  return null;
}

/**
 * Verifies, extracts, and atomically swaps a pending official macOS `.zip` update into `appBundlePath`,
 * then re-applies the T3 Pro patch and cleans the pending cache.
 */
export async function applyHostUpdateFromZip(options: {
  zipPath: string;
  expectedSha512?: string;
  appBundlePath: string;
  clearPendingCache?: boolean;
}): Promise<{ appBundlePath: string; patchedVersion: string }> {
  if (os.platform() !== "darwin") {
    throw new Error("Host zip updates are currently supported on macOS only.");
  }

  const { zipPath, expectedSha512, appBundlePath } = options;
  if (!fs.existsSync(zipPath)) {
    throw new Error(`Update archive not found: ${zipPath}`);
  }

  if (expectedSha512) {
    const actualSha512 = computeFileSha512Base64(zipPath);
    if (actualSha512 !== expectedSha512) {
      throw new Error(`SHA-512 mismatch for ${path.basename(zipPath)}`);
    }
  }

  const stagingDir = fs.mkdtempSync(path.join(os.tmpdir(), "t3pro-host-update-"));
  const backupOldApp = `${appBundlePath}.t3pro-old`;

  try {
    execFileSync("ditto", ["-xk", zipPath, stagingDir], { stdio: "ignore" });

    const extractedApp = findExtractedAppBundle(stagingDir);
    if (!extractedApp) {
      throw new Error("No .app bundle found inside extracted update archive.");
    }

    // Verify the official app bundle's Apple Developer ID signature before touching /Applications
    execFileSync("codesign", ["-v", "--deep", "--strict", extractedApp], { stdio: "ignore" });

    fs.rmSync(backupOldApp, { recursive: true, force: true });
    if (fs.existsSync(appBundlePath)) {
      fs.renameSync(appBundlePath, backupOldApp);
    }

    try {
      fs.renameSync(extractedApp, appBundlePath);
    } catch (swapErr) {
      // Fall back to ditto if stagingDir is on a different filesystem from /Applications
      try {
        execFileSync("ditto", [extractedApp, appBundlePath], { stdio: "ignore" });
      } catch {
        if (fs.existsSync(backupOldApp) && !fs.existsSync(appBundlePath)) {
          fs.renameSync(backupOldApp, appBundlePath);
        }
        throw swapErr;
      }
    }

    fs.rmSync(backupOldApp, { recursive: true, force: true });

    const installation = inspectInstallationPath(appBundlePath);
    if (!installation) {
      throw new Error(`Could not inspect updated app bundle at ${appBundlePath}`);
    }

    const marker = await installPatch(installation);
    log.info("Applied host update and re-patched T3 Pro", {
      appBundlePath,
      t3proVersion: marker.t3proVersion,
    });

    if (options.clearPendingCache !== false) {
      const pendingDir = path.dirname(zipPath);
      if (path.basename(pendingDir) === "pending") {
        fs.rmSync(pendingDir, { recursive: true, force: true });
      }
    }

    return { appBundlePath, patchedVersion: marker.t3proVersion };
  } finally {
    fs.rmSync(stagingDir, { recursive: true, force: true });
  }
}

export function resolveAppBundleFromResources(resourcesDir: string): string | null {
  const installation = inspectInstallationPath(resourcesDir);
  return installation ? resolveMacAppBundlePath(installation) : null;
}
