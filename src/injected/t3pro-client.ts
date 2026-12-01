const DEBUG = false;

type ViewMode = string;
type ProTab =
  | "general"
  | "plugins"
  | "notifications"
  | "console-log"
  | "updater"
  | "backup-restore";

interface ClientLogEntry {
  timestamp: string;
  level: "info" | "warn" | "error" | "debug";
  source: string;
  message: string;
}

const PRO_TABS: ReadonlyArray<{ id: ProTab; label: string; iconSvg: string }> = [
  {
    id: "general",
    label: "General",
    iconSvg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="size-4 h-5 shrink-0 text-(--sidebar-icon-color)"><path d="M20 7h-9"/><path d="M14 17H5"/><circle cx="17" cy="17" r="3"/><circle cx="7" cy="7" r="3"/></svg>`,
  },
  {
    id: "plugins",
    label: "Plugins",
    iconSvg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="size-4 h-5 shrink-0 text-(--sidebar-icon-color)"><path d="M12 2v4"/><path d="M15 6H9a3 3 0 0 0-3 3v3h12V9a3 3 0 0 0-3-3Z"/><path d="M8 12v4a4 4 0 0 0 8 0v-4"/></svg>`,
  },
  {
    id: "notifications",
    label: "Notification",
    iconSvg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="size-4 h-5 shrink-0 text-(--sidebar-icon-color)"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/></svg>`,
  },
  {
    id: "console-log",
    label: "Console Log",
    iconSvg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="size-4 h-5 shrink-0 text-(--sidebar-icon-color)"><polyline points="4 17 10 11 4 5"/><line x1="12" x2="20" y1="19" y2="19"/></svg>`,
  },
  {
    id: "updater",
    label: "Updater",
    iconSvg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="size-4 h-5 shrink-0 text-(--sidebar-icon-color)"><path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/></svg>`,
  },
  {
    id: "backup-restore",
    label: "Backup & Restore",
    iconSvg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="size-4 h-5 shrink-0 text-(--sidebar-icon-color)"><rect width="20" height="5" x="2" y="3" rx="1"/><path d="M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8"/><path d="M10 12h4"/></svg>`,
  },
];

const FOLDER_ICON_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="size-3.5 shrink-0"><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/></svg>`;

const STORAGE_MODE_KEY = "t3pro.activeViewMode";
const STORAGE_PREFS_KEY = "t3pro.prefs";
const clientLogs: ClientLogEntry[] = [];
const eventListeners = new Map<string, Set<(payload: unknown) => void>>();

let activeProTab: ProTab | null = null;

interface NotificationPrefs {
  enabled: boolean;
  onlyWhenUnfocused: boolean;
  sound: boolean;
  focusOnClick: boolean;
  aiCompleted: boolean;
  aiInputNeeded: boolean;
  aiApprovalNeeded: boolean;
  aiError: boolean;
  t3CodeUpdates: boolean;
  t3ProUpdates: boolean;
  hotReloadEvents: boolean;
  terminalEvents: boolean;
}

const DEFAULT_NOTIFICATION_PREFS: NotificationPrefs = {
  enabled: true,
  onlyWhenUnfocused: true,
  sound: true,
  focusOnClick: true,
  aiCompleted: true,
  aiInputNeeded: true,
  aiApprovalNeeded: true,
  aiError: true,
  t3CodeUpdates: true,
  t3ProUpdates: true,
  hotReloadEvents: true,
  terminalEvents: true,
};

const PLUGIN_TAGS = [
  "AI & Agents",
  "Appearance",
  "Chat",
  "Code Editor",
  "Commands",
  "Developer",
  "File Explorer",
  "Notifications",
  "Presence",
  "Terminal",
  "Utilities",
] as const;

type PluginTag = (typeof PLUGIN_TAGS)[number];
type PluginStatusFilter = "all" | "favorites" | "enabled" | "disabled" | "new";

interface PluginItem {
  id: string;
  name: string;
  description: string;
  version: string;
  author: string;
  authorUrl?: string;
  links?: { homepage?: string; repository?: string };
  showInfo?: boolean;
  tags: PluginTag[];
  enabled: boolean;
  favorite?: boolean;
  isNew?: boolean;
  keybind?: string;
  settings: Record<string, boolean | string | number>;
}

const GEAR_ICON_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width:12px;height:12px;flex-shrink:0"><path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/></svg>`;
const KEY_ICON_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width:12px;height:12px;flex-shrink:0"><rect width="20" height="16" x="2" y="4" rx="2"/><path d="M6 8h.01"/><path d="M10 8h.01"/><path d="M14 8h.01"/><path d="M18 8h.01"/><path d="M8 12h.01"/><path d="M12 12h.01"/><path d="M16 12h.01"/><path d="M7 16h10"/></svg>`;

const OFFICIAL_PLUGIN_IDS = new Set(["code-mode", "discord-rpc"]);
const DEFAULT_PLUGINS: PluginItem[] = [];

const STORAGE_PLUGINS_KEY = "t3pro.pluginsCatalog";

function loadPlugins(): PluginItem[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_PLUGINS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as PluginItem[];
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch {}
  return DEFAULT_PLUGINS.map((p) => ({ ...p, settings: { ...p.settings } }));
}

function savePlugins(plugins: PluginItem[]): void {
  try {
    window.localStorage.setItem(STORAGE_PLUGINS_KEY, JSON.stringify(plugins));
  } catch {}
}

let pluginSearchQuery = "";
let pluginStatusFilter: PluginStatusFilter = "all";
const pluginSelectedTags = new Set<PluginTag>();
let tagsDropdownOpen = false;
let capturingGlobalShortcut = false;
let capturingPluginKeybindId: string | null = null;

function formatKeyCombo(event: KeyboardEvent): string | null {
  const key = event.key;
  if (["Control", "Shift", "Alt", "Meta"].includes(key)) return null;
  const parts: string[] = [];
  if (event.ctrlKey) parts.push("Ctrl");
  if (event.altKey) parts.push("Alt");
  if (event.shiftKey) parts.push("Shift");
  if (event.metaKey) parts.push("Meta");
  const normalizedKey = key.length === 1 ? key.toUpperCase() : key;
  parts.push(normalizedKey);
  return parts.join("+");
}

function matchesKeyCombo(event: KeyboardEvent, combo: string | undefined): boolean {
  if (!combo) return false;
  const current = formatKeyCombo(event);
  return current !== null && current.toLowerCase() === combo.toLowerCase();
}

interface ProPrefs {
  hotReload: boolean;
  safeMode: boolean;
  developerMode: boolean;
  pluginsShortcut: string;
  notifications: NotificationPrefs;
}

function loadPrefs(): ProPrefs {
  try {
    const raw = window.localStorage.getItem(STORAGE_PREFS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<ProPrefs>;
      return {
        hotReload: true,
        safeMode: false,
        developerMode: false,
        pluginsShortcut: "Alt+P",
        ...parsed,
        notifications: {
          ...DEFAULT_NOTIFICATION_PREFS,
          ...(parsed.notifications ?? {}),
        },
      };
    }
  } catch {}
  return {
    hotReload: true,
    safeMode: false,
    developerMode: false,
    pluginsShortcut: "Alt+P",
    notifications: { ...DEFAULT_NOTIFICATION_PREFS },
  };
}

function savePrefs(
  patch: Partial<Omit<ProPrefs, "notifications">> & {
    notifications?: Partial<NotificationPrefs>;
  },
): void {
  const current = loadPrefs();
  const next: ProPrefs = {
    ...current,
    ...patch,
    notifications: {
      ...current.notifications,
      ...(patch.notifications ?? {}),
    },
  };
  try {
    window.localStorage.setItem(STORAGE_PREFS_KEY, JSON.stringify(next));
  } catch {}
}

function pushClientLog(level: ClientLogEntry["level"], source: string, message: string): void {
  if (level === "debug" && !DEBUG) return;
  clientLogs.push({
    timestamp: new Date().toISOString(),
    level,
    source,
    message,
  });
  if (clientLogs.length > 300) clientLogs.shift();
}

function getActiveViewMode(): ViewMode {
  try {
    const saved = window.localStorage.getItem(STORAGE_MODE_KEY);
    return saved === "ide" ? "ide" : "chat";
  } catch {
    return "chat";
  }
}

function setActiveViewMode(mode: ViewMode): void {
  try {
    window.localStorage.setItem(STORAGE_MODE_KEY, mode);
  } catch {}
  window.dispatchEvent(new CustomEvent("t3pro:viewModeChanged", { detail: { mode } }));
  emitEvent("viewMode.changed", { mode });
}

function emitEvent(event: string, payload?: unknown): void {
  const handlers = eventListeners.get(event);
  if (!handlers) return;
  for (const handler of handlers) {
    try {
      handler(payload);
    } catch (error) {
      pushClientLog("error", "events", `Listener error for ${event}: ${String(error)}`);
    }
  }
}

function renderSwitch(id: string, checked: boolean): string {
  return `<button type="button" role="switch" aria-checked="${checked}" data-t3pro-switch="${id}" class="t3pro-switch ${checked ? "is-on" : ""}"><span class="t3pro-switch-thumb"></span></button>`;
}

function renderNotifySwitch(id: keyof NotificationPrefs, checked: boolean): string {
  return `<button type="button" role="switch" aria-checked="${checked}" data-t3pro-notify-switch="${id}" class="t3pro-switch ${checked ? "is-on" : ""}"><span class="t3pro-switch-thumb"></span></button>`;
}

function renderNativeSettingsRow(title: string, description: string, controlHtml: string): string {
  return `
    <div data-slot="settings-row" class="t3pro-settings-row">
      <div class="t3pro-settings-row-main">
        <div class="t3pro-settings-row-title">${title}</div>
        <p class="t3pro-settings-row-desc">${description}</p>
      </div>
      <div class="t3pro-settings-row-control">
        ${controlHtml}
      </div>
    </div>
  `;
}

function renderSettingsSection(heading: string, rowsHtml: string): string {
  return `
    <section class="t3pro-settings-section">
      <h2 class="t3pro-settings-heading">${heading}</h2>
      <div data-slot="settings-group" class="t3pro-settings-group">
        ${rowsHtml}
      </div>
    </section>
  `;
}

const INFO_ICON_SVG = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>`;

function renderProSettingsBody(tab: ProTab): string {
  const prefs = loadPrefs();
  switch (tab) {
    case "general":
      return `
        <div class="t3pro-settings-page">
          ${renderSettingsSection(
            "Runtime",
            [
              renderNativeSettingsRow(
                "Unofficial Mod Status",
                "T3 Pro is an unofficial community mod for T3 Code and is not affiliated with T3 Tools, Inc.",
                `<span class="t3pro-pill-tag">v0.1.0 · Active</span>`,
              ),
              renderNativeSettingsRow(
                "Hot-reload plugins",
                "Apply plugin installs, toggles, and edits in ~/.t3pro/plugins/ without restarting T3 Code.",
                renderSwitch("hotReload", prefs.hotReload),
              ),
              renderNativeSettingsRow(
                "Safe Mode",
                "Start T3 Code with all third-party plugins disabled on next launch.",
                renderSwitch("safeMode", prefs.safeMode),
              ),
              renderNativeSettingsRow(
                "Developer Mode",
                "Write verbose debug logs to logs/debug/latest.log and expose window.t3pro helpers.",
                renderSwitch("developerMode", prefs.developerMode),
              ),
            ].join(""),
          )}
        </div>
      `;
    case "plugins": {
      const plugins = loadPlugins();
      const installedCount = plugins.length;
      const activeCount = plugins.filter((p) => p.enabled).length;
      const inactiveCount = installedCount - activeCount;
      const filtered = plugins
        .filter((plugin) => {
          if (pluginStatusFilter === "enabled" && !plugin.enabled) return false;
          if (pluginStatusFilter === "disabled" && plugin.enabled) return false;
          if (
            pluginSelectedTags.size > 0 &&
            !plugin.tags.some((t) => pluginSelectedTags.has(t))
          ) {
            return false;
          }
          if (pluginSearchQuery.trim()) {
            const q = pluginSearchQuery.trim().toLowerCase();
            if (
              !plugin.name.toLowerCase().includes(q) &&
              !plugin.description.toLowerCase().includes(q)
            ) {
              return false;
            }
          }
          return true;
        })
        .sort((a, b) => (b.favorite ? 1 : 0) - (a.favorite ? 1 : 0));

      return `
        <div class="t3pro-settings-page is-wide">
          <div class="t3pro-plugins-banner">
            <div>
              <div class="t3pro-settings-row-title">T3 Pro Plugins</div>
              <p class="t3pro-settings-row-desc">Extend T3 Code with hot-reloading plugins in ~/.t3pro/plugins/.</p>
              <div class="t3pro-shortcut-inline">
                <span>Shortcut</span>
                <button type="button" class="t3pro-info-btn" data-t3pro-action="shortcut-info" title="About shortcut">${INFO_ICON_SVG}</button>
                <span>:</span>
                <button type="button" class="t3pro-icon-btn t3pro-shortcut-box ${capturingGlobalShortcut ? "is-capturing" : ""}" data-t3pro-action="bind-plugins-shortcut">
                  ${capturingGlobalShortcut ? "Press keys..." : prefs.pluginsShortcut || "Unbound"}
                </button>
              </div>
            </div>
            <div class="t3pro-plugins-actions">
              <button type="button" class="t3pro-add-plugin-btn" data-t3pro-action="open-add-plugin">+ Add Plugin</button>
            </div>
          </div>

          <div class="t3pro-plugins-filters">
            <input type="text" class="t3pro-native-input" data-t3pro-plugin-search placeholder="Search for a plugin..." value="${pluginSearchQuery.replace(/"/g, "&quot;")}" />
            <div class="t3pro-tags-dropdown">
              <button type="button" class="t3pro-native-btn" data-t3pro-action="toggle-tags-dropdown">
                ${pluginSelectedTags.size > 0 ? `Tags (${pluginSelectedTags.size})` : "Filter by Tags"}
              </button>
              ${
                tagsDropdownOpen
                  ? `<div class="t3pro-tags-popover">
                      ${PLUGIN_TAGS.map(
                        (tag) => `
                        <label class="t3pro-tag-option">
                          <span>${tag}</span>
                          <input type="checkbox" data-t3pro-tag-check="${tag}" ${pluginSelectedTags.has(tag) ? "checked" : ""} />
                        </label>`,
                      ).join("")}
                    </div>`
                  : ""
              }
            </div>
          </div>

          <div class="t3pro-stat-filters">
            <button type="button" class="t3pro-stat-box ${pluginStatusFilter === "all" ? "is-active" : ""}" data-t3pro-stat-filter="all">
              <span>Installed</span>
              <span class="t3pro-stat-count">${installedCount}</span>
            </button>
            <button type="button" class="t3pro-stat-box ${pluginStatusFilter === "enabled" ? "is-active" : ""}" data-t3pro-stat-filter="enabled">
              <span>Active</span>
              <span class="t3pro-stat-count">${activeCount}</span>
            </button>
            <button type="button" class="t3pro-stat-box ${pluginStatusFilter === "disabled" ? "is-active" : ""}" data-t3pro-stat-filter="disabled">
              <span>Inactive</span>
              <span class="t3pro-stat-count">${inactiveCount}</span>
            </button>
          </div>

          <div class="t3pro-plugins-grid">
            ${
              filtered.length > 0
                ? filtered
                    .map(
                      (plugin) => `
                  <div class="t3pro-plugin-card" data-plugin-id="${plugin.id}">
                    <div>
                      <div class="t3pro-plugin-card-head">
                        <div style="display:flex;align-items:center;gap:6px;min-width:0;">
                          <span class="t3pro-plugin-title">${plugin.name}</span>
                          <span class="t3pro-pill-tag">${OFFICIAL_PLUGIN_IDS.has(plugin.id) ? "Official" : "User Plugin"}</span>
                        </div>
                        <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
                          <button type="button" class="t3pro-fav-btn ${plugin.favorite ? "is-fav" : ""}" data-t3pro-plugin-fav="${plugin.id}" title="Favorite">${plugin.favorite ? "★" : "☆"}</button>
                          ${plugin.showInfo !== false ? `<button type="button" class="t3pro-info-btn" data-t3pro-plugin-info="${plugin.id}" title="Plugin info">${INFO_ICON_SVG}</button>` : ""}
                        </div>
                      </div>
                      <p class="t3pro-plugin-desc">${plugin.description}</p>
                    </div>
                    <div class="t3pro-plugin-footer">
                      <div class="t3pro-plugin-footer-actions">
                        <button type="button" class="t3pro-icon-btn" data-t3pro-plugin-settings="${plugin.id}">${GEAR_ICON_SVG}<span>Settings</span></button>
                        <button type="button" class="t3pro-icon-btn ${capturingPluginKeybindId === plugin.id ? "is-capturing" : ""}" data-t3pro-plugin-keybind="${plugin.id}">
                          ${KEY_ICON_SVG}<span>${capturingPluginKeybindId === plugin.id ? "Press keys..." : plugin.keybind ? plugin.keybind : "Keybind"}</span>
                        </button>
                        ${!plugin.enabled && !OFFICIAL_PLUGIN_IDS.has(plugin.id) ? `<button type="button" class="t3pro-icon-btn t3pro-btn-danger" data-t3pro-plugin-delete="${plugin.id}" title="Delete plugin"><span>Delete</span></button>` : ""}
                      </div>
                      ${renderSwitch(`plugin:${plugin.id}`, plugin.enabled)}
                    </div>
                  </div>
                `,
                    )
                    .join("")
                : `<div class="t3pro-pill-tag">No plugins match the current filters.</div>`
            }
          </div>
        </div>
      `;
    }
    case "notifications": {
      const n = prefs.notifications;
      return `
        <div class="t3pro-settings-page">
          ${renderSettingsSection(
            "Delivery & Behavior",
            [
              renderNativeSettingsRow(
                "Enable Native Notifications",
                "Use your operating system's native notification center (Windows, macOS, Linux).",
                renderNotifySwitch("enabled", n.enabled),
              ),
              renderNativeSettingsRow(
                "Only Notify When Unfocused",
                "Avoid showing banners while T3 Code is the active foreground window.",
                renderNotifySwitch("onlyWhenUnfocused", n.onlyWhenUnfocused),
              ),
              renderNativeSettingsRow(
                "Notification Sound",
                "Play the OS notification sound when a notification appears.",
                renderNotifySwitch("sound", n.sound),
              ),
              renderNativeSettingsRow(
                "Jump to Thread on Click",
                "Focus T3 Code and open the related thread when clicking a notification.",
                renderNotifySwitch("focusOnClick", n.focusOnClick),
              ),
            ].join(""),
          )}
          ${renderSettingsSection(
            "AI Chat & Agent Events",
            [
              renderNativeSettingsRow(
                "AI Reply Completed",
                "Notify when the assistant finishes a turn.",
                renderNotifySwitch("aiCompleted", n.aiCompleted),
              ),
              renderNativeSettingsRow(
                "Waiting for User Input",
                "Notify when an agent asks a question or waits for form input.",
                renderNotifySwitch("aiInputNeeded", n.aiInputNeeded),
              ),
              renderNativeSettingsRow(
                "Approval Required",
                "Notify when an agent requests permission to run a command or edit.",
                renderNotifySwitch("aiApprovalNeeded", n.aiApprovalNeeded),
              ),
              renderNativeSettingsRow(
                "AI Turn Error / Failed",
                "Notify if an assistant turn fails or exits with an error.",
                renderNotifySwitch("aiError", n.aiError),
              ),
            ].join(""),
          )}
          ${renderSettingsSection(
            "Updates, Hot-Reload & Terminal",
            [
              renderNativeSettingsRow(
                "T3 Code App Updates",
                "Notify when a T3 Code update is available, downloaded, or fails.",
                renderNotifySwitch("t3CodeUpdates", n.t3CodeUpdates),
              ),
              renderNativeSettingsRow(
                "T3 Pro Mod Updates",
                "Notify when a new T3 Pro mod update is detected.",
                renderNotifySwitch("t3ProUpdates", n.t3ProUpdates),
              ),
              renderNativeSettingsRow(
                "Hot-Reload Events",
                "Notify on plugin or client hot-reload success and error events.",
                renderNotifySwitch("hotReloadEvents", n.hotReloadEvents),
              ),
              renderNativeSettingsRow(
                "Terminal & Project Scripts",
                "Notify when a project script or terminal task runs/finishes.",
                renderNotifySwitch("terminalEvents", n.terminalEvents),
              ),
            ].join(""),
          )}
        </div>
      `;
    }
    case "console-log":
      return `
        <div class="t3pro-settings-page">
          ${renderSettingsSection(
            "Live Logs",
            `
              <div class="t3pro-settings-row">
                <pre class="t3pro-log-pre">${
                  clientLogs.length > 0
                    ? clientLogs
                        .map((l) => `[${l.timestamp}] [${l.level.toUpperCase()}] [${l.source}] ${l.message}`)
                        .join("\n")
                    : "No log entries recorded yet."
                }</pre>
              </div>
            `,
          )}
        </div>
      `;
    case "updater":
      return `
        <div class="t3pro-settings-page">
          ${renderSettingsSection(
            "Core Patch Updates",
            [
              renderNativeSettingsRow(
                "Core Patch Version",
                "Core ASAR updates require one T3 Code restart. Plugin updates hot-reload automatically.",
                `<button type="button" class="t3pro-native-btn" data-t3pro-action="check-update">Check for Updates</button>`,
              ),
            ].join(""),
          )}
          ${renderSettingsSection(
            "T3 Code Host Updates",
            [
              renderNativeSettingsRow(
                "Pending T3 Code Update",
                "Applies any official T3 Code update downloaded in cache and automatically re-applies T3 Pro.",
                `<button type="button" class="t3pro-native-btn" data-t3pro-action="apply-host-update">Checking...</button>`,
              ),
            ].join(""),
          )}
        </div>
      `;
    case "backup-restore":
      return `
        <div class="t3pro-settings-page">
          ${renderSettingsSection(
            "Configuration & Recovery",
            [
              renderNativeSettingsRow(
                "Export Settings & Plugins",
                "Save your ~/.t3pro/settings.json and plugin configurations to a backup file.",
                `<button type="button" class="t3pro-native-btn" data-t3pro-action="export-backup">Export Backup</button>`,
              ),
              renderNativeSettingsRow(
                "Restore Original T3 Code",
                "Revert stub app.asar back to original _app.asar (use uninstall.ps1 or uninstall.sh).",
                `<span class="t3pro-pill-tag">Backup Ready</span>`,
              ),
            ].join(""),
          )}
        </div>
      `;
  }
}

function openShortcutInfoModal(): void {
  document.getElementById("t3pro-modal-root")?.remove();
  const prefs = loadPrefs();
  const backdrop = document.createElement("div");
  backdrop.id = "t3pro-modal-root";
  backdrop.className = "t3pro-modal-backdrop";
  backdrop.innerHTML = `
    <div class="t3pro-modal" role="dialog" aria-label="Plugins Shortcut Info">
      <div class="t3pro-modal-head">
        <span>Plugins Shortcut</span>
        <button type="button" class="t3pro-icon-btn" data-t3pro-modal-close>✕</button>
      </div>
      <p class="t3pro-settings-row-desc">
        Pressing <span class="t3pro-kbd">${prefs.pluginsShortcut || "Unbound"}</span> from anywhere in T3 Code opens <strong>Settings → Pro → Plugins</strong>.
        Click the shortcut box to record a multi-key combination (or press Backspace while recording to unbind).
      </p>
      <div style="display: flex; justify-content: space-between;">
        <button type="button" class="t3pro-native-btn" data-t3pro-reset-shortcut>Reset to Alt+P</button>
        <button type="button" class="t3pro-native-btn" data-t3pro-modal-close>Close</button>
      </div>
    </div>
  `;
  document.body.appendChild(backdrop);
  const close = () => backdrop.remove();
  backdrop.addEventListener("click", (e) => {
    if (e.target === backdrop) close();
  });
  backdrop.querySelectorAll("[data-t3pro-modal-close]").forEach((el) => el.addEventListener("click", close));
  backdrop.querySelector("[data-t3pro-reset-shortcut]")?.addEventListener("click", () => {
    savePrefs({ pluginsShortcut: "Alt+P" });
    rerenderActiveProPanel();
    close();
  });
}

function renderSimpleMarkdown(md: string): string {
  const escaped = md.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const blocks: string[] = [];
  const withCode = escaped.replace(/```[\w-]*\n([\s\S]*?)```/g, (_m, code) => {
    const idx = blocks.length;
    blocks.push(`<pre><code>${code.trimEnd()}</code></pre>`);
    return `__CODE_BLOCK_${idx}__`;
  });
  const html = withCode
    .split(/\r?\n/)
    .map((line) => {
      if (line.startsWith("### ")) return `<h3>${line.slice(4)}</h3>`;
      if (line.startsWith("## ")) return `<h2>${line.slice(3)}</h2>`;
      if (line.startsWith("# ")) return `<h1>${line.slice(2)}</h1>`;
      if (line.startsWith("- ")) return `<ul><li>${line.slice(2)}</li></ul>`;
      if (!line.trim()) return "";
      return `<p>${line}</p>`;
    })
    .join("")
    .replace(/<\/ul><ul>/g, "")
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/__CODE_BLOCK_(\d+)__/g, (_m, i) => blocks[Number(i)] ?? "");
  return html || `<p>No README.md found for this plugin.</p>`;
}

function openPluginInfoModal(pluginId: string): void {
  const installed = loadPlugins().find((p) => p.id === pluginId);
  const name = installed?.name ?? pluginId;
  const version = installed?.version ?? "0.1.0";
  const author = installed?.author ?? "Community";
  const description = installed?.description ?? "";
  const repoUrl = installed?.links?.repository ?? "";

  document.getElementById("t3pro-modal-root")?.remove();
  const backdrop = document.createElement("div");
  backdrop.id = "t3pro-modal-root";
  backdrop.className = "t3pro-modal-backdrop";
  backdrop.innerHTML = `
    <div class="t3pro-modal" style="width:min(640px,92vw);" role="dialog" aria-label="${name} Info">
      <div class="t3pro-modal-head">
        <span>${name} <span class="t3pro-pill-tag" style="margin-left:6px">v${version} · by ${author}</span></span>
        <button type="button" class="t3pro-icon-btn" data-t3pro-modal-close>✕</button>
      </div>
      <p class="t3pro-settings-row-desc">${description}</p>
      <div class="t3pro-md-body" data-t3pro-readme-body>Loading README.md...</div>
      <div style="display:flex;justify-content:space-between;align-items:center;">
        ${repoUrl ? `<button type="button" class="t3pro-native-btn" data-t3pro-open-repo="${repoUrl}">Open on GitHub</button>` : `<span></span>`}
        <button type="button" class="t3pro-native-btn" data-t3pro-modal-close>Close</button>
      </div>
    </div>
  `;
  document.body.appendChild(backdrop);

  const close = () => backdrop.remove();
  backdrop.addEventListener("click", (e) => {
    if (e.target === backdrop) close();
  });
  backdrop.querySelectorAll("[data-t3pro-modal-close]").forEach((el) => el.addEventListener("click", close));
  backdrop.querySelector<HTMLButtonElement>("[data-t3pro-open-repo]")?.addEventListener("click", (e) => {
    const url = (e.currentTarget as HTMLButtonElement).dataset.t3proOpenRepo;
    if (url) void invokeMain("t3pro:openExternal", url);
  });

  void invokeMain<string>("t3pro:plugins:readReadme", { pluginId }).then((md) => {
    const body = backdrop.querySelector("[data-t3pro-readme-body]");
    if (body) body.innerHTML = renderSimpleMarkdown(md || "");
  });
}

function rerenderActiveProPanel(): void {
  const proPanel = document.getElementById("t3pro-native-settings-panel");
  if (!proPanel || !activeProTab) return;
  proPanel.innerHTML = renderProSettingsBody(activeProTab);
  wireProSettingsEvents(proPanel);
}

function openAddPluginModal(): void {
  document.getElementById("t3pro-modal-root")?.remove();
  const backdrop = document.createElement("div");
  backdrop.id = "t3pro-modal-root";
  backdrop.className = "t3pro-modal-backdrop";
  backdrop.innerHTML = `
    <div class="t3pro-modal" role="dialog" aria-label="Add Plugin">
      <div class="t3pro-modal-head">
        <span>Add Plugin</span>
        <button type="button" class="t3pro-icon-btn" data-t3pro-modal-close>✕</button>
      </div>
      <div class="t3pro-settings-group" style="padding: 12px; display: flex; flex-direction: column; gap: 10px;">
        <div class="t3pro-settings-row-title">Install from .t3pkg / .zip</div>
        <div style="display: flex; gap: 8px;">
          <input type="text" class="t3pro-native-input" data-t3pro-pkg-path placeholder="C:\\path\\to\\plugin.t3pkg" />
          <button type="button" class="t3pro-native-btn" data-t3pro-modal-install-pkg>Install</button>
        </div>
      </div>
      <div class="t3pro-settings-group" style="padding: 12px; display: flex; flex-direction: column; gap: 10px;">
        <div class="t3pro-settings-row-title">Clone Git Repository</div>
        <div style="display: flex; gap: 8px;">
          <input type="text" class="t3pro-native-input" data-t3pro-git-url placeholder="https://github.com/user/t3pro-plugin" />
          <button type="button" class="t3pro-native-btn" data-t3pro-modal-clone-git>Clone</button>
        </div>
      </div>
      <div style="display: flex; justify-content: space-between; align-items: center;">
        <button type="button" class="t3pro-native-btn" data-t3pro-modal-open-folder>Open Plugins Folder</button>
        <button type="button" class="t3pro-native-btn" data-t3pro-modal-close>Close</button>
      </div>
    </div>
  `;
  document.body.appendChild(backdrop);

  const close = () => backdrop.remove();
  backdrop.addEventListener("click", (e) => {
    if (e.target === backdrop) close();
  });
  backdrop.querySelectorAll("[data-t3pro-modal-close]").forEach((el) => el.addEventListener("click", close));

  backdrop.querySelector("[data-t3pro-modal-install-pkg]")?.addEventListener("click", () => {
    const val = (backdrop.querySelector<HTMLInputElement>("[data-t3pro-pkg-path]")?.value ?? "").trim();
    if (!val) return;
    pushClientLog("info", "plugins", `Requested package install: ${val}`);
    void invokeMain<UiNode[]>("t3pro:plugins:installArchive", { path: val })
      .then((bundles) => {
        if (Array.isArray(bundles) && bundles.length > 0) {
          applyPluginBundles(bundles);
          showSdkToast("Plugin package installed");
        } else {
          showSdkToast("Install failed: Invalid response from host");
          rerenderActiveProPanel();
        }
      })
      .catch((err) => showSdkToast(`Install failed: ${String(err)}`));
    window.dispatchEvent(new CustomEvent("t3pro:pluginInstallPackage", { detail: { path: val } }));
    close();
  });

  backdrop.querySelector("[data-t3pro-modal-clone-git]")?.addEventListener("click", () => {
    const url = (backdrop.querySelector<HTMLInputElement>("[data-t3pro-git-url]")?.value ?? "").trim();
    if (!url) return;
    pushClientLog("info", "plugins", `Cloning plugin repository: ${url}`);
    void invokeMain<UiNode[]>("t3pro:plugins:installGit", { url })
      .then((bundles) => {
        if (Array.isArray(bundles) && bundles.length > 0) {
          applyPluginBundles(bundles);
          showSdkToast("Plugin repository installed");
        } else {
          showSdkToast("Clone failed: Invalid response from host");
          rerenderActiveProPanel();
        }
      })
      .catch((err) => showSdkToast(`Clone failed: ${String(err)}`));
    window.dispatchEvent(new CustomEvent("t3pro:pluginCloneGit", { detail: { url } }));
    close();
  });

  backdrop.querySelector("[data-t3pro-modal-open-folder]")?.addEventListener("click", () => {
    pushClientLog("info", "plugins", "Open ~/.t3pro/plugins/ requested");
    void invokeMain("t3pro:plugins:openFolder");
    window.dispatchEvent(new CustomEvent("t3pro:openPluginsFolder"));
  });
}

type UiNode = Record<string, any>;
const pluginSettingsSchemas = new Map<string, { nodes: UiNode[]; onAction?: (action: string) => void | Promise<void> }>();
const activeClientCleanups = new Map<string, () => void>();
const pluginCommands = new Map<string, { pluginId: string; label: string; keybind?: string; run: () => void | Promise<void> }>();

function getT3ProNative(): {
  invoke?: (channel: string, payload?: unknown) => Promise<unknown>;
  onEvent?: (listener: (ev: { channel?: string; payload?: unknown }) => void) => () => void;
  showNativeNotification?: (payload: {
    title: string;
    body: string;
    silent?: boolean;
    threadId?: string;
    environmentId?: string;
    category?: string;
  }) => Promise<unknown>;
} | undefined {
  return (window as unknown as { t3proNative?: ReturnType<typeof getT3ProNative> }).t3proNative;
}

function getDesktopBridge(): Record<string, any> | undefined {
  return (window as unknown as { desktopBridge?: Record<string, any> }).desktopBridge;
}

async function invokeMain<T = unknown>(channel: string, payload?: unknown): Promise<T | undefined> {
  const native = getT3ProNative();
  if (native && typeof native.invoke === "function") {
    return (await native.invoke(channel, payload)) as T;
  }
  const bridge = getDesktopBridge();
  if (bridge && typeof bridge.t3proInvoke === "function") {
    return (await bridge.t3proInvoke(channel, payload)) as T;
  }
  return undefined;
}

function showSdkToast(message: string): void {
  const el = document.createElement("div");
  el.className = "t3pro-ui-toast";
  el.textContent = message;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 3200);
}

function evalCondition(rule: UiNode | undefined, values: Record<string, unknown>): boolean {
  if (!rule || typeof rule.key !== "string") return true;
  const val = values[rule.key];
  if ("equals" in rule) return val === rule.equals;
  if ("notEquals" in rule) return val !== rule.notEquals;
  if ("truthy" in rule) return Boolean(val) === Boolean(rule.truthy);
  return true;
}

function escapeAttr(val: unknown): string {
  return String(val ?? "").replace(/"/g, "&quot;");
}

function renderUiNodes(nodes: UiNode[], values: Record<string, unknown>): string {
  return nodes
    .map((node) => {
      if (!evalCondition(node.visibleWhen, values)) return "";
      const disabled = node.disabledWhen && !evalCondition(node.disabledWhen, values) ? "disabled" : "";
      switch (node.type) {
        case "section":
          return `<div class="t3pro-ui-section">
            <div class="t3pro-ui-section-title">${node.title ?? ""}</div>
            ${node.description ? `<p class="t3pro-ui-section-desc">${node.description}</p>` : ""}
            ${renderUiNodes(node.children ?? [], values)}
          </div>`;
        case "card":
          return `<div class="t3pro-ui-card">
            ${node.title ? `<div class="t3pro-ui-section-title">${node.title}</div>` : ""}
            ${node.description ? `<p class="t3pro-ui-section-desc">${node.description}</p>` : ""}
            ${renderUiNodes(node.children ?? [], values)}
          </div>`;
        case "group":
          return `<div class="t3pro-settings-group">${renderUiNodes(node.children ?? [], values)}</div>`;
        case "row":
          return `<div class="t3pro-ui-row" style="flex-wrap:${node.wrap ? "wrap" : "nowrap"};">${renderUiNodes(node.children ?? [], values)}</div>`;
        case "column":
          return `<div class="t3pro-ui-col">${renderUiNodes(node.children ?? [], values)}</div>`;
        case "grid":
          return `<div class="t3pro-ui-grid cols-${node.columns ?? 2}">${renderUiNodes(node.children ?? [], values)}</div>`;
        case "tabs": {
          const tabs = Array.isArray(node.tabs) ? node.tabs : [];
          const activeId = node.defaultTab ?? tabs[0]?.id;
          return `<div class="t3pro-ui-col" data-t3pro-ui-tabs>
            <div class="t3pro-ui-tabs-bar">
              ${tabs.map((t: UiNode) => `<button type="button" class="t3pro-ui-tab-btn ${t.id === activeId ? "is-active" : ""}" data-t3pro-tab-trigger="${escapeAttr(t.id)}">${t.label}</button>`).join("")}
            </div>
            ${tabs.map((t: UiNode) => `<div data-t3pro-tab-panel="${escapeAttr(t.id)}" style="display:${t.id === activeId ? "flex" : "none"};flex-direction:column;gap:8px;">${renderUiNodes(t.children ?? [], values)}</div>`).join("")}
          </div>`;
        }
        case "collapsible":
          return `<details class="t3pro-ui-collapsible" ${node.defaultOpen ? "open" : ""}>
            <summary>${node.title ?? "Details"}</summary>
            <div class="t3pro-ui-collapsible-body">${renderUiNodes(node.children ?? [], values)}</div>
          </details>`;
        case "callout":
          return `<div class="t3pro-ui-callout is-${node.tone ?? "info"}">
            ${node.title ? `<div style="font-weight:600;margin-bottom:2px;">${node.title}</div>` : ""}
            <div>${node.message ?? ""}</div>
          </div>`;
        case "divider":
          return `<div class="t3pro-ui-divider"></div>`;
        case "spacer":
          return `<div style="height:${node.size === "lg" ? 16 : node.size === "sm" ? 4 : 8}px;"></div>`;
        case "heading":
          return `<div class="t3pro-ui-section-title">${node.text ?? ""}</div>`;
        case "paragraph":
          return `<p class="t3pro-ui-section-desc">${node.text ?? ""}</p>`;
        case "badge":
          return `<span class="t3pro-ui-badge">${node.text ?? ""}</span>`;
        case "codeBlock":
          return `<pre class="t3pro-ui-code">${escapeAttr(node.code ?? "")}</pre>`;
        case "keyValue":
          return `<div class="t3pro-ui-kv">${(node.items ?? []).map((it: UiNode) => `<div class="t3pro-ui-kv-item"><span class="t3pro-settings-row-desc">${it.label}</span><span>${it.value}</span></div>`).join("")}</div>`;
        case "toggle":
          return renderNativeSettingsRow(node.label, node.description ?? "", renderSwitch(`pset:${node.key}`, Boolean(values[node.key] ?? node.defaultValue)));
        case "text":
          return renderNativeSettingsRow(
            node.label,
            node.description ?? "",
            `<input type="${node.secret ? "password" : "text"}" class="t3pro-native-input" style="max-width:200px;" ${disabled} data-t3pro-pset-input="${escapeAttr(node.key)}" placeholder="${escapeAttr(node.placeholder ?? "")}" value="${escapeAttr(values[node.key] ?? node.defaultValue ?? "")}" />`,
          );
        case "textarea":
          return `<div class="t3pro-ui-col" style="padding:8px 12px;">
            <div class="t3pro-settings-row-title">${node.label}</div>
            ${node.description ? `<p class="t3pro-settings-row-desc">${node.description}</p>` : ""}
            <textarea class="t3pro-ui-textarea" rows="${node.rows ?? 3}" ${disabled} data-t3pro-pset-input="${escapeAttr(node.key)}" placeholder="${escapeAttr(node.placeholder ?? "")}">${escapeAttr(values[node.key] ?? node.defaultValue ?? "")}</textarea>
          </div>`;
        case "number":
          return renderNativeSettingsRow(
            node.label,
            node.description ?? "",
            `<input type="number" class="t3pro-native-input" style="max-width:110px;" ${disabled} data-t3pro-pset-num="${escapeAttr(node.key)}" min="${node.min ?? ""}" max="${node.max ?? ""}" step="${node.step ?? 1}" value="${escapeAttr(values[node.key] ?? node.defaultValue ?? 0)}" />`,
          );
        case "slider": {
          const cur = values[node.key] ?? node.defaultValue ?? node.min ?? 0;
          return renderNativeSettingsRow(
            node.label,
            node.description ?? "",
            `<div style="display:flex;align-items:center;gap:8px;">
              <input type="range" ${disabled} data-t3pro-pset-range="${escapeAttr(node.key)}" min="${node.min ?? 0}" max="${node.max ?? 100}" step="${node.step ?? 1}" value="${escapeAttr(cur)}" />
              <span style="font-size:12px;min-width:42px;text-align:right;">${cur}${node.unit ?? ""}</span>
            </div>`,
          );
        }
        case "select": {
          const cur = String(values[node.key] ?? node.defaultValue ?? "");
          return renderNativeSettingsRow(
            node.label,
            node.description ?? "",
            `<select class="t3pro-native-select" ${disabled} data-t3pro-pset-select="${escapeAttr(node.key)}">
              ${(node.options ?? []).map((o: UiNode) => `<option value="${escapeAttr(o.value)}" ${o.value === cur ? "selected" : ""}>${o.label}</option>`).join("")}
            </select>`,
          );
        }
        case "button":
          return renderNativeSettingsRow(
            node.label,
            node.description ?? "",
            `<button type="button" class="t3pro-ui-btn is-${node.variant ?? "secondary"}" ${disabled} data-t3pro-pset-action="${escapeAttr(node.action)}">${node.label}</button>`,
          );
        default:
          return "";
      }
    })
    .join("");
}

function openPluginSettingsModal(pluginId: string): void {
  const plugins = loadPlugins();
  const plugin = plugins.find((p) => p.id === pluginId);
  if (!plugin) return;

  document.getElementById("t3pro-modal-root")?.remove();
  const backdrop = document.createElement("div");
  backdrop.id = "t3pro-modal-root";
  backdrop.className = "t3pro-modal-backdrop";

  const formatSettingLabel = (key: string) =>
    key
      .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
      .replace(/[_-]+/g, " ")
      .replace(/\b\w/g, (c) => c.toUpperCase());

  const schemaEntry = pluginSettingsSchemas.get(pluginId);
  const entries = Object.entries(plugin.settings);
  const rowsHtml = schemaEntry
    ? renderUiNodes(schemaEntry.nodes, plugin.settings)
    : entries.length > 0
      ? entries
          .map(([k, v]) => {
            const label = formatSettingLabel(k);
            if (typeof v === "boolean") {
              return renderNativeSettingsRow(label, "", renderSwitch(`pset:${k}`, v));
            }
            return renderNativeSettingsRow(
              label,
              "",
              `<input type="text" class="t3pro-native-input" style="max-width: 180px;" data-t3pro-pset-input="${k}" value="${String(v).replace(/"/g, "&quot;")}" />`,
            );
          })
          .join("")
      : `<div style="padding: 12px; font-size: 12px; color: var(--muted-foreground);">This plugin has no configurable settings.</div>`;

  backdrop.innerHTML = `
    <div class="t3pro-modal" role="dialog" aria-label="${plugin.name} Settings">
      <div class="t3pro-modal-head">
        <span>${plugin.name} — Settings</span>
        <button type="button" class="t3pro-icon-btn" data-t3pro-modal-close>✕</button>
      </div>
      <p class="t3pro-settings-row-desc">${plugin.description}</p>
      <div class="t3pro-modal-body">
        <div class="${schemaEntry ? "t3pro-settings-group" : "t3pro-settings-group t3pro-settings-grid"}">${rowsHtml}</div>
        <div class="t3pro-settings-group">
          ${renderNativeSettingsRow(
            "Settings Keybind",
            "Multi-key shortcut to open this plugin's settings dialog.",
            `<div style="display: flex; gap: 6px; align-items: center;">
              <span class="t3pro-kbd">${plugin.keybind || "Unbound"}</span>
              ${plugin.keybind ? `<button type="button" class="t3pro-icon-btn" data-t3pro-unbind-plugin>Unbind</button>` : ""}
            </div>`,
          )}
        </div>
      </div>
      <div style="display: flex; justify-content: flex-end;">
        <button type="button" class="t3pro-native-btn" data-t3pro-modal-close>Done</button>
      </div>
    </div>
  `;
  document.body.appendChild(backdrop);

  const close = () => backdrop.remove();
  backdrop.addEventListener("click", (e) => {
    if (e.target === backdrop) close();
  });
  backdrop.querySelectorAll("[data-t3pro-modal-close]").forEach((el) => el.addEventListener("click", close));

  backdrop.querySelectorAll<HTMLButtonElement>("[data-t3pro-switch]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const rawKey = btn.dataset.t3proSwitch ?? "";
      if (!rawKey.startsWith("pset:")) return;
      const settingKey = rawKey.slice(5);
      const nextVal = btn.getAttribute("aria-checked") !== "true";
      btn.setAttribute("aria-checked", String(nextVal));
      btn.classList.toggle("is-on", nextVal);
      const list = loadPlugins();
      const target = list.find((p) => p.id === pluginId);
      if (target) {
        target.settings[settingKey] = nextVal;
        savePlugins(list);
        void invokeMain("t3pro:plugins:setSetting", { pluginId, key: settingKey, value: nextVal });
      }
    });
  });

  backdrop.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("[data-t3pro-pset-input]").forEach((el) => {
    el.addEventListener("change", () => {
      const k = el.dataset.t3proPsetInput;
      if (!k) return;
      const list = loadPlugins();
      const target = list.find((p) => p.id === pluginId);
      if (target) {
        target.settings[k] = el.value;
        savePlugins(list);
        void invokeMain("t3pro:plugins:setSetting", { pluginId, key: k, value: el.value });
      }
    });
  });

  backdrop.querySelectorAll<HTMLInputElement>("[data-t3pro-pset-num], [data-t3pro-pset-range]").forEach((el) => {
    el.addEventListener("input", () => {
      const k = el.dataset.t3proPsetNum ?? el.dataset.t3proPsetRange;
      if (!k) return;
      const numVal = Number(el.value);
      const list = loadPlugins();
      const target = list.find((p) => p.id === pluginId);
      if (target) {
        target.settings[k] = numVal;
        savePlugins(list);
        void invokeMain("t3pro:plugins:setSetting", { pluginId, key: k, value: numVal });
      }
    });
  });

  backdrop.querySelectorAll<HTMLSelectElement>("[data-t3pro-pset-select]").forEach((el) => {
    el.addEventListener("change", () => {
      const k = el.dataset.t3proPsetSelect;
      if (!k) return;
      const list = loadPlugins();
      const target = list.find((p) => p.id === pluginId);
      if (target) {
        target.settings[k] = el.value;
        savePlugins(list);
        void invokeMain("t3pro:plugins:setSetting", { pluginId, key: k, value: el.value });
      }
    });
  });

  backdrop.querySelectorAll<HTMLButtonElement>("[data-t3pro-tab-trigger]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const root = btn.closest("[data-t3pro-ui-tabs]");
      const tabId = btn.dataset.t3proTabTrigger;
      if (!root || !tabId) return;
      root.querySelectorAll("[data-t3pro-tab-trigger]").forEach((b) => b.classList.toggle("is-active", b === btn));
      root.querySelectorAll<HTMLElement>("[data-t3pro-tab-panel]").forEach((p) => {
        p.style.display = p.dataset.t3proTabPanel === tabId ? "flex" : "none";
      });
    });
  });

  backdrop.querySelectorAll<HTMLButtonElement>("[data-t3pro-pset-action]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const action = btn.dataset.t3proPsetAction;
      if (action && schemaEntry?.onAction) {
        void Promise.resolve(schemaEntry.onAction(action)).catch((err) => {
          pushClientLog("error", `plugin:${pluginId}`, `Settings action "${action}" failed: ${String(err)}`);
        });
      }
    });
  });

  backdrop.querySelectorAll<HTMLInputElement>("[data-t3pro-pset-input]").forEach((inp) => {
    inp.addEventListener("change", () => {
      const settingKey = inp.dataset.t3proPsetInput ?? "";
      const list = loadPlugins();
      const target = list.find((p) => p.id === pluginId);
      if (target) {
        target.settings[settingKey] = inp.value;
        savePlugins(list);
      }
    });
  });

  backdrop.querySelector("[data-t3pro-unbind-plugin]")?.addEventListener("click", () => {
    const list = loadPlugins();
    const target = list.find((p) => p.id === pluginId);
    if (target) {
      target.keybind = "";
      savePlugins(list);
    }
    rerenderActiveProPanel();
    close();
    openPluginSettingsModal(pluginId);
  });
}

function wireProSettingsEvents(panel: HTMLElement): void {
  panel.querySelectorAll<HTMLButtonElement>("[data-t3pro-switch]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const key = btn.dataset.t3proSwitch ?? "";
      const nextVal = btn.getAttribute("aria-checked") !== "true";
      btn.setAttribute("aria-checked", String(nextVal));
      btn.classList.toggle("is-on", nextVal);
      if (key.startsWith("plugin:")) {
        const pluginId = key.slice(7);
        const plugins = loadPlugins();
        const target = plugins.find((p) => p.id === pluginId);
        if (target) {
          target.enabled = nextVal;
          savePlugins(plugins);
          if (!nextVal) {
            const cleanup = activeClientCleanups.get(pluginId);
            if (cleanup) {
              try { cleanup(); } catch {}
              activeClientCleanups.delete(pluginId);
            }
          }
          void invokeMain("t3pro:plugins:toggle", { pluginId, enabled: nextVal });
          pushClientLog("info", "plugins", `Plugin ${pluginId} enabled = ${String(nextVal)}`);
          if (loadPrefs().hotReload) {
            window.dispatchEvent(
              new CustomEvent("t3pro:hotReload", { detail: { ok: true, name: target.name } }),
            );
          }
          rerenderActiveProPanel();
        }
        return;
      }
      const prefKey = key as keyof Pick<ProPrefs, "hotReload" | "safeMode" | "developerMode">;
      savePrefs({ [prefKey]: nextVal });
      pushClientLog("info", "settings", `Updated ${prefKey} = ${String(nextVal)}`);
    });
  });

  const pluginSearch = panel.querySelector<HTMLInputElement>("[data-t3pro-plugin-search]");
  pluginSearch?.addEventListener("input", () => {
    pluginSearchQuery = pluginSearch.value;
    const pos = pluginSearch.selectionStart ?? pluginSearchQuery.length;
    rerenderActiveProPanel();
    const nextInput = document.querySelector<HTMLInputElement>("[data-t3pro-plugin-search]");
    nextInput?.focus();
    nextInput?.setSelectionRange(pos, pos);
  });

  const pluginStatus = panel.querySelector<HTMLSelectElement>("[data-t3pro-plugin-status]");
  pluginStatus?.addEventListener("change", () => {
    pluginStatusFilter = pluginStatus.value as PluginStatusFilter;
    rerenderActiveProPanel();
  });

  panel.querySelectorAll<HTMLButtonElement>("[data-t3pro-stat-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const nextFilter = btn.dataset.t3proStatFilter as PluginStatusFilter;
      pluginStatusFilter = pluginStatusFilter === nextFilter && nextFilter !== "all" ? "all" : nextFilter;
      rerenderActiveProPanel();
    });
  });

  panel.querySelector('[data-t3pro-action="shortcut-info"]')?.addEventListener("click", () => {
    openShortcutInfoModal();
  });

  panel.querySelectorAll<HTMLButtonElement>("[data-t3pro-plugin-info]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.dataset.t3proPluginInfo;
      if (id) openPluginInfoModal(id);
    });
  });

  panel.querySelectorAll<HTMLButtonElement>("[data-t3pro-plugin-delete]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.dataset.t3proPluginDelete;
      if (!id) return;
      btn.disabled = true;
      void invokeMain<UiNode[]>("t3pro:plugins:delete", { pluginId: id })
        .then((bundles) => {
          const remaining = loadPlugins().filter((p) => p.id !== id);
          savePlugins(remaining);
          if (Array.isArray(bundles)) applyPluginBundles(bundles);
          else rerenderActiveProPanel();
          showSdkToast(`Deleted plugin "${id}"`);
        })
        .catch((err) => {
          btn.disabled = false;
          showSdkToast(`Delete failed: ${String(err)}`);
        });
    });
  });

  panel.querySelector('[data-t3pro-action="toggle-tags-dropdown"]')?.addEventListener("click", () => {
    tagsDropdownOpen = !tagsDropdownOpen;
    rerenderActiveProPanel();
  });

  panel.querySelectorAll<HTMLInputElement>("[data-t3pro-tag-check]").forEach((chk) => {
    chk.addEventListener("change", () => {
      const tag = chk.dataset.t3proTagCheck as PluginTag;
      if (chk.checked) pluginSelectedTags.add(tag);
      else pluginSelectedTags.delete(tag);
      rerenderActiveProPanel();
    });
  });

  panel.querySelector('[data-t3pro-action="open-add-plugin"]')?.addEventListener("click", () => {
    openAddPluginModal();
  });

  panel.querySelector<HTMLButtonElement>('[data-t3pro-action="check-update"]')?.addEventListener("click", (ev) => {
    const btn = ev.currentTarget as HTMLButtonElement;
    btn.disabled = true;
    btn.textContent = "Checking...";
    void invokeMain<{ version?: string; publishedAt?: string; error?: string } | null>("t3pro:checkUpdates")
      .then((data) => {
        if (data === undefined) {
          showSdkToast("Desktop bridge unavailable. Restart or reinstall T3 Pro.");
          return;
        }
        if (!data?.version) {
          showSdkToast(data?.error ? `Update check failed: ${data.error}` : "Could not check for updates.");
          return;
        }
        if (data.version !== "0.1.0") {
          showSdkToast(`Update available: v${data.version}`);
          void sendNativeNotification({
            category: "t3ProUpdates",
            title: "T3 Pro Update Available",
            body: `T3 Pro v${data.version} is available.`,
            force: true,
          });
        } else {
          showSdkToast("You are on the latest version of T3 Pro.");
        }
      })
      .catch((err) => showSdkToast(`Update check failed: ${String(err)}`))
      .finally(() => {
        btn.disabled = false;
        btn.textContent = "Check for Updates";
      });
  });

  const hostUpdateBtn = panel.querySelector<HTMLButtonElement>('[data-t3pro-action="apply-host-update"]');
  if (hostUpdateBtn) {
    hostUpdateBtn.disabled = true;
    void invokeMain<{ available?: boolean; fileName?: string }>("t3pro:hostUpdate:status")
      .then((status) => {
        if (status?.available) {
          hostUpdateBtn.disabled = false;
          hostUpdateBtn.textContent = "Install Pending Update & Relaunch";
          hostUpdateBtn.title = status.fileName ?? "";
        } else {
          hostUpdateBtn.disabled = true;
          hostUpdateBtn.textContent = "Up to date";
        }
      })
      .catch(() => {
        hostUpdateBtn.disabled = true;
        hostUpdateBtn.textContent = "Unavailable";
      });

    hostUpdateBtn.addEventListener("click", () => {
      hostUpdateBtn.disabled = true;
      hostUpdateBtn.textContent = "Applying & Relaunching...";
      void invokeMain<{ ok?: boolean; error?: string }>("t3pro:hostUpdate:apply")
        .then((res) => {
          if (!res?.ok) {
            hostUpdateBtn.disabled = false;
            hostUpdateBtn.textContent = "Install Pending Update & Relaunch";
            showSdkToast(res?.error || "Could not apply pending T3 Code update.");
          }
        })
        .catch((err) => {
          hostUpdateBtn.disabled = false;
          hostUpdateBtn.textContent = "Install Pending Update & Relaunch";
          showSdkToast(`Host update failed: ${String(err)}`);
        });
    });
  }

  panel.querySelector('[data-t3pro-action="bind-plugins-shortcut"]')?.addEventListener("click", () => {
    capturingGlobalShortcut = !capturingGlobalShortcut;
    capturingPluginKeybindId = null;
    rerenderActiveProPanel();
  });

  panel.querySelectorAll<HTMLButtonElement>("[data-t3pro-plugin-fav]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.dataset.t3proPluginFav;
      const plugins = loadPlugins();
      const target = plugins.find((p) => p.id === id);
      if (target) {
        target.favorite = !target.favorite;
        savePlugins(plugins);
        rerenderActiveProPanel();
      }
    });
  });

  panel.querySelectorAll<HTMLButtonElement>("[data-t3pro-plugin-settings]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.dataset.t3proPluginSettings;
      if (id) openPluginSettingsModal(id);
    });
  });

  panel.querySelectorAll<HTMLButtonElement>("[data-t3pro-plugin-keybind]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.dataset.t3proPluginKeybind ?? null;
      capturingPluginKeybindId = capturingPluginKeybindId === id ? null : id;
      capturingGlobalShortcut = false;
      rerenderActiveProPanel();
    });
  });

  panel.querySelectorAll<HTMLButtonElement>("[data-t3pro-notify-switch]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const key = btn.dataset.t3proNotifySwitch as keyof NotificationPrefs;
      const nextVal = btn.getAttribute("aria-checked") !== "true";
      btn.setAttribute("aria-checked", String(nextVal));
      btn.classList.toggle("is-on", nextVal);
      savePrefs({ notifications: { [key]: nextVal } });
      pushClientLog("info", "notifications", `Updated notifications.${key} = ${String(nextVal)}`);
    });
  });

  panel.querySelector('[data-t3pro-action="test-notification"]')?.addEventListener("click", () => {
    void sendNativeNotification({
      category: "debug",
      title: "T3 Pro Test Notification",
      body: "Native OS notifications are configured and working.",
      force: true,
    });
  });
}

function syncNativeSettingsCategory(): void {
  if (typeof document === "undefined") return;

  const agentsAnchor = document.querySelector('[data-settings-section="/settings/scheduled-tasks"]');
  if (!agentsAnchor) {
    activeProTab = null;
    return;
  }

  const agentsGroupWrapper = agentsAnchor.closest('[role="group"]')?.parentElement;
  const groupsContainer = agentsGroupWrapper?.parentElement;
  if (!groupsContainer || !agentsGroupWrapper) return;

  const maintenanceAnchor = document.querySelector('[data-settings-section="/settings/maintenance"]');
  const maintenanceHeading = maintenanceAnchor
    ?.closest('[role="group"]')
    ?.parentElement?.querySelector("h3");
  if (maintenanceHeading && maintenanceHeading.classList.contains("sr-only")) {
    maintenanceHeading.classList.remove("sr-only");
    maintenanceHeading.textContent = "Others";
  }

  if (!document.getElementById("t3pro-settings-category")) {
    const sampleBtnClass =
      agentsAnchor.getAttribute("class") ??
      "peer/menu-button flex w-full items-center gap-2 overflow-hidden rounded-md p-2 text-left text-sm outline-hidden";

    const proGroup = document.createElement("div");
    proGroup.id = "t3pro-settings-category";
    proGroup.className =
      "flex flex-col gap-1 max-md:border-t max-md:border-sidebar-border max-md:pt-4";
    proGroup.innerHTML = `
      <h3 id="settings-nav-group-pro" class="px-2 text-xs font-medium text-sidebar-muted-foreground/80">Pro</h3>
      <div role="group" aria-labelledby="settings-nav-group-pro">
        <ul data-slot="sidebar-menu" class="flex w-full min-w-0 flex-col gap-1">
          ${PRO_TABS.map(
            (tab) => `
              <li data-slot="sidebar-menu-item" class="group/menu-item relative">
                <button
                  type="button"
                  data-slot="sidebar-menu-button"
                  data-t3pro-nav="${tab.id}"
                  class="${sampleBtnClass}"
                  data-active="false"
                >
                  ${tab.iconSvg}
                  <span class="truncate">${tab.label}</span>
                </button>
              </li>
            `,
          ).join("")}
        </ul>
      </div>
    `;

    agentsGroupWrapper.insertAdjacentElement("afterend", proGroup);

    for (const tab of PRO_TABS) {
      proGroup.querySelector(`[data-t3pro-nav="${tab.id}"]`)?.addEventListener("click", () => {
        activeProTab = tab.id;
        renderProSettingsPanel();
      });
    }

    groupsContainer.addEventListener("click", (event) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest("[data-settings-section]")) {
        activeProTab = null;
        renderProSettingsPanel();
      }
    });
  }

  renderProSettingsPanel();
}

function renderProSettingsPanel(): void {
  const proGroup = document.getElementById("t3pro-settings-category");
  if (proGroup) {
    for (const tab of PRO_TABS) {
      const btn = proGroup.querySelector(`[data-t3pro-nav="${tab.id}"]`);
      const nextActive = activeProTab === tab.id ? "true" : "false";
      if (btn && btn.getAttribute("data-active") !== nextActive) {
        btn.setAttribute("data-active", nextActive);
      }
    }
  }

  const settingsContent = document.querySelector('[data-workspace-area="settings"]');
  if (!settingsContent) return;
  const nativeBody = settingsContent.children[1] as HTMLElement | undefined;
  if (!nativeBody) return;

  let proPanel = document.getElementById("t3pro-native-settings-panel");
  if (activeProTab) {
    if (nativeBody.style.display !== "none") {
      nativeBody.style.display = "none";
    }
    if (!proPanel) {
      proPanel = document.createElement("div");
      proPanel.id = "t3pro-native-settings-panel";
      proPanel.className = "min-h-0 flex-1 overflow-auto px-4 py-6 sm:px-6";
      settingsContent.appendChild(proPanel);
    }
    if (proPanel.dataset.renderedTab !== activeProTab) {
      proPanel.dataset.renderedTab = activeProTab;
      proPanel.innerHTML = renderProSettingsBody(activeProTab);
      wireProSettingsEvents(proPanel);
    }
  } else {
    if (nativeBody.style.display !== "") {
      nativeBody.style.display = "";
    }
    proPanel?.remove();
  }
}

function detectProjectFolderName(): string {
  const headerLinks = document.querySelectorAll("header a, header button, [data-workspace-area] a");
  for (const el of headerLinks) {
    const text = el.textContent?.trim();
    if (text && text.length > 0 && text.length < 48 && !text.includes("/")) {
      return text;
    }
  }
  return "Workspace";
}

function renderAll(): void {
  syncNativeSettingsCategory();
}

async function sendNativeNotification(payload: {
  category: keyof Omit<NotificationPrefs, "enabled" | "onlyWhenUnfocused" | "sound" | "focusOnClick"> | "debug";
  title: string;
  body: string;
  threadId?: string;
  environmentId?: string;
  force?: boolean;
}): Promise<boolean> {
  const prefs = loadPrefs().notifications;
  if (!payload.force) {
    if (!prefs.enabled) return false;
    if (payload.category !== "debug" && prefs[payload.category] === false) return false;
    if (prefs.onlyWhenUnfocused && typeof document !== "undefined" && document.hasFocus()) {
      return false;
    }
  }
  pushClientLog("info", "notifications", `[${payload.category}] ${payload.title}: ${payload.body}`);
  const native = getT3ProNative();
  const bridge = getDesktopBridge();
  try {
    if (native?.showNativeNotification) {
      await native.showNativeNotification({
        title: payload.title,
        body: payload.body,
        silent: !prefs.sound,
        ...(payload.threadId ? { threadId: payload.threadId } : {}),
        ...(payload.environmentId ? { environmentId: payload.environmentId } : {}),
        category: payload.category,
      });
      return true;
    }
    if (bridge?.showNativeNotification) {
      await bridge.showNativeNotification({
        title: payload.title,
        body: payload.body,
        silent: !prefs.sound,
        ...(payload.threadId ? { threadId: payload.threadId } : {}),
        ...(payload.environmentId ? { environmentId: payload.environmentId } : {}),
        category: payload.category,
      });
      return true;
    }
    if (typeof Notification !== "undefined") {
      if (Notification.permission === "default") {
        await Notification.requestPermission();
      }
      if (Notification.permission === "granted") {
        new Notification(payload.title, { body: payload.body, silent: !prefs.sound });
        return true;
      }
    }
  } catch (err) {
    pushClientLog("error", "notifications", `Notification failed: ${String(err)}`);
  }
  return false;
}

function buildClientPluginContext(bundle: UiNode) {
  const pluginId = String(bundle.manifest?.id ?? "");
  const permissions: string[] = Array.isArray(bundle.manifest?.permissions) ? bundle.manifest.permissions : [];
  const cleanups: Array<() => void> = [];
  const hasPerm = (perm: string) => permissions.includes(perm);

  const ctx = {
    pluginId,
    permissions,
    logger: {
      info: (m: string) => pushClientLog("info", `plugin:${pluginId}`, m),
      warn: (m: string) => pushClientLog("warn", `plugin:${pluginId}`, m),
      error: (m: string) => pushClientLog("error", `plugin:${pluginId}`, m),
      debug: (m: string) => pushClientLog("debug", `plugin:${pluginId}`, m),
    },
    settings: {
      get: <T = unknown>(key: string, fallback?: T): T => {
        const list = loadPlugins();
        const found = list.find((p) => p.id === pluginId);
        return (found && key in found.settings ? found.settings[key] : fallback) as T;
      },
      set: (key: string, value: unknown) => {
        const list = loadPlugins();
        const found = list.find((p) => p.id === pluginId);
        if (found) {
          found.settings[key] = value as string | number | boolean;
          savePlugins(list);
        }
        void invokeMain("t3pro:plugins:setSetting", { pluginId, key, value });
      },
      getAll: () => {
        const list = loadPlugins();
        return { ...(list.find((p) => p.id === pluginId)?.settings ?? {}) };
      },
    },
    storage: {
      get: <T = unknown>(key: string, fallback?: T): T => {
        try {
          const raw = window.localStorage.getItem(`t3pro.pluginData.${pluginId}.${key}`);
          return raw !== null ? (JSON.parse(raw) as T) : (fallback as T);
        } catch {
          return fallback as T;
        }
      },
      set: (key: string, value: unknown) => {
        try {
          window.localStorage.setItem(`t3pro.pluginData.${pluginId}.${key}`, JSON.stringify(value));
        } catch {}
      },
      delete: (key: string) => {
        try {
          window.localStorage.removeItem(`t3pro.pluginData.${pluginId}.${key}`);
        } catch {}
      },
    },
    rpc: {
      call: <TResult = unknown>(method: string, payload?: unknown) =>
        invokeMain<TResult>("t3pro:plugins:rpc", { pluginId, method, payload }),
      on: (event: string, handler: (payload: unknown) => void) => {
        const evName = `plugin:${pluginId}:${event}`;
        let set = eventListeners.get(evName);
        if (!set) {
          set = new Set();
          eventListeners.set(evName, set);
        }
        set.add(handler);
        const off = () => set?.delete(handler);
        cleanups.push(off);
        return off;
      },
    },
    ui: {
      registerStyle: (id: string, cssText: string) => {
        const styleId = `t3pro-plugin-style-${pluginId}-${id}`;
        document.getElementById(styleId)?.remove();
        const style = document.createElement("style");
        style.id = styleId;
        style.textContent = cssText;
        document.head.appendChild(style);
        const off = () => style.remove();
        cleanups.push(off);
        return off;
      },
      mountSlot: (_slot: string, id: string, htmlOrElement: string | HTMLElement) => {
        if (!hasPerm("ui:mount")) throw new Error(`Missing "ui:mount" permission`);
        let overlayRoot = document.getElementById("t3pro-overlay-root");
        if (!overlayRoot) {
          overlayRoot = document.createElement("div");
          overlayRoot.id = "t3pro-overlay-root";
          document.body.appendChild(overlayRoot);
        }
        const wrap = document.createElement("div");
        wrap.id = `t3pro-slot-${pluginId}-${id}`;
        if (typeof htmlOrElement === "string") wrap.innerHTML = htmlOrElement;
        else wrap.appendChild(htmlOrElement);
        overlayRoot.appendChild(wrap);
        const off = () => wrap.remove();
        cleanups.push(off);
        return off;
      },
      toast: (message: string) => showSdkToast(message),
      registerSettingsSchema: (nodes: UiNode[], onAction?: (action: string) => void | Promise<void>) => {
        pluginSettingsSchemas.set(pluginId, { nodes, onAction });
      },
    },
    workspace: {
      getState: () => ({
        viewMode: getActiveViewMode(),
        activeProjectPath: detectProjectFolderName(),
      }),
      onChange: (handler: (state: unknown) => void) => {
        const listener = () => handler({ viewMode: getActiveViewMode(), activeProjectPath: detectProjectFolderName() });
        window.addEventListener("t3pro:viewModeChanged", listener);
        const off = () => window.removeEventListener("t3pro:viewModeChanged", listener);
        cleanups.push(off);
        return off;
      },
    },
    commands: {
      register: (id: string, opts: { label: string; keybind?: string; run: () => void | Promise<void> }) => {
        if (!hasPerm("commands:register")) throw new Error(`Missing "commands:register" permission`);
        const fullId = `${pluginId}:${id}`;
        pluginCommands.set(fullId, { pluginId, ...opts });
        const off = () => pluginCommands.delete(fullId);
        cleanups.push(off);
        return off;
      },
    },
    notifications: {
      send: (input: { title: string; body: string; threadId?: string; environmentId?: string }) => {
        if (!hasPerm("system:notify")) throw new Error(`Missing "system:notify" permission`);
        return sendNativeNotification({ category: "hotReloadEvents", ...input, force: true });
      },
    },
  };

  return {
    ctx,
    dispose: () => {
      for (const off of cleanups) {
        try { off(); } catch {}
      }
      pluginSettingsSchemas.delete(pluginId);
    },
  };
}

function applyPluginBundles(bundles: UiNode[]): void {
  if (!Array.isArray(bundles)) return;
  const existing = loadPlugins();
  const existingMap = new Map(existing.map((p) => [p.id, p]));
  const merged: PluginItem[] = bundles.map((b) => {
    const m = b.manifest ?? {};
    const prev = existingMap.get(m.id);
    return {
      id: m.id,
      name: m.name ?? m.id,
      description: m.description ?? "",
      version: m.version ?? "0.1.0",
      author: m.author ?? "Community",
      homepage: m.homepage,
      showInfo: true,
      tags: Array.isArray(m.tags) ? m.tags : ["Utilities"],
      enabled: Boolean(b.enabled),
      favorite: prev?.favorite ?? false,
      keybind: prev?.keybind ?? "",
      settings: { ...(b.settings ?? {}) },
    };
  });
  savePlugins(merged);

  for (const cleanup of activeClientCleanups.values()) {
    try { cleanup(); } catch {}
  }
  activeClientCleanups.clear();

  for (const b of bundles) {
    const id = b.manifest?.id;
    if (!id || !b.enabled) continue;
    const { ctx, dispose } = buildClientPluginContext(b);
    let userCleanup: unknown;
    try {
      if (typeof b.themeCss === "string" && b.themeCss.trim()) {
        ctx.ui.registerStyle("theme", b.themeCss);
      }
      if (typeof b.clientCode === "string" && b.clientCode.trim()) {
        const cleaned = b.clientCode.replace(/export\s+default\s+/g, "return ");
        const factory = new Function("ctx", cleaned);
        const mod = factory(ctx);
        if (mod && typeof mod.onLoad === "function") {
          if (Array.isArray(mod.settingsSchema)) {
            ctx.ui.registerSettingsSchema(mod.settingsSchema, (action) => mod.onSettingsAction?.(action, ctx));
          }
          userCleanup = mod.onLoad(ctx);
        } else if (typeof mod === "function") {
          userCleanup = mod(ctx);
        }
      }
    } catch (err) {
      pushClientLog("error", `plugin:${id}`, `Client plugin failed: ${String(err)}`);
    }
    activeClientCleanups.set(id, () => {
      if (typeof userCleanup === "function") {
        try { userCleanup(); } catch {}
      }
      dispose();
    });
  }
  rerenderActiveProPanel();
}

async function syncPluginsFromHost(retries = 5): Promise<void> {
  const bundles = await invokeMain<UiNode[]>("t3pro:plugins:list");
  if (Array.isArray(bundles)) {
    applyPluginBundles(bundles);
    return;
  }
  if (retries > 0) {
    setTimeout(() => void syncPluginsFromHost(retries - 1), 400);
  }
}

function initT3ProClient(): void {
  const api = {
    version: "0.1.0",
    logs: clientLogs,
    getViewMode: getActiveViewMode,
    setViewMode: setActiveViewMode,
    toggleViewMode: () => setActiveViewMode(getActiveViewMode() === "chat" ? "ide" : "chat"),
    notify: sendNativeNotification,
    registerTheme: (cssText: string) => {
      const style = document.createElement("style");
      style.textContent = cssText;
      document.head.appendChild(style);
    },
    on: (event: string, handler: (payload: unknown) => void) => {
      let set = eventListeners.get(event);
      if (!set) {
        set = new Set();
        eventListeners.set(event, set);
      }
      set.add(handler);
      return () => set?.delete(handler);
    },
    emit: emitEvent,
  };

  (window as unknown as { t3pro: typeof api }).t3pro = api;
  pushClientLog("info", "client", "T3 Pro client runtime initialized");

  if (typeof window !== "undefined") {
    window.addEventListener("error", (ev) => {
      const msg = ev.error instanceof Error ? ev.error.stack || ev.error.message : ev.message;
      if (msg && msg.toLowerCase().includes("t3pro")) {
        pushClientLog("error", "runtime", msg);
        showSdkToast("T3 Pro error logged. Check Settings → Pro → Console Log.");
      }
    });
    window.addEventListener("unhandledrejection", (ev) => {
      const msg = ev.reason instanceof Error ? ev.reason.stack || ev.reason.message : String(ev.reason);
      if (msg && msg.toLowerCase().includes("t3pro")) {
        pushClientLog("error", "runtime", msg);
      }
    });
  }

  const handleMainEvent = (ev: { channel?: string; payload?: any }) => {
    if (ev.channel === "t3pro:plugins:updated" && Array.isArray(ev.payload)) {
      applyPluginBundles(ev.payload);
    } else if (ev.channel === "t3pro:plugin:event" && ev.payload) {
      emitEvent(`plugin:${ev.payload.pluginId}:${ev.payload.event}`, ev.payload.payload);
    } else if (ev.channel === "t3pro:plugin:fault" && ev.payload) {
      pushClientLog("error", `plugin:${ev.payload.pluginId}`, ev.payload.error ?? "Plugin faulted");
      showSdkToast(`Plugin "${ev.payload.pluginId}" hit an error.`);
    } else if (ev.channel === "t3pro:plugin:notify" && ev.payload) {
      void sendNativeNotification({ category: "hotReloadEvents", ...ev.payload, force: true });
    } else if (ev.channel === "t3pro:notify:click" && ev.payload) {
      window.dispatchEvent(new CustomEvent("t3pro:notificationClick", { detail: ev.payload }));
    }
  };
  const native = getT3ProNative();
  if (native && typeof native.onEvent === "function") {
    native.onEvent(handleMainEvent);
  }
  const bridge = getDesktopBridge();
  if (bridge && typeof bridge.onT3ProEvent === "function") {
    bridge.onT3ProEvent(handleMainEvent);
  }
  void syncPluginsFromHost();

  const checkT3ProUpdates = async () => {
    try {
      const data = await invokeMain<{ version?: string } | null>("t3pro:checkUpdates");
      if (data?.version && data.version !== api.version) {
        window.dispatchEvent(
          new CustomEvent("t3pro:updateAvailable", {
            detail: { version: data.version },
          }),
        );
      }
    } catch {}
  };
  void checkT3ProUpdates();
  setInterval(() => void checkT3ProUpdates(), 60_000);

  if (typeof window !== "undefined") {
    window.addEventListener("t3pro:hotReload", (event) => {
      const detail = (event as CustomEvent<{ ok?: boolean; name?: string; error?: string }>).detail;
      void sendNativeNotification({
        category: "hotReloadEvents",
        title: detail?.ok === false ? "Hot-Reload Failed" : "Hot-Reload Succeeded",
        body:
          detail?.ok === false
            ? (detail.error ?? `Failed to reload ${detail?.name ?? "plugin"}.`)
            : `Reloaded ${detail?.name ?? "T3 Pro module"} cleanly.`,
        force: true,
      });
    });
    window.addEventListener("t3pro:updateAvailable", (event) => {
      const detail = (event as CustomEvent<{ version?: string; notes?: string }>).detail;
      void sendNativeNotification({
        category: "t3ProUpdates",
        title: "T3 Pro Update Available",
        body: detail?.version
          ? `T3 Pro v${detail.version} is available.`
          : (detail?.notes ?? "A new T3 Pro update is available."),
        force: true,
      });
    });
    window.addEventListener(
      "keydown",
      (event) => {
        if (capturingGlobalShortcut || capturingPluginKeybindId) {
          event.preventDefault();
          event.stopPropagation();
          const combo =
            event.key === "Escape" || event.key === "Backspace" ? "" : formatKeyCombo(event);
          if (combo === null) return;
          if (capturingGlobalShortcut) {
            savePrefs({ pluginsShortcut: combo });
            capturingGlobalShortcut = false;
          } else if (capturingPluginKeybindId) {
            const plugins = loadPlugins();
            const target = plugins.find((p) => p.id === capturingPluginKeybindId);
            if (target) {
              target.keybind = combo;
              savePlugins(plugins);
            }
            capturingPluginKeybindId = null;
          }
          rerenderActiveProPanel();
          return;
        }

        for (const cmd of pluginCommands.values()) {
          if (cmd.keybind && matchesKeyCombo(event, cmd.keybind)) {
            event.preventDefault();
            event.stopPropagation();
            void cmd.run();
            return;
          }
        }

        const prefs = loadPrefs();
        if (matchesKeyCombo(event, prefs.pluginsShortcut)) {
          event.preventDefault();
          event.stopPropagation();
          activeProTab = "plugins";
          window.dispatchEvent(new CustomEvent("t3pro:openSettings"));
          setTimeout(() => syncNativeSettingsCategory(), 50);
          return;
        }

        const plugins = loadPlugins();
        for (const plugin of plugins) {
          if (plugin.keybind && matchesKeyCombo(event, plugin.keybind)) {
            event.preventDefault();
            event.stopPropagation();
            openPluginSettingsModal(plugin.id);
            return;
          }
        }
      },
      true,
    );

    const boot = () => {
      renderAll();
      let scheduled = false;
      const observer = new MutationObserver(() => {
        if (scheduled) return;
        scheduled = true;
        requestAnimationFrame(() => {
          scheduled = false;
          renderAll();
        });
      });
      observer.observe(document.body, { childList: true, subtree: true });
    };

    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", boot, { once: true });
    } else {
      boot();
    }
  }
}

if (typeof window !== "undefined") {
  initT3ProClient();
}
