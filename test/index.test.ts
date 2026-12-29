import { afterEach, expect, mock, spyOn, test } from "bun:test";
import {
  click,
  files,
  injected,
  navigate,
  otherTab,
  pageErrors,
  reset,
  restrictedTab,
  runManifestScripts,
  sendMessage,
  tab,
} from "./fake-browser.ts";
import { browser } from "browser-namespace";
import { setupActivation, setupContentScriptActivation } from "../src/index.ts";

let activations: string[] = [];

/** Adds a content script that writes down its activations. */
function addScript(name: string, scriptId?: string): void {
  files[name] = () => {
    setupActivation(() => activations.push(name), scriptId);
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

  await expect(activate(tab)).rejects.toThrow("Oops");
  await activate(tab);
  expect(activations).toEqual(["a.js"]);
});

test("rejects when no script answers", async () => {
  addScript("a.js", "another ID");
  const activate = setupContentScriptActivation({
    inject: "a.js",
    injectOnClick: false,
  });

  await expect(activate(tab)).rejects.toThrow("did not answer");
});

test("injects a script again if it failed before setupActivation", async () => {
  const error = new Error("The page is not ready");
  files["a.js"] = () => {
    addScript("a.js");
    throw error;
  };
  const activate = setupContentScriptActivation({
    inject: "a.js",
    injectOnClick: false,
  });

  await expect(activate(tab)).rejects.toThrow("did not answer");
  expect(pageErrors).toEqual([error]);

  await activate(tab);
  await activate(tab);
  expect(injected).toEqual(["a.js", "a.js"]);
  expect(activations).toEqual(["a.js", "a.js"]);
});

test("an activation that fails late does not make a newer injection run twice", async () => {
  files["a.js"] = () => {
    addScript("a.js");
  };
  const retrying = Promise.withResolvers<void>();
  const retried = Promise.withResolvers<void>();
  const beforeInjection = mock(async () => {
    if (beforeInjection.mock.calls.length < 2) return;
    retrying.resolve();
    await retried.promise;
  });
  const activate = setupContentScriptActivation({
    inject: { scripts: "a.js", beforeInjection },
    injectOnClick: false,
  });

  // Two activations share the first injection. The last message of the second one is slow.
  const late = Promise.withResolvers<void>();
  using send = spyOn(browser.tabs, "sendMessage");
  send.mockImplementation(async (tabId, message) => {
    if (send.mock.calls.length === 4) await late.promise;
    return (await sendMessage(tabId, message)) as never;
  });
  const first = activate(tab);
  const second = activate(tab);
  await expect(first).rejects.toThrow("did not answer");

  const retry = activate(tab);
  await retrying.promise;
  late.resolve();
  await expect(second).rejects.toThrow("did not answer");
  const last = activate(tab);
  await Bun.sleep(1);
  retried.resolve();
  await Promise.all([retry, last]);
  expect(injected).toEqual(["a.js", "a.js"]);
});

test("activates a script from the manifest where it cannot inject", async () => {
  addScript("a.js");
  runManifestScripts(restrictedTab, ["a.js"]);
  const activate = setupContentScriptActivation({
    inject: "a.js",
    injectOnClick: false,
  });

  await activate(restrictedTab);
  expect(activations).toEqual(["a.js"]);
});

test("starts all scripts in order, without waiting for the previous ones", async () => {
  addScript("c.js");
  const ready = Promise.withResolvers<void>();
  setupContentScriptActivation({
    inject: {
      scripts: [
        { files: ["a.js"] },
        { func: () => ready.promise },
        {
          func: () => {
            injected.push("func");
            ready.resolve();
          },
        },
        { files: ["b.js", "c.js"] },
      ],
      styles: ["a.css", "b.css"],
    },
  });

  await click();
  expect(injected).toEqual(["a.js", "func", "b.js", "c.js", "a.css", "b.css"]);
  expect(activations).toEqual(["c.js"]);
});

test("a stylesheet that fails does not stop the scripts, or inject them twice", async () => {
  const loaded = Promise.withResolvers<void>();
  const activate = setupContentScriptActivation({
    inject: {
      scripts: {
        func: async () => {
          injected.push("func");
          await loaded.promise;
          runManifestScripts(tab, ["a.js"]);
        },
      },
      styles: "missing.css",
    },
    injectOnClick: false,
  });
  addScript("a.js");

  const first = activate(tab);
  await Bun.sleep(1);
  const second = activate(tab);
  await Bun.sleep(1);
  loaded.resolve();
  const reason = new Error("Could not load file: 'missing.css'.");
  expect(await Promise.allSettled([first, second])).toEqual([
    { status: "rejected", reason },
    { status: "rejected", reason },
  ]);
  expect(injected).toEqual(["func"]);

  await activate(tab);
  expect(injected).toEqual(["func"]);
  expect(activations).toEqual(["a.js"]);
});

test.each(["filterTab", "beforeInjection", "scripts", "afterInjection"])(
  "a navigation during %s does not move the activation to the next page",
  async (step) => {
    addScript("a.js");
    const paused = Promise.withResolvers<void>();
    const resumed = Promise.withResolvers<void>();
    const pauseIn = (current: string) => async () => {
      if (current !== step) return;
      paused.resolve();
      await resumed.promise;
    };
    const activate = setupContentScriptActivation({
      filterTab: async ({ url }) => {
        await pauseIn("filterTab")();
        return url === "https://example.com/";
      },
      inject: {
        beforeInjection: pauseIn("beforeInjection"),
        scripts: [{ func: pauseIn("scripts") }, { files: ["a.js"] }],
        afterInjection: pauseIn("afterInjection"),
      },
      injectOnClick: false,
    });

    const activation = activate(tab);
    await paused.promise;
    navigate(tab, "https://example.com/excluded");
    injected.length = 0;
    addScript("a.js");
    runManifestScripts(tab, ["a.js"]);
    resumed.resolve();
    await expect(activation).rejects.toThrow();
    expect(injected).toEqual([]);
    expect(activations).toEqual([]);
  },
);

test("filters the page that is open, even if the tab object is from the previous one", async () => {
  const activate = setupContentScriptActivation({
    filterTab: ({ url }) => url === "https://example.com/",
    inject: "a.js",
    injectOnClick: false,
  });
  const before = { ...tab };
  navigate(tab, "https://example.com/excluded");

  await activate(before);
  expect(injected).toEqual([]);
});

test("a hook that never finishes only blocks its own page", async () => {
  addScript("a.js");
  const beforeInjection = mock().mockReturnValueOnce(new Promise(() => {}));
  setupContentScriptActivation({
    inject: { scripts: "a.js", beforeInjection },
  });

  await click();
  await click();
  expect(beforeInjection).toHaveBeenCalledTimes(1);

  navigate(tab);
  await click(tab, 2);
  expect(injected).toEqual(["a.js"]);
  expect(activations).toEqual(["a.js", "a.js"]);
});
