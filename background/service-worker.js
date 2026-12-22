/**
 * ClipForge - Background Service Worker (Manifest V3)
 * Coordinates:
 *  - Offscreen document lifecycle (required for MediaRecorder with tabCapture)
 *  - Obtaining a tabCapture media stream ID for the active YouTube tab
 *  - Controlling YouTube playback via the content script
 *  - Persisting lightweight session state in chrome.storage.local
 */

const OFFSCREEN_DOCUMENT_PATH = 'offscreen/offscreen.html';
const STATE_KEY = 'clipforge_state';

let activeRecording = null;

/**
 * Update the persisted recording state in chrome.storage.local.
 * @param {object} patch
 */
async function updateState(patch) {
  const existing = (await chrome.storage.local.get(STATE_KEY))[STATE_KEY] || {};
  const next = { ...existing, ...patch, updatedAt: Date.now() };
  await chrome.storage.local.set({ [STATE_KEY]: next });
  return next;
}

/**
 * Ensure the single offscreen document exists before sending it messages.
 * Uses chrome.runtime.getContexts when available (Chrome 116+).
 */
async function ensureOffscreenDocument() {
  const offscreenUrl = chrome.runtime.getURL(OFFSCREEN_DOCUMENT_PATH);

  if (typeof chrome.runtime.getContexts === 'function') {
    const existingContexts = await chrome.runtime.getContexts({
      contextTypes: ['OFFSCREEN_DOCUMENT'],
      documentUrls: [offscreenUrl]
    });
    if (existingContexts.length > 0) {
      return;
    }
  }

  try {
    await chrome.offscreen.createDocument({
      url: OFFSCREEN_DOCUMENT_PATH,
      reasons: ['USER_MEDIA'],
      justification:
        'Record the active YouTube tab video and audio stream using MediaRecorder for ClipForge trimming.'
    });
  } catch (err) {
    // Ignore if another concurrent call already created it.
    if (!String(err?.message || '').includes('single offscreen document')) {
      throw err;
    }
  }
}

/**
 * Safely send a message to the tab's content script, injecting it first if needed.
 * @param {number} tabId
 * @param {object} message
 */
async function sendToTab(tabId, message) {
  try {
    return await chrome.tabs.sendMessage(tabId, message);
  } catch {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ['content/youtube.js']
    });
    return chrome.tabs.sendMessage(tabId, message);
  }
}

/**
 * Start a trim capture session.
 * @param {object} payload
 */
async function handleStartTrim(payload) {
  const { tabId, startSeconds, endSeconds, title, url } = payload;

  if (!tabId) {
    throw new Error('No active browser tab found.');
  }

  const clipDuration = endSeconds - startSeconds;
  if (!Number.isFinite(clipDuration) || clipDuration <= 0) {
    throw new Error('Invalid clip duration. Ensure start time is before end time.');
  }

  if (activeRecording) {
    await handleStopTrim('Replacing previous recording.');
  }

  // Step 1: Ensure offscreen document is ready to host MediaRecorder.
  await ensureOffscreenDocument();

  // Step 2: Obtain a stream ID via chrome.tabCapture for the active tab.
  // Because the user just clicked "Trim Video" in the popup, activeTab/tabCapture
  // permission is explicitly granted for this tab.
  const streamId = await new Promise((resolve, reject) => {
    chrome.tabCapture.getMediaStreamId({ targetTabId: tabId }, (id) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      if (!id) {
        reject(new Error('Tab capture permission was denied or unavailable.'));
        return;
      }
      resolve(id);
    });
  });

  // Step 3: Seek the YouTube player to startSeconds and start playback.
  const playbackResult = await sendToTab(tabId, {
    type: 'START_PLAYBACK_AND_MONITOR',
    startSeconds,
    endSeconds
  });

  if (!playbackResult?.ok) {
    throw new Error(playbackResult?.error || 'Failed to start YouTube playback.');
  }

  activeRecording = { tabId, startSeconds, endSeconds, clipDuration, title, url };

  await updateState({
    status: 'recording',
    progress: 0,
    elapsedSeconds: 0,
    clipDuration,
    startSeconds,
    endSeconds,
    title,
    url,
    error: null
  });

  // Step 4: Instruct the offscreen document to begin recording the tab stream.
  const offscreenResult = await chrome.runtime.sendMessage({
    type: 'OFFSCREEN_START_RECORDING',
    streamId,
    startSeconds,
    endSeconds,
    clipDuration,
    title,
    url
  });

  if (!offscreenResult?.ok) {
    await sendToTab(tabId, { type: 'STOP_MONITORING', pause: true }).catch(() => {});
    activeRecording = null;
    await updateState({
      status: 'error',
      error: offscreenResult?.error || 'Failed to start MediaRecorder in offscreen document.'
    });
    throw new Error(offscreenResult?.error || 'Failed to start recording.');
  }

  return { ok: true };
}

/**
 * Stop an active trim capture session.
 * @param {string} [reason]
 */
async function handleStopTrim(reason) {
  if (activeRecording?.tabId) {
    await sendToTab(activeRecording.tabId, {
      type: 'STOP_MONITORING',
      pause: false
    }).catch(() => {});
  }

  try {
    await chrome.runtime.sendMessage({
      type: 'OFFSCREEN_STOP_RECORDING',
      reason: reason || 'Stopped by user.'
    });
  } catch {
    // Offscreen document may already be closed.
  }

  activeRecording = null;
  return { ok: true };
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || !message.type) return false;

  if (message.type === 'START_TRIM') {
    handleStartTrim(message)
      .then((res) => sendResponse(res))
      .catch((err) => {
        updateState({
          status: 'error',
          error: err?.message || 'Unable to start trimming.'
        }).catch(() => {});
        sendResponse({ ok: false, error: err?.message || 'Unable to start trimming.' });
      });
    return true;
  }

  if (message.type === 'STOP_TRIM') {
    handleStopTrim(message.reason)
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: err?.message }));
    return true;
  }

  if (message.type === 'REACHED_END_TIME') {
    if (activeRecording) {
      updateState({ status: 'processing', progress: 100 }).catch(() => {});
      handleStopTrim('Reached selected end timestamp.').catch(() => {});
    }
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === 'PLAYBACK_INTERRUPTED') {
    const errorMsg = message.reason || 'Video playback was interrupted during capture.';
    updateState({ status: 'error', error: errorMsg }).catch(() => {});
    handleStopTrim(errorMsg).catch(() => {});
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === 'PLAYBACK_PAUSED') {
    updateState({
      warning: 'Video paused. Resume playback so capture completes cleanly.'
    }).catch(() => {});
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === 'RECORDING_PROGRESS') {
    updateState({
      status: 'recording',
      progress: message.progress,
      elapsedSeconds: message.elapsedSeconds,
      warning: null
    }).catch(() => {});
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === 'RECORDING_COMPLETE') {
    activeRecording = null;
    updateState({
      status: 'complete',
      progress: 100,
      error: null,
      warning: null,
      lastClip: {
        size: message.size,
        mimeType: message.mimeType,
        startSeconds: message.startSeconds,
        endSeconds: message.endSeconds,
        clipDuration: message.clipDuration,
        title: message.title,
        url: message.url,
        createdAt: Date.now()
      }
    }).catch(() => {});
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === 'RECORDING_ERROR') {
    activeRecording = null;
    updateState({
      status: 'error',
      error: message.error || 'Recording failed.'
    }).catch(() => {});
    sendResponse({ ok: true });
    return false;
  }

  return false;
});
