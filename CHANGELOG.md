# content-script-activation

## 1.1.0

### Minor Changes

- Add `onError`, which receives the error when a click fails, for example on a `chrome://` page. Without it, the error is logged. It used to be an unhandled rejection. `beforeInjection` no longer runs in pages that extensions can't access.

### Patch Changes

- Fix `filterTab` ignoring the result of async functions: one that resolved to `false` still activated the tab.
- Fix fast clicks injecting the script twice.
- Fix activations moving to another page when the tab navigates or reloads in the middle of one. They now stop there, and the next click starts again on the new page. If the tab navigates in the same millisecond as the injection, Chrome can still run the script in the new page, but it isn't activated. `filterTab` always receives the tab as it is now, so it checks the page that is open.
- Fail when no content script answers after the injection, for example because `setupActivation()` has another `scriptId`. It used to look like it worked.
- Fix messages of your own failing after `setupActivation()`. Its listener threw on strings, numbers and `null`, and Chrome 146 and later pass that error to the sender.
- Fix `scriptId`. The ID never reached the content script, so with one set, every click injected the script again and never activated it.
- Fix manual activation with a tab ID. `activate({ tabId })` did nothing, although the README said it worked. Passing a whole tab still works.
- Fix the script being injected again on every click when the activation callback throws.

## 1.0.3

### Patch Changes

- c1d2578: Make private stuff actually private.

## 1.0.2

### Patch Changes

- 6176dc8: Fix: set injectOnClick to `true` by default.

## 1.0.1

### Patch Changes

- 7907e10: Fix: make `injectOnClick` optional.

## 1.0.0

### Major Changes

- b204f55: Initial release
