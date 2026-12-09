# Roof Tiles

A calm, mobile-first word game with classic scoring, strict offline English
word checking, private two-player pass-and-play, touch/mouse tile dragging,
local saves, and installable PWA support. New games use an 11-by-11 board with
a symmetric bonus layout. Rack letters keep seven fixed slots as you play.
The tiles-left counter sits above the rack. Initial hands and replacement
letters arrive one at a time when that player reveals their rack, with the
counter decreasing for each tile. Draw progress is saved, so hiding the app or
reloading cannot draw twice. Reduced-motion mode reveals new letters instantly.
The engine reserves replacement letters when a turn is committed; pending
letters are included in the displayed bag count until revealed.
Empty legacy boards switch to the smaller board. Opening an in-progress
15-by-15 save offers a new 11-by-11 game; the old save is only replaced
after confirming the new game.
Friends are currently a preview;
online multiplayer is not implemented.

The app follows the visible viewport on launch, refresh, and resize. Home-screen
decoration adapts to the space left after the header, install reminder, and
version footer. Browser text autosizing is normalized without disabling zoom.

## Run and test

No dependencies or package installation are needed. Use Node.js 24 for checks:

```sh
python3 -m http.server 5173
node --check app.js
node --check sw.js
node --test engine.test.mjs
node --test sw.test.mjs
node deploy/build.mjs
```

The production build copies only public app assets into `dist/`, stamps the
footer with the version from `index.html` and the UTC build time, and generates
a unique offline-cache name for each build. The displayed time is localized
to the player's device and does not change on reload. The dictionary
is a general English word list, not an official tournament dictionary; see
[`data/word-list-license.txt`](data/word-list-license.txt) for its MIT license.

## Install

Open <https://roof-tiles.cody-roof.com/> on your phone or tablet. The browser
offers installation when supported; iPhone/iPad users can use Safari's Share,
Add to Home Screen. The install reminder is hidden in the standalone app.
Installation and offline service workers require HTTPS (or localhost).
Completed turns are saved only in the current browser and origin: local Wi-Fi,
localhost, and the published site do not share saves.

## Deploy

[`deploy/infra.yml`](deploy/infra.yml) provisions an app-specific private S3
bucket, CloudFront OAC distribution, HTTPS, Route 53 aliases, and a deployment
role restricted to the immutable GitHub repository ID and `main` branch.
It uses the account's existing GitHub OIDC provider and ACM certificate.

GitHub OIDC subject customization must include `repository_id` and `ref`.
Set `AWS_ROLE_ARN`, `SITE_BUCKET`, and `DISTRIBUTION_ID` repository secrets from
the corresponding stack outputs. Pushes to `main` test, build, upload, and
invalidate CloudFront using [the deployment workflow](.github/workflows/deploy.yml).
Assets currently have stable filenames, so all use `no-cache` rather than
immutable HTTP caching. The service worker activates after the new offline
shell is fully cached, without waiting for all tabs to close. Open games show
an Update ready / Reload action instead of automatically losing unplayed
letters. Older app versions without that action need one reload after the
new worker activates. Bump the footer version in `index.html` when releasing.
