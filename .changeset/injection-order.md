---
"content-script-activation": minor
---

Inject in a fixed order: first the styles, and then the scripts, one after another. They used to start all at once, with option objects ahead of file names. Arrays can now mix both forms.

If a style or script can't be injected, the ones after it are left out. Before, a missing stylesheet didn't stop the scripts. A script that returns a promise also holds back the ones after it until the promise settles.
