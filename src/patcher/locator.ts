import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { config } from "../core/config.js";
import { BadRequestError, NotFoundError } from "../shared/errors/AppError.js";

const DEBUG = false;

export interface T3CodeInstallation {
  readonly kind: "desktop-asar" | "web-dist";
  readonly rootDir: string;
  readonly resourcesDir: string;
  readonly appAsarPath?: string;
  readonly serverAsarPath?: string;
  readonly webIndexPath?: string;
}

function getCandidateDesktopPaths(): string[] {
  const configured = config.get<string>("paths.t3codePath", "");
  const candidates: string[] = [];
  if (configured) candidates.push(configured);

  const platform = os.platform();
  const home = os.homedir();

  if (platform === "win32") {
    const localAppData = path.join(home, "AppData", "Local");
    const programFiles = "C:\\Program Files";
    candidates.push(
      path.join(localAppData, "Programs", "t3code"),
      path.join(localAppData, "Programs", "T3 Code (Beta)"),
      path.join(localAppData, "Programs", "T3 Code"),
      path.join(localAppData, "t3code"),
      path.join(programFiles, "t3code"),
      path.join(programFiles, "T3 Code (Beta)"),
      path.join(programFiles, "T3 Code"),
    );
  } else if (platform === "darwin") {
    const appRoots = ["/Applications", path.join(home, "Applications")];
    candidates.push(
      "/Applications/T3 Code (Beta).app/Contents/Resources",
      "/Applications/T3 Code.app/Contents/Resources",
      "/Applications/T3 Code (Alpha).app/Contents/Resources",
      "/Applications/T3 Code (Nightly).app/Contents/Resources",
      path.join(home, "Applications", "T3 Code (Beta).app", "Contents", "Resources"),
      path.join(home, "Applications", "T3 Code.app", "Contents", "Resources"),
      path.join(home, "Applications", "T3 Code (Alpha).app", "Contents", "Resources"),
      path.join(home, "Applications", "T3 Code (Nightly).app", "Contents", "Resources"),
    );
    for (const dir of appRoots) {
      try {
        if (!fs.existsSync(dir)) continue;
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          if (entry.isDirectory() && entry.name.endsWith(".app") && /t3\s*code/i.test(entry.name)) {
            candidates.push(path.join(dir, entry.name, "Contents", "Resources"));
          }
        }
      } catch {
        // Ignore unreadable app dirs
      }
    }
  } else {
    candidates.push(
      "/opt/T3 Code (Beta)",
      "/opt/T3 Code (Nightly)",
      "/opt/T3 Code",
      "/opt/t3code-bin",
      "/opt/t3code-nightly-bin",
      "/opt/t3code",
      "/usr/lib/t3code",
      "/usr/share/t3code",
      path.join(home, ".local", "share", "t3pro", "app"),
      path.join(home, ".local", "share", "t3code"),
    );
    try {
      if (fs.existsSync("/opt")) {
        for (const entry of fs.readdirSync("/opt", { withFileTypes: true })) {
          if (entry.isDirectory() && /t3\s*code/i.test(entry.name)) {
            candidates.push(path.join("/opt", entry.name));
          }
        }
      }
    } catch {
      // Ignore unreadable /opt
    }
  }

  return [...new Set(candidates)];
}

export function inspectInstallationPath(targetPath: string): T3CodeInstallation | null {
  const resolved = path.resolve(targetPath);
  if (!fs.existsSync(resolved)) return null;

  if (resolved.toLowerCase().endsWith(".appimage") && fs.statSync(resolved).isFile()) {
    throw new BadRequestError(
      `AppImage is a read-only SquashFS archive: ${resolved}. Extract it first ("${resolved}" --appimage-extract) and pass --path squashfs-root, or use the .deb / AUR package.`,
      "LOCATE_APPIMAGE",
    );
  }

  const baseName = path.basename(resolved);
  const resourceCandidates =
    baseName === "resources" || baseName === "Resources"
      ? [resolved]
      : resolved.endsWith(".app")
        ? [path.join(resolved, "Contents", "Resources"), path.join(resolved, "Contents", "resources")]
        : baseName === "Contents"
          ? [path.join(resolved, "Resources"), path.join(resolved, "resources")]
          : [path.join(resolved, "resources"), path.join(resolved, "Resources")];

  const directResources = resourceCandidates.find(
    (dir) => fs.existsSync(path.join(dir, "app.asar")) || fs.existsSync(path.join(dir, "_app.asar")),
  );
  if (directResources) {
    const appAsar = path.join(directResources, "app.asar");
    const serverAsar = path.join(directResources, "server.asar");
    return {
      kind: "desktop-asar",
      rootDir: path.dirname(directResources),
      resourcesDir: directResources,
      appAsarPath: appAsar,
      ...(fs.existsSync(serverAsar) ? { serverAsarPath: serverAsar } : {}),
    };
  }

  const webIndex = path.join(resolved, "apps", "web", "dist", "index.html");
  if (fs.existsSync(webIndex)) {
    return {
      kind: "web-dist",
      rootDir: resolved,
      resourcesDir: resolved,
      webIndexPath: webIndex,
    };
  }

  const directIndex = path.join(resolved, "index.html");
  if (fs.existsSync(directIndex)) {
    return {
      kind: "web-dist",
      rootDir: resolved,
      resourcesDir: resolved,
      webIndexPath: directIndex,
    };
  }

  if (DEBUG) return null;
  return null;
}

export function locateT3Code(explicitPath?: string): T3CodeInstallation {
  if (explicitPath) {
    const found = inspectInstallationPath(explicitPath);
    if (!found) {
      throw new NotFoundError(`No T3 Code installation found at: ${explicitPath}`, "LOCATE_001");
    }
    return found;
  }

  for (const candidate of getCandidateDesktopPaths()) {
    const found = inspectInstallationPath(candidate);
    if (found) return found;
  }

  throw new NotFoundError(
    "Could not auto-detect T3 Code installation. Pass --path <dir> or set T3PRO_T3CODE_PATH.",
    "LOCATE_002",
  );
}
