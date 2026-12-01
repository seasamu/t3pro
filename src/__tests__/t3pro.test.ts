import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { config } from "../core/config.js";
import {
  createDirectory,
  createFile,
  deleteEntry,
  getTreeMarkdown,
  renameEntry,
} from "../ide/filesystemService.js";
import { patchCspHeaders } from "../main/csp.js";
import { applyEsmPatches } from "../main/esmPatcher.js";
import {
  atomicRestoreOriginalBundleSync,
  backupMacSignature,
  getPatchStatus,
  installPatch,
  refreshMacSignatureIfNeeded,
  restoreMacSignature,
  uninstallPatch,
} from "../patcher/asarPatcher.js";
import { computeFileSha512Base64, findPendingHostUpdate, readUpdaterCacheDirName } from "../patcher/hostUpdater.js";
import { registerUpdatePersistence } from "../main/persistAfterUpdates.js";
import { inspectInstallationPath, locateT3Code } from "../patcher/locator.js";
import { isT3ProStubAsar, readAsarHeader, writeStubAsar } from "../patcher/stubAsar.js";
import { getCliArg, hasCliFlag } from "../shared/cliArgs.js";
import { validatePluginManifest } from "../plugins/manifestSchema.js";
import { PluginManager } from "../plugins/pluginManager.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, "..", "..");

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function writeFakeUpstreamAsar(outPath: string, files: Record<string, string>): void {
  const entries: Record<string, { size: number; offset: string }> = {};
  const chunks: Buffer[] = [];
  let offset = 0;

  for (const [name, content] of Object.entries(files)) {
    const buf = Buffer.from(content, "utf8");
    entries[name] = { size: buf.length, offset: String(offset) };
    chunks.push(buf);
    offset += buf.length;
  }

  const jsonBuf = Buffer.from(JSON.stringify({ files: entries }), "utf8");
  const alignedSize = (jsonBuf.length + 3) & ~3;
  const preamble = Buffer.alloc(16);
  preamble.writeUInt32LE(4, 0);
  preamble.writeUInt32LE(alignedSize + 8, 4);
  preamble.writeUInt32LE(alignedSize + 4, 8);
  preamble.writeUInt32LE(jsonBuf.length, 12);

  const paddedHeader = Buffer.alloc(alignedSize);
  jsonBuf.copy(paddedHeader);

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, Buffer.concat([preamble, paddedHeader, ...chunks]));
}

afterEach(() => {
  delete process.env.T3PRO_HOME;
  delete process.env.T3PRO_REPO;
  config.reload();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("IDE Mode filesystemService", () => {
  it("creates, renames, generates markdown tree, and deletes safely", () => {
    const ws = makeTempDir("t3pro-ws-");
    createDirectory({ cwd: ws, relativePath: "src/components" });
    createFile({
      cwd: ws,
      relativePath: "src/components/Button.tsx",
      contents: "export const Button = () => null;",
    });
    renameEntry({
      cwd: ws,
      oldRelativePath: "src/components/Button.tsx",
      newRelativePath: "src/components/Btn.tsx",
    });

    const tree = getTreeMarkdown({ cwd: ws });
    expect(tree.markdown).toContain("src/");
    expect(tree.markdown).toContain("Btn.tsx");

    expect(() => createFile({ cwd: ws, relativePath: "../../escape.txt" })).toThrow();

    const del = deleteEntry({ cwd: ws, relativePath: "src", recursive: true });
    expect(del.success).toBe(true);
  });

  it("resolves default updater repo and supports fork repo via env or user settings", () => {
    const t3proHome = makeTempDir("t3pro-cfg-home-");
    process.env.T3PRO_HOME = t3proHome;
    config.reload();

    expect(config.get<string>("updater.repo")).toBe("N1N4U/t3pro");

    process.env.T3PRO_REPO = "seasamu/t3pro";
    config.reload();
    expect(config.get<string>("updater.repo")).toBe("seasamu/t3pro");

    delete process.env.T3PRO_REPO;
    config.reload();
    config.updateUserSettings({ updater: { repo: "custom-fork/t3pro" } });
    expect(config.get<string>("updater.repo")).toBe("custom-fork/t3pro");
  });
});

describe("Vencord-style Stub ASAR Patcher & Uninstaller", () => {
  it("swaps app.asar -> _app.asar (+ .unpacked), deploys runtime dist, and restores cleanly", async () => {
    const t3proHome = makeTempDir("t3pro-home-");
    process.env.T3PRO_HOME = t3proHome;
    config.reload();

    const fakeApp = makeTempDir("t3pro-app-");
    const resourcesDir = path.join(fakeApp, "resources");
    const appAsar = path.join(resourcesDir, "app.asar");
    writeFakeUpstreamAsar(appAsar, {
      "package.json": JSON.stringify({ name: "t3code", main: "apps/desktop/dist-electron/boot.cjs" }),
      "boot.cjs": "// upstream boot\n",
    });
    const unpackedHelper = path.join(
      resourcesDir,
      "app.asar.unpacked",
      "node_modules",
      "node-pty",
      "build",
      "Release",
      "spawn-helper",
    );
    fs.mkdirSync(path.dirname(unpackedHelper), { recursive: true });
    fs.writeFileSync(unpackedHelper, "ELF_HELPER");

    const installation = locateT3Code(fakeApp);
    expect(installation.kind).toBe("desktop-asar");

    const marker = await installPatch(installation);
    expect(marker.t3proVersion).toBe("0.1.0");
    expect(marker.mode).toBe("vencord-stub");
    expect((await getPatchStatus(installation)).patched).toBe(true);
    expect(isT3ProStubAsar(appAsar)).toBe(true);
    expect(fs.existsSync(path.join(resourcesDir, "_app.asar"))).toBe(true);
    expect(
      fs.existsSync(
        path.join(
          resourcesDir,
          "_app.asar.unpacked",
          "node_modules",
          "node-pty",
          "build",
          "Release",
          "spawn-helper",
        ),
      ),
    ).toBe(true);
    expect(fs.existsSync(path.join(t3proHome, "dist", "renderer.js"))).toBe(true);
    expect(fs.existsSync(path.join(t3proHome, "dist", "renderer.css"))).toBe(true);

    config.updateUserSettings({ core: { activeViewMode: "ide" } });
    await uninstallPatch(installation, { keepConfig: true });
    expect((await getPatchStatus(installation)).patched).toBe(false);
    expect(isT3ProStubAsar(appAsar)).toBe(false);
    expect(fs.existsSync(path.join(resourcesDir, "_app.asar"))).toBe(false);
    expect(fs.existsSync(unpackedHelper)).toBe(true);
    expect(fs.existsSync(path.join(t3proHome, "settings.json"))).toBe(true);

    await installPatch(installation);
    await uninstallPatch(installation, { keepConfig: false });
    expect(fs.existsSync(t3proHome)).toBe(false);
  });

  it("detects external T3 Code updates and avoids downgrading app.asar on uninstall", async () => {
    const t3proHome = makeTempDir("t3pro-home-");
    process.env.T3PRO_HOME = t3proHome;
    config.reload();

    const fakeApp = makeTempDir("t3pro-update-app-");
    const resourcesDir = path.join(fakeApp, "resources");
    const appAsar = path.join(resourcesDir, "app.asar");
    writeFakeUpstreamAsar(appAsar, { "package.json": '{"name":"t3code","main":"boot.cjs"}' });

    const installation = locateT3Code(fakeApp);
    await installPatch(installation);
    expect((await getPatchStatus(installation)).patched).toBe(true);

    // Simulate T3 Code auto-updater overwriting app.asar with a newer upstream build
    writeFakeUpstreamAsar(appAsar, {
      "package.json": '{"name":"t3code","version":"2.0.0","main":"boot.cjs"}',
      "v2-marker.txt": "v2",
    });

    expect((await getPatchStatus(installation)).patched).toBe(false);
    await uninstallPatch(installation, { keepConfig: true });

    const headerAfter = readAsarHeader(appAsar);
    expect(Boolean(headerAfter?.header.files && "v2-marker.txt" in headerAfter.header.files)).toBe(true);
    expect(fs.existsSync(path.join(resourcesDir, "_app.asar"))).toBe(false);
  });

  it("supports stub ASAR round-trip metadata and Linux .deb / AppImage detection", () => {
    const tmp = makeTempDir("t3pro-stub-");
    const stubPath = path.join(tmp, "app.asar");
    const { headerSha256 } = writeStubAsar(stubPath, { entryCode: "console.log(1);" });
    expect(isT3ProStubAsar(stubPath)).toBe(true);
    expect(readAsarHeader(stubPath)?.headerSha256).toBe(headerSha256);

    const linuxOptBeta = makeTempDir("t3pro-linux-beta-");
    fs.mkdirSync(path.join(linuxOptBeta, "resources"), { recursive: true });
    fs.writeFileSync(path.join(linuxOptBeta, "resources", "app.asar"), "asar");
    const found = inspectInstallationPath(linuxOptBeta);
    expect(found?.kind).toBe("desktop-asar");
    expect(found?.resourcesDir).toBe(path.join(linuxOptBeta, "resources"));

    const appImageDir = makeTempDir("t3pro-appimage-");
    const appImageFile = path.join(appImageDir, "T3-Code-x86_64.AppImage");
    fs.writeFileSync(appImageFile, "fake-appimage");
    expect(() => inspectInstallationPath(appImageFile)).toThrow(/AppImage is a read-only SquashFS/);
  });
});

describe("Vencord-style Runtime ESM Patcher & CSP", () => {
  it("applies regex patches with \\i wildcards and isolates throwing replacements", () => {
    const source = `function AppError(){return e("Something went wrong.");}`;
    const patched = applyEsmPatches(source, [
      {
        plugin: "test-patch",
        find: "Something went wrong.",
        replacement: {
          match: /\i\("Something went wrong\."\)/,
          replace: 'h("T3 Pro Error")',
        },
      },
      {
        plugin: "bad-patch",
        find: "AppError",
        replacement: {
          match: /AppError/,
          replace: () => {
            throw new Error("boom");
          },
        },
      },
    ]);
    expect(patched).toBe('function AppError(){return h("T3 Pro Error");}');
  });

  it("relaxes CSP headers without stripping existing directives", () => {
    const headers: Record<string, string[]> = {
      "Content-Security-Policy": ["default-src 'self'; style-src 'self'; connect-src 'self'"],
      "Content-Security-Policy-Report-Only": ["default-src 'none'"],
    };
    patchCspHeaders(headers);
    expect(headers["Content-Security-Policy-Report-Only"]).toBeUndefined();
    const policy = headers["Content-Security-Policy"]?.[0] ?? "";
    expect(policy).toContain("style-src 'self' 'unsafe-inline'");
    expect(policy).toContain("https://raw.githubusercontent.com");
    expect(policy).toContain("t3pro:");
  });
});

describe("Hot-reload PluginManager & discord-rpc test plugin", () => {
  it("validates, hot-loads, invokes RPC, hot-unloads, and deletes discord-rpc", async () => {
    const t3proHome = makeTempDir("t3pro-plugin-home-");
    process.env.T3PRO_HOME = t3proHome;
    config.reload();

    const destPluginDir = path.join(t3proHome, "plugins", "discord-rpc");
    fs.mkdirSync(destPluginDir, { recursive: true });
    for (const file of ["plugin.json", "server.js", "ui.js"]) {
      fs.copyFileSync(
        path.join(PROJECT_ROOT, "plugins", "discord-rpc", file),
        path.join(destPluginDir, file),
      );
    }

    const rawManifest = JSON.parse(
      fs.readFileSync(path.join(destPluginDir, "plugin.json"), "utf8"),
    ) as unknown;
    const validated = validatePluginManifest(rawManifest, destPluginDir);
    expect(validated.id).toBe("discord-rpc");

    const manager = new PluginManager();
    await manager.loadAllEnabled();
    expect(manager.list().some((p) => p.manifest.id === "discord-rpc" && p.active)).toBe(true);

    manager.events.emit("thread.turn_started", { project: { name: "T3 Pro" }, agentName: "Claude" });
    const presence = (await manager.invokeRpc("discord-rpc.getPresence", {})) as {
      status: string;
      state: string;
    };
    expect(presence.status).toBe("Claude Thinking");
    expect(presence.state).toContain("T3 Pro");

    await manager.togglePlugin("discord-rpc", false);
    expect(manager.list().find((p) => p.manifest.id === "discord-rpc")?.active).toBe(false);

    await manager.deletePlugin("discord-rpc");
    expect(fs.existsSync(destPluginDir)).toBe(false);
    expect(manager.list().some((p) => p.manifest.id === "discord-rpc")).toBe(false);
  });

  it("validates, loads, and executes filesystem RPCs via decoupled code-mode plugin", async () => {
    const t3proHome = makeTempDir("t3pro-codemode-home-");
    process.env.T3PRO_HOME = t3proHome;
    config.reload();

    const destPluginDir = path.join(t3proHome, "plugins", "code-mode");
    fs.mkdirSync(destPluginDir, { recursive: true });
    for (const file of ["plugin.json", "server.js", "ui.js", "theme.css", "README.md"]) {
      fs.copyFileSync(
        path.join(PROJECT_ROOT, "plugins", "code-mode", file),
        path.join(destPluginDir, file),
      );
    }

    const rawManifest = JSON.parse(
      fs.readFileSync(path.join(destPluginDir, "plugin.json"), "utf8"),
    ) as unknown;
    const validated = validatePluginManifest(rawManifest, destPluginDir);
    expect(validated.id).toBe("code-mode");
    expect(validated.permissions).toContain("filesystem:read");
    expect(validated.permissions).toContain("filesystem:write");

    const manager = new PluginManager();
    await manager.loadAllEnabled();
    expect(manager.list().some((p) => p.manifest.id === "code-mode" && p.active)).toBe(true);

    const testWorkspace = makeTempDir("t3pro-test-ws-");
    const testFile = "src/demo.ts";

    const createRes = (await manager.invokeRpc("code-mode.createFile", {
      cwd: testWorkspace,
      relativePath: testFile,
      contents: "console.log('hello code mode');",
    })) as { relativePath: string };
    expect(createRes.relativePath).toBe(testFile);
    expect(fs.existsSync(path.join(testWorkspace, testFile))).toBe(true);

    const readRes = (await manager.invokeRpc("code-mode.readFile", {
      cwd: testWorkspace,
      relativePath: testFile,
    })) as { content: string };
    expect(readRes.content).toBe("console.log('hello code mode');");

    const listRes = (await manager.invokeRpc("code-mode.listDirectory", {
      cwd: testWorkspace,
      relativePath: "src",
    })) as { entries: Array<{ name: string; isFile: boolean }> };
    expect(listRes.entries.some((e) => e.name === "demo.ts" && e.isFile)).toBe(true);

    const treeRes = (await manager.invokeRpc("code-mode.getTreeMarkdown", {
      cwd: testWorkspace,
    })) as { markdown: string };
    expect(treeRes.markdown).toContain("demo.ts");

    const bundles = manager.getRendererBundles();
    const codeBundle = bundles.find((b) => b.manifest.id === "code-mode");
    expect(codeBundle?.enabled).toBe(true);
    expect(codeBundle?.clientCode).toContain("t3pro-ide-dock");
    expect(codeBundle?.themeCss).toContain("t3pro-ide-dock");

    await manager.togglePlugin("code-mode", false);
    expect(manager.list().find((p) => p.manifest.id === "code-mode")?.active).toBe(false);
  });

  describe("CLI arguments & macOS signing unslop", () => {
    it("parses CLI flags and options flexibly (--flag, --flag=val, -h)", () => {
      const args1 = ["--path", "/Applications/T3 Code.app", "--repo", "seasamu/t3pro"];
      expect(getCliArg(args1, "--path")).toBe("/Applications/T3 Code.app");
      expect(getCliArg(args1, "--repo")).toBe("seasamu/t3pro");

      const args2 = ["--path=/Applications/T3 Code.app", "--repo=seasamu/t3pro"];
      expect(getCliArg(args2, "--path")).toBe("/Applications/T3 Code.app");
      expect(getCliArg(args2, "--repo")).toBe("seasamu/t3pro");

      expect(hasCliFlag(["--help"], "--help", "-h")).toBe(true);
      expect(hasCliFlag(["-h"], "--help", "-h")).toBe(true);
      expect(hasCliFlag(["install"], "--help", "-h")).toBe(false);
      expect(hasCliFlag(["--dev"], "--dev")).toBe(true);
    });

    it("locates desktop installation even when app.asar was renamed to _app.asar", () => {
      const tempDir = makeTempDir("t3code-locator-test-");
      const fakeApp = path.join(tempDir, "T3 Code.app");
      const resDir = path.join(fakeApp, "Contents", "Resources");
      fs.mkdirSync(resDir, { recursive: true });
      fs.writeFileSync(path.join(resDir, "_app.asar"), "fake-asar");

      const located = inspectInstallationPath(fakeApp);
      expect(located).not.toBeNull();
      expect(located?.kind).toBe("desktop-asar");
      expect(located?.appAsarPath).toBe(path.join(resDir, "app.asar"));
    });

    it("handles refreshMacSignatureIfNeeded gracefully when app bundle is absent", () => {
      const fakeInst = {
        kind: "desktop-asar" as const,
        rootDir: "/non/existent/path",
        resourcesDir: "/non/existent/path/resources",
      };
      expect(() => refreshMacSignatureIfNeeded(fakeInst)).not.toThrow();
    });
  });

  describe("Approach 3: Smart Auto-Unpatch & Update Lifecycle Persistence", () => {
    it("backs up genuine macOS signature metadata and restores it during unpatch or update", () => {
      const tempDir = makeTempDir("t3pro-sig-test-");
      const fakeApp = path.join(tempDir, "T3 Code (Nightly).app");
      const contentsDir = path.join(fakeApp, "Contents");
      const resDir = path.join(contentsDir, "Resources");
      const codeSigDir = path.join(contentsDir, "_CodeSignature");
      const macosDir = path.join(contentsDir, "MacOS");

      fs.mkdirSync(resDir, { recursive: true });
      fs.mkdirSync(codeSigDir, { recursive: true });
      fs.mkdirSync(macosDir, { recursive: true });

      fs.writeFileSync(path.join(contentsDir, "Info.plist"), "<plist>original</plist>");
      fs.writeFileSync(path.join(codeSigDir, "CodeResources"), "original-sig-hash");
      fs.writeFileSync(path.join(macosDir, "T3 Code (Nightly)"), "original-macho-bin");
      fs.writeFileSync(path.join(resDir, "app.asar"), "upstream-asar");

      const installation = inspectInstallationPath(fakeApp)!;
      const backupDir = path.join(tempDir, "backup");
      fs.mkdirSync(backupDir, { recursive: true });

      // 1. Back up genuine signature
      const backedUp = backupMacSignature(installation, backupDir);
      expect(backedUp).toBe(process.platform === "darwin");

      if (process.platform === "darwin") {
        expect(fs.existsSync(path.join(backupDir, "mac_signature", "Info.plist"))).toBe(true);
        expect(fs.existsSync(path.join(backupDir, "mac_signature", "_CodeSignature", "CodeResources"))).toBe(true);
        expect(fs.existsSync(path.join(backupDir, "mac_signature", "MacOS", "T3 Code (Nightly)"))).toBe(true);

        // Simulate tampering/ad-hoc re-sign
        fs.writeFileSync(path.join(contentsDir, "Info.plist"), "<plist>tampered-by-patcher</plist>");
        fs.writeFileSync(path.join(codeSigDir, "CodeResources"), "adhoc-signature");

        // 2. Restore genuine signature
        const restored = restoreMacSignature(installation, backupDir);
        expect(restored).toBe(true);
        expect(fs.readFileSync(path.join(contentsDir, "Info.plist"), "utf8")).toBe("<plist>original</plist>");
        expect(fs.readFileSync(path.join(codeSigDir, "CodeResources"), "utf8")).toBe("original-sig-hash");

        // 3. Force overwrite backup when a newer upstream version arrives
        fs.writeFileSync(path.join(contentsDir, "Info.plist"), "<plist>v2</plist>");
        expect(backupMacSignature(installation, backupDir, false)).toBe(false);
        expect(backupMacSignature(installation, backupDir, true)).toBe(true);
        expect(fs.readFileSync(path.join(backupDir, "mac_signature", "Info.plist"), "utf8")).toBe("<plist>v2</plist>");
      }
    });

    it("atomically restores stock bundle before quitAndInstall is executed", async () => {
      const tempDir = makeTempDir("t3pro-atomic-restore-");
      const fakeApp = path.join(tempDir, "T3 Code (Nightly).app");
      const contentsDir = path.join(fakeApp, "Contents");
      const resDir = path.join(contentsDir, "Resources");
      fs.mkdirSync(resDir, { recursive: true });
      fs.writeFileSync(path.join(resDir, "app-update.yml"), "updaterCacheDirName: t3pro-test-empty-cache\n");

      const appAsar = path.join(resDir, "app.asar");
      writeFakeUpstreamAsar(appAsar, { "package.json": '{"name":"t3code","main":"boot.cjs"}' });

      const installation = inspectInstallationPath(fakeApp)!;
      await installPatch(installation);
      expect((await getPatchStatus(installation)).patched).toBe(true);
      expect(fs.existsSync(path.join(resDir, "_app.asar"))).toBe(true);
      expect(isT3ProStubAsar(appAsar)).toBe(true);

      // Now simulate quitAndInstall hook
      let quitAndInstallCalled = false;
      const fakeAutoUpdater = {
        quitAndInstall: () => {
          quitAndInstallCalled = true;
        },
        setFeedURL: () => {},
        checkForUpdates: () => {},
        on: () => fakeAutoUpdater,
        once: () => fakeAutoUpdater,
      };

      const fakeElectron = {
        app: {
          whenReady: async () => {},
          setAppPath: () => {},
          getAppPath: () => resDir,
          getPath: () => tempDir,
          focus: () => {},
          on: () => {},
        },
        autoUpdater: fakeAutoUpdater,
        BrowserWindow: class {} as any,
        ipcMain: { handle: () => {}, on: () => {} },
        Notification: class {} as any,
        net: {} as any,
        protocol: {} as any,
        session: {} as any,
      };

      registerUpdatePersistence(fakeElectron as any, resDir, tempDir);

      // Call quitAndInstall
      fakeElectron.autoUpdater.quitAndInstall();
      expect(quitAndInstallCalled).toBe(true);

      // Verify bundle was restored to stock!
      expect(fs.existsSync(path.join(resDir, "_app.asar"))).toBe(false);
      expect(isT3ProStubAsar(appAsar)).toBe(false);
      const restoredHeader = readAsarHeader(appAsar);
      expect(Boolean(restoredHeader?.header.files && "package.json" in restoredHeader.header.files)).toBe(true);
    });
  });

  describe("Vencord-style Bundled Plugins", () => {
    it("deploys official bundled plugins into homeDir/plugins during installPatch", async () => {
      const homeDir = makeTempDir("t3pro-home-bundled-");
      const prevHome = process.env.T3PRO_HOME;
      process.env.T3PRO_HOME = homeDir;
      config.reload();

      try {
        const fakeApp = makeTempDir("t3pro-app-bundled-");
        const resourcesDir = path.join(fakeApp, "resources");
        const appAsar = path.join(resourcesDir, "app.asar");
        writeFakeUpstreamAsar(appAsar, { "package.json": '{"name":"t3code","main":"boot.cjs"}' });

        const installation = locateT3Code(fakeApp);
        await installPatch(installation);

        expect(fs.existsSync(path.join(homeDir, "plugins", "code-mode", "plugin.json"))).toBe(true);
        expect(fs.existsSync(path.join(homeDir, "plugins", "code-mode", "theme.css"))).toBe(true);
        expect(fs.existsSync(path.join(homeDir, "plugins", "discord-rpc", "plugin.json"))).toBe(true);
      } finally {
        if (prevHome === undefined) delete process.env.T3PRO_HOME;
        else process.env.T3PRO_HOME = prevHome;
        config.reload();
      }
    });
  });

  describe("Host Updater (Pending Zip & SHA-512 Verification)", () => {
    it("reads updaterCacheDirName from app-update.yml and verifies pending zip sha512", () => {
      const tempDir = makeTempDir("t3pro-host-upd-");
      const resourcesDir = path.join(tempDir, "resources");
      fs.mkdirSync(resourcesDir, { recursive: true });
      fs.writeFileSync(
        path.join(resourcesDir, "app-update.yml"),
        "owner: pingdotgg\nrepo: t3code\nupdaterCacheDirName: custom-t3-updater\n",
      );
      expect(readUpdaterCacheDirName(resourcesDir)).toBe("custom-t3-updater");

      const cacheRoot =
        process.platform === "darwin"
          ? path.join(os.homedir(), "Library", "Caches", "t3pro-test-host-upd")
          : process.platform === "win32"
            ? path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"), "t3pro-test-host-upd")
            : path.join(process.env.XDG_CACHE_HOME || path.join(os.homedir(), ".cache"), "t3pro-test-host-upd");

      const pendingDir = path.join(cacheRoot, "pending");
      fs.mkdirSync(pendingDir, { recursive: true });
      tempDirs.push(cacheRoot);

      fs.writeFileSync(path.join(resourcesDir, "app-update.yml"), "updaterCacheDirName: t3pro-test-host-upd\n");
      const zipPath = path.join(pendingDir, "T3-Code-test.zip");
      fs.writeFileSync(zipPath, "fake-zip-payload");
      const sha512 = computeFileSha512Base64(zipPath);

      fs.writeFileSync(
        path.join(pendingDir, "update-info.json"),
        JSON.stringify({ fileName: "T3-Code-test.zip", sha512 }),
      );
      const valid = findPendingHostUpdate(resourcesDir);
      expect(valid?.fileName).toBe("T3-Code-test.zip");
      expect(valid?.sha512).toBe(sha512);

      // Tampered zip should fail sha512 verification
      fs.writeFileSync(zipPath, "tampered-zip-payload");
      expect(findPendingHostUpdate(resourcesDir)).toBeNull();
    });
  });
});
