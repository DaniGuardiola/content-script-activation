---
"content-script-activation": patch
---

Fix fast clicks injecting the script twice. Injections in the same tab now wait for each other, including `beforeInjection` and `afterInjection`. If one of those hooks never finishes, nothing else is injected in that tab, even after a reload.
