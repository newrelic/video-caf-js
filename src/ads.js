import nrvideo from '@newrelic/video-core'
import { version } from "../package.json";

export default class CAFAdsTracker extends nrvideo.VideoTracker {

  constructor(player) {
    super(player);
    this.reset();
  }

  getTrackerName() {
    return 'caf-ads';
  }

  getTrackerVersion() {
    return version;
  }

  getVideoId() {
    if (this.breakClip != null) {
      return this.breakClip.id
    }
    return null
  }

  getTitle() {
    if (this.breakClip != null) {
      return this.breakClip.title
    }
    return null
  }

  getSrc() {
    if (this.breakClip != null) {
      return this.breakClip.contentId
    }
    return null
  }

  getDuration() {
    if (this.breakClip != null) {
      return this.breakClip.duration
    }
    return null
  }

  getRenditionBitrate () {
    return this._currentBitrate
  }

  registerListeners() {
    if (!this.player) return;

    const ET = cast.framework.events.EventType;

    // Store the handler references. removeEventListener matches on IDENTITY,
    // so registering an arrow wrapper and later passing the bare method
    // removed nothing at all — this tracker stayed attached to the
    // PlayerManager after dispose(). That matters at setAdsTracker(): a still
    // live auto-created ads tracker double-reports every CAF-native break
    // alongside the DAI tracker. (video-core's own disposeAdsTracker() has the
    // same class of bug in Emitter.off, which indexOf-matches a bound
    // function; stopping the events here is what breaks the chain, because a
    // tracker that hears nothing emits nothing.)
    this.eventHandlers = {
      [ET.PLAYER_LOADING]: (event) => this.onPlayerLoading(event),
      [ET.BREAK_STARTED]: (event) => this.onStarted(event),
      [ET.BREAK_ENDED]: (event) => this.onEnded(event),
      [ET.BREAK_CLIP_LOADING]: (event) => this.onClipLoading(event),
      [ET.BREAK_CLIP_STARTED]: (event) => this.onClipStarted(event),
      [ET.BREAK_CLIP_ENDED]: (event) => this.onClipEnded(event),
      [ET.TIME_UPDATE]: (event) => this.onTimeUpdate(event),
    };

    Object.entries(this.eventHandlers).forEach(([type, handler]) =>
      this.player.addEventListener(type, handler)
    );
  }

  unregisterListeners() {
    // dispose() nulls the player, and video-core may call this more than once.
    if (!this.player || !this.eventHandlers) return;

    Object.entries(this.eventHandlers).forEach(([type, handler]) =>
      this.player.removeEventListener(type, handler)
    );
    this.eventHandlers = null;
  }

  reset() {
    this.quartilesTracked = {};
    this._currentBitrate = 0;
    this.endedBreakIds = new Set();
  }

  /**
   * True while the playhead sits in a break CAF has registered but not yet
   * announced. CAFTracker asks this before reporting CONTENT_START, and only
   * then — see isContentStartBlocked().
   *
   * Under the IMA DAI SDK for CAF, BREAK_STARTED arrives after the pre-roll is
   * already playing — the SBS receiver log shows PLAYING at 16.810 and
   * BREAK_STARTED at 18.304 — so PLAYING reported CONTENT_START inside the ad,
   * measured startup time to it, and tagged the pre-roll 'mid'. The SDK puts
   * every break on the LOAD request, so the list says where the pre-roll sits
   * before CAF announces it.
   *
   * Deliberately NOT isAdPlaying(): that would route DOWNLOAD, buffering,
   * pause and seek to this tracker too, and with no ad requested yet it drops
   * them — the stitched stream's metadata loads at playhead 0, inside the
   * window, so DOWNLOAD was lost outright.
   */
  isInBreakWindow() {
    // video-core's disposeAdsTracker() nulls the player but the parent keeps
    // this reference. A disposed tracker is not playing anything.
    if (!this.player) return false;

    let time;
    try {
      time = this.player.getCurrentTimeSec();
    } catch (error) {
      return false;
    }
    if (typeof time !== 'number' || !Number.isFinite(time)) return false;

    return this.getBreakWindows().some(({ start, end }) => time >= start && time < end);
  }

  /**
   * [start, end) in seconds for every break still to play. Skips watched breaks
   * — seeking back over a played pre-roll gets no fresh ad telemetry, so
   * suppressing content there would lose it outright — and breaks this tracker
   * has seen end, in case CAF is late to mark one watched. Post-rolls
   * (position -1) and breaks of unknown length form no window.
   */
  getBreakWindows() {
    let breaks;
    try {
      breaks = this.player.getBreakManager?.()?.getBreaks?.();
    } catch (error) {
      return [];
    }
    if (!Array.isArray(breaks)) return [];

    return breaks.flatMap((brk) => {
      if (!brk || brk.isWatched === true || this.endedBreakIds.has(brk.id)) return [];
      if (typeof brk.position !== 'number' || brk.position < 0) return [];
      const duration = this.getBreakDuration(brk);
      return duration > 0 ? [{ start: brk.position, end: brk.position + duration }] : [];
    });
  }

  // The break's own duration, else the sum of its clips'. Null when unknown.
  getBreakDuration(brk) {
    if (typeof brk.duration === 'number' && brk.duration > 0) return brk.duration;
    if (!Array.isArray(brk.breakClipIds) || brk.breakClipIds.length === 0) return null;

    let total = 0;
    for (const clipId of brk.breakClipIds) {
      let clip;
      try {
        clip = this.player.getBreakManager().getBreakClipById(clipId);
      } catch (error) {
        return null;
      }
      if (typeof clip?.duration !== 'number' || clip.duration <= 0) return null;
      total += clip.duration;
    }
    return total;
  }

  // CAF break ids are per media item ('b0' is every pre-roll), so ended breaks
  // must not carry over into the next load.
  onPlayerLoading() {
    this.endedBreakIds.clear();
  }

  onStarted(ev) {
    this.sendAdBreakStart({ adBreakId: ev.breakId });
  }

  onEnded(ev) {
    if (ev?.breakId != null) this.endedBreakIds.add(ev.breakId);
    this.sendAdBreakEnd({ adBreakId: ev.breakId });
  }

  onClipLoading(ev) {
    this.breakClip = this.player.getBreakManager().getBreakClipById(ev.breakClipId);
    this.quartilesTracked = {};  // Reset quartiles when a new clip loads
    this.sendRequest();
  }

  onClipStarted(ev) {
    this.sendStart();
  }

  onClipEnded(ev) {
    this.sendEnd();
  }

  onTimeUpdate(ev) {
    if (!this.breakClip || this.breakClip.duration === undefined || this.breakClip.duration <= 0) {
      return; 
    }

    const currentTime = ev.currentMediaTime;
    const duration = this.breakClip.duration; 
    if (currentTime > 0 && currentTime <= duration) {
      const progressPercent = (currentTime / duration) * 100;

      if (progressPercent >= 25 && progressPercent < 50 && !this.quartilesTracked['firstQuartile']) {
        this.sendAdQuartile({ adQuartile: 1 });
        this.quartilesTracked['firstQuartile'] = true;
      }
      if (progressPercent >= 50 && progressPercent < 75 && !this.quartilesTracked['midpoint']) {
        this.sendAdQuartile({ adQuartile: 2 });
        this.quartilesTracked['midpoint'] = true;
      }
      if (progressPercent >= 75 && !this.quartilesTracked['thirdQuartile']) {
        this.sendAdQuartile({ adQuartile: 3 });
        this.quartilesTracked['thirdQuartile'] = true;
      }
    }
  }

  onBitrateChanged (ev) {
    this._currentBitrate = ev.totalBitrate
    this.sendRenditionChanged()
  }

}