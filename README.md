# Americano Padel

A lightweight web app for running Americano- and Mexicano-format padel tournaments. Create a tournament, share a link, and track scores live — no accounts required.

**Use it:** https://americano-padel.space.fast/

## Formats

- **Americano** — partners rotate every round on a fixed schedule generated up front, maximising pairing variety.
- **Mexicano** — the organiser picks a number of rounds and each round's pairings are seeded from the live standings (top 4 share a court, paired 1+4 vs 2+3), so matches stay competitive. Round 1 is balanced; later rounds are generated one at a time as scores come in.

## Features

- Two formats: Americano (fixed schedule) and Mexicano (standings-based)
- Supports 4–20 players, 1–4 courts, with fair rest rotation
- Share a live link — viewers see scores update without an account
- Share an **admin code** (or one-tap admin link) so co-organisers can enter scores too; the creator can reset it to revoke access
- **Score this match** on Android phones with [PadelKinetics](https://github.com/joashrajin/PadelKinetics): score a match point by point in the app, and the result comes back to the tournament to be confirmed
- Several people can save at the same moment without undoing each other's scores
- Scores and standings are kept for 7 days after the last update
- Built for phones courtside: a scoreboard layout with big score fields, and dark mode that follows the device setting
- Works with a keyboard and screen readers
- Works offline (local-only mode if the API is unreachable)

## Stack

Hosted on [Spacefast](https://spacefast.com) at https://americano-padel.space.fast/.

- Front end: `public/`, vanilla JS with no framework
- API: `spacefast/functions/`, [Spacefast Functions](https://spacefast.com/docs/functions) backed by the Space's database, with a daily cron that deletes expired tournaments
- Config: `spacefast/sf.jsonc` (target Space, metadata, cron) and `spacefast/_redirects` (tournament links load the app)

The old `americano-padel.pages.dev` address is a Cloudflare Pages project that redirects every path to the Spacefast site (`cloudflare-redirect/`).

## Development

```bash
npm install
npm run build     # assembles dist/spacefast from public/ and spacefast/
```

`npm test` checks the logic and the API against a stand-in for the database.

The link with PadelKinetics is in `public/js/logic.js` (`scoreMatchLink`, `parseScoreHash`). The app has the other half in `AmericanoPadel.kt`, so change them together.

Spacefast doesn't run functions locally (`sf dev` refuses them), so test API changes on a published version.

## Deploy

```bash
npm run deploy            # builds and publishes to the americano-padel Space
npm run deploy:redirect   # redeploys the pages.dev redirect (rarely needed)
```

`deploy` needs you signed in with `npx spacefast login`; the target Space is pinned in `spacefast/sf.jsonc`. `deploy:redirect` needs a Cloudflare login (`npx wrangler login`).

To check a change before it goes live, publish a preview version. It gets its own address and leaves the live site alone:

```bash
npm run build
npx spacefast publish dist/spacefast --target preview
```

Previews are private: open the version URL it prints while signed in to Spacefast.

## Traffic

Spacefast counts requests, views and unique visitors at its edge, with no script in the page:

```bash
npx spacefast analytics --space americano-padel --window 30d
```

The same numbers are under **Settings → Stats** for the Space in the Spacefast dashboard.

## Android app (Google Play)

`android/` is a [Trusted Web Activity](https://developer.chrome.com/docs/android/trusted-web-activity) (Bubblewrap) that wraps the live site (package `com.htidev.padelamericano`). The web app ships a manifest (`public/manifest.webmanifest`), icons and a service worker so it is installable and falls back offline.

```bash
cd android
export ANDROID_HOME=/path/to/sdk BUBBLEWRAP_KEYSTORE_PASSWORD=... BUBBLEWRAP_KEY_PASSWORD=...
./gradlew bundleRelease   # -> app/build/outputs/bundle/release/app-release.aab (unsigned)
jarsigner -keystore android.keystore -sigalg SHA256withRSA -digestalg SHA-256 app/build/outputs/bundle/release/app-release.aab americano
```

Bump `appVersionCode` (and `appVersion`) in `android/twa-manifest.json` for every Play upload (`build.gradle` reads it from there). `android.keystore` is git-ignored: back it up and keep its password safe. The full-screen (no URL bar) TWA needs `public/.well-known/assetlinks.json` to contain the SHA-256 of the key that signs the installed app — with Play App Signing, add the **App signing key** fingerprint from Play Console → Setup → App integrity, then redeploy.
