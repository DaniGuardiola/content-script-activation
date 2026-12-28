---
"content-script-activation": patch
---

Fix the script being injected again on every click when the activation callback throws. The callback can also be async now, as far as the types are concerned.
