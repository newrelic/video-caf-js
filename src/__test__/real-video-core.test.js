/**
 * The ONLY suite that runs against the real video-core.
 *
 * jest.config.js maps @newrelic/video-core to a vendor stub, and every other
 * suite layers its own inline jest.mock on top. Those fakes are MORE PERMISSIVE
 * than the real base: their send* methods have no preconditions, sendEnd() does
 * not reset flags, and sendAdBreakEnd() leaves isRequested alone. So the whole
 * suite counts INVOCATIONS and cannot see video-core's gating — which is the
 * entire class of bug this integration is about. A review named eleven tests
 * that pass regardless of production correctness for this reason.
 *
 * This file bypasses the mapper by requiring a different specifier, and asserts
 * on events that were actually EMITTED, not on calls that were made.
 */
jest.mock('@newrelic/video-core', () => require('@newrelic/video-core/browser'));

import nrvideo from '@newrelic/video-core';
import CAFTracker from '../tracker';
import CAFDaiTracker from '../dai';

const SE = {
  AD_BREAK_STARTED: 'adBreakStarted', AD_BREAK_ENDED: 'adBreakEnded',
  AD_PERIOD_STARTED: 'adPeriodStarted', AD_PERIOD_ENDED: 'adPeriodEnded',
  LOADED: 'loaded', STREAM_INITIALIZED: 'streamInitialized', ERROR: 'error',
  STARTED: 'started', FIRST_QUARTILE: 'firstQuartile', MIDPOINT: 'midpoint',
  THIRD_QUARTILE: 'thirdQuartile', COMPLETE: 'complete', SKIPPED: 'skipped',
  PAUSED: 'paused', RESUMED: 'resumed', CLICK: 'click', VIDEO_CLICKED: 'videoClicked',
  CUEPOINTS_CHANGED: 'cuepointsChanged',
};

beforeEach(() => {
  // Real Core would start harvesting and a heartbeat; neither is under test.
  nrvideo.Core.addTracker = jest.fn();
  global.google = { ima: { dai: { api: { StreamEvent: { Type: SE } } } } };
  global.cast = {
    framework: {
      events: {
        EventType: {
          REQUEST_FOCUS_STATE: 'requestFocusState', PLAYER_LOADING: 'playerLoading',
          LOADED_METADATA: 'loadedMetadata', REQUEST_PLAY: 'requestPlay',
          PLAYING: 'playing', PLAY: 'play', PAUSE: 'pause', BUFFERING: 'buffering',
          BITRATE_CHANGED: 'bitrateChanged', SEEKING: 'seeking', SEEKED: 'seeked',
          ERROR: 'error', MEDIA_STATUS: 'mediaStatus', MEDIA_FINISHED: 'mediaFinished',
          BREAK_STARTED: 'breakStarted', BREAK_ENDED: 'breakEnded',
          BREAK_CLIP_LOADING: 'breakClipLoading', BREAK_CLIP_STARTED: 'breakClipStarted',
          BREAK_CLIP_ENDED: 'breakClipEnded', TIME_UPDATE: 'timeUpdate',
        },
        DetailedErrorCode: {},
      },
    },
    player: { api: { VERSION: 'test' } },
  };
});

function streamManager() {
  const l = {};
  return {
    addEventListener: (t, cb) => { l[t] = cb; },
    removeEventListener: (t, cb) => { if (l[t] === cb) delete l[t]; },
    contentTimeForStreamTime: (t) => t,
    emit: (t, e) => { if (l[t]) l[t](e); },
  };
}

const playerManager = () => ({
  addEventListener: () => {}, removeEventListener: () => {},
  getCurrentTimeSec: () => 10, getDurationSec: () => 600,
  getStats: () => ({ streamBandwidth: 512000 }),
  getPlayerState: () => 'PLAYING', getLiveSeekableRange: () => null,
  getPlaybackRate: () => 1, getPreferredTextLanguage: () => 'en',
  getMediaInformation: () => ({}),
});

const ad = (id) => ({
  getAdId: () => id, getCreativeId: () => 'c-' + id, getDuration: () => 15,
  getTitle: () => 'ad ' + id,
  getAdPodInfo: () => ({ getPodIndex: () => 0, getTotalAds: () => 2 }),
});

/** A real CAFTracker with a real CAFDaiTracker funnelling into it. */
function rig() {
  const pm = playerManager();
  const content = new CAFTracker({ getPlayerManager: () => pm, getSenders: () => [] }, { info: {} });
  const sm = streamManager();
  const dai = new CAFDaiTracker(sm, { playerManager: pm, contentTracker: content });
  content.setAdsTracker(dai);

  const emitted = [];
  content.on('*', (e) => emitted.push(e.type));
  return { sm, content, dai, emitted };
}

describe('real video-core gating — per-ad request', () => {
  it('emits AD_START for EVERY ad in a pod, not just the first', () => {
    // THE headline fix of this integration. video-core's goStart() requires
    // isRequested and goEnd() clears it, so without a request per ad only the
    // first AD_START would ever be emitted. The existing test for this counts
    // sendStart() INVOCATIONS against a no-op mock and therefore cannot tell
    // "two emitted" from "two swallowed".
    const { sm, emitted } = rig();

    sm.emit(SE.AD_BREAK_STARTED, {});
    sm.emit(SE.STARTED, { getAd: () => ad('a1') });
    sm.emit(SE.COMPLETE, {});
    sm.emit(SE.STARTED, { getAd: () => ad('a2') });
    sm.emit(SE.COMPLETE, {});
    sm.emit(SE.AD_BREAK_ENDED, {});

    expect(emitted.filter((t) => t === 'AD_REQUEST')).toHaveLength(2);
    expect(emitted.filter((t) => t === 'AD_START')).toHaveLength(2);
    expect(emitted.filter((t) => t === 'AD_END')).toHaveLength(2);
    expect(emitted.filter((t) => t === 'AD_BREAK_START')).toHaveLength(1);
    expect(emitted.filter((t) => t === 'AD_BREAK_END')).toHaveLength(1);
  });

  it('emits exactly three quartiles per ad', () => {
    const { sm, emitted } = rig();

    sm.emit(SE.AD_BREAK_STARTED, {});
    sm.emit(SE.STARTED, { getAd: () => ad('a1') });
    sm.emit(SE.FIRST_QUARTILE, {});
    sm.emit(SE.MIDPOINT, {});
    sm.emit(SE.THIRD_QUARTILE, {});
    sm.emit(SE.COMPLETE, {});

    expect(emitted.filter((t) => t === 'AD_QUARTILE')).toHaveLength(3);
  });

  it('publishes adQuartile and adSkipped, not quartile and skipped', () => {
    const { sm, content } = rig();
    const events = [];
    content.on('*', (e) => events.push(e));

    sm.emit(SE.AD_BREAK_STARTED, {});
    sm.emit(SE.STARTED, { getAd: () => ad('a1') });
    sm.emit(SE.FIRST_QUARTILE, {});
    sm.emit(SE.MIDPOINT, {});
    sm.emit(SE.SKIPPED, {});

    const quartiles = events.filter((e) => e.type === 'AD_QUARTILE');
    expect(quartiles.map((e) => e.data.adQuartile)).toEqual([1, 2]);
    expect(quartiles.every((e) => !('quartile' in e.data))).toBe(true);
    const end = events.find((e) => e.type === 'AD_END');
    expect(end.data.adSkipped).toBe(1);
    expect('skipped' in end.data).toBe(false);
  });

  it('emits no quartile for an ad whose start never arrived', () => {
    // Joining a live stream mid-break. Proven here against real gating rather
    // than against a no-op send.
    const { sm, emitted } = rig();

    sm.emit(SE.AD_BREAK_STARTED, {});
    sm.emit(SE.FIRST_QUARTILE, {});
    sm.emit(SE.MIDPOINT, {});

    expect(emitted.filter((t) => t === 'AD_QUARTILE')).toHaveLength(0);
  });
});

describe('real video-core gating — an open ad transition at ad end', () => {
  it('emits AD_SEEK_END before AD_END, which resetFlags() would otherwise lose', () => {
    // goEnd() calls resetFlags(), clearing isSeeking. Closing after the end
    // therefore emits NOTHING, leaving the AD_SEEK_START unpaired forever.
    // This is the defect a previous fix claimed to solve by routing the close
    // to whichever tracker held the flag — by then nobody holds it.
    const { sm, dai, emitted } = rig();

    sm.emit(SE.AD_BREAK_STARTED, {});
    sm.emit(SE.STARTED, { getAd: () => ad('a1') });
    dai.sendSeekStart();
    expect(emitted.filter((t) => t === 'AD_SEEK_START')).toHaveLength(1);

    sm.emit(SE.COMPLETE, {});

    expect(emitted.filter((t) => t === 'AD_SEEK_END')).toHaveLength(1);
    expect(emitted.indexOf('AD_SEEK_END')).toBeLessThan(emitted.indexOf('AD_END'));
  });

  it('pairs every ad-side open with a close across a whole pod', () => {
    const { sm, dai, emitted } = rig();

    sm.emit(SE.AD_BREAK_STARTED, {});
    sm.emit(SE.STARTED, { getAd: () => ad('a1') });
    dai.sendBufferStart();
    sm.emit(SE.COMPLETE, {});
    sm.emit(SE.STARTED, { getAd: () => ad('a2') });
    dai.sendSeekStart();
    sm.emit(SE.AD_BREAK_ENDED, {});

    const count = (t) => emitted.filter((e) => e === t).length;
    expect(count('AD_BUFFER_START')).toBe(count('AD_BUFFER_END'));
    expect(count('AD_SEEK_START')).toBe(count('AD_SEEK_END'));
  });
});

/**
 * NR-658820 (SBS production). Under SSAI the pre-roll -> content boundary is
 * seamless inside one stitched stream: CAF fires PLAYING once, on the first
 * frame — inside the pre-roll, where the content guard rightly drops it — and
 * never again. goStart() is once-per-view and nothing retried it, so the view
 * lost CONTENT_START (observed: 77 minutes late), every heartbeat (the timer
 * starts in sendStart), and mid-roll adPosition (video-core's fallback reads
 * the parent's isStarted, so every mid-roll before the late start said 'pre').
 */
describe('real video-core gating — CONTENT_START after a seamless pre-roll', () => {
  function emittingPlayerManager() {
    const listeners = {};
    const pm = {
      time: 0,
      addEventListener: (t, cb) => { (listeners[t] = listeners[t] || []).push(cb); },
      removeEventListener: (t, cb) => {
        listeners[t] = (listeners[t] || []).filter((f) => f !== cb);
      },
      emit: (t, e = {}) => (listeners[t] || []).slice().forEach((cb) => cb(e)),
      getCurrentTimeSec: () => pm.time, getDurationSec: () => 600,
      getStats: () => ({ streamBandwidth: 512000 }),
      getPlayerState: () => 'PLAYING', getLiveSeekableRange: () => null,
      getPlaybackRate: () => 1, getPreferredTextLanguage: () => 'en',
      getMediaInformation: () => ({}),
      // What the IMA DAI SDK for CAF registers with CAF at load. Empty unless a
      // test sets it, which is the no-breaks-known fallback.
      breaks: [],
      clips: {},
      getBreakManager: () => ({
        getBreaks: () => pm.breaks,
        getBreakClipById: (id) => pm.clips[id] ??
          ({ id, title: 'Advertisement', duration: 30, contentId: id }),
      }),
    };
    return pm;
  }

  // CAF ticks TIME_UPDATE while anything — ad or content — is playing.
  function tick(pm, toSec) {
    pm.time = toSec;
    pm.emit('timeUpdate', { currentMediaTime: toSec });
  }

  // A CAF-native break, in the order the SBS export shows: PLAYING lands
  // inside the pre-roll, never after it.
  function csaiBreak(pm, id, { playingInside = false } = {}) {
    pm.emit('breakStarted', { breakId: id });
    pm.emit('breakClipLoading', { breakClipId: `${id}_ad1` });
    if (playingInside) pm.emit('playing');
    pm.emit('breakClipStarted', { breakClipId: `${id}_ad1` });
    tick(pm, pm.time + 15);
    pm.emit('breakClipEnded', { breakClipId: `${id}_ad1` });
    pm.emit('breakEnded', { breakId: id });
  }

  function csaiRig() {
    const pm = emittingPlayerManager();
    const content = new CAFTracker(
      { getPlayerManager: () => pm, getSenders: () => [] }, { info: {} }
    );
    const emitted = [];
    content.on('*', (e) => emitted.push({ type: e.type, adPosition: e.data?.adPosition }));
    const types = () => emitted.map((e) => e.type);
    return { pm, content, emitted, types };
  }

  it('emits CONTENT_START on the first content tick after a CAF pre-roll', () => {
    const { pm, types } = csaiRig();

    pm.emit('playerLoading');
    csaiBreak(pm, 'b0', { playingInside: true });
    tick(pm, 16);

    expect(types().filter((t) => t === 'CONTENT_START')).toHaveLength(1);
    expect(types().indexOf('CONTENT_START')).toBeGreaterThan(types().indexOf('AD_BREAK_END'));
  });

  it('tags a mid-roll after a seamless pre-roll as mid, not pre', () => {
    const { pm, emitted } = csaiRig();

    pm.emit('playerLoading');
    csaiBreak(pm, 'b0', { playingInside: true });
    tick(pm, 16);
    tick(pm, 120);
    csaiBreak(pm, 'b120');

    const positions = emitted.filter((e) => e.type === 'AD_START').map((e) => e.adPosition);
    expect(positions).toEqual(['pre', 'mid']);
  });

  it('does not start content from ticks inside the break', () => {
    // The guard on the new path: an ad clip's own TIME_UPDATE must not report
    // CONTENT_START, or startup time is measured to the ad.
    const { pm, types } = csaiRig();

    pm.emit('playerLoading');
    pm.emit('breakStarted', { breakId: 'b0' });
    pm.emit('breakClipLoading', { breakClipId: 'b0_ad1' });
    pm.emit('breakClipStarted', { breakClipId: 'b0_ad1' });
    tick(pm, 5);
    tick(pm, 10);

    expect(types()).not.toContain('CONTENT_START');
  });

  it('emits CONTENT_START after a seamless DAI pre-roll known from cue points', () => {
    const pm = emittingPlayerManager();
    const content = new CAFTracker(
      { getPlayerManager: () => pm, getSenders: () => [] }, { info: {} }
    );
    const sm = streamManager();
    content.setAdsTracker(new CAFDaiTracker(sm, { playerManager: pm, contentTracker: content }));
    const emitted = [];
    content.on('*', (e) => emitted.push(e.type));

    pm.emit('playerLoading');
    sm.emit(SE.CUEPOINTS_CHANGED, {
      getStreamData: () => ({ cuepoints: [{ start: 0, end: 10, played: false }] }),
    });
    pm.emit('playing');
    sm.emit(SE.AD_BREAK_STARTED, {});
    sm.emit(SE.STARTED, { getAd: () => ad('pre1') });
    tick(pm, 5);
    sm.emit(SE.COMPLETE, {});
    sm.emit(SE.AD_BREAK_ENDED, {});
    tick(pm, 11);

    expect(emitted.filter((t) => t === 'CONTENT_START')).toHaveLength(1);
    expect(emitted.indexOf('CONTENT_START')).toBeGreaterThan(emitted.indexOf('AD_BREAK_END'));
  });

  // The break window: CAF's own break list, registered by the IMA DAI SDK at
  // load, tells the tracker where the ads are before BREAK_STARTED announces
  // one. The SBS receiver log (cast-receiver-1796597030456.log) shows why that
  // matters: PLAYING at 16.810, a single TIME_UPDATE at 18.282, and only then
  // BREAK_STARTED at 18.304 — the pre-roll was on screen for 1.5 s with no
  // break open, so PLAYING reported CONTENT_START inside the ad.
  const preRoll = { id: 'b0', position: 0, duration: 15, breakClipIds: ['b0_ad1'], isWatched: false };

  it('holds CONTENT_START until after the pre-roll when PLAYING beats BREAK_STARTED', () => {
    const { pm, emitted, types } = csaiRig();
    pm.breaks = [preRoll];

    // The receiver log's order, verbatim.
    pm.emit('playerLoading');
    pm.emit('playing');
    tick(pm, 0.5);
    pm.emit('breakStarted', { breakId: 'b0' });
    pm.emit('breakClipLoading', { breakClipId: 'b0_ad1' });
    pm.emit('breakClipStarted', { breakClipId: 'b0_ad1' });
    tick(pm, 14.9);
    pm.emit('breakClipEnded', { breakClipId: 'b0_ad1' });
    pm.emit('breakEnded', { breakId: 'b0' });
    tick(pm, 15.2);

    expect(types().filter((t) => t === 'CONTENT_START')).toHaveLength(1);
    expect(types().indexOf('CONTENT_START')).toBeGreaterThan(types().indexOf('AD_BREAK_END'));
    expect(emitted.find((e) => e.type === 'AD_START').adPosition).toBe('pre');
  });

  it('does not start content from a tick inside a known window before BREAK_STARTED', () => {
    const { pm, types } = csaiRig();
    pm.breaks = [preRoll];

    pm.emit('playerLoading');
    tick(pm, 0.5);

    expect(types()).not.toContain('CONTENT_START');
  });

  // The window only holds CONTENT_START back. Everything else keeps waiting for
  // BREAK_STARTED: under the IMA DAI SDK for CAF the stitched stream's metadata
  // loads at playhead 0, inside the pre-roll's window, and routing it to the
  // ads tracker — which has no ad requested yet — lost DOWNLOAD outright
  // (measured in the Chromecast Device Emulator against cast_dai.js).
  it('reports DOWNLOAD when the metadata loads inside a pre-roll window', () => {
    const { pm, types } = csaiRig();
    pm.breaks = [preRoll];

    pm.emit('playerLoading');
    pm.emit('loadedMetadata');

    expect(types()).toContain('DOWNLOAD');
  });

  it('reports startup buffering as content until BREAK_STARTED', () => {
    const { pm, types } = csaiRig();
    pm.breaks = [preRoll];

    pm.emit('playerLoading');
    pm.emit('buffering', { isBuffering: true });

    expect(types()).toContain('CONTENT_BUFFER_START');
  });

  it('sizes a window from its clips when the break carries no duration', () => {
    const { pm, types } = csaiRig();
    pm.breaks = [{ id: 'b0', position: 0, breakClipIds: ['b0_ad1', 'b0_ad2'], isWatched: false }];
    pm.clips = { b0_ad1: { id: 'b0_ad1', duration: 6 }, b0_ad2: { id: 'b0_ad2', duration: 6 } };

    pm.emit('playerLoading');
    tick(pm, 11);
    expect(types()).not.toContain('CONTENT_START');

    tick(pm, 12.5);
    expect(types()).toContain('CONTENT_START');
  });

  it('does not treat a break that has already played as a window', () => {
    // Resuming a VOD, or seeking back over a watched pre-roll, gets no fresh ad
    // telemetry — suppressing content there would lose it outright.
    const { pm, types } = csaiRig();
    pm.breaks = [{ ...preRoll, isWatched: true }];

    pm.emit('playerLoading');
    tick(pm, 5);
    pm.emit('playing');

    expect(types()).toContain('CONTENT_START');
  });

  it('stops treating a break as a window once it has ended, even if CAF never marks it watched', () => {
    const { pm, types } = csaiRig();
    pm.breaks = [{ ...preRoll, duration: 20 }];   // registered longer than it played

    pm.emit('playerLoading');
    pm.emit('playing');
    csaiBreak(pm, 'b0');
    tick(pm, 15.2);                               // still inside the stale window

    expect(types().filter((t) => t === 'CONTENT_START')).toHaveLength(1);
  });

  it('starts content on PLAYING as before when the stream has no ads', () => {
    const { pm, types } = csaiRig();

    pm.emit('playerLoading');
    pm.emit('playing');
    const atPlaying = types().length;
    tick(pm, 1);
    tick(pm, 2);

    expect(types()).toEqual(['CONTENT_REQUEST', 'CONTENT_START']);
    expect(types()).toHaveLength(atPlaying);
  });

  it('falls back to the announced break when CAF exposes no break list', () => {
    const { pm, types } = csaiRig();
    pm.getBreakManager = () => ({ getBreakClipById: (id) => ({ id, duration: 15 }) });

    pm.emit('playerLoading');
    csaiBreak(pm, 'b0', { playingInside: true });
    tick(pm, 16);

    expect(types().filter((t) => t === 'CONTENT_START')).toHaveLength(1);
    expect(types().indexOf('CONTENT_START')).toBeGreaterThan(types().indexOf('AD_BREAK_END'));
  });

  it('forgets ended breaks when the next media item loads', () => {
    // CAF break ids are per media item ('b0' is every pre-roll), so an ended
    // break carried over would hide the next item's pre-roll.
    const { pm, content, types } = csaiRig();
    pm.breaks = [preRoll];
    pm.emit('playerLoading');
    csaiBreak(pm, 'b0', { playingInside: true });
    tick(pm, 15.2);
    content.sendEnd();

    pm.time = 0;
    pm.emit('playerLoading');
    pm.emit('playing');
    tick(pm, 0.5);

    expect(types().filter((t) => t === 'CONTENT_START')).toHaveLength(1);
  });
});

