import { createLogger } from "../core/logger.js";
import { printDetail, printInfo, printSuccess, renderProgress } from "../core/terminalUi.js";
import { uninstallPatch } from "../patcher/asarPatcher.js";
import { locateT3Code } from "../patcher/locator.js";
import { getCliArg, hasCliFlag } from "../shared/cliArgs.js";

const DEBUG = false;
const log = createLogger("cmd:uninstall");

export async function runUninstallCommand(args: string[]): Promise<void> {
  if (hasCliFlag(args, "--help", "-h")) {
    printInfo("Usage: t3pro uninstall [--path <dir>] [--keep-config|--purge]");
    return;
  }

  const explicitPath = getCliArg(args, "--path");
  const keepConfig = !args.includes("--purge");

  renderProgress(20, "Locating T3 Code installation");
  const installation = locateT3Code(explicitPath);
  renderProgress(60, "Restoring original T3 Code files");
  await uninstallPatch(installation, { keepConfig });
  renderProgress(100, "Uninstall complete");

  process.stdout.write("  ------------------------------------------------------------\n");
  printSuccess("Restored original T3 Code");
  printDetail("Target:", installation.rootDir);
  printDetail("Config:", keepConfig ? "Kept in ~/.t3pro/" : "Purged ~/.t3pro/");
  process.stdout.write("  ------------------------------------------------------------\n\n");

  if (DEBUG) {
    log.debug("Uninstall command finished", { keepConfig });
  }
}
