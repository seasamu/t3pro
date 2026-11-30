import { execFileSync } from "node:child_process";
import { config } from "../core/config.js";
import { createLogger } from "../core/logger.js";
import { printDetail, printInfo, printSuccess, renderProgress } from "../core/terminalUi.js";
import { getPatchStatus, installPatch } from "../patcher/asarPatcher.js";
import { locateT3Code } from "../patcher/locator.js";
import { getCliArg, hasCliFlag } from "../shared/cliArgs.js";

const DEBUG = false;
const log = createLogger("cmd:install");

export async function runInstallCommand(args: string[]): Promise<void> {
  if (hasCliFlag(args, "--help", "-h")) {
    printInfo("Usage: t3pro install [--path <dir>] [--repo <owner/repo>]");
    return;
  }

  const explicitPath = getCliArg(args, "--path");
  const explicitRepo = getCliArg(args, "--repo");
  let repoSlug = explicitRepo || process.env.T3PRO_REPO;
  if (!repoSlug) {
    try {
      const gitOut = execFileSync("git", ["config", "--get", "remote.origin.url"], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim();
      const match = /(?:git@[^:]+:|https?:\/\/[^/]+\/)([^/]+\/[^/.]+?)(?:\.git)?$/.exec(gitOut);
      if (match) repoSlug = match[1];
    } catch {}
  }
  if (repoSlug) {
    config.updateUserSettings({ updater: { repo: repoSlug } });
  }

  renderProgress(5, "Locating T3 Code installation");
  const installation = locateT3Code(explicitPath);
  const statusBefore = await getPatchStatus(installation);

  if (statusBefore.patched && DEBUG) {
    log.debug("Updating existing T3 Pro patch", { version: statusBefore.marker?.t3proVersion });
  }

  const marker = await installPatch(installation, (pct, label) => {
    renderProgress(pct, label);
  });

  process.stdout.write("  ------------------------------------------------------------\n");
  printSuccess(`T3 Pro v${marker.t3proVersion} installed successfully`);
  printDetail("Target:", installation.rootDir);
  printDetail("Mode:", installation.kind);
  printDetail(
    "Components:",
    installation.kind === "desktop-asar" ? "app.asar (_app.asar redirect)" : "index.html",
  );
  if (repoSlug) {
    printDetail("Release Repo:", repoSlug);
  }
  printDetail("Backup:", marker.backupDir);
  process.stdout.write("  ------------------------------------------------------------\n\n");

  log.info("T3 Pro installed", {
    target: installation.rootDir,
    kind: installation.kind,
    version: marker.t3proVersion,
  });
}
