# ClipForge – YouTube Video Trimmer

A Manifest V3 Chrome Extension that lets you select a start and end timestamp on a YouTube video, capture that segment in real time using Chrome's `tabCapture` API and an offscreen `MediaRecorder`, preview the clip, download it as WebM, or export it inside a ZIP archive.

> **Important:** Capture happens in **real time** and requires the YouTube video to play. ClipForge does **not** extract protected media streams or bypass DRM, authentication, or YouTube download protections. Only capture content you own or have explicit permission to record.

## Features

- **YouTube Video Detection:** Automatically detects active YouTube video tabs, title, URL, current time, and duration.
- **Timeline Selection:** Start and end `HH:MM:SS` inputs, visual range markers, playhead indicator, quick "Set Start/End = Current" buttons, and full range validation.
- **Real-Time Tab Capture:** Uses `chrome.tabCapture.getMediaStreamId`, an MV3 Offscreen Document, and `MediaRecorder` to capture video and audio into WebM while keeping tab audio audible.
- **Automatic Stop & Progress:** Monitors playback and stops automatically at the selected end timestamp, reporting real elapsed progress.
- **Clip Preview & WebM Download:** Stores the captured clip in IndexedDB (no `chrome.storage` quota issues) for instant preview and one-click WebM download with a sanitized filename.
- **ZIP Export (JSZip):** Generates a ZIP archive locally with no remote dependencies:
  ```
  ClipForge_Export/
      trimmed_video.webm
      clip_metadata.json
      README.txt
  ```

## Installation

1. Open Google Chrome and navigate to `chrome://extensions`.
2. Enable **Developer mode** using the toggle in the top-right corner.
3. Click **Load unpacked**.
4. Select the `ClipForge` folder (`c:\Users\Admin\Desktop\ClipForge`).
5. Pin **ClipForge** to your toolbar for quick access.

## Usage

1. Open a YouTube video (`youtube.com/watch`, `youtube.com/shorts/`, or `youtube.com/live/`).
2. Click the **ClipForge** extension icon.
3. Enter your **Start** and **End** timestamps in `HH:MM:SS` format (or use the quick buttons).
4. Click **Trim Video**. ClipForge will seek to the start timestamp, begin real-time capture, and stop automatically at the end timestamp.
5. Preview the captured clip inside the popup.
6. Click **Download WebM** to save the video file, or **Download ZIP** to export the archive with metadata and `README.txt`.

## Project Structure

```
ClipForge/
├── manifest.json
├── popup/
│   ├── popup.html
│   ├── popup.css
│   └── popup.js
├── background/
│   └── service-worker.js
├── content/
│   └── youtube.js
├── offscreen/
│   ├── offscreen.html
│   └── offscreen.js
├── utils/
│   ├── jszip.min.js
│   ├── timeline.js
│   └── zip-generator.js
├── assets/
│   └── icons/
│       ├── icon16.png
│       ├── icon32.png
│       ├── icon48.png
│       └── icon128.png
└── README.md
```

## Permissions

- `activeTab` – Access the active tab when the user invokes ClipForge.
- `scripting` – Inject the content script if it is not already present on a YouTube tab.
- `storage` – Persist lightweight recording state and progress.
- `tabCapture` – Capture the active tab's video and audio stream with user action.
- `offscreen` – Run `MediaRecorder` in an MV3 offscreen document.
- `downloads` – Save the trimmed WebM video and exported ZIP archive.
- Host permissions for `youtube.com`, `m.youtube.com`, and `youtu.be`.
