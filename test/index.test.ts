import { afterEach, expect, mock, spyOn, test } from "bun:test";
import {
  click,
  files,
  injected,
  otherTab,
  pageErrors,
  reset,
  restrictedTab,
  sendMessage,
  tab,
} from "./fake-browser.ts";
import { browser } from "browser-namespace";
import { setupActivation, setupContentScriptActivation } from "../src/index.ts";

let activations: string[] = [];

/** Adds a content script that writes down its activations. */
function addScript(name: string, scriptId?: string): void {
  files[name] = () => {
    setupActivation(() => {
      activations.push(name);
    }, scriptId);
  };
}

afterEach(() => {
  reset();
  activations = [];
});

test("injects once per tab and activates on every click", async () => {
  addScript("a.js");
  setupContentScriptActivation("a.js");

  await click(tab);
  await click(tab);
  expect(injected).toEqual(["a.js"]);
  expect(activations).toEqual(["a.js", "a.js"]);

  await click(otherTab);
  expect(injected).toEqual(["a.js", "a.js"]);
  expect(activations).toHaveLength(3);
});

test("runs the injection hooks around the injection, only when it injects", async () => {
  const steps: string[] = [];
  files["a.js"] = () => {
    steps.push("script");
    setupActivation(({ tabId }) => {
      steps.push(`activation in ${tabId}`);
    });
  };
  setupContentScriptActivation({
    inject: {
      beforeInjection: async () => {
        await Promise.resolve();
        steps.push("before");
      },
      afterInjection: () => {
        steps.push("after");
      },
      scripts: "a.js",
    },
  });

  await click();
  expect(steps).toEqual(["before", "script", "after", "activation in 1"]);

  await click();
  expect(steps.slice(4)).toEqual(["activation in 1"]);
});

test("the activation callback is optional", async () => {
  files["a.js"] = () => {
    setupActivation();
  };
  setupContentScriptActivation("a.js");

  await click();
  await click();
  expect(injected).toEqual(["a.js"]);
});

test("instances with a script ID inject once and only activate their own script", async () => {
  addScript("one.js", "one");
  addScript("two.js", "two");
  setupContentScriptActivation({ inject: "one.js", scriptId: "one" });
  setupContentScriptActivation({ inject: "two.js", scriptId: "two" });

  await click();
  await click();
  expect(injected.toSorted()).toEqual(["one.js", "two.js"]);
  expect(activations.toSorted()).toEqual([
    "one.js",
    "one.js",
    "two.js",
    "two.js",
  ]);
});

test.each(["ping", 1, null])(
  "leaves the message %p to other listeners",
  async (message) => {
    files["a.js"] = () => {
      setupActivation();
      browser.runtime.onMessage.addListener((received, _, sendResponse) => {
        sendResponse(["received", received]);
        return true;
      });
    };
    setupContentScriptActivation("a.js");
    await click();

    expect(await sendMessage(1, message)).toEqual(["received", message]);
  },
);

test("does not inject again when the activation callback throws", async () => {
  const error = new Error("Oops");
  files["a.js"] = () => {
    setupActivation(() => {
      throw error;
    });
  };
  setupContentScriptActivation("a.js");

  await click();
  await click();
  expect(injected).toEqual(["a.js"]);
  expect(pageErrors).toEqual([error, error]);
});

test("two clicks at once inject once and activate twice", async () => {
  addScript("a.js");
  setupContentScriptActivation("a.js");

  await click(tab, 2);
  expect(injected).toEqual(["a.js"]);
  expect(activations).toEqual(["a.js", "a.js"]);
});

test("activates a script that is there while its injection is still running", async () => {
  addScript("a.js");
  setupContentScriptActivation({
    inject: { scripts: "a.js", afterInjection: () => new Promise(() => {}) },
  });

  await click();
  await click();
  expect(injected).toEqual(["a.js"]);
  expect(activations).toEqual(["a.js"]);
});

test("afterInjection can activate the tab", async () => {
  addScript("a.js");
  const activate = setupContentScriptActivation({
    inject: {
      scripts: "a.js",
      afterInjection: async ({ tab }) => {
        await activate(tab);
      },
    },
    injectOnClick: false,
  });

  await activate(tab);
  expect(injected).toEqual(["a.js"]);
  expect(activations).toEqual(["a.js", "a.js"]);
});

test("waits for an async filterTab", async () => {
  addScript("a.js");
  setupContentScriptActivation({
    filterTab: ({ id }) => Promise.resolve(id === 1),
    inject: "a.js",
  });

  await click(otherTab);
  expect(injected).toEqual([]);

  await click(tab);
  expect(injected).toEqual(["a.js"]);
});

test("activates manually, with a tab ID or a whole tab", async () => {
  addScript("a.js");
  const filtered: (string | undefined)[] = [];
  const activate = setupContentScriptActivation({
    filterTab: ({ url }) => filtered.push(url),
    inject: "a.js",
    injectOnClick: false,
  });

  await click();
  expect(injected).toEqual([]);

  await activate({ tabId: 1 });
  await activate(tab);
  expect(injected).toEqual(["a.js"]);
  expect(activations).toEqual(["a.js", "a.js"]);
  expect(filtered).toEqual(["https://example.com/", "https://example.com/"]);

  await expect(activate({ tabId: 99 })).rejects.toThrow("No tab with id: 99.");
});

test("reports pages that extensions cannot touch, instead of rejecting", async () => {
  using consoleError = spyOn(console, "error").mockReturnValue();
  setupContentScriptActivation("a.js");

  await click(restrictedTab);
  expect(consoleError).toHaveBeenCalledTimes(1);
  expect(consoleError.mock.lastCall).toContainEqual(
    new Error("Cannot access a chrome:// URL"),
  );
});

test("passes the error of a click and the tab to onError", async () => {
  const onError = mock();
  setupContentScriptActivation({ inject: "a.js", onError });

  await click(restrictedTab);
  expect(onError.mock.calls).toEqual([
    [new Error("Cannot access a chrome:// URL"), restrictedTab],
  ]);
});

test("manual activation rejects, and the next one tries again", async () => {
  addScript("a.js");
  const beforeInjection = mock().mockRejectedValueOnce(new Error("Oops"));
  const activate = setupContentScriptActivation({
    inject: { scripts: "a.js", beforeInjection },
    injectOnClick: false,
  });

  const first = activate(tab);
  const second = activate(tab);
  await expect(first).rejects.toThrow("Oops");
  await second;
  expect(activations).toEqual(["a.js"]);
});

test("injects the styles, and then the scripts, in the order given", async () => {
  addScript("b.js");
  setupContentScriptActivation({
    inject: {
      scripts: [
        "a.js",
        {
          func: async function setUp() {
            await Bun.sleep(0);
            injected.push("end of setUp");
          },
        },
        "b.js",
        "c.js",
      ],
      styles: [{ css: "a {}" }, "b.css"],
    },
  });

  await click();
  expect(injected).toEqual([
    "a {}",
    "b.css",
    "a.js",
    "setUp",
    "end of setUp",
    "b.js",
    "c.js",
  ]);
});

test("stops at the first style or script that cannot be injected", async () => {
  const onError = mock();
  setupContentScriptActivation({
    inject: { scripts: "a.js", styles: ["a.css", "missing.css"] },
    onError,
  });

  await click();
  expect(injected).toEqual(["a.css"]);
  expect(onError.mock.calls).toEqual([
    [new Error("Could not load file: 'missing.css'."), tab],
  ]);
});
