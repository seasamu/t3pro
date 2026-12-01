import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { config } from "../core/config.js";
import { createLogger } from "../core/logger.js";
import { fixOwnership } from "../core/ownership.js";
import {
  AppError,
  BadRequestError,
  ConflictError,
  ForbiddenError,
  InternalError,
  NotFoundError,
} from "../shared/errors/AppError.js";
import type { T3CodeInstallation } from "./locator.js";
import { isLegacyPatchedAsar, isT3ProStubAsar, readAsarHeader, writeStubAsar } from "./stubAsar.js";

const DEBUG = false;
const log = createLogger("patcher");

export interface PatchMarker {
  readonly t3proVersion: string;
  readonly patchedAt: string;
  readonly installationKind: T3CodeInstallation["kind"];
  readonly backupDir: string;
  readonly mode?: "vencord-stub" | "web-dist";
}

export interface PatchStatus {
  readonly patched: boolean;
  readonly marker: PatchMarker | null;
  readonly hasBackup: boolean;
}

const MARKER_FILENAME = ".t3pro-patched.json";
const WEB_INJECT_START = "<!-- T3PRO:START -->";
const WEB_INJECT_END = "<!-- T3PRO:END -->";

function computeBackupKey(rootDir: string): string {
  return crypto.createHash("sha256").update(path.resolve(rootDir)).digest("hex").slice(0, 12);
}

export function getBackupDir(installation: T3CodeInstallation): string {
  const backupsRoot = config.get<string>("paths.backupsDir");
  return path.join(backupsRoot, computeBackupKey(installation.rootDir));
}

function getOriginalAsarPath(appAsarPath: string): string {
  return path.join(path.dirname(appAsarPath), "_app.asar");
}

function buildInjectedWebSnippet(runtimeDirUrl: string): string {
  return [
    WEB_INJECT_START,
    `<script type="module" src="${runtimeDirUrl}/t3pro-client.js"></script>`,
    `<link rel="stylesheet" href="${runtimeDirUrl}/t3pro-styles.css" />`,
    WEB_INJECT_END,
  ].join("\n");
}

function injectHtml(html: string, snippet: string): string {
  const stripped = stripHtmlInjection(html);
  if (stripped.includes("</head>")) {
    return stripped.replace("</head>", `${snippet}\n</head>`);
  }
  if (stripped.includes("</body>")) {
    return stripped.replace("</body>", `${snippet}\n</body>`);
  }
  return `${stripped}\n${snippet}\n`;
}

function stripHtmlInjection(html: string): string {
  const startIdx = html.indexOf(WEB_INJECT_START);
  const endIdx = html.indexOf(WEB_INJECT_END);
  if (startIdx === -1 || endIdx === -1 || endIdx < startIdx) {
    return html;
  }
  const before = html.slice(0, startIdx).replace(/\s+$/, "");
  const after = html.slice(endIdx + WEB_INJECT_END.length).replace(/^\s+/, "");
  return `${before}\n${after}`;
}

function wrapRendererJsForBrowser(rawJs: string): string {
  const cleaned = rawJs.replace(/^\s*export\s*\{\s*\};?\s*$/gm, "");
  return `(() => {\n${cleaned}\n})();\n`;
}

function copyWebInjectedAssets(targetDir: string): void {
  const projectRoot = config.get<string>("paths.projectRoot");
  const distDir = path.join(projectRoot, "dist", "injected");
  const srcFallbackDir = path.join(projectRoot, "src", "injected");
  const sourceDir = fs.existsSync(distDir) ? distDir : srcFallbackDir;

  fs.mkdirSync(targetDir, { recursive: true });
  for (const fileName of ["t3pro-client.js", "t3pro-styles.css"]) {
    const srcFile = path.join(sourceDir, fileName);
    if (!fs.existsSync(srcFile)) continue;
    if (fileName === "t3pro-client.js") {
      fs.writeFileSync(
        path.join(targetDir, fileName),
        wrapRendererJsForBrowser(fs.readFileSync(srcFile, "utf8")),
        "utf8",
      );
    } else {
      fs.copyFileSync(srcFile, path.join(targetDir, fileName));
    }
  }
}

/**
 * Deploys T3 Pro's runtime bundles (`patcher.js`, `preload.js`, `renderer.js`, `renderer.css`)
 * into `~/.t3pro/dist/` so updates do not require touching `app.asar`.
 */
function deployRuntimeDist(homeDir: string): string {
  const projectRoot = config.get<string>("paths.projectRoot");
  const runtimeDistDir = path.join(homeDir, "dist");
  fs.mkdirSync(runtimeDistDir, { recursive: true });

  const distDir = path.join(projectRoot, "dist");
  const injectedDistDir = path.join(distDir, "injected");
  const srcInjectedDir = path.join(projectRoot, "src", "injected");

  for (const name of ["patcher.js", "preload.js", "updateWatcher.cjs"]) {
    const src = path.join(distDir, name);
    if (fs.existsSync(src)) {
      fs.copyFileSync(src, path.join(runtimeDistDir, name));
    }
  }

  const clientSrc = fs.existsSync(path.join(injectedDistDir, "t3pro-client.js"))
    ? path.join(injectedDistDir, "t3pro-client.js")
    : path.join(srcInjectedDir, "t3pro-client.js");
  if (fs.existsSync(clientSrc)) {
    fs.writeFileSync(
      path.join(runtimeDistDir, "renderer.js"),
      wrapRendererJsForBrowser(fs.readFileSync(clientSrc, "utf8")),
      "utf8",
    );
  }

  const cssSrc = fs.existsSync(path.join(injectedDistDir, "t3pro-styles.css"))
    ? path.join(injectedDistDir, "t3pro-styles.css")
    : path.join(srcInjectedDir, "t3pro-styles.css");
  if (fs.existsSync(cssSrc)) {
    fs.copyFileSync(cssSrc, path.join(runtimeDistDir, "renderer.css"));
  }

  const defaultSettings = path.join(projectRoot, "settings.json");
  if (fs.existsSync(defaultSettings)) {
    fs.copyFileSync(defaultSettings, path.join(runtimeDistDir, "settings.json"));
  }

  deployBundledPlugins(homeDir, projectRoot);

  return runtimeDistDir;
}

/**
 * Copies official bundled plugins from `<projectRoot>/plugins/*` into `~/.t3pro/plugins/`
 * (Vencord-style: all official plugins ship with the install, no remote store download needed).
 */
export function deployBundledPlugins(homeDir: string, projectRoot = config.get<string>("paths.projectRoot")): string[] {
  const srcPluginsDir = path.join(projectRoot, "plugins");
  const destPluginsDir = path.join(homeDir, "plugins");
  fs.mkdirSync(destPluginsDir, { recursive: true });
  if (!fs.existsSync(srcPluginsDir)) return [];

  const deployed: string[] = [];
  for (const entry of fs.readdirSync(srcPluginsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const srcPluginDir = path.join(srcPluginsDir, entry.name);
    if (!fs.existsSync(path.join(srcPluginDir, "plugin.json"))) continue;

    const destPluginDir = path.join(destPluginsDir, entry.name);
    fs.cpSync(srcPluginDir, destPluginDir, { recursive: true, force: true });
    deployed.push(entry.name);
  }
  return deployed;
}

function createStubEntryCode(defaultHomeDir: string): string {
  return `// T3 Pro Stub Entry (Vencord-style _app.asar redirect)
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const home = process.env.T3PRO_HOME || ${JSON.stringify(defaultHomeDir)} || path.join(os.homedir(), ".t3pro");
const patcherPath = path.join(home, "dist", "patcher.js");
if (fs.existsSync(patcherPath)) {
  require(patcherPath);
} else {
  const asarName = require.main && require.main.path && require.main.path.endsWith("app.asar") ? "_app.asar" : "app.asar";
  const origAsar = path.resolve(__dirname, "..", asarName);
  const origPkg = require(path.join(origAsar, "package.json"));
  const origMain = path.join(origAsar, origPkg.main);
  require("electron").app.setAppPath(origAsar);
  if (require.main) require.main.filename = origMain;
  require(origMain);
}
`;
}

export function resolveMacAppBundlePath(installation: T3CodeInstallation): string | null {
  if (os.platform() !== "darwin") return null;
  let cur = path.resolve(installation.resourcesDir);
  for (let i = 0; i < 4; i++) {
    if (cur.endsWith(".app")) return cur;
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return null;
}

export function backupMacSignature(
  installation: T3CodeInstallation,
  backupDir: string,
  force = false,
): boolean {
  if (os.platform() !== "darwin") return false;
  const appBundle = resolveMacAppBundlePath(installation);
  if (!appBundle || !fs.existsSync(appBundle)) return false;

  const sigBackupDir = path.join(backupDir, "mac_signature");
  if (fs.existsSync(sigBackupDir)) {
    if (!force) return false;
    fs.rmSync(sigBackupDir, { recursive: true, force: true });
  }

  try {
    fs.mkdirSync(sigBackupDir, { recursive: true });

    const plistPath = path.join(appBundle, "Contents", "Info.plist");
    if (fs.existsSync(plistPath)) {
      fs.copyFileSync(plistPath, path.join(sigBackupDir, "Info.plist"));
    }

    const codeSigPath = path.join(appBundle, "Contents", "_CodeSignature");
    if (fs.existsSync(codeSigPath)) {
      fs.cpSync(codeSigPath, path.join(sigBackupDir, "_CodeSignature"), { recursive: true });
    }

    const macosDir = path.join(appBundle, "Contents", "MacOS");
    if (fs.existsSync(macosDir)) {
      fs.cpSync(macosDir, path.join(sigBackupDir, "MacOS"), { recursive: true });
    }

    log.info("Backed up genuine macOS code signature and metadata", { sigBackupDir });
    return true;
  } catch (err) {
    log.warn("Failed to back up macOS signature files", { error: String(err) });
    return false;
  }
}

export function restoreMacSignature(installation: T3CodeInstallation, backupDir: string): boolean {
  if (os.platform() !== "darwin") return false;
  const appBundle = resolveMacAppBundlePath(installation);
  if (!appBundle || !fs.existsSync(appBundle)) return false;

  const sigBackupDir = path.join(backupDir, "mac_signature");
  if (!fs.existsSync(sigBackupDir)) return false;

  try {
    const plistBak = path.join(sigBackupDir, "Info.plist");
    const plistTarget = path.join(appBundle, "Contents", "Info.plist");
    if (fs.existsSync(plistBak)) {
      fs.copyFileSync(plistBak, plistTarget);
    }

    const codeSigBak = path.join(sigBackupDir, "_CodeSignature");
    const codeSigTarget = path.join(appBundle, "Contents", "_CodeSignature");
    if (fs.existsSync(codeSigBak)) {
      fs.rmSync(codeSigTarget, { recursive: true, force: true });
      fs.cpSync(codeSigBak, codeSigTarget, { recursive: true });
    }

    const macosBak = path.join(sigBackupDir, "MacOS");
    const macosTarget = path.join(appBundle, "Contents", "MacOS");
    if (fs.existsSync(macosBak)) {
      fs.rmSync(macosTarget, { recursive: true, force: true });
      fs.cpSync(macosBak, macosTarget, { recursive: true });
    }

    log.info("Restored genuine macOS code signature and metadata", { appBundle });
    return true;
  } catch (err) {
    log.warn("Failed to restore macOS signature files", { error: String(err) });
    return false;
  }
}

export function atomicRestoreOriginalBundleSync(installation: T3CodeInstallation): boolean {
  const backupDir = getBackupDir(installation);
  if (installation.kind !== "desktop-asar" || !installation.appAsarPath) return false;

  const appAsar = installation.appAsarPath;
  const origAsar = getOriginalAsarPath(appAsar);
  const appUnpacked = `${appAsar}.unpacked`;
  const origUnpacked = `${origAsar}.unpacked`;

  if (!fs.existsSync(origAsar)) {
    log.warn("Cannot atomically restore bundle: original _app.asar does not exist", { origAsar });
    return false;
  }

  try {
    fs.rmSync(appAsar, { force: true });
    fs.renameSync(origAsar, appAsar);
    if (fs.existsSync(origUnpacked)) {
      fs.rmSync(appUnpacked, { recursive: true, force: true });
      fs.renameSync(origUnpacked, appUnpacked);
    }

    if (os.platform() === "darwin") {
      restoreMacSignature(installation, backupDir);
    }

    log.info("Atomically restored stock app.asar and signature for update installation", { appAsar });
    return true;
  } catch (err) {
    log.error("Failed to atomically restore stock app bundle", { error: String(err) });
    return false;
  }
}

export function updateMacAsarIntegrityHash(appBundle: string, headerSha256: string): void {
  const plistPath = path.join(appBundle, "Contents", "Info.plist");
  if (!fs.existsSync(plistPath)) return;
  try {
    execFileSync(
      "/usr/libexec/PlistBuddy",
      ["-c", `Set :ElectronAsarIntegrity:Resources/app.asar:hash ${headerSha256}`, plistPath],
      { stdio: "ignore" },
    );
  } catch {
    // Key absent or PlistBuddy unavailable
  }
}

export function refreshMacSignatureIfNeeded(installation: T3CodeInstallation, asarPath?: string): void {
  const appBundle = resolveMacAppBundlePath(installation);
  if (!appBundle || !fs.existsSync(appBundle)) return;

  if (asarPath && fs.existsSync(asarPath)) {
    const headerInfo = readAsarHeader(asarPath);
    if (headerInfo) {
      updateMacAsarIntegrityHash(appBundle, headerInfo.headerSha256);
    }
  }

  try {
    execFileSync("xattr", ["-cr", appBundle], { stdio: "ignore" });
  } catch {
    // Ignore unsupported xattr errors
  }

  try {
    execFileSync("codesign", ["--force", "--sign", "-", appBundle], { stdio: "ignore" });
    log.info("Applied ad-hoc macOS code signature", { appBundle });
  } catch (err) {
    log.warn("Failed to ad-hoc re-sign macOS app bundle", { appBundle, error: String(err) });
  }
}

function rollbackRenames(renames: Array<{ from: string; to: string }>): void {
  for (const step of renames.reverse()) {
    try {
      if (fs.existsSync(step.to) && !fs.existsSync(step.from)) {
        fs.renameSync(step.to, step.from);
      }
    } catch {
      // Best-effort rollback
    }
  }
}

function restoreLegacyBackupIfNeeded(installation: T3CodeInstallation, backupDir: string): boolean {
  if (!installation.appAsarPath) return false;
  const legacyAppBak = path.join(backupDir, "app.asar.bak");
  if (!isLegacyPatchedAsar(installation.appAsarPath) || !fs.existsSync(legacyAppBak)) {
    return false;
  }

  const targetAsar = installation.appAsarPath;
  const targetUnpacked = `${targetAsar}.unpacked`;
  const backupUnpacked = `${legacyAppBak}.unpacked`;

  const tmpAsar = `${targetAsar}.t3pro-tmp`;
  const tmpUnpacked = `${tmpAsar}.unpacked`;
  fs.rmSync(tmpAsar, { force: true });
  fs.rmSync(tmpUnpacked, { recursive: true, force: true });

  fs.copyFileSync(legacyAppBak, tmpAsar);
  if (fs.existsSync(backupUnpacked)) {
    fs.cpSync(backupUnpacked, tmpUnpacked, { recursive: true, verbatimSymlinks: true });
  }
  fs.rmSync(targetAsar, { force: true });
  fs.renameSync(tmpAsar, targetAsar);
  if (fs.existsSync(tmpUnpacked)) {
    fs.rmSync(targetUnpacked, { recursive: true, force: true });
    fs.renameSync(tmpUnpacked, targetUnpacked);
  }

  const legacyServerBak = path.join(backupDir, "server.asar.bak");
  if (installation.serverAsarPath && fs.existsSync(legacyServerBak)) {
    const srvTmp = `${installation.serverAsarPath}.t3pro-tmp`;
    fs.copyFileSync(legacyServerBak, srvTmp);
    fs.rmSync(installation.serverAsarPath, { force: true });
    fs.renameSync(srvTmp, installation.serverAsarPath);
    const srvUnpackedBak = `${legacyServerBak}.unpacked`;
    if (fs.existsSync(srvUnpackedBak)) {
      const srvUnpacked = `${installation.serverAsarPath}.unpacked`;
      fs.rmSync(srvUnpacked, { recursive: true, force: true });
      fs.cpSync(srvUnpackedBak, srvUnpacked, { recursive: true, verbatimSymlinks: true });
    }
  }

  return true;
}

export async function getPatchStatus(installation: T3CodeInstallation): Promise<PatchStatus> {
  const backupDir = getBackupDir(installation);
  const markerPath = path.join(backupDir, MARKER_FILENAME);

  let isTargetPatched = false;
  let hasBackup = false;

  if (installation.kind === "desktop-asar" && installation.appAsarPath) {
    const origAsarPath = getOriginalAsarPath(installation.appAsarPath);
    isTargetPatched =
      isT3ProStubAsar(installation.appAsarPath) || isLegacyPatchedAsar(installation.appAsarPath);
    hasBackup =
      fs.existsSync(origAsarPath) || fs.existsSync(path.join(backupDir, "app.asar.bak"));
  } else if (installation.kind === "web-dist" && installation.webIndexPath) {
    isTargetPatched = isWebDistPatched(installation.webIndexPath);
    hasBackup = fs.existsSync(path.join(backupDir, "index.html.bak"));
  }

  if (!isTargetPatched) {
    return { patched: false, marker: null, hasBackup };
  }

  const marker = fs.existsSync(markerPath)
    ? (JSON.parse(fs.readFileSync(markerPath, "utf8")) as PatchMarker)
    : null;
  return { patched: true, marker, hasBackup };
}

function isWebDistPatched(webIndexPath: string): boolean {
  if (!fs.existsSync(webIndexPath)) return false;
  try {
    return fs.readFileSync(webIndexPath, "utf8").includes(WEB_INJECT_START);
  } catch {
    return false;
  }
}

export async function installPatch(
  installation: T3CodeInstallation,
  onProgress?: (percent: number, label: string) => void,
): Promise<PatchMarker> {
  const homeDir = config.get<string>("paths.homeDir");
  const backupDir = getBackupDir(installation);
  fs.mkdirSync(backupDir, { recursive: true });
  const version = config.get<string>("app.version", "0.1.0");
  onProgress?.(10, "Preparing T3 Pro runtime");

  try {
    deployRuntimeDist(homeDir);
    onProgress?.(35, "Deployed runtime to ~/.t3pro/dist");

    let mode: PatchMarker["mode"] = "vencord-stub";

    if (installation.kind === "desktop-asar" && installation.appAsarPath) {
      const appAsar = installation.appAsarPath;
      const origAsar = getOriginalAsarPath(appAsar);
      const appUnpacked = `${appAsar}.unpacked`;
      const origUnpacked = `${origAsar}.unpacked`;

      // Migrate seamlessly if upgrading from a legacy repacked install
      restoreLegacyBackupIfNeeded(installation, backupDir);

      if (!isT3ProStubAsar(appAsar)) {
        backupMacSignature(installation, backupDir, true);
      }

      const renames: Array<{ from: string; to: string }> = [];
      const stubTmp = `${appAsar}.t3pro-stub-tmp`;
      fs.rmSync(stubTmp, { force: true });

      try {
        if (!isT3ProStubAsar(appAsar)) {
          if (fs.existsSync(origAsar)) {
            fs.rmSync(origAsar, { force: true });
          }
          if (fs.existsSync(origUnpacked)) {
            fs.rmSync(origUnpacked, { recursive: true, force: true });
          }

          onProgress?.(55, "Renaming app.asar -> _app.asar");
          fs.renameSync(appAsar, origAsar);
          renames.push({ from: appAsar, to: origAsar });

          if (fs.existsSync(appUnpacked)) {
            fs.renameSync(appUnpacked, origUnpacked);
            renames.push({ from: appUnpacked, to: origUnpacked });
          }
        } else {
          onProgress?.(55, "Updating stub app.asar");
        }

        onProgress?.(78, "Writing lightweight stub app.asar");
        writeStubAsar(stubTmp, {
          entryCode: createStubEntryCode(homeDir),
          packageName: "t3code",
          stubMetadata: { version },
        });
        fs.rmSync(appAsar, { force: true });
        fs.renameSync(stubTmp, appAsar);
      } catch (err) {
        fs.rmSync(stubTmp, { force: true });
        rollbackRenames(renames);
        throw err;
      }

      onProgress?.(92, "Finalizing platform signature");
      refreshMacSignatureIfNeeded(installation, appAsar);
    } else if (installation.kind === "web-dist" && installation.webIndexPath) {
      mode = "web-dist";
      const indexBackupPath = path.join(backupDir, "index.html.bak");
      if (!fs.existsSync(indexBackupPath)) {
        fs.copyFileSync(installation.webIndexPath, indexBackupPath);
        log.info("Backed up original index.html", { indexBackupPath });
      }
      onProgress?.(55, "Injecting T3 Pro web runtime");

      const webDir = path.dirname(installation.webIndexPath);
      const runtimeDir = path.join(webDir, "t3pro-runtime");
      copyWebInjectedAssets(runtimeDir);

      const originalHtml = fs.readFileSync(indexBackupPath, "utf8");
      const updatedHtml = injectHtml(originalHtml, buildInjectedWebSnippet("./t3pro-runtime"));
      fs.writeFileSync(installation.webIndexPath, updatedHtml, "utf8");
    } else {
      throw new BadRequestError("Unsupported installation kind", "PATCH_001");
    }

    const marker: PatchMarker = {
      t3proVersion: version,
      patchedAt: new Date().toISOString(),
      installationKind: installation.kind,
      backupDir,
      mode,
    };
    fs.writeFileSync(path.join(backupDir, MARKER_FILENAME), `${JSON.stringify(marker, null, 2)}\n`, "utf8");
    fixOwnership(homeDir);
    onProgress?.(100, "T3 Pro patch applied");
    log.info("T3 Pro patch installed successfully", { rootDir: installation.rootDir, version, mode });
    return marker;
  } catch (error) {
    if (DEBUG) log.debug("Install patch error", { error: String(error) });
    if (error instanceof AppError) throw error;
    const code = (error as NodeJS.ErrnoException | undefined)?.code;
    if (code === "EACCES" || (code === "EPERM" && os.platform() !== "win32")) {
      throw new ForbiddenError(
        `Permission denied writing to ${installation.resourcesDir}. Re-run with elevated permissions (sudo) or fix directory ownership.`,
        "PATCH_PERM",
      );
    }
    if (code === "EBUSY" || code === "EPERM") {
      throw new ConflictError(
        "T3 Code is currently running and locking app.asar. Close T3 Code completely, then re-run install.",
        "PATCH_LOCKED",
        error,
      );
    }
    throw new InternalError("Failed to install T3 Pro patch", "PATCH_002", error);
  }
}

export async function uninstallPatch(
  installation: T3CodeInstallation,
  options: { keepConfig: boolean },
): Promise<void> {
  const backupDir = getBackupDir(installation);

  if (installation.kind === "desktop-asar" && installation.appAsarPath) {
    const appAsar = installation.appAsarPath;
    const origAsar = getOriginalAsarPath(appAsar);
    const appUnpacked = `${appAsar}.unpacked`;
    const origUnpacked = `${origAsar}.unpacked`;

    if (fs.existsSync(origAsar)) {
      if (!isT3ProStubAsar(appAsar) && fs.existsSync(appAsar)) {
        log.warn("app.asar is no longer a T3 Pro stub (likely updated by T3 Code); cleaning stale _app.asar without downgrading");
        fs.rmSync(origAsar, { force: true });
        fs.rmSync(origUnpacked, { recursive: true, force: true });
      } else {
        const renames: Array<{ from: string; to: string }> = [];
        try {
          fs.rmSync(appAsar, { force: true });
          fs.renameSync(origAsar, appAsar);
          renames.push({ from: origAsar, to: appAsar });
          if (fs.existsSync(origUnpacked)) {
            fs.rmSync(appUnpacked, { recursive: true, force: true });
            fs.renameSync(origUnpacked, appUnpacked);
            renames.push({ from: origUnpacked, to: appUnpacked });
          }
        } catch (err) {
          rollbackRenames(renames);
          throw err;
        }
        const restoredSig = restoreMacSignature(installation, backupDir);
        if (!restoredSig) {
          refreshMacSignatureIfNeeded(installation, appAsar);
        }
      }
    } else if (isLegacyPatchedAsar(appAsar)) {
      const restored = restoreLegacyBackupIfNeeded(installation, backupDir);
      if (!restored) {
        throw new NotFoundError("No _app.asar or legacy app.asar backup found to restore", "UNINSTALL_001");
      }
      const restoredSig = restoreMacSignature(installation, backupDir);
      if (!restoredSig) {
        refreshMacSignatureIfNeeded(installation, appAsar);
      }
    } else if (isT3ProStubAsar(appAsar)) {
      throw new NotFoundError("Original _app.asar missing; cannot restore stub app.asar", "UNINSTALL_001");
    } else {
      log.warn("app.asar is already unpatched; skipping restore");
    }
  } else if (installation.kind === "web-dist" && installation.webIndexPath) {
    const indexBackupPath = path.join(backupDir, "index.html.bak");
    if (fs.existsSync(indexBackupPath)) {
      fs.copyFileSync(indexBackupPath, installation.webIndexPath);
    } else {
      const current = fs.readFileSync(installation.webIndexPath, "utf8");
      fs.writeFileSync(installation.webIndexPath, stripHtmlInjection(current), "utf8");
    }
    const runtimeDir = path.join(path.dirname(installation.webIndexPath), "t3pro-runtime");
    fs.rmSync(runtimeDir, { recursive: true, force: true });
  }

  const markerPath = path.join(backupDir, MARKER_FILENAME);
  if (fs.existsSync(markerPath)) {
    fs.rmSync(markerPath, { force: true });
  }

  if (!options.keepConfig) {
    const homeDir = config.get<string>("paths.homeDir");
    fs.rmSync(homeDir, { recursive: true, force: true });
    log.info("Uninstalled T3 Pro and removed saved config/plugins", { homeDir });
  } else {
    fixOwnership(config.get<string>("paths.homeDir"));
    log.info("Uninstalled T3 Pro patches while preserving saved config/plugins");
  }
}
