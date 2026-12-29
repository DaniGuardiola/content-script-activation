import type { Browser } from "browser-namespace";

type Listener = (
  message: unknown,
  sender: object,
  sendResponse: (response: unknown) => void,
) => unknown;

interface Injection {
  target: { tabId: number };
  files?: string[];
  func?: () => unknown;
  css?: string;
}

const clickListeners: ((tab: Browser.Tabs.Tab) => unknown)[] = [];
/** The open page of each tab, as the time when it was opened. */
const openPages = new Map<number, number>();
const messageListeners = new Map<number, Listener[]>();
let runningIn = 0;
let time = 0;

/** The content scripts of the extension, by file name. */
export const files: Record<string, () => void> = {};

/** Every script and stylesheet injected so far. */
export const injected: string[] = [];

/** Errors thrown by content scripts, which end up in the console of the page. */
export const pageErrors: unknown[] = [];

export function createTab(
  id: number,
  url = "https://example.com/",
): Browser.Tabs.Tab {
  return {
    id,
    url,
    index: 0,
    highlighted: true,
    active: true,
    pinned: false,
    incognito: false,
  };
}

export const tab: Browser.Tabs.Tab = createTab(1);
export const otherTab: Browser.Tabs.Tab = createTab(2);
export const restrictedTab: Browser.Tabs.Tab = createTab(3, "chrome://version");
const tabs = [tab, otherTab, restrictedTab];

/** Opens another page in the tab, or the same one again. */
export function navigate({ id = 0 }: Browser.Tabs.Tab, url?: string): void {
  if (url) findTab(id).url = url;
  openPages.set(id, ++time);
}

/** Clicks the extension icon and waits until nothing is left to do. */
export async function click(
  clicked: Browser.Tabs.Tab = tab,
  times = 1,
): Promise<void> {
  for (let i = 0; i < times; i++)
    for (const listener of clickListeners) listener(clicked);
  await Bun.sleep(1);
}

export function reset(): void {
  clickListeners.length = 0;
  messageListeners.clear();
  for (const name of Object.keys(files)) delete files[name];
  injected.length = 0;
  pageErrors.length = 0;
  navigate(tab, "https://example.com/");
  navigate(otherTab);
  navigate(restrictedTab);
}

function findTab(id: number): Browser.Tabs.Tab {
  const found = tabs.find((candidate) => candidate.id === id);
  if (!found) throw new Error(`No tab with id: ${id}.`);
  return found;
}

function findPage(tabId: number): number {
  return openPages.get(findTab(tabId).id!)!;
}

/** Runs scripts in the open page of a tab, like the ones in the manifest. */
export function runManifestScripts(
  { id = 0 }: Browser.Tabs.Tab,
  names: string[],
): void {
  runScripts(findPage(id), names);
}

function runScripts(page: number, names: string[]): void {
  runningIn = page;
  for (const name of names) {
    try {
      files[name]?.();
    } catch (error) {
      pageErrors.push(error);
    }
  }
}

async function inject({
  target,
  files: names = [],
  func,
  css,
}: Injection): Promise<object[]> {
  await Promise.resolve();
  const page = findPage(target.tabId);
  if (findTab(target.tabId).url?.startsWith("chrome:"))
    throw new Error("Cannot access a chrome:// URL");
  const missing = names.find((name) => name.startsWith("missing"));
  if (missing) throw new Error(`Could not load file: '${missing}'.`);

  injected.push(...names);
  runScripts(page, names);
  if (css) injected.push(css);
  Object.defineProperty(performance, "timeOrigin", {
    value: page,
    configurable: true,
  });
  return [{ result: await func?.() }];
}

/** Like Chrome 146 and later: an error in a listener rejects, unless there is a response already. */
export async function sendMessage(
  tabId: number,
  message: unknown,
): Promise<unknown> {
  await Promise.resolve();
  const listeners = messageListeners.get(findPage(tabId));
  if (!listeners)
    throw new Error(
      "Could not establish connection. Receiving end does not exist.",
    );
  const outcomes: (() => unknown)[] = [];
  for (const listener of listeners) {
    try {
      listener(structuredClone(message), {}, (response) =>
        outcomes.push(() => response),
      );
    } catch (error) {
      pageErrors.push(error);
      outcomes.push(() => {
        throw error;
      });
    }
  }
  return outcomes[0]?.();
}

const browser = {
  action: {
    onClicked: {
      addListener: (listener: () => unknown) => clickListeners.push(listener),
    },
  },
  runtime: {
    id: "fake-extension",
    onMessage: {
      addListener(listener: Listener) {
        messageListeners.set(runningIn, [
          ...(messageListeners.get(runningIn) ?? []),
          listener,
        ]);
      },
    },
  },
  scripting: { executeScript: inject, insertCSS: inject },
  tabs: {
    async get(id: number) {
      await Promise.resolve();
      return { ...findTab(id) };
    },
    sendMessage,
  },
};

reset();

// The library looks this up when it is imported, so this file has to be imported first.
Object.assign(globalThis, { browser });
