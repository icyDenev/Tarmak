# Working on Tarmak

- Always read `DESIGN_PRINCIPLES.md` before planning or modifying rendering, physics, vehicles, or UI.
- Every pull request and thread must run `npm run verify:game` and report before/after screenshots and WebGL metrics.

`npm run verify:game` plays the game on the branch and on the commit it started from: still views, drives, a police chase, a crash, the menu and the driving screen on a phone, close-ups, and processor time. It writes `.verify/report.md` (every number, before and after, against the budgets), `.verify/before-after.jpg` and the single screenshots. Put the tables in the pull request and the picture in the thread.

- `--only drive-varna,crash` runs some parts while you work, `--list` names them all. The full run is required before you report that you are done. It takes about 12 minutes in the cloud, and twice that the first time after main has moved, because the commit before is then played too. A run that is stopped goes on where it was.
- The budgets are in `DESIGN_PRINCIPLES.md` and `scripts/verify/budget.mjs`, which also says how much each part of the picture may use. A test keeps the two the same.
- An object counts for the part of the picture that it belongs to in the scene. Set `userData.share` on it (`ground`, `buildings`, `props`, `cars`, `player`, `effects`) if that is wrong.
- If your change is not in one of the views, add one with `--scene`.
