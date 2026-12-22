/**
 * ClipForge - YouTube Content Script
 * Detects the active YouTube video element, reports metadata,
 * seeks to the requested start timestamp, plays the video, and
 * monitors playback to stop capture at the exact end timestamp.
 */

(() => {
  // Prevent duplicate listener registration when injected programmatically.
  if (globalThis.__clipForgeContentLoaded) return;
  globalThis.__clipForgeContentLoaded = true;

  let monitorTimer = null;
  let activeEndSeconds = null;
  let isMonitoring = false;

  /**
   * Locate the primary HTML5 video element on a YouTube page.
   * @returns {HTMLVideoElement | null}
   */
  function getVideoElement() {
    return (
      document.querySelector('video.html5-main-video') ||
      document.querySelector('video')
    );
  }

  /**
   * Extract a clean video title from the YouTube DOM or document title.
   * @returns {string}
   */
  function getVideoTitle() {
    const titleEl =
      document.querySelector('h1.ytd-watch-metadata yt-formatted-string') ||
      document.querySelector('h1.title yt-formatted-string') ||
      document.querySelector('yt-formatted-string.ytd-reel-player-header-renderer');

    const domTitle = titleEl?.textContent?.trim();
    if (domTitle) return domTitle;

    return document.title.replace(/\s*-\s*YouTube$/i, '').trim() || 'YouTube Video';
  }

  /**
   * Return true if the current URL looks like a supported YouTube video page.
   * @returns {boolean}
   */
  function isSupportedYouTubeUrl() {
    const href = location.href;
    return (
      href.includes('youtube.com/watch') ||
      href.includes('youtube.com/shorts/') ||
      href.includes('youtube.com/live/') ||
      href.includes('m.youtube.com/watch')
    );
  }

  /**
   * Gather metadata for the current YouTube video.
   */
  function getVideoInfo() {
    const supportedUrl = isSupportedYouTubeUrl();
    const video = getVideoElement();

    if (!supportedUrl || !video) {
      return {
        isYouTubeVideo: false,
        error: supportedUrl
          ? 'Video player not found on this page. Please wait for it to load or refresh.'
          : 'The active tab is not a supported YouTube video page.'
      };
    }

    const duration = Number.isFinite(video.duration) ? video.duration : 0;
    const ready = video.readyState >= 1 && duration > 0;

    return {
      isYouTubeVideo: true,
      title: getVideoTitle(),
      url: location.href,
      duration,
      currentTime: Number.isFinite(video.currentTime) ? video.currentTime : 0,
      paused: video.paused,
      ready,
      error: ready ? null : 'Video metadata is still loading. Please wait a moment and try again.'
    };
  }

  /**
   * Stop monitoring playback.
   */
  function stopMonitoring() {
    if (monitorTimer !== null) {
      clearInterval(monitorTimer);
      monitorTimer = null;
    }
    activeEndSeconds = null;
    isMonitoring = false;
  }

  /**
   * Seek the YouTube player to startSeconds, begin playback,
   * and monitor currentTime until endSeconds is reached.
   *
   * @param {number} startSeconds
   * @param {number} endSeconds
   */
  async function seekAndMonitor(startSeconds, endSeconds) {
    stopMonitoring();

    const video = getVideoElement();
    if (!video || !isSupportedYouTubeUrl()) {
      return { ok: false, error: 'YouTube video element is unavailable.' };
    }

    activeEndSeconds = endSeconds;
    isMonitoring = true;

    try {
      video.currentTime = startSeconds;
      await waitForSeek(video, startSeconds, 2500);
      await video.play();
    } catch (err) {
      stopMonitoring();
      return {
        ok: false,
        error: `Could not start video playback: ${err?.message || 'Playback blocked or interrupted.'}`
      };
    }

    let pauseReported = false;

    monitorTimer = setInterval(() => {
      if (!isMonitoring) return;

      const currentVideo = getVideoElement();
      if (!currentVideo) {
        stopMonitoring();
        chrome.runtime.sendMessage({
          type: 'PLAYBACK_INTERRUPTED',
          reason: 'The YouTube video element was removed or reloaded.'
        }).catch(() => {});
        return;
      }

      if (currentVideo.currentTime >= activeEndSeconds - 0.08 || currentVideo.ended) {
        const finalTime = currentVideo.currentTime;
        stopMonitoring();
        try {
          currentVideo.pause();
        } catch {
          // Ignore pause errors if element is busy.
        }
        chrome.runtime.sendMessage({
          type: 'REACHED_END_TIME',
          currentTime: finalTime
        }).catch(() => {});
        return;
      }

      if (currentVideo.paused && !pauseReported) {
        pauseReported = true;
        chrome.runtime.sendMessage({
          type: 'PLAYBACK_PAUSED',
          currentTime: currentVideo.currentTime
        }).catch(() => {});
      } else if (!currentVideo.paused) {
        pauseReported = false;
      }
    }, 100);

    return { ok: true, currentTime: video.currentTime };
  }

  /**
   * Wait until the video finishes seeking or timeout elapses.
   */
  function waitForSeek(video, targetSeconds, timeoutMs) {
    return new Promise((resolve) => {
      if (Math.abs(video.currentTime - targetSeconds) < 0.75) {
        resolve();
        return;
      }

      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        video.removeEventListener('seeked', done);
        clearTimeout(timer);
        resolve();
      };

      const timer = setTimeout(done, timeoutMs);
      video.addEventListener('seeked', done, { once: true });
    });
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || !message.type) return false;

    if (message.type === 'GET_VIDEO_INFO') {
      sendResponse(getVideoInfo());
      return false;
    }

    if (message.type === 'START_PLAYBACK_AND_MONITOR') {
      seekAndMonitor(message.startSeconds, message.endSeconds)
        .then((result) => sendResponse(result))
        .catch((err) =>
          sendResponse({
            ok: false,
            error: err?.message || 'Failed to control YouTube playback.'
          })
        );
      return true;
    }

    if (message.type === 'STOP_MONITORING') {
      stopMonitoring();
      const video = getVideoElement();
      if (video && message.pause) {
        try {
          video.pause();
        } catch {
          // Ignore pause errors.
        }
      }
      sendResponse({ ok: true });
      return false;
    }

    return false;
  });
})();
