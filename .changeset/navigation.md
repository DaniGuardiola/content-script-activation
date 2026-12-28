---
"content-script-activation": patch
---

Fix activations moving to another page when the tab navigates or reloads in the middle of one. They now fail, and the next click starts again on the new page. `filterTab` always receives the tab as it is now, so it checks the page that is open.
