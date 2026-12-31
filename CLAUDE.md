# Working on Tarmak

- Always read `DESIGN_PRINCIPLES.md` before planning or modifying rendering, physics, vehicles, or UI.
- Every pull request and thread must run `npm run verify:game` and report before/after screenshots and WebGL metrics.

`npm run verify:game` plays the same scenes on the branch and on the commit it started from. It writes `.verify/report.md` (the WebGL metrics, before and after, against the budgets), `.verify/before-after.jpg` and the single screenshots. Put the table in the pull request and the picture in the thread. If your change is not in one of the standard views, add one with `--scene`; the options are at the top of `scripts/verify-game.mjs`.
