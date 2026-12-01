import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {
  backupMacSignature,
  getBackupDir,
  refreshMacSignatureIfNeeded,
} from "../patcher/asarPatcher.js";
import { applyHostUpdateFromZip } from "../patcher/hostUpdater.js";
import { inspectInstallationPath } from "../patcher/locator.js";
import { isT3ProStubAsar, writeStubAsar } from "../patcher/stubAsar.js";

function getLogFile(homeDir: string): string {
  const dir = path.join(homeDir, "logs");
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch {}
  return path.join(dir, "update-watcher.log");
}

function appendLog(homeDir: string, message: string, meta?: Record<string, unknown>): void {
  const file = getLogFile(homeDir);
  const line = `[${new Date().toISOString()}] ${message} ${meta ? JSON.stringify(meta) : ""}\n`;
  try {
    fs.appendFileSync(file, line, "utf8");
  } catch {}
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitForParentExit(parentPid: number, homeDir: string): Promise<void> {
  if (parentPid <= 0) return;
  const startWait = Date.now();
  while (Date.now() - startWait < 30_000) {
    try {
      process.kill(parentPid, 0);
      await sleep(250);
    } catch {
      appendLog(homeDir, "Parent process has exited", { parentPid });
      return;
    }
  }
}

async function runApplyZipMode(args: string[]): Promise<void> {
  const parentPid = parseInt(args[0] || "0", 10);
  const homeDir = args[1] ? path.resolve(args[1]) : "";
  const zipPath = args[2] ? path.resolve(args[2]) : "";
  const expectedSha512 = args[3] || "";
  const appBundlePath = args[4] ? path.resolve(args[4]) : "";

  appendLog(homeDir, "Watcher started in --apply-zip mode", {
    parentPid,
    zipPath,
    appBundlePath,
  });

  await waitForParentExit(parentPid, homeDir);
  await sleep(500);

  if (homeDir) {
    process.env.T3PRO_HOME = homeDir;
  }

  try {
    const res = await applyHostUpdateFromZip({
      zipPath,
      expectedSha512: expectedSha512 || undefined,
      appBundlePath,
      clearPendingCache: true,
    });
    appendLog(homeDir, "Applied pending zip update and re-patched T3 Pro", res);

    if (process.platform === "darwin" && fs.existsSync(appBundlePath)) {
      const child = spawn("open", ["-a", appBundlePath], {
        detached: true,
        stdio: "ignore",
      });
      child.unref();
      appendLog(homeDir, "Relaunched T3 Code", { appBundlePath });
    }
  } catch (err) {
    appendLog(homeDir, "Failed to apply pending zip update", { error: String(err) });
  }
}

export async function runUpdateWatcher(args: string[]): Promise<void> {
  if (args[0] === "--apply-zip") {
    await runApplyZipMode(args.slice(1));
    return;
  }

  const parentPid = parseInt(args[0] || "0", 10);
  const resourcesDir = args[1] ? path.resolve(args[1]) : "";
  const homeDir = args[2] ? path.resolve(args[2]) : "";
  const prevAsarSize = Number(args[3] || "0");
  const prevAsarMtimeMs = Number(args[4] || "0");

  if (!resourcesDir || !fs.existsSync(resourcesDir)) {
    appendLog(homeDir, "Invalid resourcesDir; exiting", { resourcesDir });
    return;
  }

  appendLog(homeDir, "Watcher started waiting for update lifecycle", {
    parentPid,
    resourcesDir,
    homeDir,
    prevAsarSize,
    prevAsarMtimeMs,
  });

  await waitForParentExit(parentPid, homeDir);

  // 2. Wait for ShipIt / Squirrel to replace app.asar with a *new* upstream build (up to 90 seconds)
  const appAsar = path.join(resourcesDir, "app.asar");
  const origAsar = path.join(resourcesDir, "_app.asar");
  const appUnpacked = `${appAsar}.unpacked`;
  const origUnpacked = `${origAsar}.unpacked`;
  const startWatcher = Date.now();
  let foundNewAsar = false;

  while (Date.now() - startWatcher < 90_000) {
    if (fs.existsSync(appAsar)) {
      try {
        const stat = fs.statSync(appAsar);
        const isDifferentFromPrev =
          (prevAsarSize === 0 && prevAsarMtimeMs === 0) ||
          stat.size !== prevAsarSize ||
          Math.abs(stat.mtimeMs - prevAsarMtimeMs) > 10;

        if (stat.size > 500_000 && !isT3ProStubAsar(appAsar) && isDifferentFromPrev) {
          foundNewAsar = true;
          appendLog(homeDir, "Detected newly installed upstream app.asar", {
            size: stat.size,
            mtimeMs: stat.mtimeMs,
          });
          break;
        }
      } catch {}
    }
    await sleep(350);
  }

  if (!foundNewAsar) {
    appendLog(homeDir, "Timeout waiting for new upstream app.asar; aborting auto-repatch");
    return;
  }

  await sleep(1000);

  // 3. Re-apply T3 Pro patch on the newly updated build
  try {
    const installation = inspectInstallationPath(resourcesDir);
    if (installation) {
      const backupDir = getBackupDir(installation);
      backupMacSignature(installation, backupDir, true);
    }

    if (fs.existsSync(origAsar)) {
      fs.rmSync(origAsar, { force: true });
    }
    if (fs.existsSync(origUnpacked)) {
      fs.rmSync(origUnpacked, { recursive: true, force: true });
    }

    fs.renameSync(appAsar, origAsar);
    if (fs.existsSync(appUnpacked)) {
      fs.renameSync(appUnpacked, origUnpacked);
    }

    const stubTmp = `${appAsar}.t3pro-stub-tmp`;
    const defaultHome = homeDir || path.join(process.env.HOME || "", ".t3pro");
    const entryCode = `// T3 Pro Stub Entry\nconst fs=require("node:fs"),path=require("node:path"),os=require("node:os");const h=process.env.T3PRO_HOME||${JSON.stringify(defaultHome)}||path.join(os.homedir(),".t3pro");const p=path.join(h,"dist","patcher.js");if(fs.existsSync(p)){require(p);}else{require("./_app.asar");}\n`;

    writeStubAsar(stubTmp, {
      entryCode,
      packageName: "t3code",
      stubMetadata: { autoRepatched: true, timestamp: new Date().toISOString() },
    });
    fs.renameSync(stubTmp, appAsar);
    appendLog(homeDir, "Successfully re-applied T3 Pro stub ASAR");

    if (installation) {
      refreshMacSignatureIfNeeded(installation, appAsar);
      appendLog(homeDir, "Refreshed macOS signature and ElectronAsarIntegrity");
    }

    appendLog(homeDir, "Autonomous re-patch completed successfully!");
  } catch (err) {
    appendLog(homeDir, "Error during autonomous re-patch", { error: String(err) });
  }
}

if (typeof require !== "undefined" && typeof module !== "undefined" && require.main === module) {
  void runUpdateWatcher(process.argv.slice(2));
}
