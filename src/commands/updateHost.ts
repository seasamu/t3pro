import { spawn } from "node:child_process";
import fs from "node:fs";
import { createLogger } from "../core/logger.js";
import { printDetail, printInfo, printSuccess, renderProgress } from "../core/terminalUi.js";
import { resolveMacAppBundlePath } from "../patcher/asarPatcher.js";
import { applyHostUpdateFromZip, findPendingHostUpdate } from "../patcher/hostUpdater.js";
import { locateT3Code } from "../patcher/locator.js";
import { getCliArg, hasCliFlag } from "../shared/cliArgs.js";
import { BadRequestError, NotFoundError } from "../shared/errors/AppError.js";

const log = createLogger("cmd:update-host");

export async function runUpdateHostCommand(args: string[]): Promise<void> {
  if (hasCliFlag(args, "--help", "-h")) {
    printInfo("Usage: t3pro update-host [--path <dir>] [--zip <file.zip>]");
    return;
  }

  const explicitPath = getCliArg(args, "--path");
  const explicitZip = getCliArg(args, "--zip");

  renderProgress(10, "Locating T3 Code installation");
  const installation = locateT3Code(explicitPath);
  const appBundlePath = resolveMacAppBundlePath(installation);
  if (!appBundlePath) {
    throw new BadRequestError("t3pro update-host is currently only supported for macOS .app installations.", "HOST_UPD_001");
  }

  let zipPath = explicitZip || "";
  let expectedSha512: string | undefined;

  if (zipPath) {
    if (!fs.existsSync(zipPath)) {
      throw new NotFoundError(`Update archive not found: ${zipPath}`, "HOST_UPD_002");
    }
  } else {
    renderProgress(25, "Checking for downloaded T3 Code update");
    const pending = findPendingHostUpdate(installation.resourcesDir);
    if (!pending) {
      throw new NotFoundError(
        "No verified pending T3 Code update found in ~/Library/Caches/t3code-updater/pending/. Trigger an update check in T3 Code first, or pass --zip <file.zip>.",
        "HOST_UPD_003",
      );
    }
    zipPath = pending.zipPath;
    expectedSha512 = pending.sha512;
  }

  renderProgress(50, "Applying T3 Code update and re-patching T3 Pro");
  const result = await applyHostUpdateFromZip({
    zipPath,
    expectedSha512,
    appBundlePath,
    clearPendingCache: !explicitZip,
  });

  renderProgress(100, "T3 Code updated and T3 Pro re-applied");
  process.stdout.write("  ------------------------------------------------------------\n");
  printSuccess(`T3 Code updated and T3 Pro v${result.patchedVersion} applied`);
  printDetail("Target:", result.appBundlePath);
  printDetail("Archive:", zipPath);
  process.stdout.write("  ------------------------------------------------------------\n\n");
  log.info("Host update applied via CLI", result);

  if (!hasCliFlag(args, "--no-relaunch")) {
    const child = spawn("open", ["-a", appBundlePath], { detached: true, stdio: "ignore" });
    child.unref();
  }
}
