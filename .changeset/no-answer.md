---
"content-script-activation": patch
---

Fail when no content script answers after the injection, for example because `setupActivation()` has another `scriptId`. It used to look like it worked.
