# Upload Board

One box for every YouTube video. Each box holds the **clip**, the **cover /
thumbnail**, the **title**, the **caption**, the **tags** and optional YouTube
settings (visibility, schedule, playlist, category, audience, subtitles) in one
place.

Upload Board runs on your own computer. It stays private and offline by default
— nothing is sent anywhere unless you choose to upload to YouTube. Automatic
upload to YouTube is optional; the step-by-step upload helper works without it.

- **PC app:** Python 3.10 or newer (no pip packages) and any modern browser
  (Chrome, Edge or Firefox).
- **Phone app (optional):** an Android APK that works fully offline and syncs
  boxes to the PC over the same Wi-Fi.
- **Your own channels:** names, colours, starter tags and caption templates
  live in one simple file, [`channels.json`](channels.json).
- **License:** MIT — free to use, change and share.

---

## Features

- **One card per video** — clip, vertical cover for Shorts (or 16:9 thumbnail
  for long videos), title, caption and tags.
- **Channels from `channels.json`** — add as many channels as you like. Each
  channel can set its own format, category, starter tags, caption templates,
  placeholders and colours (light and dark theme).
- **Upload-ready checklist** — a box counts as ready when it has a clip,
  thumbnail, title and caption. You can also add subtitles and a target
  publish date.
- **Export and backup** — an `_Upload-Plan.csv` spreadsheet, a single JSON
  backup, and plain `TITLE.txt` / `CAPTION.txt` / `TAGS.txt` / `UPLOAD-KIT.txt`
  files inside every box folder.
- **Upload helper** — a 7-step window that saves the clip and cover, copies the
  title, caption and tags, opens YouTube Studio, and saves the published link.
- **Automatic upload (PC only, optional)** — send the clip and all details to
  YouTube with your own free Google Cloud keys. One Google login per channel.
- **Phone app** — the same board on Android, saved on the phone and working
  without Wi-Fi. Tap **Sync** on the same Wi-Fi to copy boxes to the PC.
- **Light / dark theme**, drag-and-drop clips, cover frame capture from the
  clip, search, filters and sorting.

---

## Quick start (PC)

1. Install **Python 3.10 or newer** from
   [python.org](https://www.python.org/downloads/). On Windows, tick
   **"Add python.exe to PATH"** during setup.
2. Download this repository (green **Code → Download ZIP**) or clone it, then
   unzip it into any folder.
3. Double-click **`Start Upload Board.bat`**.

A black command window opens — keep it open while you use the app. Your browser
opens <http://127.0.0.1:8777> by itself. Close the black window (or press
`Ctrl+C`) to stop Upload Board.

You can also start it by hand from this folder:

```
python app.py
```

| Option | What it does |
| --- | --- |
| `--port 8788` | Use a different port (default is `8777`). |
| `--library "D:\YouTube"` | Keep boxes in another folder (default is `library` next to `app.py`). |
| `--no-browser` | Do not open the browser automatically. |
| `--host 0.0.0.0` | Also let your phone open the board on the same Wi-Fi. |

If Upload Board is already running, starting it again simply opens the same
board. After updating the app files, close the old black window first and start
it again.

---

## Make it yours: `channels.json`

Open **`channels.json`** in Notepad (or any text editor). It ships with one
neutral example channel, **My Channel**. Change it to your own channel, or copy
the example to add more channels:

```json
{
  "channels": [
    {
      "id": "my-channel",
      "name": "My Channel",
      "short": "M",
      "handle": "@YourChannel",
      "url": "https://www.youtube.com/@YourChannel",
      "about": "Short videos about things I make and learn.",
      "blurb": "e.g. Quick tips and how-tos",
      "tip": "My Channel: Shorts format and caption template are on.",
      "titlePlaceholder": "e.g. 3 Quick Tips for Better Videos #Shorts",
      "captionPlaceholder": "Hook → explanation → question for viewers → hashtags",
      "shorts": true,
      "category": "Howto & Style",
      "titleSuffix": " #Shorts",
      "defaultTags": "shorts, how to, tips, tutorial, mychannel",
      "bg": "#dedcff",
      "fg": "#302a7a",
      "dot": "#6c5ce7",
      "strong": "#3b2fb3",
      "tint": "#f3f1ff",
      "line": "#c4bdf5",
      "dark": {
        "bg": "#26224a",
        "fg": "#d3ceff",
        "dot": "#8b7bff",
        "strong": "#5444d6",
        "tint": "#1a1830",
        "line": "#3c3470"
      },
      "templates": [
        {
          "id": "quick-tip",
          "name": "Quick tip",
          "hint": "Hook → the tip in 2–3 sentences → question for viewers → hashtags",
          "text": "[Hook]\n\n[Explain the tip in 2–3 short sentences.]\n\n[Ask viewers a question]? Let me know in the comments!\n\n#Shorts #YourTopic #Tips"
        }
      ]
    }
  ]
}
```

Save the file and **restart Upload Board** to see the changes.

### What each field does

| Field | Required | Meaning |
| --- | --- | --- |
| `id` | yes | Short unique name: lowercase letters, numbers, `-` or `_` (for example `my-channel`). Used inside boxes, so **keep it stable** after you create boxes for that channel. |
| `name` | yes | Channel name shown on tabs, buttons and cards. |
| `short` | no | 1–3 letters for the round avatar and channel mark (default: first letter of `name`). |
| `handle` | no | Shown in the YouTube preview (for example `@YourChannel`). |
| `url` | no | Link to your channel. |
| `about` | no | One-line description shown when you pick a channel for a new box. |
| `blurb` | no | A shorter line under `about` in the channel picker. |
| `tip` | no | Hint shown under the channel buttons inside a box. |
| `titlePlaceholder` | no | Example text shown in an empty title field. |
| `captionPlaceholder` | no | Example text shown in an empty caption field. |
| `shorts` | no | `true` turns on Shorts format (vertical cover, Shorts badge, `#Shorts` helper). `false` (default) is for long videos. |
| `category` | no | YouTube category applied when a box is created for this channel (default `People & Blogs`). Must be one of the categories in the app, such as `Education`, `Science & Technology`, `Howto & Style`, `Entertainment`, `Gaming`, `Music`, etc. |
| `titleSuffix` | no | Text added by the **Add #Shorts to title** button. Defaults to `" #Shorts"` when `shorts` is `true`, otherwise empty. |
| `defaultTags` | no | Comma-separated starter tags, filled only while the tags field is empty. |
| `bg`, `fg`, `dot`, `strong`, `tint`, `line` | no | Channel colours (hex, for example `#6c5ce7`). They style the channel tab, chip, picker and YouTube preview. |
| `dark` | no | The same six colour keys used when dark mode is on. |
| `templates` | no | Caption templates for this channel. Each has `id`, `name`, optional `hint`, and `text` (`\n` makes a new line). With one template the button inserts it right away; with two or more a small menu opens. With none, the generic Short/long template is used. |

**Good to know**

- The top-level `_help` text in `channels.json` is ignored; it is just a note
  for you.
- If you rename or recolour a channel, keep the same `id`. If you remove a
  channel that boxes still use, those boxes show as **No channel**.
- When you pick a channel for a box, Upload Board turns on that channel's
  format, sets its category when the category is still a default, and fills
  starter tags only when the tags field is empty. Your own tags are never
  overwritten.
- The phone app uses the **copy of `channels.json` that was bundled into the
  APK** when it was built. To use different channels on the phone, edit
  `channels.json` and rebuild the APK (see [Rebuilding the phone APK](#rebuilding-the-phone-apk)).

---

## Using the board

- **Channel tabs** at the top filter the board by channel. A **No channel** tab
  appears when some boxes have no channel yet.
- **New video**:
  - On **All channels** (or **No channel**), a small window asks which channel
    the video is for. Pick one, or choose **Skip — choose inside the box**.
  - While a channel tab is selected, **New video** creates the box for that
    channel straight away, with its presets filled in.
- **Drop video files** anywhere on the board: each clip becomes its own new box
  with a title guessed from the file name. If a channel tab is active, the new
  boxes go into that channel.
- **Filter pills:** All / Idea / Filming / Editing / Ready / Scheduled /
  Published. **Search** looks in titles, captions, tags and channel names
  (press `/` to jump to search).
- **Export CSV** writes `library/_Upload-Plan.csv`. **Backup JSON** downloads
  all text and settings of every box. **Library folder** opens the storage
  folder.
- **Upload** on a card with a clip opens the **Upload helper** for that box.
- **YouTube** in the top bar (PC only) opens the **automatic upload** settings.

Click a card to open its box. Everything is saved automatically after a short
pause.

**Inside a box**

- **Clip:** click the big area to choose a video (or drag one onto it). MP4,
  MOV, WEBM, MKV, M4V, AVI, FLV, 3GP, MTS, M2TS, WMV, MPEG and MPG work, and
  the clip plays in the box when the browser can play it.
- **Cover / thumbnail:** upload a JPG, PNG or GIF under 2 MB, or click **Use a
  video frame** and pick a moment from the clip. Shorts covers are saved as
  1080 × 1920 (9:16); long-video thumbnails as 1280 × 720 (16:9).
- **Upload kit:** live checklist of clip, thumbnail, title and caption. Press
  **Move to Ready to upload** when all four are there.
- **YouTube preview:** rough preview with your channel's mark and handle.
- **Status:** Idea → Filming → Editing → Ready to upload → Scheduled →
  Published.
- **Channel** and **Format** (Short / Long video).
- **Title** (100 characters), **Caption** (5,000 characters) and **Tags**
  (500 characters). When a Short title does not contain `#Shorts`, the
  **Add #Shorts to title** helper appears.
- **Insert caption template** inserts one of the selected channel's templates
  (it asks before replacing an existing caption).
- **More YouTube settings:** visibility, publish date and time, playlist,
  category, audience (**Made for all / Made for kids / Not made for kids**),
  subtitles file (`.srt`, `.vtt` or `.txt`), the published YouTube link and
  private notes.
- **Bottom bar:** Upload helper, Copy title / caption / tags / summary, Open
  YouTube Studio, Open folder, Duplicate and Delete.

---

## Uploading

### A. Upload helper (PC and phone)

Every box with a clip has an **Upload** button. It opens a 7-step window:

1. **Save the clip** — on the PC, **Save clip** downloads it or **Show in
   folder** opens the box folder. On the phone, **Share to YouTube** sends the
   clip to the YouTube app (or any app in the share menu) and **Save to
   Downloads** saves it.
2. **Save the thumbnail** — downloads the cover on the PC; on the phone, save
   it to the gallery or share the image.
3. **Copy the title.**
4. **Copy the caption.**
5. **Copy the tags** (optional).
6. **Open YouTube Studio and upload** — opens Studio (or the YouTube app's
   upload screen on the phone) and reminds you which channel, playlist and
   publish time to use.
7. **Mark as published** — paste the YouTube video link and click **Save link
   & mark published**.

Steps get a tick as you go. **Reset ticks** clears them; ticks are stored per
box in the browser.

### B. Automatic upload to YouTube (PC only, optional)

On the PC, Upload Board can send the clip, thumbnail, title, caption, tags,
subtitles, playlist, schedule and audience to YouTube for you. It is **off
until you set it up once**, and the upload helper always works without it.

**One-time setup**

1. Click **YouTube** in the top bar of the PC board.
2. Create a free Google app and paste its **Client ID** and **Client secret**
   into the window (the short steps are under **How to get the keys**):
   create a Google Cloud project, enable **YouTube Data API v3**, add your
   channels' Google accounts as **Test users**, then create an OAuth client of
   type **Desktop app**. Click **Save keys**.
3. Under **Connect each channel**, click **Connect** for a channel, sign in
   with that channel's Google account in the browser window that opens, and
   allow access. Each channel keeps its own login.

**To upload**

1. Open the box's **Upload helper**. The **Automatic upload** box at the top
   shows the connected channel for that box.
2. Click **Upload to YouTube** and watch the progress bar. The box needs a
   channel, a clip and a title. The box's **visibility** decides what happens:
   **public** publishes it, **scheduled** (with a publish date) schedules it,
   anything else uploads it as **private**. If a schedule date is missing or
   already in the past, it uploads as private and warns you. The cover,
   subtitles, playlist, category and audience are sent when filled in.
3. When it finishes, the box shows **Already on YouTube** with a link, keeps
   the link and sets its status to **Published** (public upload) or
   **Scheduled** (scheduled upload). The button becomes **Upload again**.

**Good to know**

- **Phone app:** automatic upload runs on the PC only (`YouTube` settings and
  the Automatic upload box are hidden on the phone). Use the helper on the
  phone, or upload from the PC board.
- **Google keeps new apps private.** Until you ask Google to review (audit)
  your Google app, videos uploaded through it are locked to **Private** on
  YouTube. Open YouTube Studio after the upload to make them public or
  scheduled.
- **Logins last about 7 days** while your Google app is in "Testing" mode. When
  a login expires, the upload says so — open **YouTube** and click **Connect**
  for that channel again.
- **Daily limit:** a new Google app can upload about **6 videos a day**.
- Your Google keys and channel logins are saved only on your computer in
  `.uploadboard-youtube/` next to `app.py`. Keep that folder private: it can
  upload to your channels. Never commit or send it to anyone.

---

## Phone app (works offline)

The Android app in `UploadBoard-Phone.apk` is a full Upload Board that lives on
your phone. It opens and works without Wi-Fi, PC or internet: every box is
saved on the phone straight away. Later, when your PC is on and both devices
are on the same Wi-Fi, tap **Sync** to copy phone boxes to your PC.

### Install (once)

1. Copy **`UploadBoard-Phone.apk`** to your phone (USB, or send it to yourself
   with a messaging app or cloud drive).
2. Tap the file on the phone. If Android asks, allow **Install unknown apps**
   for the app you opened it with, then tap **Install**. If Play Protect says
   the app was not scanned, choose **More details → Install anyway**.
3. Open **Upload Board**. While the page says **saved on this phone**,
   everything stays on the phone.

> Prebuilt APKs are attached under **Releases** on GitHub. If Releases has a
> newer APK than the file in the repository, use the Releases one.

### Sync phone boxes to your PC

1. On the PC, double-click **`Start Upload Board (Phone).bat`** and keep the
   black window open. It lets your phone reach the board on the local network.
2. Connect the phone to the **same Wi-Fi** as the PC.
3. In the phone app open the board and tap **Sync** at the top right.
4. The first time, the app looks for your PC on the Wi-Fi (or tap **Find my
   PC**). If it cannot find it, read the line
   `From your phone  : http://192.168.x.x:8777` in the black window, type
   `192.168.x.x:8777` in the app and tap **Connect**. The app remembers your
   PC.
5. Wait while the app saves your boxes. Each box keeps the same box ID, so
   syncing again never makes duplicates — only new or changed boxes, clips,
   covers and subtitles are copied to the PC.
6. The result window tells you what happened: **Saved to PC**, **Already up to
   date**, **Kept the PC copy** (the PC version was edited later), or **Not
   saved**. **Replace PC copies** forces the phone versions over the PC copies.

**About sync**

- Sync copies **phone → PC**. Boxes that exist only on the PC are not touched.
- If the same box was edited on both sides, the copy with the newer save time
  wins.
- If a box was uploaded to YouTube from the PC (automatic upload), syncing the
  phone copy keeps the PC's YouTube link and upload details.
- The phone's boxes live in the app's private storage. Uninstalling the app (or
  clearing its storage) deletes them, so sync to your PC first.
- The first time, **Windows Firewall** may ask whether Python can use the
  network. Allow it on **Private networks** (needed for the board, **Find my
  PC** and **Sync**).
- While the Phone launcher is running, anyone on your Wi-Fi can open the board.
  Only use it on a Wi-Fi network you trust, and close the black window when you
  are done.
- The phone app needs the **Phone launcher** on the PC (`Start Upload Board
  (Phone).bat`) for Wi-Fi access and **Find my PC**. You can also run
  `python app.py --host 0.0.0.0`.

### Phone browser (no install, PC must be on)

Run **`Start Upload Board (Phone).bat`** on the PC, find the
`From your phone  : http://192.168.x.x:8777` line, and open that address in
your phone browser on the same Wi-Fi. Boxes are saved on the PC.

### Rebuilding the phone APK

The Android source is in `android/`. On a PC with Android Studio installed (for
its JDK and Android SDK), run:

```
powershell -ExecutionPolicy Bypass -File "android\build-apk.ps1"
```

It writes a new signed `UploadBoard-Phone.apk` in the project folder and
bundles the current `web/` files and `channels.json` inside the APK. If you
have not built it before, the script creates a signing key in
`android/keystore/` (ignored by git — keep it private). To use different
channels on the phone, edit `channels.json` first, then rebuild.

---

## Where your files are

Everything is stored in `library/` next to `app.py` (unless you choose another
folder with `--library`):

```
library/
  _Upload-Plan.csv          plan of all boxes (opens in Excel)
  v_ab12cd34ef56/           one folder per box
    meta.json               all text and settings of the box
    video.mp4               your clip (a copy is kept here)
    thumbnail.jpg           your thumbnail / Shorts cover
    captions.srt            subtitles file, if you added one
    TITLE.txt
    CAPTION.txt
    TAGS.txt
    UPLOAD-KIT.txt          everything to paste, in one readable file
```

- The app **copies** clips into the library; your original video files are
  never changed or deleted.
- Text files are updated whenever you edit a box. Edit boxes in the app rather
  than by hand in the files.
- **Backup:** copy the whole `library/` folder to a USB drive or cloud folder.
  To move to another PC, copy the whole project folder (app + `library/`).

Automatic upload settings live in `.uploadboard-youtube/` next to `app.py`
(not inside `library/`):

```
.uploadboard-youtube/
  settings.json   your Google app Client ID and secret
  tokens.json     the Google logins for your channels
```

This folder is created only when you save keys or connect a channel. Keep it
private — never commit it or send it to anyone. If you delete it, automatic
upload stops until you save the keys and connect again (your boxes are not
touched).

The included `.gitignore` already keeps `library/`, `.uploadboard-youtube/`,
`android/keystore/` and `android/build/` out of git. **If you upload files to
GitHub through the website, do not drag those folders either.**

---

## Good to know

- **After updating the app files**, close every old black Upload Board window
  and start it again. The current version (`1.5.0`) warns you if an older
  server answers in the background.
- **Uploading:** the upload helper needs no Google sign-in. Automatic upload
  (PC only, optional) needs your own Google keys; see the limits above. The
  rest of Upload Board never needs an internet connection.
- **Closing the box or browser while a clip is uploading** asks first. Let the
  clip finish before closing.
- Statuses and field limits match YouTube's current limits (100-character
  title, 5,000-character caption, 500-character tags). If YouTube changes
  them, the app simply warns you.
- **Frame capture** needs a clip the browser can play (MP4/H.264 or WEBM works
  best). If a clip cannot be previewed, you can still keep the clip in the box
  and upload a thumbnail image instead.
- A clip might not play in the box even though YouTube accepts it (for example
  some AVI or HEVC files). The clip is still stored and copied to the folder.
- **Removed a channel?** Boxes that used it show as **No channel**. Open such a
  box and pick the new channel.
- **Broken or missing `channels.json`?** Upload Board still opens with the
  built-in example channel and prints a warning in the black window.

---

## Files in this folder

| File | Purpose |
| --- | --- |
| `Start Upload Board.bat` | Double-click launcher for this PC. |
| `Start Upload Board (Phone).bat` | Launcher that also lets your phone open the board on the same Wi-Fi and turns on "Find my PC". |
| `UploadBoard-Phone.apk` | Android phone app. Works offline and has the upload helper and **Sync** button. |
| `channels.json` | Your channels: names, colours, categories, starter tags and caption templates. |
| `app.py` | Local web server and storage logic (Python standard library only). |
| `youtube_api.py` | Optional automatic YouTube upload: Google sign-in and upload (Python standard library only). |
| `web/index.html` | Page structure. |
| `web/styles.css` | Styling. |
| `web/app.js` | App logic: saving, channels, uploads, frame capture, upload helper, YouTube settings. |
| `web/favicon.svg` | Browser tab icon. |
| `android/` | Source of the phone app and `build-apk.ps1` to rebuild the APK. |
| `library/` | Your boxes (created on first run; ignored by git). |
| `.uploadboard-youtube/` | Saved Google keys and logins for automatic upload (created only when you set it up; ignored by git — keep private). |

---

## License

[MIT](LICENSE) © 2026 Was-crypto
