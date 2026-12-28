---
"content-script-activation": patch
---

Fix messages of your own failing after `setupActivation()`. Its listener threw on strings, numbers and `null`, and Chrome 146 and later pass that error to the sender.
