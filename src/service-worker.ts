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
   * Called before the scripts and styles are injected. Make sure that it
   * finishes: until then, nothing else is injected in the same tab.
   */
  beforeInjection?: (context: InjectContext) => void | Promise<void>;
  /**
   * Called after the scripts and styles are injected. Make sure that it
   * finishes: until then, nothing else is injected in the same tab.
   */
  afterInjection?: (context: InjectContext) => void | Promise<void>;
  /**
   * Scripts to inject into the page. They can be specified as:
   * - A string or array of strings, which will be treated as the `files` option.
   * - An object or array of objects that correspond with the options passed to
   *   `browser.scripting.executeScript` (except `target`).
   * - An array that mixes both.
   *
   * They run in order, each one after the previous one has finished. If one
   * cannot be injected, the ones after it are not injected either.
   */
  scripts: string | ScriptInjection | (string | ScriptInjection)[];
  /**
   * Styles to inject into the page. They can be specified as:
   * - A string or array of strings, which will be treated as the `files` option.
   * - An object or array of objects that correspond with the options passed to
   *   `browser.scripting.insertCSS` (except `target`).
   * - An array that mixes both.
   *
   * They are inserted in order, before the scripts. If one cannot be inserted,
   * nothing after it is, including the scripts.
   */
  styles?: string | CSSInjection | (string | CSSInjection)[];
};

/** File names in a row stay in one injection, so that they are all injected or none is. */
function toInjections<T extends object>(
  input: string | T | (string | T)[] = [],
): (T | { files: string[] })[] {
  const injections: (T | { files: string[] })[] = [];
  let files: string[] | undefined;
  for (const item of Array.isArray(input) ? input : [input]) {
    if (typeof item !== "string") {
      files = undefined;
      injections.push(item);
    } else if (files) {
      files.push(item);
    } else {
      files = [item];
      injections.push({ files });
    }
  }
  return injections;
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
  onError?: (error: unknown, tab: Tab) => void | Promise<void>;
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

  /** The last injection of each tab, while it runs. */
  const injections = new Map<number, Promise<void>>();

  async function activate(target: ActivationTarget) {
    const tab =
      "tabId" in target ? await browser.tabs.get(target.tabId) : target;
    if (!tab.id) return;
    const context = { tab, tabId: tab.id };

    if (filterTab && !(await filterTab(tab))) return;

    // A script that is there can be activated right away, even if an injection is still running.
    if (await activateContentScript(context, scriptId)) return;

    // Wait for the previous injection: two at once would inject the script twice.
    const injection = Promise.allSettled([injections.get(tab.id)]).then(() =>
      injectAndActivate(context),
    );
    injections.set(tab.id, injection);
    try {
      await injection;
    } finally {
      if (injections.get(tab.id) === injection) injections.delete(tab.id);
    }
  }

  async function injectAndActivate(context: InjectContext) {
    // The previous injection may have added the script.
    if (await activateContentScript(context, scriptId)) return;

    // injection shorthand
    const resolvedInject =
      typeof inject === "string" || Array.isArray(inject)
        ? { scripts: inject }
        : inject;

    // before injection
    const { beforeInjection, scripts, styles, afterInjection } = resolvedInject;
    await beforeInjection?.(context);

    // One at a time and styles first, so that scripts find what comes before them in place.
    const target = { tabId: context.tabId };
    for (const style of toInjections(styles))
      await browser.scripting.insertCSS({ target, ...style });
    for (const script of toInjections(scripts))
      await browser.scripting.executeScript({ target, ...script });

    // after injection
    await afterInjection?.(context);

    // initial activation
    await activateContentScript(context, scriptId);
  }

  if (!injectOnClick) return activate;
  browser.action.onClicked.addListener((tab) => {
    void activate(tab).catch((error: unknown) => onError(error, tab));
  });
}
