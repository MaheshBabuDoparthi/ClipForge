# 🎬 ClipForge – YouTube Video Trimmer

**ClipForge** is a lightweight Chrome extension that allows users to capture and trim YouTube video segments using custom timestamps and export clips in WebM and ZIP formats.

## ✨ Features

- 🎥 Detects the currently playing YouTube video.
- ⏱️ Custom start and end timestamps (HH:MM:SS).
- 🎚️ Interactive timeline selection.
- ✂️ Capture selected video segments in real time.
- ▶️ Preview captured clips.
- 📥 Download clips in WebM format.
- 📦 Export clips as ZIP files.
- 🎨 Clean and user-friendly interface.
## 📸 Screenshots

### Extension Popup
![Extension Popup](screenshots/extension-popup.png)

### Timeline Selection
![Timeline Selection](screenshots/timeline-selection.png)

### Clip Preview
![Clip Preview](screenshots/clip-preview.png)
## 🛠️ Tech Stack

- HTML5
- CSS3
- JavaScript
- Chrome Extension Manifest V3
- Chrome TabCapture API
- JSZip

## 📂 Project Structure

```text
ClipForge/
├── assets/
│   └── icons/
├── background/
│   └── service-worker.js
├── content/
│   └── youtube.js
├── offscreen/
│   ├── offscreen.html
│   └── offscreen.js
├── popup/
│   ├── popup.css
│   ├── popup.html
│   └── popup.js
├── utils/
│   ├── jszip.min.js
│   ├── timeline.js
│   └── zip-generator.js
├── manifest.json
├── README.md
└── .gitignore
```

## 🚀 Installation

1. Clone this repository:

   ```bash
   git clone https://github.com/MaheshBabuDoparthi/ClipForge.git
   ```

2. Open Google Chrome.
3. Navigate to `chrome://extensions/`.
4. Enable Developer mode.
5. Click **Load unpacked**.
6. Select the cloned ClipForge folder.
7. Open a YouTube video and launch ClipForge.

## 📖 How to Use

1. Open a YouTube video.
2. Click the ClipForge extension icon.
3. Set your start and end timestamps.
4. Click **Trim Video**.
5. Preview the captured clip.
6. Download as WebM or ZIP.

## ⚠️ Important

ClipForge captures video in real time using Chrome's TabCapture API. The video must be playing during capture.

Only capture content you own or have permission to record.

## 🎯 Project Goal

To provide a simple and convenient browser-based video trimming experience without requiring users to install heavy video editing software.

## 👨‍💻 Developer

**Mahesh Babu**

GitHub: [@MaheshBabuDoparthi](https://github.com/MaheshBabuDoparthi)

---

⭐ If you find ClipForge useful, consider starring this repository!
