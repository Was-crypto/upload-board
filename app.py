#!/usr/bin/env python3
"""Upload Board - a tiny local YouTube video organizer.

Each video is one folder inside ./library:
    library/<box-id>/meta.json
    library/<box-id>/video.<ext>
    library/<box-id>/thumbnail.<ext>
    library/<box-id>/captions.<ext>      (optional)
    library/<box-id>/TITLE.txt
    library/<box-id>/CAPTION.txt
    library/<box-id>/TAGS.txt
    library/<box-id>/UPLOAD-KIT.txt

No third-party packages. Run:  python app.py
"""

from __future__ import annotations

import argparse
import csv
import io
import json
import os
import re
import secrets
import shutil
import socket
import subprocess
import sys
import threading
import time
import traceback
import urllib.parse
import urllib.request
import webbrowser
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from youtube_api import YouTubeError, YouTubeService

APP_NAME = "Upload Board"
VERSION = "1.5.0"

BASE_DIR = Path(__file__).resolve().parent
WEB_DIR = BASE_DIR / "web"
DEFAULT_LIBRARY = BASE_DIR / "library"
YOUTUBE_DIR = BASE_DIR / ".uploadboard-youtube"

ID_RE = re.compile(r"^v_[a-z0-9]{6,24}$")
ASSET_FILE_RE = re.compile(r"^(video|thumbnail|captions)\.[a-z0-9]{2,5}$")

MAX_JSON_BYTES = 2 * 1024 * 1024
THUMB_MAX_BYTES = 25 * 1024 * 1024
CAPTION_MAX_BYTES = 10 * 1024 * 1024

STATUSES = ["idea", "filming", "editing", "ready", "scheduled", "published"]
STATUS_LABELS = {
    "idea": "Idea",
    "filming": "Filming",
    "editing": "Editing",
    "ready": "Ready to upload",
    "scheduled": "Scheduled",
    "published": "Published",
}
VISIBILITIES = ["private", "unlisted", "public", "scheduled"]
# Audience options shown in the editor. "Made for all" is the default for new
# boxes. Old boxes that only had the true/false "madeForKids" flag are migrated
# when they are read (true -> "kids", false -> "all").
AUDIENCES = [
    {"id": "all", "label": "Made for all"},
    {"id": "kids", "label": "Made for kids"},
    {"id": "not_kids", "label": "Not made for kids"},
]
AUDIENCE_LABELS = {a["id"]: a["label"] for a in AUDIENCES}
CATEGORIES = [
    "People & Blogs",
    "Entertainment",
    "Education",
    "Howto & Style",
    "Science & Technology",
    "Gaming",
    "Music",
    "Comedy",
    "Film & Animation",
    "Autos & Vehicles",
    "Sports",
    "Travel & Events",
    "News & Politics",
    "Pets & Animals",
    "Nonprofits & Activism",
]

# --------------------------------------------------------------------------
# Channels. Edit channels.json (next to this file) to add your own channels.
# Each box belongs to one channel and gets these presets when it is created.
# The same channels.json is bundled into the phone app when the APK is built.
# --------------------------------------------------------------------------
CHANNELS_FILE = BASE_DIR / "channels.json"
CHANNEL_ID_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,31}$")
CHANNEL_COLOR_KEYS = ("bg", "fg", "dot", "strong", "tint", "line")
CHANNEL_COLOR_DEFAULT = {
    "bg": "#e8ecff", "fg": "#27357a", "dot": "#4f63e0",
    "strong": "#27357a", "tint": "#f3f5ff", "line": "#c4cdf5",
}
CHANNEL_DARK_DEFAULT = {
    "bg": "#23264a", "fg": "#cdd6ff", "dot": "#7b96ff",
    "strong": "#3b4fc0", "tint": "#181b30", "line": "#343b70",
}
# Used only when channels.json is missing or has no valid channels, so the app
# still opens and the user sees how a channel looks.
FALLBACK_CHANNELS = [
    {
        "id": "my-channel",
        "name": "My Channel",
        "short": "M",
        "handle": "@YourChannel",
        "url": "https://www.youtube.com/@YourChannel",
        "about": "A short line about what your channel makes. Shown when you create a new box.",
        "blurb": "e.g. Quick tips, how-tos and behind-the-scenes",
        "tip": "My Channel: Shorts format, #Shorts title helper and the quick-tip caption template are on. Edit channels.json to make this your own channel.",
        "titlePlaceholder": "e.g. 3 Quick Tips for Better Videos #Shorts",
        "captionPlaceholder": "Hook → 2–3 sentence explanation → question for viewers → hashtags",
        "shorts": True,
        "category": "Howto & Style",
        "titleSuffix": " #Shorts",
        "bg": "#dedcff",
        "fg": "#302a7a",
        "dot": "#6c5ce7",
        "strong": "#3b2fb3",
        "tint": "#f3f1ff",
        "line": "#c4bdf5",
        "dark": {
            "bg": "#26224a", "fg": "#d3ceff", "dot": "#8b7bff",
            "strong": "#5444d6", "tint": "#1a1830", "line": "#3c3470",
        },
        "defaultTags": "shorts, how to, tips, tutorial, mychannel",
        "templates": [
            {
                "id": "quick-tip",
                "name": "Quick tip",
                "hint": "Hook → the tip in 2–3 sentences → question for viewers → hashtags",
                "text": (
                    "[Hook: the surprising tip or result in one line]\n\n"
                    "[Explain the tip in 2–3 short sentences. Add one concrete detail — a number, a rule, or a common mistake.]\n\n"
                    "[Ask viewers a quick question]? Let me know in the comments!\n\n"
                    "#Shorts #YourTopic #Tips"
                ),
            },
        ],
    },
]


def _channel_text(value, limit: int) -> str:
    return str(value or "").strip()[:limit]


def _channel_colors(raw, defaults: dict) -> dict:
    source = raw if isinstance(raw, dict) else {}
    out = {}
    for key in CHANNEL_COLOR_KEYS:
        value = str(source.get(key) or "").strip()
        if re.fullmatch(r"#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})", value):
            out[key] = value
        else:
            out[key] = defaults[key]
    return out


def _normalize_channel(raw, index: int) -> dict | None:
    """Validate one channel from channels.json and fill in safe defaults."""
    if not isinstance(raw, dict):
        print(f"Warning: channels.json entry {index + 1} is not an object; skipped.", file=sys.stderr)
        return None
    cid = str(raw.get("id") or "").strip().lower()
    if not CHANNEL_ID_RE.match(cid):
        print(
            f"Warning: channels.json entry {index + 1} needs an id made of lowercase letters, numbers, '-' or '_' (for example \"my-channel\"); skipped.",
            file=sys.stderr,
        )
        return None
    name = _channel_text(raw.get("name"), 60) or cid
    shorts = bool(raw.get("shorts"))
    suffix = raw.get("titleSuffix")
    temp = []
    seen_tpl: set[str] = set()
    if isinstance(raw.get("templates"), list):
        for number, tpl in enumerate(raw["templates"][:12], start=1):
            if not isinstance(tpl, dict):
                continue
            text = str(tpl.get("text") or "")[:30000]
            if not text.strip():
                continue
            tid = re.sub(r"[^a-z0-9_-]+", "-", str(tpl.get("id") or "").strip().lower()).strip("-") or f"template-{number}"
            base = tid
            bump = 2
            while tid in seen_tpl:
                tid = f"{base}-{bump}"
                bump += 1
            seen_tpl.add(tid)
            temp.append({
                "id": tid,
                "name": _channel_text(tpl.get("name"), 80) or f"Template {number}",
                "hint": _channel_text(tpl.get("hint"), 300),
                "text": text,
            })
    return {
        "id": cid,
        "name": name,
        "short": _channel_text(raw.get("short"), 3) or name[:1].upper() or "?",
        "handle": _channel_text(raw.get("handle"), 80) or ("@" + re.sub(r"\s+", "", name)),
        "url": _channel_text(raw.get("url"), 300),
        "about": _channel_text(raw.get("about"), 300),
        "blurb": _channel_text(raw.get("blurb"), 200),
        "tip": _channel_text(raw.get("tip"), 500) or f"{name}: presets are on.",
        "titlePlaceholder": _channel_text(raw.get("titlePlaceholder"), 200),
        "captionPlaceholder": _channel_text(raw.get("captionPlaceholder"), 300),
        "shorts": shorts,
        "category": _channel_text(raw.get("category"), 100) or "People & Blogs",
        "titleSuffix": (suffix[:30] if isinstance(suffix, str) else (" #Shorts" if shorts else "")),
        "defaultTags": _channel_text(raw.get("defaultTags"), 500),
        "bg": "",
        "fg": "",
        "dot": "",
        "strong": "",
        "tint": "",
        "line": "",
        "dark": _channel_colors(raw.get("dark"), CHANNEL_DARK_DEFAULT),
        "templates": temp,
        "_colors": _channel_colors(raw, CHANNEL_COLOR_DEFAULT),
    }


def load_channels(path: Path = CHANNELS_FILE) -> list[dict]:
    """Read channels.json. Falls back to a neutral example channel."""
    raw_list = None
    loaded = False
    try:
        with open(path, "r", encoding="utf-8-sig") as fh:
            data = json.load(fh)
        if isinstance(data, dict):
            raw_list = data.get("channels")
        elif isinstance(data, list):
            raw_list = data
        if isinstance(raw_list, list):
            loaded = True
        else:
            print(f"Warning: {path.name} needs a \"channels\" list; using the built-in example channel.", file=sys.stderr)
    except FileNotFoundError:
        print(f"Warning: {path.name} was not found; using the built-in example channel.", file=sys.stderr)
    except Exception as exc:
        print(f"Warning: could not read {path.name} ({exc}); using the built-in example channel.", file=sys.stderr)

    channels: list[dict] = []
    seen: set[str] = set()
    if loaded:
        for index, raw in enumerate(raw_list):
            channel = _normalize_channel(raw, index)
            if not channel:
                continue
            if channel["id"] in seen:
                print(f"Warning: channels.json has more than one channel with id \"{channel['id']}\"; skipped the duplicate.", file=sys.stderr)
                continue
            seen.add(channel["id"])
            colors = channel.pop("_colors")
            channel.update(colors)
            channels.append(channel)
    if not channels:
        for index, raw in enumerate(FALLBACK_CHANNELS):
            channel = _normalize_channel(raw, index)
            if channel:
                colors = channel.pop("_colors")
                channel.update(colors)
                channels.append(channel)
    return channels


CHANNELS = load_channels()
CHANNEL_MAP = {c["id"]: c for c in CHANNELS}


def channel_name(channel_id) -> str:
    channel = CHANNEL_MAP.get(str(channel_id or ""))
    return channel["name"] if channel else ""


def channel_is_known(channel_id) -> bool:
    return str(channel_id or "") in CHANNEL_MAP


def apply_channel_presets(meta: dict, channel_id: str, *, set_category: bool = True, fill_tags: bool = False) -> None:
    """Fill a box with the smart defaults for one of the channels."""
    channel = CHANNEL_MAP.get(channel_id)
    if not channel:
        return
    meta["shorts"] = bool(channel.get("shorts"))
    if set_category:
        meta["category"] = channel.get("category") or meta.get("category") or "People & Blogs"
    if fill_tags and not str(meta.get("tags") or "").strip() and channel.get("defaultTags"):
        meta["tags"] = channel["defaultTags"]


STRING_FIELDS = {
    "title": 300,
    "caption": 30000,
    "tags": 2000,
    "notes": 20000,
    "publishAt": 64,
    "playlist": 300,
    "category": 100,
    "publishedUrl": 500,
    "channel": 40,
    "audience": 20,
}
BOOL_FIELDS = ("shorts",)

ASSETS = {
    "video": {
        "prefix": "video",
        "exts": [
            "mp4", "m4v", "mov", "webm", "mkv", "avi", "flv", "3gp",
            "mts", "m2ts", "wmv", "mpeg", "mpg",
        ],
        "max_bytes": None,
    },
    "thumbnail": {
        "prefix": "thumbnail",
        "exts": ["jpg", "jpeg", "png", "gif"],
        "max_bytes": THUMB_MAX_BYTES,
    },
    "captions": {
        "prefix": "captions",
        "exts": ["srt", "vtt", "txt"],
        "max_bytes": CAPTION_MAX_BYTES,
    },
}

MIME_BY_EXT = {
    "mp4": "video/mp4",
    "m4v": "video/mp4",
    "mov": "video/quicktime",
    "webm": "video/webm",
    "mkv": "video/x-matroska",
    "avi": "video/x-msvideo",
    "flv": "video/x-flv",
    "3gp": "video/3gpp",
    "mts": "video/mp2t",
    "m2ts": "video/mp2t",
    "wmv": "video/x-ms-wmv",
    "mpeg": "video/mpeg",
    "mpg": "video/mpeg",
    "jpg": "image/jpeg",
    "jpeg": "image/jpeg",
    "png": "image/png",
    "gif": "image/gif",
    "srt": "application/x-subrip; charset=utf-8",
    "vtt": "text/vtt; charset=utf-8",
    "txt": "text/plain; charset=utf-8",
}

STATIC_FILES = {
    "/": ("index.html", "text/html; charset=utf-8"),
    "/index.html": ("index.html", "text/html; charset=utf-8"),
    "/static/styles.css": ("styles.css", "text/css; charset=utf-8"),
    "/static/app.js": ("app.js", "text/javascript; charset=utf-8"),
    "/favicon.svg": ("favicon.svg", "image/svg+xml"),
}


class ApiError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status
        self.message = message


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def human_size(size) -> str:
    try:
        size = float(size or 0)
    except (TypeError, ValueError):
        return "0 B"
    if size < 1024:
        return f"{int(size)} B"
    if size < 1024 * 1024:
        return f"{size / 1024:.1f} KB"
    if size < 1024 * 1024 * 1024:
        return f"{size / (1024 * 1024):.1f} MB"
    return f"{size / (1024 * 1024 * 1024):.2f} GB"


def default_meta(box_id: str) -> dict:
    stamp = now_iso()
    return {
        "id": box_id,
        "createdAt": stamp,
        "updatedAt": stamp,
        "status": "idea",
        "channel": "",
        "title": "",
        "caption": "",
        "tags": "",
        "shorts": False,
        "visibility": "private",
        "publishAt": "",
        "playlist": "",
        "category": "People & Blogs",
        "audience": "all",
        "notes": "",
        "publishedUrl": "",
        "video": None,
        "thumbnail": None,
        "captions": None,
    }


def missing_parts(meta: dict) -> list[str]:
    """What YouTube still needs before this box is upload-ready."""
    missing: list[str] = []
    if not meta.get("video"):
        missing.append("Clip")
    if not meta.get("thumbnail"):
        missing.append("Thumbnail")
    title = str(meta.get("title") or "")
    if not title.strip():
        missing.append("Title")
    elif len(title) > 100:
        missing.append("Title over 100 characters")
    caption = str(meta.get("caption") or "")
    if not caption.strip():
        missing.append("Caption")
    elif len(caption) > 5000:
        missing.append("Caption over 5000 characters")
    return missing


class Library:
    def __init__(self, root: Path):
        self.root = Path(root).resolve()
        self.root.mkdir(parents=True, exist_ok=True)
        self.lock = threading.RLock()

    # ------------------------------------------------------------------ paths
    def _check_id(self, box_id: str) -> str:
        if not isinstance(box_id, str) or not ID_RE.match(box_id):
            raise ApiError(404, "Video box not found.")
        return box_id

    def box_dir(self, box_id: str) -> Path:
        box_id = self._check_id(box_id)
        path = (self.root / box_id).resolve()
        if path.parent != self.root:
            raise ApiError(404, "Video box not found.")
        return path

    def media_path(self, box_id: str, filename: str) -> Path:
        if not ASSET_FILE_RE.match(filename or ""):
            raise ApiError(404, "File not found.")
        path = (self.box_dir(box_id) / filename).resolve()
        if path.parent != self.box_dir(box_id) or not path.is_file():
            raise ApiError(404, "File not found.")
        return path

    # ------------------------------------------------------------- read / write
    def _read_meta(self, box_id: str) -> dict | None:
        meta_path = self.box_dir(box_id) / "meta.json"
        if not meta_path.is_file():
            return None
        try:
            with meta_path.open("r", encoding="utf-8") as fh:
                data = json.load(fh)
        except (OSError, ValueError):
            return None
        if not isinstance(data, dict) or data.get("id") != box_id:
            return None
        base = default_meta(box_id)
        had_audience = "audience" in data
        base.update(data)
        if not had_audience:
            # Older boxes stored only madeForKids (true/false).
            base["audience"] = "kids" if data.get("madeForKids") else "all"
        if base.get("audience") not in AUDIENCE_LABELS:
            base["audience"] = "all"
        base.pop("madeForKids", None)
        return base

    def decorate(self, meta: dict) -> dict:
        out = dict(meta)
        for kind in ("video", "thumbnail", "captions"):
            asset = out.get(kind)
            url = ""
            if isinstance(asset, dict) and asset.get("filename"):
                url = (
                    f"/media/{meta['id']}/{asset['filename']}"
                    f"?v={int(asset.get('rev') or 0)}"
                )
            out[f"{kind}Url"] = url
        out["channelName"] = channel_name(out.get("channel"))
        audience = out.get("audience") if out.get("audience") in AUDIENCE_LABELS else "all"
        out["audience"] = audience
        out["audienceLabel"] = AUDIENCE_LABELS[audience]
        # Kept for older backups/scripts that still read the true/false flag.
        out["madeForKids"] = audience == "kids"
        missing = missing_parts(out)
        out["missing"] = missing
        out["ready"] = not missing
        return out

    @staticmethod
    def _atomic_write(path: Path, text: str) -> None:
        tmp = path.with_name(path.name + f".tmp-{os.getpid()}-{threading.get_ident()}")
        with tmp.open("w", encoding="utf-8", newline="") as fh:
            fh.write(text)
        os.replace(tmp, path)

    def _write_meta(self, meta: dict) -> None:
        raw = {
            k: v for k, v in meta.items()
            if k not in (
                "videoUrl", "thumbnailUrl", "captionsUrl", "channelName",
                "audienceLabel", "madeForKids", "missing", "ready",
            )
        }
        box = self.box_dir(raw["id"])
        box.mkdir(parents=True, exist_ok=True)
        self._atomic_write(box / "meta.json", json.dumps(raw, ensure_ascii=False, indent=2) + "\n")
        self._write_text_exports(raw)
        self._refresh_plan()

    def _write_text_exports(self, meta: dict) -> None:
        box = self.box_dir(meta["id"])
        title = str(meta.get("title") or "")
        caption = str(meta.get("caption") or "")
        tags = str(meta.get("tags") or "")

        def write_text(name: str, text: str) -> None:
            tmp = box / (name + ".tmp")
            with tmp.open("w", encoding="utf-8", newline="\r\n") as fh:
                fh.write(text)
            os.replace(tmp, box / name)

        write_text("TITLE.txt", title + "\n")
        write_text("CAPTION.txt", caption + "\n")
        write_text("TAGS.txt", tags + "\n")

        video = meta.get("video") or {}
        thumb = meta.get("thumbnail") or {}
        caps = meta.get("captions") or {}
        missing = missing_parts(meta)

        lines = [
            "UPLOAD BOARD - UPLOAD KIT",
            "=========================",
            f"Box ID      : {meta['id']}",
            f"Channel     : {channel_name(meta.get('channel')) or '(not chosen)'}",
            f"Title       : {title or '(not written yet)'}",
            f"Status      : {STATUS_LABELS.get(meta.get('status'), meta.get('status'))}",
            f"Format      : {'Short' if meta.get('shorts') else 'Long video'}",
            f"Visibility  : {str(meta.get('visibility', '')).title()}",
            f"Publish at  : {meta.get('publishAt') or '(not set)'}",
            f"Playlist    : {meta.get('playlist') or '(not set)'}",
            f"Category    : {meta.get('category') or '(not set)'}",
            f"Audience    : {AUDIENCE_LABELS.get(meta.get('audience'), AUDIENCE_LABELS['all'])}",
            "",
            "FILES IN THIS BOX",
            "-----------------",
        ]
        if video:
            lines.append(
                f"Clip        : {video.get('filename')}  ({video.get('originalName', '')}, {human_size(video.get('size'))})"
            )
        else:
            lines.append("Clip        : MISSING")
        if thumb:
            dims = f"{thumb.get('w') or '?'}x{thumb.get('h') or '?'}"
            lines.append(
                f"Thumbnail   : {thumb.get('filename')}  ({dims}, {human_size(thumb.get('size'))})"
            )
        else:
            lines.append("Thumbnail   : MISSING")
        if caps:
            lines.append(f"Subtitles   : {caps.get('filename')}  ({caps.get('originalName', '')})")
        else:
            lines.append("Subtitles   : (not added - optional)")
        lines += [
            "Text files  : TITLE.txt, CAPTION.txt, TAGS.txt",
            "",
            "STILL MISSING",
            "-------------",
        ]
        if missing:
            lines += [f"- {item}" for item in missing]
        else:
            lines.append("- Nothing! This box is upload-ready.")
            lines.append("  Tags are optional, but remember to paste TAGS.txt too.")
        if meta.get("publishedUrl"):
            lines += ["", f"YouTube link: {meta.get('publishedUrl')}"]
        if meta.get("notes"):
            lines += ["", "NOTES / IDEAS", "-------------", str(meta.get("notes"))]
        lines += ["", "CAPTION", "-------", caption or "(empty)", ""]
        if tags:
            lines += ["TAGS", "----", tags, ""]
        write_text("UPLOAD-KIT.txt", "\n".join(lines) + "\n")

    def _build_csv(self, metas: list[dict]) -> str:
        buf = io.StringIO(newline="")
        writer = csv.writer(buf)
        writer.writerow([
            "Box ID", "Channel", "Status", "Ready?", "Missing", "Title", "Caption", "Tags",
            "Format", "Visibility", "Publish At", "Playlist", "Category",
            "Audience", "Clip File", "Thumbnail File", "Subtitles File",
            "YouTube URL", "Notes", "Created At", "Updated At",
        ])
        for meta in metas:
            video = meta.get("video") or {}
            thumb = meta.get("thumbnail") or {}
            caps = meta.get("captions") or {}
            missing = missing_parts(meta)
            writer.writerow([
                meta.get("id", ""),
                channel_name(meta.get("channel")) or "Unassigned",
                STATUS_LABELS.get(meta.get("status"), meta.get("status", "")),
                "Yes" if not missing else "No",
                ", ".join(missing),
                meta.get("title", ""),
                meta.get("caption", ""),
                meta.get("tags", ""),
                "Short" if meta.get("shorts") else "Long video",
                meta.get("visibility", ""),
                meta.get("publishAt", ""),
                meta.get("playlist", ""),
                meta.get("category", ""),
                AUDIENCE_LABELS.get(meta.get("audience"), AUDIENCE_LABELS["all"]),
                video.get("filename", ""),
                thumb.get("filename", ""),
                caps.get("filename", ""),
                meta.get("publishedUrl", ""),
                meta.get("notes", ""),
                meta.get("createdAt", ""),
                meta.get("updatedAt", ""),
            ])
        return buf.getvalue()

    def _refresh_plan(self) -> None:
        metas = self._load_all_raw()
        text = "\ufeff" + self._build_csv(metas)
        tmp = self.root / "_Upload-Plan.csv.tmp"
        with tmp.open("w", encoding="utf-8", newline="") as fh:
            fh.write(text)
        os.replace(tmp, self.root / "_Upload-Plan.csv")

    def _load_all_raw(self) -> list[dict]:
        metas: list[dict] = []
        if not self.root.is_dir():
            return metas
        for child in self.root.iterdir():
            if child.is_dir() and ID_RE.match(child.name):
                meta = self._read_meta(child.name)
                if meta:
                    metas.append(meta)
        metas.sort(key=lambda m: m.get("updatedAt") or "", reverse=True)
        return metas

    # ------------------------------------------------------------------- API
    def list_videos(self) -> list[dict]:
        with self.lock:
            return [self.decorate(m) for m in self._load_all_raw()]

    def get_video(self, box_id: str) -> dict:
        with self.lock:
            meta = self._read_meta(self._check_id(box_id))
            if not meta:
                raise ApiError(404, "Video box not found.")
            return self.decorate(meta)

    def _new_id(self) -> str:
        while True:
            stamp = int(time.time() * 1000)
            candidate = "v_" + _to_base36(stamp) + secrets.token_hex(2)
            if not (self.root / candidate).exists():
                return candidate

    def create_video(self, title: str = "", channel: str = "") -> dict:
        title = str(title or "")[: STRING_FIELDS["title"]]
        channel = str(channel or "")
        if channel not in CHANNEL_MAP:
            channel = ""
        with self.lock:
            for _ in range(5):
                box_id = self._new_id()
                box = self.root / box_id
                try:
                    box.mkdir(parents=False, exist_ok=False)
                    break
                except FileExistsError:
                    continue
            else:
                raise ApiError(500, "Could not create a box folder.")
            meta = default_meta(box_id)
            meta["title"] = title
            if channel:
                meta["channel"] = channel
                apply_channel_presets(meta, channel, fill_tags=True)
            self._write_meta(meta)
            return self.decorate(meta)

    def update_video(self, box_id: str, patch: dict) -> dict:
        if not isinstance(patch, dict):
            raise ApiError(400, "Expected a JSON object.")
        with self.lock:
            meta = self._read_meta(self._check_id(box_id))
            if not meta:
                raise ApiError(404, "Video box not found.")
            changed = False
            old_channel = str(meta.get("channel") or "")
            if "channel" in patch:
                wanted = "" if patch.get("channel") is None else str(patch.get("channel"))
                if wanted and wanted not in CHANNEL_MAP:
                    raise ApiError(400, "Unknown channel.")
            if "audience" in patch:
                wanted_audience = patch.get("audience")
                if wanted_audience in (None, ""):
                    wanted_audience = "all"
                if str(wanted_audience) not in AUDIENCE_LABELS:
                    raise ApiError(400, "Unknown audience.")
                patch = dict(patch)
                patch["audience"] = str(wanted_audience)
            for field, limit in STRING_FIELDS.items():
                if field in patch:
                    value = patch[field]
                    value = "" if value is None else str(value)
                    value = value[:limit]
                    if field == "publishedUrl":
                        value = value.strip()
                    if meta.get(field) != value:
                        meta[field] = value
                        changed = True
            for field in BOOL_FIELDS:
                if field in patch:
                    value = bool(patch[field])
                    if meta.get(field) != value:
                        meta[field] = value
                        changed = True
            new_channel = str(meta.get("channel") or "")
            if new_channel != old_channel and new_channel in CHANNEL_MAP:
                # Switching a box to a channel fills in its smart defaults,
                # unless the same request already chose a format/category.
                preset = {}
                apply_channel_presets(preset, new_channel, fill_tags=True)
                if (
                    "tags" not in patch
                    and not str(meta.get("tags") or "").strip()
                    and preset.get("tags")
                ):
                    meta["tags"] = preset["tags"]
                    changed = True
                if "shorts" not in patch and bool(meta.get("shorts")) != preset.get("shorts", False):
                    meta["shorts"] = preset["shorts"]
                    changed = True
                if (
                    "category" not in patch
                    and old_channel not in CHANNEL_MAP
                    and meta.get("category") in ("", "People & Blogs", preset.get("category"))
                    and meta.get("category") != preset.get("category")
                ):
                    meta["category"] = preset["category"]
                    changed = True
                elif (
                    "category" not in patch
                    and old_channel in CHANNEL_MAP
                    and meta.get("category") == CHANNEL_MAP[old_channel].get("category")
                    and meta.get("category") != preset.get("category")
                ):
                    meta["category"] = preset["category"]
                    changed = True
            if "status" in patch:
                value = str(patch["status"])
                if value not in STATUSES:
                    raise ApiError(400, "Unknown status.")
                if meta.get("status") != value:
                    meta["status"] = value
                    changed = True
            if "youtube" in patch:
                value = patch.get("youtube")
                clean: dict = {}
                if isinstance(value, dict):
                    for key in ("videoId", "url", "privacy", "uploadedAt", "channelId", "channelTitle"):
                        if value.get(key) not in (None, ""):
                            clean[key] = str(value[key])[:200]
                elif value not in (None, ""):
                    raise ApiError(400, "Invalid YouTube details.")
                if meta.get("youtube") != clean:
                    meta["youtube"] = clean
                    changed = True
            if "visibility" in patch:
                value = str(patch["visibility"])
                if value not in VISIBILITIES:
                    raise ApiError(400, "Unknown visibility.")
                if meta.get("visibility") != value:
                    meta["visibility"] = value
                    changed = True
            if changed:
                meta["updatedAt"] = now_iso()
                self._write_meta(meta)
            return self.decorate(meta)

    def delete_video(self, box_id: str) -> None:
        with self.lock:
            box_id = self._check_id(box_id)
            box = self.box_dir(box_id)
            if not box.is_dir():
                raise ApiError(404, "Video box not found.")
            shutil.rmtree(box)
            self._refresh_plan()

    def duplicate_video(self, box_id: str) -> dict:
        with self.lock:
            source = self._read_meta(self._check_id(box_id))
            if not source:
                raise ApiError(404, "Video box not found.")
            title = str(source.get("title") or "").strip() or "Untitled video"
            title = (title + " (copy)")[: STRING_FIELDS["title"]]
            copy_meta = default_meta(self._new_id())
            for field in STRING_FIELDS:
                if field in ("publishedUrl",):
                    continue
                copy_meta[field] = source.get(field, copy_meta.get(field, ""))
            copy_meta["title"] = title
            copy_meta["status"] = "idea"
            copy_meta["visibility"] = "private"
            copy_meta["publishAt"] = ""
            copy_meta["shorts"] = bool(source.get("shorts"))
            self._write_meta(copy_meta)
            return self.decorate(copy_meta)

    def sync_box(self, remote_meta: dict, replace: bool = False) -> dict:
        """Create or update one box from the phone app, keeping the same box id.

        The phone uploads (or removes) its clip / thumbnail / subtitles with the
        sync asset routes right after this. When the PC copy was edited later
        than the phone copy, the PC copy is kept unless ``replace`` is true.
        """
        if not isinstance(remote_meta, dict):
            raise ApiError(400, "Expected a box.")
        box_id = remote_meta.get("id")
        if not isinstance(box_id, str) or not ID_RE.match(box_id):
            raise ApiError(400, "Invalid box id.")
        with self.lock:
            existing = self._read_meta(box_id)
            remote_updated = str(remote_meta.get("updatedAt") or "")
            if (
                existing
                and not replace
                and existing.get("updatedAt")
                and remote_updated
                and str(existing.get("updatedAt")) > remote_updated
            ):
                return {"status": "skipped", "reason": "pc_newer", "video": self.decorate(existing)}

            base = default_meta(box_id)
            incoming = dict(base)
            incoming["createdAt"] = str(remote_meta.get("createdAt") or base["createdAt"])[:64] or base["createdAt"]
            incoming["updatedAt"] = remote_updated[:64] or base["updatedAt"]
            for field, limit in STRING_FIELDS.items():
                raw = remote_meta.get(field)
                value = "" if raw is None else str(raw)
                value = value[:limit]
                if field == "publishedUrl":
                    value = value.strip()
                incoming[field] = value
            if incoming["channel"] and incoming["channel"] not in CHANNEL_MAP:
                raise ApiError(400, "Unknown channel.")
            if incoming["audience"] in ("", "None"):
                incoming["audience"] = "all"
            if incoming["audience"] not in AUDIENCE_LABELS:
                raise ApiError(400, "Unknown audience.")
            incoming["shorts"] = bool(remote_meta.get("shorts"))
            status = str(remote_meta.get("status") or "idea")
            if status not in STATUSES:
                raise ApiError(400, "Unknown status.")
            incoming["status"] = status
            visibility = str(remote_meta.get("visibility") or "private")
            if visibility not in VISIBILITIES:
                raise ApiError(400, "Unknown visibility.")
            incoming["visibility"] = visibility

            if existing:
                # Keep the PC's current files until the phone uploads / removes
                # its own copies with the sync asset routes.
                for kind in ("video", "thumbnail", "captions"):
                    asset = existing.get(kind)
                    if isinstance(asset, dict) and asset.get("filename"):
                        if not (self.box_dir(box_id) / str(asset["filename"])).is_file():
                            asset = None
                    incoming[kind] = asset
                # YouTube upload details only exist on the PC. Keep them (and the
                # link they set) when the phone sends an older copy of the box.
                if isinstance(existing.get("youtube"), dict):
                    incoming["youtube"] = existing["youtube"]
                    if not incoming.get("publishedUrl") and existing.get("publishedUrl"):
                        incoming["publishedUrl"] = existing["publishedUrl"]
                changed = any(incoming.get(key) != existing.get(key) for key in incoming)
                if changed:
                    meta = incoming
                    self._write_meta(meta)
                else:
                    meta = existing
            else:
                meta = incoming
                changed = True
                self._write_meta(meta)
            return {"status": "accepted", "changed": bool(changed), "video": self.decorate(meta)}

    def save_asset(
        self,
        box_id: str,
        kind: str,
        stream,
        length: int,
        original_name: str,
        params: dict,
        *,
        touch: bool = True,
    ) -> dict:
        rule = ASSETS.get(kind)
        if not rule:
            raise ApiError(404, "Unknown file type.")
        original_name = _clean_filename(original_name)
        ext = _extension(original_name)
        if ext == "jpeg":
            ext = "jpg"
        if ext not in rule["exts"]:
            allowed = ", ".join(rule["exts"])
            raise ApiError(400, f"That file type is not supported here. Allowed: {allowed}.")
        if length <= 0:
            raise ApiError(400, "The file is empty.")
        max_bytes = rule["max_bytes"]
        if max_bytes is not None and length > max_bytes:
            raise ApiError(413, f"File is too large (limit {human_size(max_bytes)}).")

        with self.lock:
            meta = self._read_meta(self._check_id(box_id))
            if not meta:
                raise ApiError(404, "Video box not found.")

        box = self.box_dir(box_id)
        filename = f"{rule['prefix']}.{ext}"
        target = box / filename
        tmp = box / f".{rule['prefix']}.uploading.tmp"
        remaining = length
        try:
            with tmp.open("wb") as fh:
                while remaining > 0:
                    chunk = stream.read(min(1024 * 1024, remaining))
                    if not chunk:
                        raise ApiError(400, "The upload was interrupted.")
                    fh.write(chunk)
                    remaining -= len(chunk)
        except BaseException:
            try:
                tmp.unlink()
            except OSError:
                pass
            raise

        with self.lock:
            meta = self._read_meta(self._check_id(box_id))
            if not meta:
                try:
                    tmp.unlink()
                except OSError:
                    pass
                raise ApiError(404, "Video box not found.")
            old = meta.get(kind)
            if isinstance(old, dict) and old.get("filename") and old.get("filename") != filename:
                try:
                    (box / old["filename"]).unlink()
                except OSError:
                    pass
            os.replace(tmp, target)
            try:
                rev = int(params.get("rev") or 0)
            except (TypeError, ValueError):
                rev = 0
            if rev <= 0:
                rev = int(time.time() * 1000)
            asset = {
                "filename": filename,
                "originalName": original_name,
                "size": length,
                "mime": MIME_BY_EXT.get(ext, "application/octet-stream"),
                "rev": rev,
            }
            if kind == "video":
                try:
                    asset["duration"] = max(0.0, float(params.get("duration") or 0))
                except (TypeError, ValueError):
                    asset["duration"] = 0.0
            if kind == "thumbnail":
                for dim in ("w", "h"):
                    try:
                        asset[dim] = max(0, int(float(params.get(dim) or 0)))
                    except (TypeError, ValueError):
                        asset[dim] = 0
                source = str(params.get("source") or "upload")
                asset["source"] = source if source in ("upload", "frame") else "upload"
            meta[kind] = asset
            if touch:
                meta["updatedAt"] = now_iso()
            self._write_meta(meta)
            return self.decorate(meta)

    def remove_asset(self, box_id: str, kind: str, *, touch: bool = True) -> dict:
        if kind not in ASSETS:
            raise ApiError(404, "Unknown file type.")
        with self.lock:
            meta = self._read_meta(self._check_id(box_id))
            if not meta:
                raise ApiError(404, "Video box not found.")
            old = meta.get(kind)
            if old:
                if isinstance(old, dict) and old.get("filename"):
                    try:
                        (self.box_dir(box_id) / old["filename"]).unlink()
                    except OSError:
                        pass
                meta[kind] = None
                if touch:
                    meta["updatedAt"] = now_iso()
                self._write_meta(meta)
            return self.decorate(meta)

    def backup(self) -> dict:
        with self.lock:
            return {
                "app": APP_NAME,
                "version": VERSION,
                "exportedAt": now_iso(),
                "library": str(self.root),
                "videos": [self.decorate(m) for m in self._load_all_raw()],
            }

    def export_csv(self) -> str:
        with self.lock:
            return "\ufeff" + self._build_csv(self._load_all_raw())


def _to_base36(number: int) -> str:
    chars = "0123456789abcdefghijklmnopqrstuvwxyz"
    out = ""
    while number:
        number, rem = divmod(number, 36)
        out = chars[rem] + out
    return out or "0"


def _clean_filename(name: str) -> str:
    name = urllib.parse.unquote(str(name or ""))
    name = name.replace("\\", "/").split("/")[-1]
    name = re.sub(r"[\x00-\x1f\x7f]", "", name).strip()
    return (name or "file")[:200]


def _extension(name: str) -> str:
    if "." not in name:
        return ""
    return name.rsplit(".", 1)[-1].strip().lower()


def open_in_file_manager(path: Path) -> None:
    if sys.platform.startswith("win"):
        os.startfile(str(path))  # type: ignore[attr-defined]
    elif sys.platform == "darwin":
        subprocess.Popen(["open", str(path)])
    else:
        subprocess.Popen(["xdg-open", str(path)])


class UploadBoardHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "UploadBoard/" + VERSION

    @property
    def lib(self) -> Library:
        return self.server.library  # type: ignore[attr-defined]

    @property
    def youtube(self) -> YouTubeService:
        return self.server.youtube  # type: ignore[attr-defined]

    def _is_local(self) -> bool:
        """True when the request comes from this computer (not the phone/LAN)."""
        host = str(self.client_address[0] if self.client_address else "")
        return host in ("127.0.0.1", "::1", "::ffff:127.0.0.1")

    def _require_local(self) -> None:
        # Google login, keys and uploads only work on the PC itself.
        if not self._is_local():
            raise ApiError(403, "YouTube uploads only work on the PC running Upload Board.")

    def _redirect_port(self) -> int:
        return int(self.server.server_address[1])

    # -------------------------------------------------------------- utilities
    def log_message(self, fmt, *args):  # keep the console calm
        if getattr(self.server, "verbose", False):  # type: ignore[attr-defined]
            sys.stderr.write("[%s] %s\n" % (self.log_date_time_string(), fmt % args))

    def log_error(self, fmt, *args):
        sys.stderr.write("[error] %s\n" % (fmt % args))

    def _send_bytes(
        self,
        status: int,
        body: bytes,
        content_type: str,
        *,
        head_only: bool = False,
        extra_headers: dict | None = None,
    ) -> None:
        extra = dict(extra_headers or {})
        # If the client asked to close (the phone app does), say so in the
        # reply too. Otherwise Java's HttpURLConnection may keep the already
        # closed socket in its reuse pool and fail the next request.
        if "close" in self.headers.get("Connection", "").lower():
            extra.setdefault("Connection", "close")
            self.close_connection = True
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        for key, value in extra.items():
            self.send_header(key, value)
        self.end_headers()
        if not head_only and body:
            try:
                self.wfile.write(body)
            except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
                pass

    def _send_json(self, status: int, data, *, close: bool = False) -> None:
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        headers = {"Cache-Control": "no-store"}
        if close:
            headers["Connection"] = "close"
            self.close_connection = True
        self._send_bytes(status, body, "application/json; charset=utf-8", extra_headers=headers)

    def _error(self, status: int, message: str, *, close: bool = False) -> None:
        self._send_json(status, {"error": message}, close=close)

    def _json_body(self) -> dict:
        raw_len = self.headers.get("Content-Length")
        if raw_len is None:
            return {}
        try:
            length = int(raw_len)
        except ValueError:
            raise ApiError(400, "Invalid Content-Length.")
        if length < 0 or length > MAX_JSON_BYTES:
            raise ApiError(413, "Request is too large.")
        if length == 0:
            return {}
        raw = self.rfile.read(length)
        try:
            data = json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, ValueError):
            raise ApiError(400, "Invalid JSON.")
        if not isinstance(data, dict):
            raise ApiError(400, "Expected a JSON object.")
        return data

    def _parse(self):
        split = urllib.parse.urlsplit(self.path)
        parts = [urllib.parse.unquote(p) for p in split.path.split("/") if p]
        query = {k: v[-1] for k, v in urllib.parse.parse_qs(split.query, keep_blank_values=True).items()}
        raw_query = split.query
        return split.path, parts, query, raw_query

    # ------------------------------------------------------------------- GET
    def do_HEAD(self):
        self._handle_get(head_only=True)

    def do_GET(self):
        self._handle_get(head_only=False)

    def _handle_get(self, *, head_only: bool):
        try:
            path, parts, query, raw_query = self._parse()
            if path in STATIC_FILES:
                self._serve_static(path, head_only=head_only)
                return
            if len(parts) == 2 and parts[0] == "api" and parts[1] == "videos":
                self._send_json(200, {"videos": self.lib.list_videos()})
                return
            if len(parts) == 3 and parts[0] == "api" and parts[1] == "videos":
                self._send_json(200, self.lib.get_video(parts[2]))
                return
            if path == "/api/about":
                self._send_json(200, {
                    "app": APP_NAME,
                    "version": VERSION,
                    "library": str(self.lib.root),
                    "categories": CATEGORIES,
                    "channels": CHANNELS,
                    "audiences": AUDIENCES,
                    "sync": 1,
                    "youtube": 1,
                    "local": self._is_local(),
                    "max": {"title": 100, "caption": 5000, "tags": 500, "thumbnailBytes": 2 * 1024 * 1024},
                })
                return
            if path == "/oauth2/callback":
                self._youtube_callback(query)
                return
            if path == "/api/youtube/status":
                self._require_local()
                self._send_json(200, self.youtube.status())
                return
            if len(parts) == 4 and parts[0] == "api" and parts[1] == "youtube" and parts[2] == "job":
                self._require_local()
                with self.youtube.lock:
                    job = dict(self.youtube.jobs.get(parts[3]) or {})
                if not job:
                    raise ApiError(404, "Upload job not found.")
                self._send_json(200, job)
                return
            if path == "/api/backup.json":
                body = json.dumps(self.lib.backup(), ensure_ascii=False, indent=2).encode("utf-8")
                self._send_bytes(200, body, "application/json; charset=utf-8", extra_headers={
                    "Content-Disposition": 'attachment; filename="upload-board-backup.json"',
                    "Cache-Control": "no-store",
                })
                return
            if path == "/api/export.csv":
                body = self.lib.export_csv().encode("utf-8")
                self._send_bytes(200, body, "text/csv; charset=utf-8", extra_headers={
                    "Content-Disposition": 'attachment; filename="upload-plan.csv"',
                    "Cache-Control": "no-store",
                })
                return
            if len(parts) == 3 and parts[0] == "media":
                self._serve_media(parts[1], parts[2], raw_query, head_only=head_only)
                return
            self._error(404, "Not found.", close=True)
        except ApiError as exc:
            self._error(exc.status, exc.message, close=True)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            self.close_connection = True
        except Exception:
            traceback.print_exc()
            self._error(500, "Something went wrong on the local server.", close=True)

    # ----------------------------------------------------------- YouTube routes
    def _html_page(self, ok: bool, message: str) -> str:
        import html as _html
        good = "#1f7a4d" if ok else "#b3261a"
        title = "Connected" if ok else "Could not connect"
        icon = "&#10003;" if ok else "!"
        return (
            "<!doctype html><html><head><meta charset='utf-8'>"
            "<meta name='viewport' content='width=device-width, initial-scale=1'>"
            f"<title>{title} - Upload Board</title>"
            "<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f2eee4;"
            "font-family:Segoe UI,Arial,sans-serif;color:#1b1710}main{max-width:520px;margin:24px;padding:28px 30px;"
            "background:#fffdf8;border:2px solid #1b1710;border-radius:20px;box-shadow:5px 5px 0 #1b1710;text-align:center}"
            f".mark{{width:54px;height:54px;margin:0 auto 14px;display:grid;place-items:center;border-radius:50%;"
            f"background:{good};color:#fff;font-size:28px;font-weight:800}}"
            "h1{margin:0 0 8px;font-size:24px}p{margin:0;line-height:1.5;color:#443d33}</style></head>"
            f"<body><main><div class='mark'>{icon}</div><h1>{title}</h1><p>{_html.escape(message)}</p></main></body></html>"
        )

    def _youtube_callback(self, query: dict) -> None:
        try:
            result = self.youtube.finish_auth(
                str(query.get("code") or ""),
                str(query.get("state") or ""),
                str(query.get("error") or ""),
            )
        except YouTubeError as exc:
            page = self._html_page(False, str(exc))
        else:
            page = self._html_page(
                True,
                f'{result.get("channelTitle") or "Your channel"} is connected. '
                "Close this tab and go back to Upload Board.",
            )
        self._send_bytes(200, page.encode("utf-8"), "text/html; charset=utf-8", extra_headers={
            "Cache-Control": "no-store",
        })

    def _start_youtube_upload(self, box_id: str) -> None:
        meta = self.lib.get_video(box_id)
        if not meta.get("channel"):
            raise ApiError(400, "Choose a channel for this box first.")
        if not meta.get("video"):
            raise ApiError(400, "Add the video clip to this box first.")
        if not str(meta.get("title") or "").strip():
            raise ApiError(400, "Add a title first.")
        svc = self.youtube
        if not svc.configured:
            raise ApiError(400, "Save your Google client ID and secret first (YouTube settings).")
        lib = self.lib
        with svc.lock:
            for existing in svc.jobs.values():
                if existing.get("boxId") == box_id and existing.get("state") == "running":
                    raise ApiError(409, "This box is already uploading to YouTube.")
            # Keep the job list small.
            if len(svc.jobs) > 40:
                finished = sorted(
                    (j for j in svc.jobs.values() if j.get("state") != "running"),
                    key=lambda j: str(j.get("startedAt") or ""),
                )
                for old in finished[: len(svc.jobs) - 30]:
                    svc.jobs.pop(old.get("id"), None)
            job_id = "yt_" + secrets.token_hex(6)
            job = {
                "id": job_id,
                "boxId": box_id,
                "state": "running",
                "stage": "starting",
                "percent": 0,
                "message": "Starting the upload…",
                "videoId": "",
                "url": "",
                "privacy": "",
                "warnings": [],
                "error": "",
                "startedAt": now_iso(),
                "finishedAt": "",
            }
            svc.jobs[job_id] = job

        def report(stage: str, percent: int, message: str) -> None:
            with svc.lock:
                job["stage"] = stage
                job["percent"] = int(percent)
                job["message"] = str(message)

        def run() -> None:
            try:
                fresh = lib.get_video(box_id)
                result = svc.upload(fresh, lib.box_dir(box_id), report)
                privacy = str(result.get("privacy") or "private")
                patch = {
                    "publishedUrl": result["url"],
                    "youtube": {
                        "videoId": result["videoId"],
                        "url": result["url"],
                        "privacy": privacy,
                        "uploadedAt": now_iso(),
                        "channelId": str(fresh.get("channel") or ""),
                        "channelTitle": str(result.get("channelTitle") or ""),
                    },
                }
                if privacy == "public":
                    patch["status"] = "published"
                elif privacy == "scheduled":
                    patch["status"] = "scheduled"
                lib.update_video(box_id, patch)
                with svc.lock:
                    job.update({
                        "state": "done",
                        "stage": "done",
                        "percent": 100,
                        "message": "Uploaded to YouTube.",
                        "videoId": result["videoId"],
                        "url": result["url"],
                        "privacy": privacy,
                        "warnings": list(result.get("warnings") or []),
                        "finishedAt": now_iso(),
                    })
            except Exception as exc:
                message = getattr(exc, "message", None) or str(exc) or "Upload failed."
                with svc.lock:
                    job.update({
                        "state": "error",
                        "error": message,
                        "message": message,
                        "finishedAt": now_iso(),
                    })

        threading.Thread(target=run, name="ub-youtube-upload", daemon=True).start()
        self._send_json(200, dict(job))

    def _serve_static(self, path: str, *, head_only: bool) -> None:
        filename, content_type = STATIC_FILES[path]
        file_path = WEB_DIR / filename
        if not file_path.is_file():
            self._error(404, "App file is missing: " + filename)
            return
        body = file_path.read_bytes()
        self._send_bytes(200, body, content_type, head_only=head_only, extra_headers={
            "Cache-Control": "no-cache",
        })

    def _serve_media(self, box_id: str, filename: str, raw_query: str, *, head_only: bool) -> None:
        file_path = self.lib.media_path(box_id, filename)
        size = file_path.stat().st_size
        ext = _extension(filename)
        content_type = MIME_BY_EXT.get(ext, "application/octet-stream")

        start, end = 0, size - 1
        status = 200
        range_header = self.headers.get("Range")
        if range_header and size > 0:
            parsed = _parse_range(range_header, size)
            if parsed is None:
                self._send_bytes(416, b"", content_type, head_only=head_only, extra_headers={
                    "Content-Range": f"bytes */{size}",
                    "Accept-Ranges": "bytes",
                })
                return
            start, end = parsed
            status = 206

        length = max(0, end - start + 1)
        cache = "public, max-age=31536000, immutable" if "v=" in raw_query else "no-cache"
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(length))
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Cache-Control", cache)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Disposition", f'inline; filename="{filename}"')
        if status == 206:
            self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        self.end_headers()
        if head_only or length == 0:
            return
        try:
            with file_path.open("rb") as fh:
                fh.seek(start)
                remaining = length
                while remaining > 0:
                    chunk = fh.read(min(256 * 1024, remaining))
                    if not chunk:
                        break
                    self.wfile.write(chunk)
                    remaining -= len(chunk)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            self.close_connection = True

    # ------------------------------------------------------------------ POST
    def do_POST(self):
        try:
            path, parts, _query, _raw = self._parse()
            if len(parts) == 2 and parts[0] == "api" and parts[1] == "videos":
                data = self._json_body()
                meta = self.lib.create_video(
                    title=str(data.get("title") or ""),
                    channel=str(data.get("channel") or ""),
                )
                self._send_json(201, meta)
                return
            if len(parts) == 4 and parts[0] == "api" and parts[1] == "videos" and parts[3] == "duplicate":
                meta = self.lib.duplicate_video(parts[2])
                self._send_json(201, meta)
                return
            if len(parts) == 4 and parts[0] == "api" and parts[1] == "videos" and parts[3] == "open":
                box = self.lib.box_dir(parts[2])
                if not box.is_dir():
                    raise ApiError(404, "Video box not found.")
                open_in_file_manager(box)
                self._send_json(200, {"ok": True, "path": str(box)})
                return
            if path == "/api/open-library":
                open_in_file_manager(self.lib.root)
                self._send_json(200, {"ok": True, "path": str(self.lib.root)})
                return
            if len(parts) == 3 and parts[0] == "api" and parts[1] == "sync" and parts[2] == "box":
                data = self._json_body()
                remote = data.get("meta")
                if not isinstance(remote, dict):
                    raise ApiError(400, "Expected a box.")
                result = self.lib.sync_box(remote, replace=bool(data.get("replace")))
                self._send_json(200, result)
                return
            if len(parts) == 3 and parts[0] == "api" and parts[1] == "youtube" and parts[2] == "settings":
                self._require_local()
                data = self._json_body()
                try:
                    status = self.youtube.save_settings(data.get("clientId"), data.get("clientSecret"))
                except YouTubeError as exc:
                    raise ApiError(400, str(exc))
                self._send_json(200, status)
                return
            if len(parts) == 3 and parts[0] == "api" and parts[1] == "youtube" and parts[2] == "disconnect":
                self._require_local()
                data = self._json_body()
                self._send_json(200, self.youtube.disconnect(str(data.get("channel") or "")))
                return
            if len(parts) == 3 and parts[0] == "api" and parts[1] == "youtube" and parts[2] == "connect":
                self._require_local()
                data = self._json_body()
                channel = str(data.get("channel") or "")
                redirect_uri = f"http://127.0.0.1:{self._redirect_port()}/oauth2/callback"
                try:
                    auth_url = self.youtube.begin_auth(channel, redirect_uri)
                except YouTubeError as exc:
                    raise ApiError(400, str(exc))
                try:
                    webbrowser.open(auth_url)
                except Exception:
                    pass
                self._send_json(200, {"authUrl": auth_url, "redirectUri": redirect_uri})
                return
            if len(parts) == 4 and parts[0] == "api" and parts[1] == "youtube" and parts[2] == "upload":
                self._require_local()
                self._start_youtube_upload(parts[3])
                return
            self._error(404, "Not found.", close=True)
        except ApiError as exc:
            self._error(exc.status, exc.message, close=True)
        except Exception as exc:
            traceback.print_exc()
            self._error(500, f"Could not complete that action: {exc}", close=True)

    # ------------------------------------------------------------------- PUT
    def do_PUT(self):
        try:
            path, parts, query, _raw = self._parse()
            if len(parts) == 3 and parts[0] == "api" and parts[1] == "videos":
                patch = self._json_body()
                self._send_json(200, self.lib.update_video(parts[2], patch))
                return
            if len(parts) == 5 and parts[0] == "api" and parts[1] == "videos" and parts[3] == "asset":
                self._receive_asset(parts[2], parts[4], query)
                return
            if len(parts) == 6 and parts[0] == "api" and parts[1] == "sync" and parts[2] == "box" and parts[4] == "asset":
                # Sync uploads keep the phone's updatedAt so repeated syncs and
                # conflict checks stay stable.
                self._receive_asset(parts[3], parts[5], query, touch=False)
                return
            self._error(404, "Not found.", close=True)
        except ApiError as exc:
            # If a large body was rejected before it was read, close the socket.
            length = int(self.headers.get("Content-Length") or 0)
            self._error(exc.status, exc.message, close=length > 0)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            self.close_connection = True
        except Exception as exc:
            traceback.print_exc()
            self._error(500, f"Upload failed: {exc}", close=True)

    def _receive_asset(self, box_id: str, kind: str, query: dict, *, touch: bool = True) -> None:
        rule = ASSETS.get(kind)
        if not rule:
            raise ApiError(404, "Unknown file type.")
        raw_len = self.headers.get("Content-Length")
        if raw_len is None:
            raise ApiError(411, "Missing Content-Length.")
        try:
            length = int(raw_len)
        except ValueError:
            raise ApiError(400, "Invalid Content-Length.")
        max_bytes = rule["max_bytes"]
        if length <= 0:
            raise ApiError(400, "The file is empty.")
        if max_bytes is not None and length > max_bytes:
            raise ApiError(413, f"File is too large (limit {human_size(max_bytes)}).")
        original_name = query.get("filename") or ("capture.jpg" if kind == "thumbnail" else "file")
        meta = self.lib.save_asset(box_id, kind, self.rfile, length, original_name, query, touch=touch)
        self._send_json(200, meta)

    # ---------------------------------------------------------------- DELETE
    def do_DELETE(self):
        try:
            path, parts, _query, _raw = self._parse()
            if len(parts) == 3 and parts[0] == "api" and parts[1] == "videos":
                self.lib.delete_video(parts[2])
                self._send_json(200, {"ok": True})
                return
            if len(parts) == 5 and parts[0] == "api" and parts[1] == "videos" and parts[3] == "asset":
                meta = self.lib.remove_asset(parts[2], parts[4])
                self._send_json(200, meta)
                return
            if len(parts) == 6 and parts[0] == "api" and parts[1] == "sync" and parts[2] == "box" and parts[4] == "asset":
                meta = self.lib.remove_asset(parts[3], parts[5], touch=False)
                self._send_json(200, meta)
                return
            self._error(404, "Not found.", close=True)
        except ApiError as exc:
            self._error(exc.status, exc.message, close=True)
        except Exception as exc:
            traceback.print_exc()
            self._error(500, f"Could not delete: {exc}", close=True)


def _parse_range(header: str, size: int) -> tuple[int, int] | None:
    """Return (start, end) for a single byte range, or None when unsatisfiable."""
    if not header.startswith("bytes="):
        return None
    spec = header[len("bytes="):].split(",")[0].strip()
    if "-" not in spec:
        return None
    first, last = spec.split("-", 1)
    try:
        if first == "":
            suffix = int(last)
            if suffix <= 0:
                return None
            start = max(0, size - suffix)
            end = size - 1
        else:
            start = int(first)
            end = int(last) if last != "" else size - 1
    except ValueError:
        return None
    if start < 0 or start >= size or start > end:
        return None
    return start, min(end, size - 1)


class UploadBoardServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = False

    def __init__(self, address, handler, library: Library, verbose: bool = False, youtube: YouTubeService | None = None):
        self.library = library
        self.verbose = verbose
        self.youtube = youtube or YouTubeService(YOUTUBE_DIR, CHANNELS)
        super().__init__(address, handler)


def _lan_ip() -> str | None:
    try:
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        sock.settimeout(0.3)
        sock.connect(("8.8.8.8", 80))
        ip = sock.getsockname()[0]
        sock.close()
        return ip
    except OSError:
        return None


def _existing_board_url(host: str, port: int) -> tuple[str, str] | None:
    """If an Upload Board instance already answers on this port, return (url, version)."""
    probe_host = "127.0.0.1" if host in ("0.0.0.0", "::") else host
    url = f"http://{probe_host}:{port}/api/about"
    try:
        with urllib.request.urlopen(url, timeout=1.2) as resp:
            data = json.loads(resp.read().decode("utf-8"))
    except Exception:
        return None
    if isinstance(data, dict) and data.get("app") == APP_NAME:
        return f"http://{probe_host}:{port}", str(data.get("version") or "")
    return None


DISCOVERY_PORT = 8778
DISCOVERY_MESSAGE = b"UPLOADBOARD_DISCOVER_V1"


class DiscoveryResponder:
    """Answers the phone app's "Find my PC" broadcast on the local network.

    Only started when the server listens on 0.0.0.0 (Phone launcher). The phone
    app sends the UDP broadcast DISCOVERY_MESSAGE to port 8778 and gets back a
    tiny JSON reply with this PC's HTTP port, so nobody has to type an IP.
    """

    def __init__(self, port: int):
        self.port = port
        self.stop_event = threading.Event()
        self.sock: socket.socket | None = None
        self.thread: threading.Thread | None = None

    def start(self) -> bool:
        try:
            sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
            sock.bind(("", DISCOVERY_PORT))
            sock.settimeout(0.5)
        except OSError:
            return False
        self.sock = sock
        self.thread = threading.Thread(target=self._run, name="ub-discovery", daemon=True)
        self.thread.start()
        return True

    def _run(self) -> None:
        while not self.stop_event.is_set():
            try:
                data, addr = self.sock.recvfrom(512)
            except socket.timeout:
                continue
            except OSError:
                break
            if data.strip() != DISCOVERY_MESSAGE:
                continue
            reply = json.dumps({
                "app": APP_NAME,
                "version": VERSION,
                "port": self.port,
                "name": socket.gethostname(),
            }).encode("utf-8")
            try:
                self.sock.sendto(reply, addr)
            except OSError:
                pass

    def stop(self) -> None:
        self.stop_event.set()
        if self.sock is not None:
            try:
                self.sock.close()
            except OSError:
                pass


def _bind_server(host: str, preferred_port: int, library: Library, verbose: bool, auto_port: bool) -> UploadBoardServer:
    last_error: OSError | None = None
    ports = range(preferred_port, preferred_port + 20) if auto_port else [preferred_port]
    for port in ports:
        try:
            return UploadBoardServer((host, port), UploadBoardHandler, library, verbose=verbose)
        except OSError as exc:
            last_error = exc
    raise last_error or OSError("No free port found.")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Upload Board - local YouTube video organizer")
    parser.add_argument("--host", default="127.0.0.1", help="Bind address (use 0.0.0.0 to open from your phone on the same Wi-Fi)")
    parser.add_argument("--port", type=int, default=8777, help="Preferred port (default 8777)")
    parser.add_argument("--library", default=str(DEFAULT_LIBRARY), help="Folder where video boxes are stored")
    parser.add_argument("--no-browser", action="store_true", help="Do not open the browser automatically")
    parser.add_argument("--verbose", action="store_true", help="Print every request")
    args = parser.parse_args(argv)

    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")  # type: ignore[attr-defined]
    except Exception:
        pass

    library = Library(Path(args.library))
    explicit_port = any(a == "--port" or a.startswith("--port=") for a in (argv if argv is not None else sys.argv[1:]))
    server = None
    try:
        server = UploadBoardServer((args.host, args.port), UploadBoardHandler, library, verbose=args.verbose)
    except OSError as first_exc:
        if not explicit_port:
            existing = _existing_board_url(args.host, args.port)
            if existing:
                existing_url, existing_version = existing
                if existing_version != VERSION:
                    # Static files are read from disk, but the old process still
                    # runs the old code in memory. Saving new fields (channel,
                    # audience, ...) would be silently ignored, so tell the user
                    # to restart instead of opening a half-working board.
                    rule = "=" * 62
                    print(rule)
                    print(f"  An OLDER Upload Board ({existing_version or 'unknown version'}) is still running:")
                    print(f"  {existing_url}")
                    print(f"  This folder has version {VERSION}.")
                    print("")
                    print("  Close the old Upload Board window (or press Ctrl+C in it),")
                    print("  then start Upload Board again to get the newest features.")
                    print(rule, flush=True)
                    return 1
                print(f"Upload Board is already running: {existing_url}")
                print("Opening it in your browser instead of starting a second copy.")
                if not args.no_browser:
                    webbrowser.open(existing_url)
                return 0
            try:
                server = _bind_server(args.host, args.port + 1, library, args.verbose, auto_port=True)
            except OSError as exc:
                print(f"Could not start the server: {exc}")
                return 1
        else:
            print(f"Could not start the server on port {args.port}: {first_exc}")
            print("Try another port, for example: python app.py --port 8788")
            return 1

    port = server.server_address[1]
    display_host = "127.0.0.1" if args.host in ("0.0.0.0", "::") else args.host
    url = f"http://{display_host}:{port}"
    line = "=" * 62
    print(line)
    print(f"  {APP_NAME} {VERSION} - one box per YouTube video")
    print(line)
    print(f"  Open in browser : {url}")
    print(f"  Library folder  : {library.root}")
    print("  Keep this window open while you use the app. Ctrl+C stops it.")
    discovery = None
    if args.host == "0.0.0.0":
        ip = _lan_ip()
        if ip:
            print(f"  From your phone  : http://{ip}:{port}  (same Wi-Fi)")
        discovery = DiscoveryResponder(port)
        if discovery.start():
            print("  Phone app        : auto-find is on (tap \"Find my PC\" in the app)")
        else:
            discovery = None
        print("  Note: anyone on your local network can open the app while it runs.")
    print(line, flush=True)

    if not args.no_browser:
        threading.Timer(0.7, lambda: webbrowser.open(url)).start()

    try:
        server.serve_forever(poll_interval=0.4)
    except KeyboardInterrupt:
        print("\nStopping Upload Board...")
    finally:
        if discovery is not None:
            discovery.stop()
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
