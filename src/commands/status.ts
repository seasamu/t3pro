import { createLogger } from "../core/logger.js";
import { printInfo, printSuccess, printWarn } from "../core/terminalUi.js";
import { getPatchStatus } from "../patcher/asarPatcher.js";
import { locateT3Code } from "../patcher/locator.js";
import { pluginManager } from "../plugins/pluginManager.js";
import { getCliArg, hasCliFlag } from "../shared/cliArgs.js";

const DEBUG = false;
const log = createLogger("cmd:status");

export async function runStatusCommand(args: string[]): Promise<void> {
  if (hasCliFlag(args, "--help", "-h")) {
    printInfo("Usage: t3pro status [--path <dir>]");
    return;
  }

  const explicitPath = getCliArg(args, "--path");

  const installation = locateT3Code(explicitPath);
  const status = await getPatchStatus(installation);
  const plugins = pluginManager.scan();

  if (status.patched) {
    printSuccess(`T3 Pro v${status.marker?.t3proVersion ?? "0.1.0"} is ACTIVE on ${installation.rootDir}`);
  } else {
    printWarn(`T3 Pro is NOT patched on ${installation.rootDir}`);
  }
  printInfo(`Detected plugins: ${plugins.length}`);

  log.info("T3 Pro Status", {
    target: installation.rootDir,
    patched: status.patched,
    t3proVersion: status.marker?.t3proVersion ?? null,
    hasBackup: status.hasBackup,
    pluginsCount: plugins.length,
    ...(DEBUG ? { plugins: plugins.map((p) => p.manifest.id) } : {}),
  });
}
