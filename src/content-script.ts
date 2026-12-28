import { browser } from "browser-namespace";

import {
  createActivationSuccessMessage,
  isRequestActivationMessage,
  type RequestActivationContext,
} from "./messages.ts";

/**
 * Sets up the content script activation system in the content script.
 */
export function setupActivation(
  /**
   * Called when the content script is activated.
   */
  onActivation?: (
    /**
     * The context of the activation request.
     */
    context: RequestActivationContext,
    /**
     * The ID of the script that was activated, if it was provided.
     */
    scriptId?: string,
  ) => void,
  scriptId?: string,
): void {
  // @ts-expect-error The types want listeners with `sendResponse` to always return `true`, but that
  // announces an answer, and there is none for other messages.
  browser.runtime.onMessage.addListener((message, _, sendResponse) => {
    if (isRequestActivationMessage(message) && message.scriptId === scriptId) {
      onActivation?.(message.context, scriptId);
      sendResponse(createActivationSuccessMessage(scriptId));
    }
  });
}
