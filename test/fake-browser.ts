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
const messageListeners = new Map<number, Listener[]>();
let runningIn = 0;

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
}

function findTab(id: number): Browser.Tabs.Tab {
  const found = tabs.find((candidate) => candidate.id === id);
  if (!found) throw new Error(`No tab with id: ${id}.`);
  return found;
}

async function inject({
  target,
  files: names = [],
  func,
  css,
}: Injection): Promise<void> {
  await Promise.resolve();
  if (findTab(target.tabId).url?.startsWith("chrome:"))
    throw new Error("Cannot access a chrome:// URL");
  runningIn = target.tabId;
  for (const name of names) {
    if (name.startsWith("missing"))
      throw new Error(`Could not load file: '${name}'.`);
    injected.push(name);
    files[name]?.();
  }
  if (css) injected.push(css);
  if (func) {
    injected.push(func.name);
    await func();
  }
}

/** Like Chrome 146 and later: an error in a listener rejects, unless there is a response already. */
export async function sendMessage(
  tabId: number,
  message: unknown,
): Promise<unknown> {
  await Promise.resolve();
  const listeners = messageListeners.get(tabId);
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
      return findTab(id);
    },
    sendMessage,
  },
};

// The library looks this up when it is imported, so this file has to be imported first.
Object.assign(globalThis, { browser });
