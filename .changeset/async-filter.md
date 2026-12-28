---
"content-script-activation": patch
---

Fix `filterTab` ignoring the result of async functions: one that resolved to `false` still activated the tab.
