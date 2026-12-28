# content-script-activation

Run your content script every time the extension icon is clicked, without injecting it twice.

```ts
// service-worker.ts
import { setupContentScriptActivation } from "content-script-activation";

setupContentScriptActivation("content-script.js");
```

```ts
// content-script.ts
import { setupActivation } from "content-script-activation";

setupActivation(() => {
  console.log("The icon was clicked");
});
```

The first click in a page injects `content-script.js` and calls your callback. The next ones only call the callback.

With `scripting.executeScript` alone, every click runs the whole file again, and you end up with duplicate event listeners, duplicate UI, and so on.

## Install

```sh
npm install content-script-activation
```

Your `manifest.json` needs the `scripting` permission, and access to the page. `activeTab` gives you that when the icon is clicked:

```json
{
  "manifest_version": 3,
  "name": "My extension",
  "version": "1.0.0",
  "permissions": ["activeTab", "scripting"],
  "action": {},
  "background": { "service_worker": "service-worker.js" }
}
```

Don't set a `default_popup` in `action`: with a popup, browsers don't report clicks on the icon.

**Bundle both files.** Injected scripts can't use `import`, and browsers can't find npm packages by name. Any bundler works, for example Bun:

```sh
bun build src/service-worker.ts src/content-script.ts --format iife --outdir dist
```

Put `manifest.json` in `dist` too, and load that folder in the browser.

The file names you pass to `setupContentScriptActivation` are the bundled ones, relative to the root of the extension.

## Options

Pass an object instead of a file name to set any of these:

```ts
setupContentScriptActivation({
  // The scripts to inject, or an object with more options (see below).
  inject: "content-script.js",

  // Ignore some tabs. Can be async.
  filterTab: (tab) => tab.url?.startsWith("https://"),

  // Called when a click fails, for example on a chrome:// page.
  // By default, the error is logged.
  onError: (error, tab) => console.warn(`Can't run in tab ${tab.id}`, error),
});
```

There are two more: [`scriptId`](#more-than-one-setup) and [`injectOnClick`](#activate-without-a-click).

### Styles, several files, and hooks

```ts
setupContentScriptActivation({
  inject: {
    styles: "content-style.css",
    scripts: [
      { files: ["content-script.js"] },
      { files: ["page.js"], world: "MAIN" },
    ],
    beforeInjection: async ({ tab, tabId }) => {
      // runs before anything is injected
    },
    afterInjection: async ({ tab, tabId }) => {
      // runs after everything is injected, before this click activates the script
    },
  },
});
```

`styles` and `scripts` take a file name, an object, a list of names, or a list of objects. The objects have the options of [`scripting.insertCSS`](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/scripting/insertCSS) and [`scripting.executeScript`](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/scripting/executeScript), except `target`: it's always the main frame of the tab.

A list of names, such as `["library.js", "content-script.js"]`, runs in order. Objects start in order, but don't wait for each other. If one can't be injected, the click fails, but the others still run.

At least one of the scripts has to call `setupActivation`, because that is how the package knows that they are already there. You can leave out the callback if you only want to inject things once.

### More than one setup

Give each one its own `scriptId`, and pass the same ID to `setupActivation`:

```ts
// service-worker.ts
setupContentScriptActivation({ inject: "one.js", scriptId: "one" });
setupContentScriptActivation({ inject: "two.js", scriptId: "two" });

// one.ts
setupActivation(() => {
  // ...
}, "one");

// two.ts
setupActivation(() => {
  // ...
}, "two");
```

With `filterTab`, you can use this to run different scripts on different sites.

### Activate without a click

With `injectOnClick: false`, you get a function to call whenever you want, with a tab or its ID:

```ts
const activate = setupContentScriptActivation({
  inject: "content-script.js",
  injectOnClick: false,
});

await activate({ tabId });
// or, if you have the whole tab:
await activate(tab);
```

It rejects if something fails, for example if the tab goes to another page in the meantime, and doesn't call `onError`. `activeTab` only covers tabs where the user has just clicked the icon, used a shortcut or similar. For any other tab, you need [host permissions](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/manifest.json/host_permissions).

### In the content script

The callback receives the tab:

```ts
setupActivation(({ tab, tabId }) => {
  // ...
});
```

## Good to know

- "Once" means once per page load. After a navigation or a reload, the next click injects the script again.
- When your extension updates, pages that are already open keep the old script, cut off from the extension. The next click injects the new one next to it.
- It works in Chrome and Firefox, through [`browser-namespace`](https://github.com/DaniGuardiola/browser-namespace). Firefox doesn't have extension service workers, so add a `scripts` entry to the manifest too: `"background": { "service_worker": "service-worker.js", "scripts": ["service-worker.js"] }`.
