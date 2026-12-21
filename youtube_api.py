#!/usr/bin/env python3
"""YouTube upload support for Upload Board.

Standard library only - no pip packages. This module does two things:

1. Google login (OAuth 2.0, desktop/loopback flow with PKCE). One login per
   channel, because each channel can use its own Google account.
   Tokens are stored in .uploadboard-youtube/tokens.json next to app.py.

2. Resumable upload of one box: clip -> title/caption/tags/schedule ->
   thumbnail -> optional subtitles -> optional playlist.

Nothing here runs unless the user sets up their own Google Cloud OAuth client
and connects a channel in the Upload Board UI.
"""

from __future__ import annotations

import base64
import hashlib
import http.client
import json
import os
import re
import secrets
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
TOKEN_URL = "https://oauth2.googleapis.com/token"
API_URL = "https://www.googleapis.com/youtube/v3"
UPLOAD_URL = "https://www.googleapis.com/upload/youtube/v3"

SCOPES = [
    "https://www.googleapis.com/auth/youtube.upload",
    "https://www.googleapis.com/auth/youtube.force-ssl",
]

CATEGORY_IDS = {
    "Film & Animation": "1",
    "Autos & Vehicles": "2",
    "Music": "10",
    "Pets & Animals": "15",
    "Sports": "17",
    "Travel & Events": "19",
    "Gaming": "20",
    "People & Blogs": "22",
    "Comedy": "23",
    "Entertainment": "24",
    "News & Politics": "25",
    "Howto & Style": "26",
    "Education": "27",
    "Science & Technology": "28",
    "Nonprofits & Activism": "29",
}

# YouTube rejects these in titles/descriptions.
_BAD_TEXT_RE = re.compile(r"[<>]")
_TAG_SPLIT_RE = re.compile(r"[,\n\r]+")

THUMB_MAX_BYTES = 2 * 1024 * 1024  # YouTube's own limit


class YouTubeError(Exception):
    """A problem the user can understand."""


def _now() -> float:
    return time.time()


def _iso_now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def _b64url(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def _atomic_write_json(path: Path, data) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    text = json.dumps(data, ensure_ascii=False, indent=2) + "\n"
    with tmp.open("w", encoding="utf-8", newline="") as fh:
        fh.write(text)
    os.replace(tmp, path)
    try:
        os.chmod(path, 0o600)
    except OSError:
        pass


def _load_json(path: Path, fallback):
    try:
        with path.open("r", encoding="utf-8") as fh:
            data = json.load(fh)
        return data if isinstance(data, type(fallback)) else fallback
    except (OSError, ValueError):
        return fallback


def _google_message(raw: bytes, fallback: str) -> tuple[str, str]:
    """Pull a readable message and reason out of a Google error body."""
    try:
        data = json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, ValueError):
        return fallback, ""
    if not isinstance(data, dict):
        return fallback, ""
    err = data.get("error")
    if isinstance(err, dict):
        message = str(err.get("message") or fallback)
        reason = ""
        details = err.get("errors")
        if isinstance(details, list) and details:
            first = details[0]
            if isinstance(first, dict):
                reason = str(first.get("reason") or "")
        return message, reason
    if isinstance(err, str):
        return err, ""
    if isinstance(data.get("error_description"), str):
        return data["error_description"], ""
    return fallback, ""


def _friendly(message: str, reason: str, status: int) -> str:
    low = (message or "").lower()
    if reason == "quotaExceeded":
        return (
            "YouTube's daily upload limit for this Google app is used up. "
            "A new app gets about 6 uploads a day. Try again tomorrow, or use the upload helper."
        )
    if reason in ("uploadLimitExceeded", "youtubeSignupRequired"):
        return "This channel cannot upload right now. Check the channel in YouTube Studio."
    if reason in ("forbidden", "insufficientPermissions"):
        return "Google did not allow this action. Connect the channel again in YouTube settings."
    if "invalid_grant" in low or reason == "invalid_grant":
        return "The Google login has expired. Connect this channel again in YouTube settings."
    if "invalid_client" in low:
        return "The Google client ID or client secret is wrong. Check them in YouTube settings."
    if reason in ("invalidTitle", "invalidDescription", "invalidTags"):
        return f"YouTube rejected the details: {message}"
    if status == 401:
        return "The Google login has expired. Connect this channel again in YouTube settings."
    if status == 403:
        return f"Google refused the upload: {message}"
    if status == 404:
        return f"Not found on YouTube: {message}"
    return message or f"YouTube returned an error ({status})."


def _request(
    url: str,
    *,
    method: str = "GET",
    headers: dict | None = None,
    data: bytes | None = None,
    timeout: float = 60.0,
) -> tuple[int, bytes, dict]:
    req = urllib.request.Request(url, data=data, method=method, headers=headers or {})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.status, resp.read(), dict(resp.headers)
    except urllib.error.HTTPError as exc:
        raw = exc.read()
        message, reason = _google_message(raw, exc.reason or "Google returned an error.")
        raise YouTubeError(_friendly(message, reason, exc.code)) from None
    except urllib.error.URLError as exc:
        raise YouTubeError(
            "Could not reach Google. Check your internet connection and try again."
        ) from exc
    except TimeoutError:
        raise YouTubeError("Google took too long to answer. Try again.") from None


def _json_request(url: str, *, method: str = "GET", token: str = "", body=None, timeout: float = 60.0):
    headers = {"Accept": "application/json"}
    data = None
    if token:
        headers["Authorization"] = "Bearer " + token
    if body is not None:
        data = json.dumps(body).encode("utf-8")
        headers["Content-Type"] = "application/json; charset=UTF-8"
    status, raw, _ = _request(url, method=method, headers=headers, data=data, timeout=timeout)
    if not raw:
        return {}
    try:
        parsed = json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, ValueError):
        raise YouTubeError("Google sent an answer Upload Board could not read.")
    return parsed if isinstance(parsed, dict) else {}


def _clean_text(value, limit: int) -> str:
    text = str(value or "").replace("\r\n", "\n").strip()
    text = _BAD_TEXT_RE.sub("", text)
    return text[:limit]


def _tag_list(value) -> list[str]:
    tags: list[str] = []
    seen = set()
    total = 0
    for piece in _TAG_SPLIT_RE.split(str(value or "")):
        tag = piece.strip().strip("#").strip()
        tag = _BAD_TEXT_RE.sub("", tag)
        if not tag or len(tag) > 100:
            continue
        key = tag.casefold()
        if key in seen:
            continue
        extra = len(tag) + (1 if tags else 0)
        if total + extra > 500:
            break
        tags.append(tag)
        seen.add(key)
        total += extra
    return tags


def _schedule_iso(value) -> tuple[str, str]:
    """Return (RFC3339 UTC string, warning). Empty string when unusable."""
    raw = str(value or "").strip()
    if not raw:
        return "", "No publish time was set, so the video stays private."
    try:
        when = datetime.fromisoformat(raw.replace("Z", "+00:00"))
    except ValueError:
        return "", "The publish time could not be read, so the video stays private."
    if when.tzinfo is None:
        when = when.astimezone()  # interpret as this computer's local time
    when = when.astimezone(timezone.utc)
    if when <= datetime.now(timezone.utc) + timedelta(minutes=1):
        return "", "The publish time is in the past, so the video stays private."
    return when.isoformat(timespec="seconds").replace("+00:00", "Z"), ""


def build_video_payload(meta: dict) -> tuple[dict, list[str]]:
    """Build the YouTube videos.insert body from one Upload Board box."""
    warnings: list[str] = []

    title = _clean_text(meta.get("title"), 100)
    if not title:
        raise YouTubeError("Add a title first - YouTube needs one.")
    if len(str(meta.get("title") or "")) > 100:
        warnings.append("The title was cut to 100 characters for YouTube.")

    description = _clean_text(meta.get("caption"), 5000)
    if len(str(meta.get("caption") or "")) > 5000:
        warnings.append("The caption was cut to 5,000 characters for YouTube.")

    tags = _tag_list(meta.get("tags"))
    category = str(meta.get("category") or "")
    category_id = CATEGORY_IDS.get(category, "22")

    visibility = str(meta.get("visibility") or "private")
    if visibility not in ("private", "unlisted", "public", "scheduled"):
        visibility = "private"

    status: dict = {
        "privacyStatus": "private" if visibility == "scheduled" else visibility,
        "selfDeclaredMadeForKids": str(meta.get("audience") or "") == "kids",
        "license": "youtube",
    }
    if visibility == "scheduled":
        publish_at, warning = _schedule_iso(meta.get("publishAt"))
        if publish_at:
            status["publishAt"] = publish_at
        else:
            warnings.append(warning)

    snippet: dict = {
        "title": title,
        "description": description,
        "categoryId": category_id,
    }
    if tags:
        snippet["tags"] = tags
    if str(meta.get("shorts") or "").lower() in ("true", "1") or meta.get("shorts") is True:
        snippet["defaultLanguage"] = "en"
        snippet["defaultAudioLanguage"] = "en"

    return {"snippet": snippet, "status": status}, warnings


class YouTubeService:
    """Login + upload helper for one local Upload Board library."""

    def __init__(self, data_dir: Path, channels: list[dict]):
        self.dir = Path(data_dir)
        self.channels = [{"id": c["id"], "name": c["name"]} for c in channels]
        self.settings_path = self.dir / "settings.json"
        self.tokens_path = self.dir / "tokens.json"
        self.lock = threading.RLock()
        self.pending: dict[str, dict] = {}
        self.jobs: dict[str, dict] = {}
        self.settings = _load_json(self.settings_path, {})
        self.tokens = _load_json(self.tokens_path, {})

    # ---------------------------------------------------------------- settings
    @property
    def client_id(self) -> str:
        return str(self.settings.get("clientId") or "")

    @property
    def client_secret(self) -> str:
        return str(self.settings.get("clientSecret") or "")

    @property
    def configured(self) -> bool:
        return bool(self.client_id and self.client_secret)

    def status(self) -> dict:
        with self.lock:
            channels = []
            for ch in self.channels:
                token = self.tokens.get(ch["id"]) if isinstance(self.tokens.get(ch["id"]), dict) else {}
                channels.append({
                    "id": ch["id"],
                    "name": ch["name"],
                    "connected": bool(token.get("refreshToken") or token.get("accessToken")),
                    "channelTitle": str(token.get("channelTitle") or ""),
                    "channelId": str(token.get("channelId") or ""),
                    "connectedAt": str(token.get("connectedAt") or ""),
                })
            return {
                "configured": self.configured,
                "clientId": self.client_id,
                "hasSecret": bool(self.client_secret),
                "channels": channels,
                "folder": str(self.dir),
            }

    def save_settings(self, client_id, client_secret) -> dict:
        client_id = str(client_id or "").strip()
        client_secret = str(client_secret or "").strip()
        if client_id and not re.match(r"^[A-Za-z0-9._-]+\.apps\.googleusercontent\.com$", client_id):
            raise YouTubeError(
                "That does not look like a Google client ID. It ends with .apps.googleusercontent.com."
            )
        with self.lock:
            settings = dict(self.settings)
            if client_id:
                settings["clientId"] = client_id
            if client_secret:
                settings["clientSecret"] = client_secret
            if not settings.get("clientId") or not settings.get("clientSecret"):
                raise YouTubeError("Both the client ID and the client secret are needed.")
            self.settings = settings
            _atomic_write_json(self.settings_path, settings)
            return self.status()

    def disconnect(self, channel_id: str) -> dict:
        with self.lock:
            self.tokens.pop(str(channel_id), None)
            _atomic_write_json(self.tokens_path, self.tokens)
            return self.status()

    # ------------------------------------------------------------------- login
    def begin_auth(self, channel_id: str, redirect_uri: str) -> str:
        if not self.configured:
            raise YouTubeError("Save your Google client ID and secret first.")
        if str(channel_id) not in {c["id"] for c in self.channels}:
            raise YouTubeError("Unknown channel.")
        verifier = secrets.token_urlsafe(64)
        challenge = _b64url(hashlib.sha256(verifier.encode("ascii")).digest())
        state = secrets.token_urlsafe(24)
        now = _now()
        with self.lock:
            # Drop old attempts so the dictionary does not grow forever.
            for key in [k for k, v in self.pending.items() if now - v.get("created", 0) > 900]:
                self.pending.pop(key, None)
            self.pending[state] = {
                "channel": str(channel_id),
                "verifier": verifier,
                "redirect": redirect_uri,
                "created": now,
            }
        params = {
            "client_id": self.client_id,
            "redirect_uri": redirect_uri,
            "response_type": "code",
            "scope": " ".join(SCOPES),
            "access_type": "offline",
            "prompt": "consent select_account",
            "include_granted_scopes": "true",
            "state": state,
            "code_challenge": challenge,
            "code_challenge_method": "S256",
        }
        return AUTH_URL + "?" + urllib.parse.urlencode(params)

    def finish_auth(self, code: str, state: str, error: str = "") -> dict:
        with self.lock:
            pending = self.pending.pop(str(state or ""), None)
        if error:
            if error == "access_denied":
                raise YouTubeError("Google login was cancelled.")
            raise YouTubeError(f"Google login failed: {error}")
        if not pending:
            raise YouTubeError("This login link is old or was already used. Start the connection again.")
        if _now() - float(pending.get("created") or 0) > 900:
            raise YouTubeError("This login link expired. Start the connection again.")
        if not code:
            raise YouTubeError("Google did not send a login code. Start the connection again.")

        body = urllib.parse.urlencode({
            "client_id": self.client_id,
            "client_secret": self.client_secret,
            "code": code,
            "code_verifier": pending["verifier"],
            "grant_type": "authorization_code",
            "redirect_uri": pending["redirect"],
        }).encode("utf-8")
        status, raw, _ = _request(
            TOKEN_URL,
            method="POST",
            headers={"Content-Type": "application/x-www-form-urlencoded"},
            data=body,
        )
        try:
            token_data = json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, ValueError):
            raise YouTubeError("Google sent a login answer Upload Board could not read.")
        if not isinstance(token_data, dict) or not token_data.get("access_token"):
            message, reason = _google_message(raw, "Google did not finish the login.")
            raise YouTubeError(_friendly(message, reason, status))

        access_token = str(token_data.get("access_token") or "")
        refresh_token = str(token_data.get("refresh_token") or "")
        expires_in = int(token_data.get("expires_in") or 3600)
        if not refresh_token:
            raise YouTubeError(
                "Google did not send a long-term login. Remove Upload Board from your Google "
                "account permissions, then connect again."
            )

        info = _json_request(
            API_URL + "/channels?part=snippet&mine=true",
            token=access_token,
        )
        items = info.get("items") if isinstance(info.get("items"), list) else []
        if not items:
            raise YouTubeError(
                "That Google account has no YouTube channel. Use the account that owns this channel."
            )
        snippet = items[0].get("snippet") if isinstance(items[0], dict) else {}
        channel_title = str((snippet or {}).get("title") or "")
        google_channel_id = str((items[0] or {}).get("id") or "")

        record = {
            "refreshToken": refresh_token,
            "accessToken": access_token,
            "expiresAt": _now() + expires_in - 60,
            "scopes": str(token_data.get("scope") or " ".join(SCOPES)),
            "channelTitle": channel_title,
            "channelId": google_channel_id,
            "connectedAt": _iso_now(),
        }
        with self.lock:
            self.tokens[str(pending["channel"])] = record
            _atomic_write_json(self.tokens_path, self.tokens)
        return {"channel": pending["channel"], "channelTitle": channel_title}

    def _access_token(self, channel_id: str) -> str:
        channel_id = str(channel_id or "")
        with self.lock:
            record = self.tokens.get(channel_id)
            if not isinstance(record, dict) or not (record.get("refreshToken") or record.get("accessToken")):
                raise YouTubeError("Connect this channel to YouTube first (YouTube settings).")
            if record.get("accessToken") and float(record.get("expiresAt") or 0) > _now():
                return str(record["accessToken"])
            refresh = str(record.get("refreshToken") or "")
            if not refresh:
                raise YouTubeError("The Google login has expired. Connect this channel again.")
            body = urllib.parse.urlencode({
                "client_id": self.client_id,
                "client_secret": self.client_secret,
                "refresh_token": refresh,
                "grant_type": "refresh_token",
            }).encode("utf-8")
            try:
                status, raw, _ = _request(
                    TOKEN_URL,
                    method="POST",
                    headers={"Content-Type": "application/x-www-form-urlencoded"},
                    data=body,
                )
            except YouTubeError as exc:
                if "expired" in str(exc).lower() or "invalid" in str(exc).lower():
                    self.tokens.pop(channel_id, None)
                    _atomic_write_json(self.tokens_path, self.tokens)
                    raise YouTubeError(
                        "The Google login has expired. Connect this channel again in YouTube settings."
                    ) from None
                raise
            try:
                data = json.loads(raw.decode("utf-8"))
            except (UnicodeDecodeError, ValueError):
                raise YouTubeError("Google sent a login answer Upload Board could not read.")
            token = str((data or {}).get("access_token") or "")
            if not token:
                message, reason = _google_message(raw, "Google did not renew the login.")
                raise YouTubeError(_friendly(message, reason, status))
            record["accessToken"] = token
            record["expiresAt"] = _now() + int((data or {}).get("expires_in") or 3600) - 60
            _atomic_write_json(self.tokens_path, self.tokens)
            return token

    # ------------------------------------------------------------------ upload
    def upload(self, meta: dict, box_dir: Path, on_progress=None) -> dict:
        """Upload one box. Returns {videoId, url, privacy, warnings}."""

        def report(stage: str, percent: int, message: str) -> None:
            if on_progress:
                try:
                    on_progress(stage, max(0, min(100, int(percent))), message)
                except Exception:
                    pass

        channel_id = str(meta.get("channel") or "")
        if not channel_id:
            raise YouTubeError("Choose a channel for this box first.")
        if channel_id not in {c["id"] for c in self.channels}:
            raise YouTubeError("Unknown channel.")

        video = meta.get("video") if isinstance(meta.get("video"), dict) else None
        if not video or not video.get("filename"):
            raise YouTubeError("Add the video clip to this box first.")
        clip_path = Path(box_dir) / str(video["filename"])
        if not clip_path.is_file():
            raise YouTubeError("The clip file is missing from the library folder.")
        size = clip_path.stat().st_size
        if size <= 0:
            raise YouTubeError("The clip file is empty.")
        mime = str(video.get("mime") or "video/mp4")

        payload, warnings = build_video_payload(meta)
        privacy = str(payload["status"].get("privacyStatus") or "private")
        if privacy == "private" and payload["status"].get("publishAt"):
            privacy = "scheduled"

        report("login", 1, "Checking your YouTube login…")
        token = self._access_token(channel_id)

        report("starting", 3, "Asking YouTube to start the upload…")
        location = self._start_resumable(token, payload, size, mime)

        report("uploading", 5, f"Sending the clip ({_human_size(size)})…")
        video_id = self._send_clip(location, clip_path, size, mime, report)
        if not video_id:
            raise YouTubeError("YouTube finished the upload but did not return a video ID.")
        url = "https://youtu.be/" + video_id
        report("uploaded", 90, "Clip uploaded. Setting the thumbnail…")

        thumb = meta.get("thumbnail") if isinstance(meta.get("thumbnail"), dict) else None
        if thumb and thumb.get("filename"):
            thumb_path = Path(box_dir) / str(thumb["filename"])
            if thumb_path.is_file():
                if thumb_path.stat().st_size > THUMB_MAX_BYTES:
                    warnings.append("The thumbnail is over 2 MB, so YouTube did not accept it.")
                else:
                    try:
                        self._set_thumbnail(token, video_id, thumb_path)
                        report("thumbnail", 94, "Thumbnail set.")
                    except YouTubeError as exc:
                        warnings.append(f"Thumbnail was not set: {exc}")

        caps = meta.get("captions") if isinstance(meta.get("captions"), dict) else None
        if caps and caps.get("filename"):
            caps_path = Path(box_dir) / str(caps["filename"])
            if caps_path.is_file():
                report("captions", 96, "Adding subtitles…")
                try:
                    self._insert_captions(token, video_id, caps_path, caps_path.suffix.lower())
                except YouTubeError as exc:
                    warnings.append(f"Subtitles were not added: {exc}")

        playlist = str(meta.get("playlist") or "").strip()
        if playlist:
            report("playlist", 98, "Adding the video to the playlist…")
            try:
                self._add_to_playlist(token, video_id, playlist)
            except YouTubeError as exc:
                warnings.append(f"Playlist was not updated: {exc}")

        report("done", 100, "Finished.")
        return {
            "videoId": video_id,
            "url": url,
            "privacy": privacy,
            "warnings": warnings,
            "channelTitle": str(self.tokens.get(channel_id, {}).get("channelTitle") or ""),
        }

    def _start_resumable(self, token: str, payload: dict, size: int, mime: str) -> str:
        url = UPLOAD_URL + "/videos?uploadType=resumable&part=snippet,status"
        body = json.dumps(payload).encode("utf-8")
        headers = {
            "Authorization": "Bearer " + token,
            "Content-Type": "application/json; charset=UTF-8",
            "X-Upload-Content-Length": str(size),
            "X-Upload-Content-Type": mime,
            "Accept": "application/json",
        }
        status, raw, resp_headers = _request(url, method="POST", headers=headers, data=body)
        location = resp_headers.get("Location") or resp_headers.get("location")
        if not location:
            message, reason = _google_message(raw, "YouTube did not start the upload.")
            raise YouTubeError(_friendly(message, reason, status))
        return str(location)

    def _send_clip(self, location: str, path: Path, size: int, mime: str, report) -> str:
        parts = urllib.parse.urlsplit(location)
        if parts.scheme != "https" or not parts.hostname:
            raise YouTubeError("YouTube sent an upload address Upload Board cannot use.")
        path_q = parts.path + (("?" + parts.query) if parts.query else "")
        conn = http.client.HTTPSConnection(parts.hostname, parts.port or 443, timeout=180)
        try:
            conn.putrequest("PUT", path_q, skip_accept_encoding=True)
            conn.putheader("Content-Length", str(size))
            conn.putheader("Content-Type", mime)
            conn.putheader("Accept", "application/json")
            conn.endheaders()
            sent = 0
            last_report = 0.0
            with path.open("rb") as fh:
                while True:
                    chunk = fh.read(1024 * 1024)
                    if not chunk:
                        break
                    conn.send(chunk)
                    sent += len(chunk)
                    now = time.time()
                    if now - last_report > 0.4 or sent >= size:
                        last_report = now
                        pct = 5 + int((sent / max(1, size)) * 84)
                        report("uploading", pct, f"Sending the clip… {_human_size(sent)} of {_human_size(size)}")
            resp = conn.getresponse()
            raw = resp.read()
            if resp.status not in (200, 201):
                message, reason = _google_message(raw, f"YouTube stopped the upload ({resp.status}).")
                raise YouTubeError(_friendly(message, reason, resp.status))
        except (OSError, http.client.HTTPException) as exc:
            raise YouTubeError(f"The upload connection broke: {exc}") from None
        finally:
            try:
                conn.close()
            except Exception:
                pass
        try:
            data = json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, ValueError):
            raise YouTubeError("YouTube finished the upload but sent an answer Upload Board could not read.")
        return str((data or {}).get("id") or "")

    def _set_thumbnail(self, token: str, video_id: str, path: Path) -> None:
        url = UPLOAD_URL + "/thumbnails/set?" + urllib.parse.urlencode({
            "videoId": video_id,
            "uploadType": "media",
        })
        ext = path.suffix.lower()
        mime = "image/png" if ext == ".png" else "image/gif" if ext == ".gif" else "image/jpeg"
        _request(
            url,
            method="POST",
            headers={
                "Authorization": "Bearer " + token,
                "Content-Type": mime,
                "Accept": "application/json",
            },
            data=path.read_bytes(),
            timeout=120,
        )

    def _insert_captions(self, token: str, video_id: str, path: Path, ext: str) -> None:
        raw = path.read_bytes()
        if not raw:
            return
        mime = "application/x-subrip" if ext == ".srt" else "text/vtt" if ext == ".vtt" else "text/plain"
        boundary = "ub" + secrets.token_hex(12)
        meta = {"snippet": {"videoId": video_id, "language": "en", "name": "English"}}
        body = b""
        body += f"--{boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n".encode("ascii")
        body += json.dumps(meta).encode("utf-8") + b"\r\n"
        body += f"--{boundary}\r\nContent-Type: {mime}\r\n\r\n".encode("ascii")
        body += raw + b"\r\n"
        body += f"--{boundary}--\r\n".encode("ascii")
        _request(
            UPLOAD_URL + "/captions?part=snippet&uploadType=multipart",
            method="POST",
            headers={
                "Authorization": "Bearer " + token,
                "Content-Type": f"multipart/related; boundary={boundary}",
                "Accept": "application/json",
            },
            data=body,
            timeout=120,
        )

    def _add_to_playlist(self, token: str, video_id: str, title: str) -> None:
        wanted = title.strip().casefold()
        data = _json_request(
            API_URL + "/playlists?" + urllib.parse.urlencode({
                "part": "snippet", "mine": "true", "maxResults": "50",
            }),
            token=token,
        )
        items = data.get("items") if isinstance(data.get("items"), list) else []
        playlist_id = ""
        for item in items:
            if not isinstance(item, dict):
                continue
            snippet = item.get("snippet") if isinstance(item.get("snippet"), dict) else {}
            if str(snippet.get("title") or "").strip().casefold() == wanted:
                playlist_id = str(item.get("id") or "")
                break
        if not playlist_id:
            raise YouTubeError(f'No playlist called "{title}" was found on this channel.')
        _json_request(
            API_URL + "/playlistItems?part=snippet",
            method="POST",
            token=token,
            body={
                "snippet": {
                    "playlistId": playlist_id,
                    "resourceId": {"kind": "youtube#video", "videoId": video_id},
                }
            },
        )


def _human_size(size) -> str:
    try:
        size = float(size or 0)
    except (TypeError, ValueError):
        return "0 B"
    if size < 1024 * 1024:
        return f"{size / 1024:.0f} KB"
    if size < 1024 * 1024 * 1024:
        return f"{size / (1024 * 1024):.1f} MB"
    return f"{size / (1024 * 1024 * 1024):.2f} GB"
