# Roof Tiles

A calm, mobile-first word game with classic scoring, strict offline English
word checking, private two-player pass-and-play, touch/mouse tile dragging,
local saves, and installable PWA support. New games use an 11-by-11 board with
a symmetric bonus layout. Rack letters keep seven fixed slots as you play.
Empty legacy boards switch to the smaller board; in-progress 15-by-15 saves
remain playable on their original board, with their original bonuses.
Friends are currently a preview;
online multiplayer is not implemented.

## Run and test

No dependencies or package installation are needed. Use Node.js 24 for checks:

```sh
python3 -m http.server 5173
node --check app.js
node --check sw.js
node --test engine.test.mjs
node deploy/build.mjs
```

The production build copies only public app assets into `dist/`. The dictionary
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
immutable HTTP caching. The service worker separately caches the offline app;
increment its cache version when shipping changed assets.
