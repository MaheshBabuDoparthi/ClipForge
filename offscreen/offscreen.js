/**
 * ClipForge - Offscreen Recording Document
 * Handles getUserMedia() with chrome.tabCapture streamId,
 * records video + audio using MediaRecorder into WebM,
 * routes audio through AudioContext so playback remains audible,
 * and saves the resulting Blob to IndexedDB for the popup.
 */

const DB_NAME = 'clipforge_db';
const STORE_NAME = 'clips';
const CLIP_KEY = 'latest_clip';

let mediaRecorder = null;
let activeStream = null;
let audioContext = null;
let recordedChunks = [];
let progressTimer = null;
let safetyStopTimer = null;
let currentMeta = null;
let startTimestampMs = 0;

/**
 * Open or create the IndexedDB database used to store recorded WebM blobs.
 * @returns {Promise<IDBDatabase>}
 */
function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Failed to open IndexedDB.'));
  });
}

/**
 * Persist the recorded WebM blob to IndexedDB.
 * @param {Blob} blob
 */
async function saveClipBlob(blob) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    store.put(blob, CLIP_KEY);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error || new Error('Failed to save recorded video.'));
    };
  });
}

/**
 * Choose the best supported WebM MIME type for MediaRecorder.
 * @returns {string}
 */
function selectMimeType() {
  const candidates = [
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm'
  ];
  for (const type of candidates) {
    if (MediaRecorder.isTypeSupported(type)) {
      return type;
    }
  }
  return '';
}

/**
 * Clean up active timers, audio routing, and media tracks.
 */
function cleanupResources() {
  if (progressTimer !== null) {
    clearInterval(progressTimer);
    progressTimer = null;
  }
  if (safetyStopTimer !== null) {
    clearTimeout(safetyStopTimer);
    safetyStopTimer = null;
  }
  if (activeStream) {
    activeStream.getTracks().forEach((track) => {
      try {
        track.stop();
      } catch {
        // Ignore stop errors.
      }
    });
    activeStream = null;
  }
  if (audioContext) {
    audioContext.close().catch(() => {});
    audioContext = null;
  }
}

/**
 * Start capturing the tab stream provided by chrome.tabCapture.getMediaStreamId().
 * @param {object} msg
 */
async function startRecording(msg) {
  if (mediaRecorder && mediaRecorder.state === 'recording') {
    stopRecording();
  }

  recordedChunks = [];
  currentMeta = {
    startSeconds: msg.startSeconds,
    endSeconds: msg.endSeconds,
    clipDuration: msg.clipDuration,
    title: msg.title,
    url: msg.url
  };

  // Obtain the tab's MediaStream using the streamId from the service worker.
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      mandatory: {
        chromeMediaSource: 'tab',
        chromeMediaSourceId: msg.streamId
      }
    },
    video: {
      mandatory: {
        chromeMediaSource: 'tab',
        chromeMediaSourceId: msg.streamId
      }
    }
  });

  activeStream = stream;

  // tabCapture mutes the tab by default in some Chrome versions.
  // Route the audio track to the default speakers so the user still hears it.
  try {
    audioContext = new AudioContext();
    const source = audioContext.createMediaStreamSource(stream);
    source.connect(audioContext.destination);
  } catch {
    // Non-fatal: recording still works if AudioContext playback fails.
  }

  const mimeType = selectMimeType();
  const options = mimeType ? { mimeType } : undefined;
  mediaRecorder = new MediaRecorder(stream, options);

  mediaRecorder.ondataavailable = (event) => {
    if (event.data && event.data.size > 0) {
      recordedChunks.push(event.data);
    }
  };

  mediaRecorder.onerror = (event) => {
    const errMsg = event?.error?.message || 'MediaRecorder encountered an error.';
    cleanupResources();
    chrome.runtime.sendMessage({ type: 'RECORDING_ERROR', error: errMsg }).catch(() => {});
  };

  mediaRecorder.onstop = async () => {
    const meta = currentMeta;
    const finalMime = mediaRecorder?.mimeType || mimeType || 'video/webm';
    cleanupResources();

    if (!recordedChunks.length) {
      chrome.runtime.sendMessage({
        type: 'RECORDING_ERROR',
        error: 'Recording produced an empty video file.'
      }).catch(() => {});
      return;
    }

    const blob = new Blob(recordedChunks, { type: finalMime });
    recordedChunks = [];

    if (blob.size === 0) {
      chrome.runtime.sendMessage({
        type: 'RECORDING_ERROR',
        error: 'Recording produced an empty video file.'
      }).catch(() => {});
      return;
    }

    try {
      await saveClipBlob(blob);
      chrome.runtime.sendMessage({
        type: 'RECORDING_COMPLETE',
        size: blob.size,
        mimeType: finalMime,
        startSeconds: meta.startSeconds,
        endSeconds: meta.endSeconds,
        clipDuration: meta.clipDuration,
        title: meta.title,
        url: meta.url
      }).catch(() => {});
    } catch (err) {
      chrome.runtime.sendMessage({
        type: 'RECORDING_ERROR',
        error: err?.message || 'Failed to save recorded clip.'
      }).catch(() => {});
    }
  };

  startTimestampMs = Date.now();
  mediaRecorder.start(250);

  // Send real elapsed recording progress to the service worker / popup.
  progressTimer = setInterval(() => {
    if (!currentMeta) return;
    const elapsedSeconds = (Date.now() - startTimestampMs) / 1000;
    const progress = Math.min(99, Math.round((elapsedSeconds / currentMeta.clipDuration) * 100));
    chrome.runtime.sendMessage({
      type: 'RECORDING_PROGRESS',
      elapsedSeconds,
      progress
    }).catch(() => {});
  }, 250);

  // Safety stop in case the content script timer is delayed.
  const safetyDelayMs = Math.max(1000, Math.ceil((msg.clipDuration + 1.5) * 1000));
  safetyStopTimer = setTimeout(() => {
    stopRecording();
  }, safetyDelayMs);
}

/**
 * Stop the active MediaRecorder cleanly.
 */
function stopRecording() {
  if (progressTimer !== null) {
    clearInterval(progressTimer);
    progressTimer = null;
  }
  if (safetyStopTimer !== null) {
    clearTimeout(safetyStopTimer);
    safetyStopTimer = null;
  }
  if (mediaRecorder && mediaRecorder.state !== 'inactive') {
    try {
      mediaRecorder.stop();
    } catch {
      cleanupResources();
    }
  } else {
    cleanupResources();
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || !message.type) return false;

  if (message.type === 'OFFSCREEN_START_RECORDING') {
    startRecording(message)
      .then(() => sendResponse({ ok: true }))
      .catch((err) => {
        cleanupResources();
        sendResponse({
          ok: false,
          error: err?.message || 'Could not capture tab media stream.'
        });
      });
    return true;
  }

  if (message.type === 'OFFSCREEN_STOP_RECORDING') {
    stopRecording();
    sendResponse({ ok: true });
    return false;
  }

  return false;
});
