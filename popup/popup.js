/**
 * ClipForge - Popup Controller
 * Detects the active YouTube video, manages timeline selection & validation,
 * triggers tabCapture recording via the background service worker,
 * reads the finalized WebM clip from IndexedDB for preview/download,
 * and generates a ZIP archive using JSZip.
 */

import { formatTime, validateRange, sanitizeFilename } from '../utils/timeline.js';
import { generateClipZip } from '../utils/zip-generator.js';

const DB_NAME = 'clipforge_db';
const STORE_NAME = 'clips';
const CLIP_KEY = 'latest_clip';
const STATE_KEY = 'clipforge_state';

const els = {
  statusBadge: document.getElementById('statusBadge'),
  videoTitle: document.getElementById('videoTitle'),
  videoDuration: document.getElementById('videoDuration'),
  videoCurrent: document.getElementById('videoCurrent'),
  errorBanner: document.getElementById('errorBanner'),
  infoBanner: document.getElementById('infoBanner'),
  timelineSection: document.getElementById('timelineSection'),
  selectedDuration: document.getElementById('selectedDuration'),
  timelineRange: document.getElementById('timelineRange'),
  timelinePlayhead: document.getElementById('timelinePlayhead'),
  startMarker: document.getElementById('startMarker'),
  endMarker: document.getElementById('endMarker'),
  startTimeInput: document.getElementById('startTimeInput'),
  endTimeInput: document.getElementById('endTimeInput'),
  useCurrentStartBtn: document.getElementById('useCurrentStartBtn'),
  useCurrentEndBtn: document.getElementById('useCurrentEndBtn'),
  trimBtn: document.getElementById('trimBtn'),
  stopBtn: document.getElementById('stopBtn'),
  progressSection: document.getElementById('progressSection'),
  progressLabel: document.getElementById('progressLabel'),
  progressPercent: document.getElementById('progressPercent'),
  progressFill: document.getElementById('progressFill'),
  previewSection: document.getElementById('previewSection'),
  previewVideo: document.getElementById('previewVideo'),
  clipSizeLabel: document.getElementById('clipSizeLabel'),
  downloadWebmBtn: document.getElementById('downloadWebmBtn'),
  downloadZipBtn: document.getElementById('downloadZipBtn')
};

let activeTabId = null;
let videoInfo = {
  isYouTubeVideo: false,
  title: '',
  url: '',
  duration: 0,
  currentTime: 0
};
let lastClipMeta = null;
let lastClipBlob = null;
let previewObjectUrl = null;

/* ---------------- UI Helpers ---------------- */

function setBadge(text, variant = 'idle') {
  els.statusBadge.textContent = text;
  els.statusBadge.className = `badge badge-${variant}`;
}

function showError(message) {
  if (!message) {
    els.errorBanner.classList.add('hidden');
    els.errorBanner.textContent = '';
    return;
  }
  els.errorBanner.textContent = message;
  els.errorBanner.classList.remove('hidden');
}

function showInfo(message) {
  if (!message) {
    els.infoBanner.classList.add('hidden');
    els.infoBanner.textContent = '';
    return;
  }
  els.infoBanner.textContent = message;
  els.infoBanner.classList.remove('hidden');
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/* ---------------- IndexedDB ---------------- */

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

async function loadLatestClipBlob() {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const req = store.get(CLIP_KEY);
    req.onsuccess = () => {
      db.close();
      resolve(req.result || null);
    };
    req.onerror = () => {
      db.close();
      reject(req.error || new Error('Failed to read recorded clip.'));
    };
  });
}

/* ---------------- YouTube Detection ---------------- */

async function detectActiveVideo() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id || !tab.url) {
      videoInfo = { isYouTubeVideo: false, title: '', url: '', duration: 0, currentTime: 0 };
      els.videoTitle.textContent = 'Unsupported tab';
      els.trimBtn.disabled = true;
      showError('Please open a YouTube video in the active tab to use ClipForge.');
      return;
    }

    activeTabId = tab.id;
    const isYouTube =
      tab.url.includes('youtube.com/watch') ||
      tab.url.includes('youtube.com/shorts/') ||
      tab.url.includes('youtube.com/live/') ||
      tab.url.includes('m.youtube.com/watch');

    if (!isYouTube) {
      videoInfo = { isYouTubeVideo: false, title: '', url: tab.url, duration: 0, currentTime: 0 };
      els.videoTitle.textContent = 'Not a YouTube video';
      els.trimBtn.disabled = true;
      showError('The active tab is not a supported YouTube video page.');
      return;
    }

    let response;
    try {
      response = await chrome.tabs.sendMessage(tab.id, { type: 'GET_VIDEO_INFO' });
    } catch {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: ['content/youtube.js']
      });
      response = await chrome.tabs.sendMessage(tab.id, { type: 'GET_VIDEO_INFO' });
    }

    if (!response?.isYouTubeVideo) {
      els.videoTitle.textContent = 'Video unavailable';
      els.trimBtn.disabled = true;
      showError(response?.error || 'Could not detect a YouTube video player on this page.');
      return;
    }

    videoInfo = response;
    els.videoTitle.textContent = response.title || 'YouTube Video';
    els.videoDuration.textContent = response.duration > 0 ? formatTime(response.duration) : '--:--:--';
    els.videoCurrent.textContent = formatTime(response.currentTime || 0);

    if (response.duration > 0) {
      const defaultEnd = Math.min(Math.floor(response.duration), 15);
      els.startTimeInput.value = '00:00:00';
      els.endTimeInput.value = formatTime(defaultEnd > 0 ? defaultEnd : response.duration);
    }

    if (response.error) {
      showError(response.error);
      els.trimBtn.disabled = true;
    } else {
      showError(null);
      updateTimelineUI();
    }
  } catch (err) {
    showError(err?.message || 'Unable to inspect the active tab.');
    els.trimBtn.disabled = true;
  }
}

/* ---------------- Timeline UI ---------------- */

function updateTimelineUI() {
  const duration = videoInfo.duration || 0;
  const result = validateRange(
    els.startTimeInput.value,
    els.endTimeInput.value,
    duration
  );

  if (duration > 0) {
    const playheadPct = Math.max(0, Math.min(100, ((videoInfo.currentTime || 0) / duration) * 100));
    els.timelinePlayhead.style.left = `${playheadPct}%`;
  }

  if (!result.valid) {
    els.selectedDuration.textContent = '00:00:00';
    els.trimBtn.disabled = true;
    if (videoInfo.isYouTubeVideo && duration > 0) {
      showError(result.error);
    }
    return;
  }

  showError(null);
  els.selectedDuration.textContent = formatTime(result.clipDuration);

  const startPct = (result.start / duration) * 100;
  const endPct = (result.end / duration) * 100;
  els.timelineRange.style.left = `${startPct}%`;
  els.timelineRange.style.width = `${Math.max(1, endPct - startPct)}%`;
  els.startMarker.style.left = `${startPct}%`;
  els.endMarker.style.left = `${endPct}%`;
  els.trimBtn.disabled = false;
}

/* ---------------- State Sync ---------------- */

async function loadPreviewIfAvailable(meta) {
  if (!meta) return;
  try {
    const blob = await loadLatestClipBlob();
    if (!blob || blob.size === 0) return;

    lastClipMeta = meta;
    lastClipBlob = blob;

    if (previewObjectUrl) {
      URL.revokeObjectURL(previewObjectUrl);
    }
    previewObjectUrl = URL.createObjectURL(blob);
    els.previewVideo.src = previewObjectUrl;
    els.clipSizeLabel.textContent = formatBytes(blob.size);
    els.previewSection.classList.remove('hidden');
  } catch (err) {
    showError(`Failed to load clip preview: ${err?.message || 'Unknown error.'}`);
  }
}

function applyState(state) {
  if (!state) return;

  if (state.status === 'recording') {
    setBadge('Recording', 'recording');
    els.trimBtn.classList.add('hidden');
    els.stopBtn.classList.remove('hidden');
    els.progressSection.classList.remove('hidden');
    const pct = Math.max(0, Math.min(100, Number(state.progress) || 0));
    els.progressFill.style.width = `${pct}%`;
    els.progressPercent.textContent = `${pct}%`;
    const elapsed = formatTime(state.elapsedSeconds || 0);
    const total = formatTime(state.clipDuration || 0);
    els.progressLabel.textContent = `Recording ${elapsed} / ${total}`;
    if (state.warning) showInfo(state.warning);
  } else if (state.status === 'processing') {
    setBadge('Processing', 'recording');
    els.progressSection.classList.remove('hidden');
    els.progressLabel.textContent = 'Finalizing WebM video...';
    els.progressPercent.textContent = '100%';
    els.progressFill.style.width = '100%';
  } else if (state.status === 'complete') {
    setBadge('Clip Ready', 'ready');
    els.trimBtn.classList.remove('hidden');
    els.stopBtn.classList.add('hidden');
    els.progressSection.classList.add('hidden');
    showInfo(null);
    if (state.lastClip) {
      loadPreviewIfAvailable(state.lastClip);
    }
  } else if (state.status === 'error') {
    setBadge('Error', 'error');
    els.trimBtn.classList.remove('hidden');
    els.stopBtn.classList.add('hidden');
    els.progressSection.classList.add('hidden');
    if (state.error) showError(state.error);
  }
}

/* ---------------- Actions ---------------- */

async function onTrimClick() {
  const validation = validateRange(
    els.startTimeInput.value,
    els.endTimeInput.value,
    videoInfo.duration
  );

  if (!validation.valid) {
    showError(validation.error);
    return;
  }

  showError(null);
  showInfo('Starting real-time tab capture. Keep this YouTube tab playing until finished.');
  els.trimBtn.disabled = true;

  const response = await chrome.runtime.sendMessage({
    type: 'START_TRIM',
    tabId: activeTabId,
    startSeconds: validation.start,
    endSeconds: validation.end,
    title: videoInfo.title,
    url: videoInfo.url
  });

  if (!response?.ok) {
    els.trimBtn.disabled = false;
    showInfo(null);
    showError(response?.error || 'Could not start trimming.');
    setBadge('Error', 'error');
    return;
  }

  els.trimBtn.classList.add('hidden');
  els.stopBtn.classList.remove('hidden');
  els.progressSection.classList.remove('hidden');
  setBadge('Recording', 'recording');
}

async function onStopClick() {
  els.stopBtn.disabled = true;
  await chrome.runtime.sendMessage({
    type: 'STOP_TRIM',
    reason: 'Stopped manually by user.'
  });
  els.stopBtn.disabled = false;
}

function triggerDownload(blob, filename) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    chrome.downloads.download(
      { url, filename, saveAs: false },
      (downloadId) => {
        if (chrome.runtime.lastError || !downloadId) {
          URL.revokeObjectURL(url);
          reject(new Error(chrome.runtime.lastError?.message || 'Download failed.'));
          return;
        }
        setTimeout(() => URL.revokeObjectURL(url), 10000);
        resolve(downloadId);
      }
    );
  });
}

async function onDownloadWebm() {
  if (!lastClipBlob || !lastClipMeta) {
    showError('No trimmed video is available to download.');
    return;
  }

  try {
    const baseName = sanitizeFilename(lastClipMeta.title);
    const filename = `${baseName}.webm`;
    await triggerDownload(lastClipBlob, filename);
    showError(null);
    showInfo(`Downloaded ${filename} successfully.`);
  } catch (err) {
    showError(`Download failed: ${err?.message || 'Unknown error.'}`);
  }
}

async function onDownloadZip() {
  if (!lastClipBlob || !lastClipMeta) {
    showError('No trimmed video is available to export.');
    return;
  }

  try {
    els.downloadZipBtn.disabled = true;
    els.downloadZipBtn.textContent = 'Generating...';
    showError(null);

    const zipBlob = await generateClipZip(lastClipBlob, {
      url: lastClipMeta.url,
      title: lastClipMeta.title,
      startSeconds: lastClipMeta.startSeconds,
      endSeconds: lastClipMeta.endSeconds,
      clipDurationSeconds: lastClipMeta.clipDuration,
      format: lastClipMeta.mimeType || 'video/webm'
    });

    const baseName = sanitizeFilename(lastClipMeta.title);
    const filename = `${baseName}_ClipForge_Export.zip`;
    await triggerDownload(zipBlob, filename);
    showInfo(`Exported ${filename} successfully.`);
  } catch (err) {
    showError(`ZIP generation failed: ${err?.message || 'Unknown error.'}`);
  } finally {
    els.downloadZipBtn.disabled = false;
    els.downloadZipBtn.textContent = 'Download ZIP';
  }
}

/* ---------------- Event Listeners ---------------- */

els.startTimeInput.addEventListener('input', updateTimelineUI);
els.endTimeInput.addEventListener('input', updateTimelineUI);

els.useCurrentStartBtn.addEventListener('click', () => {
  if (!videoInfo.isYouTubeVideo) return;
  els.startTimeInput.value = formatTime(videoInfo.currentTime || 0);
  updateTimelineUI();
});

els.useCurrentEndBtn.addEventListener('click', () => {
  if (!videoInfo.isYouTubeVideo) return;
  els.endTimeInput.value = formatTime(videoInfo.currentTime || 0);
  updateTimelineUI();
});

els.trimBtn.addEventListener('click', onTrimClick);
els.stopBtn.addEventListener('click', onStopClick);
els.downloadWebmBtn.addEventListener('click', onDownloadWebm);
els.downloadZipBtn.addEventListener('click', onDownloadZip);

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== 'local' || !changes[STATE_KEY]) return;
  applyState(changes[STATE_KEY].newValue);
});

window.addEventListener('unload', () => {
  if (previewObjectUrl) {
    URL.revokeObjectURL(previewObjectUrl);
  }
});

/* ---------------- Init ---------------- */

(async function init() {
  const stored = await chrome.storage.local.get(STATE_KEY);
  if (stored[STATE_KEY]) {
    applyState(stored[STATE_KEY]);
  }
  await detectActiveVideo();
})();
