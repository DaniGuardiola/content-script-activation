---
"content-script-activation": patch
---

Fix manual activation with a tab ID. `activate({ tabId })` did nothing, although the README said it worked. Passing a whole tab still works.
