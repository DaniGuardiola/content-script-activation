---
"content-script-activation": minor
---

Add `onError`, which receives the error when a click fails, for example on a `chrome://` page. Without it, the error is logged. It used to be an unhandled rejection. `beforeInjection` no longer runs in pages that extensions can't access.
