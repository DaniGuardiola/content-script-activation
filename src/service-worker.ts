import { type Browser, browser } from "browser-namespace";

import {
  createRequestActivationMessage,
  isActivationSuccessMessage,
  type RequestActivationContext,
} from "./messages.ts";

async function activateContentScript(
  context: RequestActivationContext,
  scriptId?: string,
) {
  let isInjected = false;
  try {
    const response: unknown = await browser.tabs.sendMessage(
      context.tabId,
      createRequestActivationMessage(context, scriptId),
    );
    if (isActivationSuccessMessage(response))
      isInjected = response.scriptId === scriptId;
  } catch {
    isInjected = false;
  }
  return isInjected;
}

/**
 * Identifies the page that is open in a tab, by the time when it was opened. Not with `documentId`,
 * because Chrome can still run a script for a page that has been left, in the page that replaced it.
 */
async function identifyPage(tabId: number) {
  const [frame] = await browser.scripting.executeScript({
    target: { tabId },
    func: () => performance.timeOrigin,
    injectImmediately: true,
  });
  return frame?.result;
}

/** Throws if another page has been opened in the tab. */
async function checkPage(tabId: number, page: unknown) {
  if ((await identifyPage(tabId).catch(() => undefined)) !== page)
    throw new Error("The tab has navigated to another page.");
}

type Tab = Browser.Tabs.Tab;
type ScriptInjection = Omit<Browser.Scripting.ScriptInjection, "target">;
type CSSInjection = Omit<Browser.Scripting.CSSInjection, "target">;

/** The tab to activate the content script in. */
export type ActivationTarget = Tab | { tabId: number };

type InjectContext = {
  tab: Tab;
  tabId: number;
};

type InjectOptions = {
  /**
   * Called before the scripts and styles are injected.
   */
  beforeInjection?: (context: InjectContext) => void | Promise<void>;
  /**
   * Called after the scripts and styles are injected.
   */
  afterInjection?: (context: InjectContext) => void | Promise<void>;
  /**
   * Scripts to inject into the page. They can be specified as:
   * - A string or array of strings, which will be treated as the `files` option.
   * - An object or array of objects that correspond with the options passed to
   *   `browser.scripting.executeScript` (except `target`).
   */
  scripts: string | string[] | ScriptInjection | ScriptInjection[];
  /**
   * Styles to inject into the page. They can be specified as:
   * - A string or array of strings, which will be treated as the `files` option.
   * - An object or array of objects that correspond with the options passed to
   *   `browser.scripting.insertCSS` (except `target`).
   */
  styles?: string | string[] | CSSInjection | CSSInjection[];
};

function toInjections<T extends object>(
  input: string | T | (string | T)[] = [],
): (T | { files: string[] })[] {
  const items = Array.isArray(input) ? input : [input];
  const files = items.filter((item) => typeof item === "string");
  const injections = items.filter((item) => typeof item !== "string");
  return files.length > 0 ? [...injections, { files }] : injections;
}

/**
 * Options for the content script activation setup.
 */
export type ContentScriptActivationOptions = {
  /**
   * A function that determines whether the extension should be activated in a
   * tab. Return `true` to activate the extension, or `false` to ignore the tab.
   * It can be async.
   */
  filterTab?: (tab: Tab) => unknown;
  /**
   * Options for the content script injection. If a string or array of strings
   * is provided, it will be treated as the `scripts` option.
   */
  inject: string | string[] | InjectOptions;
  /**
   * Optional unique ID for this instance of the activation system. It must be
   * provided if multiple instances of the activation system are used.
   */
  scriptId?: string;
  /**
   * Whether to activate the content script into the current tab when the
   * extension button is clicked. If `false`, the setup function will return
   * a function that activates the content script in the tab you pass to it.
   * @default true
   */
  injectOnClick?: boolean;
  /**
   * Called when a click on the extension button fails, for example in a page
   * that extensions cannot access, such as `chrome://extensions`. By default,
   * the error is logged. Manual activation rejects instead.
   */
  onError?: (error: unknown, tab: Tab) => void;
};

/**
 * Sets up the content script activation system in the service worker.
 */
export function setupContentScriptActivation(
  /**
   * Options for the content script activation setup. If a string or array of
   * strings is provided, it will be treated as the `inject.scripts` option.
   */
  options:
    | string
    | string[]
    | (ContentScriptActivationOptions & { injectOnClick?: true }),
): void;
/**
 * Sets up the content script activation system in the service worker.
 */
export function setupContentScriptActivation(
  /**
   * Options for the content script activation setup. If a string or array of
   * strings is provided, it will be treated as the `inject.scripts` option.
   */
  options: ContentScriptActivationOptions & { injectOnClick: false },
): (target: ActivationTarget) => Promise<void>;
/**
 * Sets up the content script activation system in the service worker.
 */
export function setupContentScriptActivation(
  /**
   * Options for the content script activation setup. If a string or array of
   * strings is provided, it will be treated as the `inject.scripts` option.
   */
  options: string | string[] | ContentScriptActivationOptions,
): void | ((target: ActivationTarget) => Promise<void>) {
  // options shorthand
  const resolvedOptions =
    typeof options === "string" || Array.isArray(options)
      ? { inject: { scripts: options } }
      : options;

  const {
    filterTab,
    inject,
    scriptId,
    injectOnClick = true,
    onError = (error) => {
      console.error("Could not activate the content script.", error);
    },
  } = resolvedOptions;

  /** The injection of each page. If it fails or no script answers, the next activation tries again. */
  const injections = new Map<string, Promise<void>>();

  async function activate(target: ActivationTarget) {
    const tabId = "tabId" in target ? target.tabId : target.id;
    if (!tabId) return;

    // Before anything else, because the tab can navigate at any time. It fails where extensions
    // cannot inject, but a script from the manifest can still be there.
    const identification = identifyPage(tabId);
    const page = await identification.catch(() => undefined);

    const tab = await browser.tabs.get(tabId);
    if (filterTab && !(await filterTab(tab))) return;

    const context = { tab, tabId };
    await checkPage(tabId, page);
    if (await activateContentScript(context, scriptId)) return;
    await identification;

    const key = `${tabId} ${String(page)}`;
    let injection = injections.get(key);
    if (!injection) {
      injection = injectContentScript(context, page);
      injections.set(key, injection);
      injection.catch(() => injections.delete(key));
    }
    await injection;

    await checkPage(tabId, page);
    if (await activateContentScript(context, scriptId)) return;
    // Another activation may have started a new injection already.
    if (injections.get(key) === injection) injections.delete(key);
    throw new Error(
      "The content script did not answer. It has to call setupActivation(), with the same script ID if there is one.",
    );
  }

  async function injectContentScript(context: InjectContext, page: unknown) {
    // injection shorthand
    const resolvedInject =
      typeof inject === "string" || Array.isArray(inject)
        ? { scripts: inject }
        : inject;

    // before injection
    const { beforeInjection, scripts, styles, afterInjection } = resolvedInject;
    await beforeInjection?.(context);

    // injection
    await checkPage(context.tabId, page);
    const target = { tabId: context.tabId };
    const results = [
      ...toInjections(scripts).map((script) =>
        browser.scripting.executeScript({ target, ...script }),
      ),
      ...toInjections(styles).map((style) =>
        browser.scripting.insertCSS({ target, ...style }),
      ),
    ];
    // If one fails, the others can still be running.
    await Promise.allSettled(results);
    await Promise.all(results);

    // after injection
    await afterInjection?.(context);
  }

  if (!injectOnClick) return activate;
  browser.action.onClicked.addListener((tab) => {
    void activate(tab).catch((error: unknown) => onError(error, tab));
  });
}
