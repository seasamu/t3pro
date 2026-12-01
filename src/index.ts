import { createLogger } from "./core/logger.js";
import { printError, printInfo } from "./core/terminalUi.js";
import { runInstallCommand } from "./commands/install.js";
import { runStatusCommand } from "./commands/status.js";
import { runUninstallCommand } from "./commands/uninstall.js";
import { runUpdateHostCommand } from "./commands/updateHost.js";
import { pluginManager } from "./plugins/pluginManager.js";
import { AppError, BadRequestError } from "./shared/errors/AppError.js";

const DEBUG = false;
const log = createLogger("cli");

async function main(): Promise<void> {
  const [, , command, ...args] = process.argv;

  if (!command || command === "--help" || command === "-h" || command === "help") {
    printInfo("T3 Pro - Unofficial Mod and Plugin Loader for T3 Code");
    printInfo("Usage: t3pro <install|update|uninstall|status|plugins> [--path <dir>] [--repo <owner/repo>] [--keep-config|--purge]");
    return;
  }

  switch (command) {
    case "install":
    case "update":
      await runInstallCommand(args);
      break;
    case "uninstall":
      await runUninstallCommand(args);
      break;
    case "update-host":
      await runUpdateHostCommand(args);
      break;
    case "status":
      await runStatusCommand(args);
      break;
    case "plugins": {
      const plugins = pluginManager.scan();
      printInfo(`Installed plugins (${plugins.length}): ${plugins.map((p) => p.manifest.id).join(", ") || "none"}`);
      log.info("Installed plugins", {
        count: plugins.length,
        plugins: plugins.map((p) => ({
          id: p.manifest.id,
          version: p.manifest.version,
          enabled: p.enabled,
        })),
      });
      break;
    }
    default:
      throw new BadRequestError(
        `Unknown command "${command}". Usage: t3pro <install|update|uninstall|status|plugins> [--path <dir>] [--repo <owner/repo>] [--keep-config|--purge]`,
        "CLI_001",
      );
  }
}

main().catch((err: unknown) => {
  const appErr = err instanceof AppError ? err : new AppError(String(err));
  if (DEBUG) log.debug("CLI fatal error", { code: appErr.code, stack: appErr.stack });
  log.error(appErr.message, { code: appErr.code, statusCode: appErr.statusCode });
  printError(appErr.message, appErr.code);
  process.exitCode = 1;
});
