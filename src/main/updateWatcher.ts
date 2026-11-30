import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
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

export async function runUpdateWatcher(args: string[]): Promise<void> {
  const parentPid = parseInt(args[0] || "0", 10);
  const resourcesDir = args[1] ? path.resolve(args[1]) : "";
  const homeDir = args[2] ? path.resolve(args[2]) : "";

  if (!resourcesDir || !fs.existsSync(resourcesDir)) {
    appendLog(homeDir, "Invalid resourcesDir; exiting", { resourcesDir });
    return;
  }

  appendLog(homeDir, "Watcher started waiting for update lifecycle", { parentPid, resourcesDir, homeDir });

  // 1. Wait for parent PID to exit (up to 30 seconds)
  if (parentPid > 0) {
    const startWait = Date.now();
    while (Date.now() - startWait < 30_000) {
      try {
        process.kill(parentPid, 0);
        await sleep(250);
      } catch {
        appendLog(homeDir, "Parent process has exited", { parentPid });
        break;
      }
    }
  }

  // 2. Wait for ShipIt / Squirrel to replace app.asar with new upstream build (up to 60 seconds)
  const appAsar = path.join(resourcesDir, "app.asar");
  const origAsar = path.join(resourcesDir, "_app.asar");
  const appUnpacked = `${appAsar}.unpacked`;
  const origUnpacked = `${origAsar}.unpacked`;
  const startWatcher = Date.now();
  let foundNewAsar = false;

  while (Date.now() - startWatcher < 60_000) {
    if (fs.existsSync(appAsar)) {
      try {
        const stat = fs.statSync(appAsar);
        // Upstream app.asar is a full archive (> 500KB), not a stub (~1KB)
        if (stat.size > 500_000 && !isT3ProStubAsar(appAsar)) {
          foundNewAsar = true;
          appendLog(homeDir, "Detected newly installed upstream app.asar", { size: stat.size });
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

  // Settle time for any concurrent file moves to complete
  await sleep(600);

  // 3. Re-apply T3 Pro patch on the newly updated build
  try {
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

    // 4. If on macOS, re-sign ad-hoc so the newly patched bundle can run
    if (process.platform === "darwin") {
      let cur = resourcesDir;
      let appBundle = "";
      for (let i = 0; i < 4; i++) {
        if (cur.endsWith(".app")) {
          appBundle = cur;
          break;
        }
        const parent = path.dirname(cur);
        if (parent === cur) break;
        cur = parent;
      }
      if (appBundle && fs.existsSync(appBundle)) {
        try {
          execFileSync("xattr", ["-cr", appBundle], { stdio: "ignore" });
        } catch {}
        try {
          execFileSync("codesign", ["--force", "--deep", "--sign", "-", appBundle], { stdio: "ignore" });
          appendLog(homeDir, "Successfully applied ad-hoc code signature to new app bundle", { appBundle });
        } catch (err) {
          appendLog(homeDir, "Failed to apply ad-hoc signature", { error: String(err) });
        }
      }
    }

    appendLog(homeDir, "Autonomous re-patch completed successfully!");
  } catch (err) {
    appendLog(homeDir, "Error during autonomous re-patch", { error: String(err) });
  }
}

if (typeof require !== "undefined" && typeof module !== "undefined" && require.main === module) {
  void runUpdateWatcher(process.argv.slice(2));
}
