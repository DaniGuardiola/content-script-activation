import { type Browser } from "browser-namespace";

const KEY = "[content-script-activation]";
const TYPE_REQUEST_ACTIVATION = "request-activation";
const TYPE_ACTIVATION_SUCCESS = "activation-success";

function hasType(message: unknown, type: string): boolean {
  return (
    typeof message === "object" &&
    message !== null &&
    KEY in message &&
    message[KEY] === type
  );
}

export type RequestActivationContext = {
  tab: Browser.Tabs.Tab;
  tabId: number;
};
export type RequestActivationMessage = {
  [K in typeof KEY]: typeof TYPE_REQUEST_ACTIVATION;
} & { context: RequestActivationContext; scriptId?: string | undefined };
export function createRequestActivationMessage(
  context: RequestActivationContext,
  scriptId?: string,
): RequestActivationMessage {
  return { [KEY]: TYPE_REQUEST_ACTIVATION, context, scriptId };
}
export function isRequestActivationMessage(
  message: unknown,
): message is RequestActivationMessage {
  return hasType(message, TYPE_REQUEST_ACTIVATION);
}

export type ActivationSuccessMessage = {
  [K in typeof KEY]: typeof TYPE_ACTIVATION_SUCCESS;
} & { scriptId?: string | undefined };
export function createActivationSuccessMessage(
  scriptId?: string,
): ActivationSuccessMessage {
  return { [KEY]: TYPE_ACTIVATION_SUCCESS, scriptId };
}
export function isActivationSuccessMessage(
  message: unknown,
): message is ActivationSuccessMessage {
  return hasType(message, TYPE_ACTIVATION_SUCCESS);
}
