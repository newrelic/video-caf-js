## [5.1.0](https://github.com/newrelic/video-caf-js/compare/v5.0.1...v5.1.0) (2026-12-03)
- **New feature: add ad playback events, getters, and bitrate duck-typing**
- **New feature: add CAFDaiTracker stream and ad-break event handling**
- **New feature: export CAFDaiTracker from package entry points**
- **Bug fix: report liveness from the receiver's live seekable range**
- **Bug fix: contain the two call sites that assumed our own ads-tracker interface**
- **Bug fix: close ad transitions before the ad ends; retract the earlier fix**
- **Bug fix: close an open ad break when a stream is replaced mid-break**
- **Bug fix: construct StreamManager lazily on first LOAD, not eagerly**
- **Bug fix: correct CAFDaiTracker against the real IMA DAI SDK surface**
- **Bug fix: exclude stitched ad time from the content playhead and duration**
- **Bug fix: expose CAFDaiTracker to UMD consumers**
- **Bug fix: fix review findings — teardown ordering, unguarded clock, HLS sample**
- **Bug fix: let a real AD_BREAK_STARTED own a period-opened break**
- **Bug fix: make the CAF DAI sample actually run**
- **Bug fix: register StreamManager listeners via this.player, not a not-yet-set field**
- **Bug fix: report live ad events, and stop leaking QoE transitions**
- **Bug fix: report trackerName 'dai-ads' and read the receiver's stream type**
- **Bug fix: stop a handler exception reaching the IMA SDK dispatch**
- **Bug fix: stop ad attributes leaking into the content error event**
- **Bug fix: stop content telemetry running during the pre-roll**
- **Bug fix: make closingTracker disposed-aware; pin forwardDaiMetadata's non-idempotence**
- **Bug fix: remove the listeners actually registered; warn on a missing playerManager**
- **Bug fix: send adQuartile and adSkipped on DAI ad events**

## [5.0.1](https://github.com/newrelic/video-caf-js/compare/v5.0.0...v5.0.1) (2026-10-30)

### Improvements

- **`@newrelic/video-core` updated to 5.1.1** and pinned to this exact version (previously `^5.1.0`), so every build uses the same core release.
- **Dependency pinning:** `dependencies` and `devDependencies` are now pinned to the exact versions already resolved in `package-lock.json`, so a fresh install no longer picks up newly published releases of build tooling.

# CHANGELOG

## [5.0.0](https://github.com/newrelic/video-caf-js/compare/v4.0.0...v5.0.0) (2026-09-24)

### New features

- **`/browser` subpath export:** A `@newrelic/video-caf/browser` entry point is
  now available that excludes the unused connected-device pipeline from the
  bundled `@newrelic/video-core` dependency, keeping the bundle lean. A
  `browser.js` filesystem shim is also included for bundlers that don't honor
  the `exports` field.
- **Named export:** `{ CAFTracker }` is now available as a named export alongside
  the existing default export on both the root and `/browser` entry points.

### Improvements

- **`@newrelic/video-core` updated to 5.1.0**, which includes TypeScript
  declaration files, upstream bug fixes, and dependency patches.


## [3.1.0] - Experimental - 2025/06/23
### Update
- Updated the version of Video Core.

## [3.0.0] - 2025/06/11
### Add
- New Event Type Introduced [VideoAction, VideoErrorAction, VideoAdAction, VideoCustomAction]
- New Attributes Added
- Harvester Logic Added

## [0.4.0] - 2021/02/04
### Add
- Seeking events.

## [0.3.0] - 2020/10/20
### Fix
- Duration and playhead time units.
 
### Update
- Dependencies.

## [0.2.0] - 2020/10/08
### Add
- Attribute `senderUserAgent`.

### Update
- Core dependencies.

## [0.1.0] - 2020/05/15
- First Version
