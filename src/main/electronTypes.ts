export interface ElectronWebPreferences {
  preload?: string;
  sandbox?: boolean;
  contextIsolation?: boolean;
  nodeIntegration?: boolean;
  [key: string]: unknown;
}

export interface ElectronBrowserWindowOptions {
  title?: string;
  webPreferences?: ElectronWebPreferences;
  [key: string]: unknown;
}

export interface ElectronWebContents {
  id: number;
  getURL(): string;
  isDestroyed(): boolean;
  send(channel: string, ...args: unknown[]): void;
  insertCSS(css: string): Promise<string>;
  executeJavaScript(code: string, userGesture?: boolean): Promise<unknown>;
  on(event: string, listener: (...args: unknown[]) => void): this;
}

export interface ElectronBrowserWindowInstance {
  webContents: ElectronWebContents;
  isDestroyed(): boolean;
  isMinimized(): boolean;
  restore(): void;
  show(): void;
  focus(): void;
  setAlwaysOnTop(flag: boolean): void;
}

export interface ElectronBrowserWindowConstructor {
  new (options?: ElectronBrowserWindowOptions): ElectronBrowserWindowInstance;
  getAllWindows(): ElectronBrowserWindowInstance[];
}

export interface ElectronIpcMainEvent {
  returnValue: unknown;
}

export interface ElectronAutoUpdater {
  setFeedURL(options: { url: string; headers?: Record<string, string> }): void;
  checkForUpdates(): void;
  quitAndInstall?(): void;
  on(event: string, listener: (...args: unknown[]) => void): this;
  once(event: string, listener: (...args: unknown[]) => void): this;
  emit?(event: string, ...args: unknown[]): boolean;
}

export interface ElectronModule {
  app: {
    whenReady(): Promise<void>;
    setAppPath(appPath: string): void;
    getAppPath(): string;
    getPath(name: string): string;
    focus(options?: { steal?: boolean }): void;
    quit?(): void;
    on(event: string, listener: (...args: unknown[]) => void): void;
  };
  autoUpdater?: ElectronAutoUpdater;
  BrowserWindow: ElectronBrowserWindowConstructor;
  ipcMain: {
    handle(channel: string, listener: (event: unknown, ...args: unknown[]) => unknown): void;
    on(channel: string, listener: (event: ElectronIpcMainEvent, ...args: unknown[]) => void): void;
  };
  Notification: {
    new (options: { title: string; body: string; silent?: boolean }): {
      show(): void;
      once(event: string, listener: () => void): void;
      on(event: string, listener: () => void): void;
    };
    isSupported(): boolean;
  };
  net: {
    fetch(request: Request | string, init?: RequestInit & { bypassCustomProtocolHandlers?: boolean }): Promise<Response>;
  };
  protocol: {
    handle(scheme: string, handler: (request: Request) => Response | Promise<Response>): void;
  };
  session: {
    defaultSession: {
      protocol: {
        handle(scheme: string, handler: (request: Request) => Response | Promise<Response>): void;
      };
      webRequest: {
        onHeadersReceived(
          listener: (
            details: { responseHeaders?: Record<string, string[]> },
            callback: (res: { responseHeaders?: Record<string, string[]> }) => void,
          ) => void,
        ): void;
      };
    };
  };
  shell?: {
    openPath(path: string): Promise<string>;
    openExternal(url: string): Promise<void>;
  };
}
