---
"content-script-activation": patch
---

Fix `scriptId`. The ID never reached the content script, so with one set, every click injected the script again and never activated it.
