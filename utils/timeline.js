/**
 * ClipForge - Timeline & Timestamp Utilities
 * Pure ES6 helpers for parsing, formatting, validating timestamps,
 * and sanitizing filenames.
 */

/**
 * Format seconds into HH:MM:SS string.
 * @param {number} totalSeconds
 * @returns {string}
 */
export function formatTime(totalSeconds) {
  const safe = Math.max(0, Math.floor(Number.isFinite(totalSeconds) ? totalSeconds : 0));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  return [hours, minutes, seconds]
    .map((v) => String(v).padStart(2, '0'))
    .join(':');
}

/**
 * Parse a timestamp string in HH:MM:SS, MM:SS, or SS format into seconds.
 * Returns null if the input is invalid.
 * @param {string} value
 * @returns {number | null}
 */
export function parseTime(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;

  const parts = trimmed.split(':');
  if (parts.length < 1 || parts.length > 3) return null;

  const nums = [];
  for (const part of parts) {
    if (!/^\d+$/.test(part)) return null;
    nums.push(Number(part));
  }

  let hours = 0;
  let minutes = 0;
  let seconds = 0;

  if (nums.length === 3) {
    [hours, minutes, seconds] = nums;
    if (minutes >= 60 || seconds >= 60) return null;
  } else if (nums.length === 2) {
    [minutes, seconds] = nums;
    if (seconds >= 60) return null;
  } else {
    [seconds] = nums;
  }

  return hours * 3600 + minutes * 60 + seconds;
}

/**
 * Validate start and end timestamps against video duration.
 * @param {string} startStr
 * @param {string} endStr
 * @param {number} duration
 * @returns {{ valid: boolean, start: number | null, end: number | null, clipDuration: number, error: string | null }}
 */
export function validateRange(startStr, endStr, duration) {
  const start = parseTime(startStr);
  const end = parseTime(endStr);

  if (start === null) {
    return {
      valid: false,
      start: null,
      end,
      clipDuration: 0,
      error: 'Start time is invalid. Use HH:MM:SS format (e.g., 00:00:10).'
    };
  }

  if (end === null) {
    return {
      valid: false,
      start,
      end: null,
      clipDuration: 0,
      error: 'End time is invalid. Use HH:MM:SS format (e.g., 00:00:25).'
    };
  }

  if (start < 0 || end < 0) {
    return {
      valid: false,
      start,
      end,
      clipDuration: 0,
      error: 'Timestamps cannot be negative.'
    };
  }

  if (!Number.isFinite(duration) || duration <= 0) {
    return {
      valid: false,
      start,
      end,
      clipDuration: 0,
      error: 'Video duration is unavailable. Wait for the video to finish loading.'
    };
  }

  if (start > duration) {
    return {
      valid: false,
      start,
      end,
      clipDuration: 0,
      error: `Start time cannot exceed video duration (${formatTime(duration)}).`
    };
  }

  if (end > duration) {
    return {
      valid: false,
      start,
      end,
      clipDuration: 0,
      error: `End time cannot exceed video duration (${formatTime(duration)}).`
    };
  }

  if (start >= end) {
    return {
      valid: false,
      start,
      end,
      clipDuration: 0,
      error: 'Start time must be earlier than end time.'
    };
  }

  return {
    valid: true,
    start,
    end,
    clipDuration: end - start,
    error: null
  };
}

/**
 * Sanitize a YouTube video title into a safe filename base.
 * @param {string} title
 * @returns {string}
 */
export function sanitizeFilename(title) {
  const cleaned = (title || 'clipforge_video')
    .replace(/\s*-\s*YouTube$/i, '')
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, '')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 80);

  return cleaned || 'clipforge_video';
}
