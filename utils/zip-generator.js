/**
 * ClipForge - ZIP Archive Generator
 * Uses the locally bundled JSZip library (utils/jszip.min.js)
 * to package the trimmed WebM video, metadata JSON, and README.txt
 * inside a ClipForge_Export/ folder.
 */

import { formatTime } from './timeline.js';

/**
 * Build the README.txt text included inside the exported ZIP archive.
 * @param {object} metadata
 * @returns {string}
 */
function buildExportReadme(metadata) {
  return [
    'ClipForge – YouTube Video Trimmer Export',
    '========================================',
    '',
    `Video Title     : ${metadata.videoTitle}`,
    `Original URL    : ${metadata.originalUrl}`,
    `Start Timestamp : ${metadata.startTimestamp}`,
    `End Timestamp   : ${metadata.endTimestamp}`,
    `Clip Duration   : ${metadata.clipDuration}`,
    `Export Date     : ${metadata.exportDate}`,
    `Output Format   : ${metadata.outputFormat}`,
    '',
    'Archive Contents:',
    '  - trimmed_video.webm : Captured video segment',
    '  - clip_metadata.json : Structured metadata for this clip',
    '  - README.txt         : This summary file',
    '',
    'Note: ClipForge captures video and audio in real time using',
    "Chrome's tabCapture API. Only use ClipForge on content you own",
    'or have explicit permission to record.'
  ].join('\n');
}

/**
 * Generate a ZIP Blob containing ClipForge_Export/trimmed_video.webm,
 * clip_metadata.json, and README.txt.
 *
 * @param {Blob} videoBlob
 * @param {object} info
 * @param {string} info.url
 * @param {string} info.title
 * @param {number} info.startSeconds
 * @param {number} info.endSeconds
 * @param {number} info.clipDurationSeconds
 * @param {string} [info.format]
 * @returns {Promise<Blob>}
 */
export async function generateClipZip(videoBlob, info) {
  if (typeof globalThis.JSZip !== 'function') {
    throw new Error('JSZip library is not loaded.');
  }

  if (!videoBlob || videoBlob.size === 0) {
    throw new Error('Cannot generate ZIP: the recorded video is empty.');
  }

  const metadata = {
    originalUrl: info.url || '',
    videoTitle: info.title || 'Untitled YouTube Video',
    startTimestamp: formatTime(info.startSeconds),
    endTimestamp: formatTime(info.endSeconds),
    clipDuration: formatTime(info.clipDurationSeconds),
    exportDate: new Date().toISOString(),
    outputFormat: info.format || 'video/webm'
  };

  const zip = new globalThis.JSZip();
  const folder = zip.folder('ClipForge_Export');

  folder.file('trimmed_video.webm', videoBlob);
  folder.file('clip_metadata.json', JSON.stringify(metadata, null, 2));
  folder.file('README.txt', buildExportReadme(metadata));

  return zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 }
  });
}
