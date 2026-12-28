---
"content-script-activation": patch
---

Fix activations moving to another page when the tab navigates or reloads in the middle of one. They now stop there, and the next click starts again on the new page. If the tab navigates in the same millisecond as the injection, Chrome can still run the script in the new page, but it isn't activated. `filterTab` always receives the tab as it is now, so it checks the page that is open.
