/* Upload Board — frontend logic (no frameworks, no network calls except the local server) */
(() => {
  "use strict";

  // ------------------------------------------------------------------ constants
  const STATUSES = [
    { id: "idea", label: "Idea", filter: "Idea" },
    { id: "filming", label: "Filming", filter: "Filming" },
    { id: "editing", label: "Editing", filter: "Editing" },
    { id: "ready", label: "Ready", filter: "Ready" },
    { id: "scheduled", label: "Scheduled", filter: "Scheduled" },
    { id: "published", label: "Published", filter: "Published" },
  ];
  const STATUS_MAP = Object.fromEntries(STATUSES.map((s) => [s.id, s]));
  const DEFAULT_CATEGORIES = [
    "People & Blogs", "Entertainment", "Education", "Howto & Style",
    "Science & Technology", "Gaming", "Music", "Comedy", "Film & Animation",
    "Autos & Vehicles", "Sports", "Travel & Events", "News & Politics",
    "Pets & Animals", "Nonprofits & Activism",
  ];
  const APP_VERSION = "1.5.0"; // keep in sync with app.py VERSION
  const AUDIENCES = [
    { id: "all", label: "Made for all" },
    { id: "kids", label: "Made for kids" },
    { id: "not_kids", label: "Not made for kids" },
  ];
  const AUDIENCE_MAP = Object.fromEntries(AUDIENCES.map((a) => [a.id, a]));
  const THEME_KEY = "uploadboard-theme";
  const LIMITS = { title: 100, caption: 5000, tags: 500 };
  const THUMB_MAX_BYTES = 2 * 1024 * 1024;
  const VIDEO_EXTS = new Set(["mp4", "m4v", "mov", "webm", "mkv", "avi", "flv", "3gp", "mts", "m2ts", "wmv", "mpeg", "mpg"]);
  const THUMB_EXTS = new Set(["jpg", "jpeg", "png", "gif"]);
  const CAPTION_EXTS = new Set(["srt", "vtt", "txt"]);
  const PLAYABLE_EXTS = new Set(["mp4", "m4v", "webm", "mov"]);
  const EDITABLE_FIELDS = [
    "title", "caption", "tags", "status", "shorts", "visibility", "publishAt",
    "playlist", "category", "audience", "notes", "publishedUrl", "channel",
  ];
  // Channels come from channels.json (sent by /api/about as data.channels).
  // The app has no built-in channel names: edit channels.json to make the
  // board yours. Each channel can set its own colours, placeholders, starter
  // tags and caption templates; missing pieces fall back to neutral defaults.
  let CHANNELS = [];
  let CHANNEL_MAP = {};
  const CHANNEL_COLOR_KEYS = ["bg", "fg", "dot", "strong", "tint", "line"];
  const CHANNEL_COLOR_DEFAULT = { bg: "#e8ecff", fg: "#27357a", dot: "#4f63e0", strong: "#27357a", tint: "#f3f5ff", line: "#c4cdf5" };
  const CHANNEL_DARK_DEFAULT = { bg: "#23264a", fg: "#cdd6ff", dot: "#7b96ff", strong: "#3b4fc0", tint: "#181b30", line: "#343b70" };
  const GENERIC_SHORT_TEMPLATE = [
    "[Hook: the surprising question or result in one line]",
    "",
    "[2–3 sentences explaining what is really going on.]",
    "",
    "[Quick question for viewers]? Let me know in the comments!",
    "",
    "#Shorts #YourTopic",
  ].join("\n");
  const CAPTION_TEMPLATE = [
    "[Write a one-line hook here — why should someone watch this?]",
    "",
    "In this video:",
    "00:00 Intro",
    "00:00 ...",
    "00:00 ...",
    "",
    "About this video:",
    "...",
    "",
    "Watch next:",
    "...",
    "",
    "#yourhashtag",
  ].join("\n");

  // ------------------------------------------------------------------ dom refs
  const $ = (id) => document.getElementById(id);
  const els = {
    searchInput: $("searchInput"), openLibraryBtn: $("openLibraryBtn"), newVideoBtn: $("newVideoBtn"),
    themeBtn: $("themeBtn"), syncPcBtn: $("syncPcBtn"), brandSub: $("brandSub"), footPrefix: $("footPrefix"),
    statTotal: $("statTotal"), statReady: $("statReady"), statPublished: $("statPublished"),
    channelTabs: $("channelTabs"), channelDialog: $("channelDialog"), channelChoices: $("channelChoices"),
    channelCancel: $("channelCancel"), channelSkip: $("channelSkip"),
    channelToggle: $("channelToggle"), channelTip: $("channelTip"),
    titleTools: $("titleTools"), titleHint: $("titleHint"), addShortsBtn: $("addShortsBtn"),
    templateMenu: $("templateMenu"),
    thumbRow: document.querySelector(".thumb-row"), ytCard: document.querySelector(".yt-card"),
    ytAvatar: $("ytAvatar"), frameHint: $("frameHint"),
    statusFilters: $("statusFilters"), sortSelect: $("sortSelect"),
    exportCsvLink: $("exportCsvLink"), backupLink: $("backupLink"),
    board: $("board"), emptyState: $("emptyState"), emptyTitle: $("emptyTitle"),
    emptyText: $("emptyText"), emptyAction: $("emptyAction"), emptyActionText: $("emptyActionText"), emptyClear: $("emptyClear"),
    libraryPath: $("libraryPath"), dropOverlay: $("dropOverlay"), importBanner: $("importBanner"),
    importBannerText: $("importBannerText"), importBannerCount: $("importBannerCount"),
    importBannerFile: $("importBannerFile"), importBannerBar: $("importBannerBar"),
    editorDialog: $("editorDialog"), editorBack: $("editorBack"), editorHeading: $("editorHeading"),
    editorStatusBadge: $("editorStatusBadge"), saveState: $("saveState"),
    openFolderBtn: $("openFolderBtn"), duplicateBtn: $("duplicateBtn"), deleteBtn: $("deleteBtn"),
    editorClose: $("editorClose"), editorBody: $("editorBody"),
    clipMeta: $("clipMeta"), clipStage: $("clipStage"), clipEmpty: $("clipEmpty"),
    clipVideo: $("clipVideo"), clipUnplayable: $("clipUnplayable"),
    clipProgress: $("clipProgress"), clipProgressText: $("clipProgressText"), clipProgressBar: $("clipProgressBar"),
    clipActions: $("clipActions"), replaceClipBtn: $("replaceClipBtn"),
    captureFrameBtn: $("captureFrameBtn"), removeClipBtn: $("removeClipBtn"),
    thumbMeta: $("thumbMeta"), thumbDrop: $("thumbDrop"), thumbImg: $("thumbImg"), thumbEmpty: $("thumbEmpty"),
    thumbProgress: $("thumbProgress"), thumbProgressText: $("thumbProgressText"), thumbProgressBar: $("thumbProgressBar"),
    uploadThumbBtn: $("uploadThumbBtn"), frameThumbBtn: $("frameThumbBtn"), removeThumbBtn: $("removeThumbBtn"),
    thumbWarning: $("thumbWarning"),
    readyPill: $("readyPill"), readyList: $("readyList"), readyHint: $("readyHint"), markReadyBtn: $("markReadyBtn"),
    ytThumb: $("ytThumb"), ytThumbFallback: $("ytThumbFallback"), ytDuration: $("ytDuration"),
    ytTitle: $("ytTitle"), ytMeta: $("ytMeta"),
    statusSelect: $("statusSelect"), formatToggle: $("formatToggle"),
    titleInput: $("titleInput"), titleCount: $("titleCount"),
    captionInput: $("captionInput"), captionCount: $("captionCount"), captionTemplateBtn: $("captionTemplateBtn"),
    tagsInput: $("tagsInput"), tagsCount: $("tagsCount"), tagChips: $("tagChips"),
    moreDetails: $("moreDetails"), visibilitySelect: $("visibilitySelect"), publishAtInput: $("publishAtInput"),
    playlistInput: $("playlistInput"), categorySelect: $("categorySelect"), audienceSelect: $("audienceSelect"),
    captionsField: $("captionsField"), uploadCaptionsBtn: $("uploadCaptionsBtn"),
    captionsName: $("captionsName"), removeCaptionsBtn: $("removeCaptionsBtn"),
    publishedUrlInput: $("publishedUrlInput"), watchWrap: $("watchWrap"), watchOnYt: $("watchOnYt"),
    notesInput: $("notesInput"),
    copyTitleBtn: $("copyTitleBtn"), copyCaptionBtn: $("copyCaptionBtn"),
    copyTagsBtn: $("copyTagsBtn"), copyAllBtn: $("copyAllBtn"), studioLink: $("studioLink"),
    uploadHelperBtn: $("uploadHelperBtn"), uploadDialog: $("uploadDialog"), uploadHeading: $("uploadHeading"),
    uploadSub: $("uploadSub"), uploadClose: $("uploadClose"), uploadCloseBtn: $("uploadCloseBtn"),
    uploadResetBtn: $("uploadResetBtn"), uploadSteps: $("uploadSteps"),
    uploadAuto: $("uploadAuto"), uploadAutoState: $("uploadAutoState"), uploadAutoBtn: $("uploadAutoBtn"),
    uploadAutoProgress: $("uploadAutoProgress"), uploadAutoBar: $("uploadAutoBar"), uploadAutoText: $("uploadAutoText"),
    uploadAutoSetup: $("uploadAutoSetup"), uploadAutoSetupText: $("uploadAutoSetupText"),
    uploadAutoSetupBtn: $("uploadAutoSetupBtn"), uploadAutoNote: $("uploadAutoNote"),
    youtubeSettingsBtn: $("youtubeSettingsBtn"), youtubeDialog: $("youtubeDialog"), youtubeClose: $("youtubeClose"),
    youtubeDoneBtn: $("youtubeDoneBtn"), ytClientId: $("ytClientId"), ytClientSecret: $("ytClientSecret"),
    ytSaveBtn: $("ytSaveBtn"), ytSaveState: $("ytSaveState"), ytChannels: $("ytChannels"),
    frameDialog: $("frameDialog"), frameClose: $("frameClose"), frameVideo: $("frameVideo"),
    framePlay: $("framePlay"), frameRange: $("frameRange"), frameTime: $("frameTime"),
    frameCancel: $("frameCancel"), frameCapture: $("frameCapture"),
    clipInput: $("clipInput"), thumbInput: $("thumbInput"), captionsInput: $("captionsInput"),
    toasts: $("toasts"),
  };

  // ------------------------------------------------------------------ state
  const state = {
    videos: [],
    about: null,
    filter: "all",
    channelFilter: "all",
    creatingBox: false,
    search: "",
    sort: "updated",
    activeId: null,
    active: null,
    dirty: false,
    saveTimer: null,
    saving: null,
    uploads: new Map(),        // kind -> XMLHttpRequest
    importing: false,
    importTotal: 0,
    importDone: 0,
    dragDepth: 0,
    frameBusy: false,
    youtube: null,             // /api/youtube/status (PC only)
    uploadTicks: loadUploadTicks(), // box id -> { clip, thumb, title, caption, tags, studio, publish }
    uploadJob: null,           // { id, boxId, timer }
    ytWaitTimer: null,         // polling while a channel waits for Google login
    ytWaitingChannel: "",
  };

  // Ticks in the upload helper are kept in this browser only (PC browser localStorage,
  // or the phone WebView storage). They never touch the library files.
  function loadUploadTicks() {
    try {
      const raw = window.localStorage.getItem("uploadboard-upload-ticks");
      const data = raw ? JSON.parse(raw) : {};
      return data && typeof data === "object" ? data : {};
    } catch (err) { return {}; }
  }

  function saveUploadTicks() {
    try { window.localStorage.setItem("uploadboard-upload-ticks", JSON.stringify(state.uploadTicks || {})); } catch (err) { /* ignore */ }
  }

  function hasTick(boxId, step) {
    return Boolean(boxId && state.uploadTicks[boxId] && state.uploadTicks[boxId][step]);
  }

  function setTick(boxId, step, on = true) {
    if (!boxId) return;
    const current = state.uploadTicks[boxId] && typeof state.uploadTicks[boxId] === "object" ? state.uploadTicks[boxId] : {};
    if (on) current[step] = true;
    else delete current[step];
    if (Object.keys(current).length) state.uploadTicks[boxId] = current;
    else delete state.uploadTicks[boxId];
    saveUploadTicks();
  }

  // ------------------------------------------------------------------ small helpers
  function esc(value) {
    return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    }[ch]));
  }

  function extOf(name) {
    const clean = String(name || "").split("?")[0].split("#")[0];
    const dot = clean.lastIndexOf(".");
    return dot >= 0 ? clean.slice(dot + 1).toLowerCase() : "";
  }

  function formatBytes(bytes) {
    const n = Number(bytes) || 0;
    if (n < 1024) return `${Math.round(n)} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
    return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }

  function formatDuration(seconds) {
    const total = Math.max(0, Math.round(Number(seconds) || 0));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
    return `${m}:${String(s).padStart(2, "0")}`;
  }

  function formatTimePrecise(seconds) {
    const total = Math.max(0, Number(seconds) || 0);
    const m = Math.floor(total / 60);
    const s = total - m * 60;
    return `${m}:${s.toFixed(1).padStart(4, "0")}`;
  }

  function parseDate(value) {
    if (!value) return null;
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  function relativeTime(iso) {
    const d = parseDate(iso);
    if (!d) return "just now";
    const diff = Math.max(0, Date.now() - d.getTime());
    const mins = Math.floor(diff / 60000);
    if (mins < 1) return "just now";
    if (mins < 60) return `${mins}m ago`;
    const hours = Math.floor(mins / 60);
    if (hours < 24) return `${hours}h ago`;
    const days = Math.floor(hours / 24);
    if (days === 1) return "yesterday";
    if (days < 7) return `${days}d ago`;
    const opts = { day: "numeric", month: "short" };
    if (d.getFullYear() !== new Date().getFullYear()) opts.year = "numeric";
    return d.toLocaleDateString(undefined, opts);
  }

  function formatPublishDate(value, short) {
    const d = parseDate(value);
    if (!d) return "";
    const opts = { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" };
    if (!short && d.getFullYear() !== new Date().getFullYear()) opts.year = "numeric";
    return d.toLocaleString(undefined, opts);
  }

  function toHref(raw) {
    const value = String(raw || "").trim();
    if (!value) return "";
    if (/^https?:\/\//i.test(value)) return value;
    if (/^[a-z0-9-]+(\.[a-z0-9-]+)+([/?#].*)?$/i.test(value)) return `https://${value}`;
    return "";
  }

  function safeMediaUrl(url) {
    return typeof url === "string" && url.startsWith("/media/") ? url : "";
  }

  function cleanOneLine(text) {
    return String(text || "").replace(/\s+/g, " ").trim();
  }

  function prettyNameFromFile(filename) {
    const stem = String(filename || "").replace(/\.[^.]+$/, "");
    let name = stem.replace(/[_\-.]+/g, " ").replace(/\s+/g, " ").trim();
    if (!name) return "Untitled video";
    name = name.charAt(0).toUpperCase() + name.slice(1);
    return name.slice(0, LIMITS.title);
  }

  function formatCount(n) {
    return Number(n).toLocaleString("en-US");
  }

  function computeChecklist(meta) {
    const title = String(meta.title || "");
    const caption = String(meta.caption || "");
    return {
      clip: !!meta.video,
      thumb: !!meta.thumbnail,
      title: title.trim().length > 0 && title.length <= LIMITS.title,
      caption: caption.trim().length > 0 && caption.length <= LIMITS.caption,
    };
  }

  function missingCount(meta) {
    return Object.values(computeChecklist(meta)).filter((ok) => !ok).length;
  }

  /** Split "not ready yet" into pieces that are absent vs. pieces that are over the limit. */
  function checklistProblems(meta) {
    const title = String(meta.title || "");
    const caption = String(meta.caption || "");
    const hasTitle = title.trim().length > 0;
    const hasCaption = caption.trim().length > 0;
    const missing = (!meta.video ? 1 : 0) + (!meta.thumbnail ? 1 : 0) + (!hasTitle ? 1 : 0) + (!hasCaption ? 1 : 0);
    const tooLong = (hasTitle && title.length > LIMITS.title ? 1 : 0) + (hasCaption && caption.length > LIMITS.caption ? 1 : 0);
    return { missing, tooLong };
  }

  function checklistFlagText(meta) {
    const { missing, tooLong } = checklistProblems(meta);
    if (!missing && !tooLong) return "Upload-ready";
    const bits = [];
    if (missing) bits.push(`${missing} to add`);
    if (tooLong) bits.push(`${tooLong} too long`);
    return bits.join(" · ");
  }

  function toneFor(id) {
    let hash = 0;
    for (let i = 0; i < id.length; i += 1) hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
    return hash % 4;
  }

  function cleanColor(value) {
    const text = String(value || "").trim();
    return /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(text) ? text : "";
  }

  function channelColors(source, fallback) {
    const out = {};
    for (const key of CHANNEL_COLOR_KEYS) {
      out[key] = cleanColor(source && source[key]) || fallback[key];
    }
    return out;
  }

  function normalizeChannel(raw) {
    if (!raw || typeof raw !== "object") return null;
    const id = String(raw.id || "").trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9_-]{0,31}$/.test(id)) return null;
    const name = String(raw.name || id).trim() || id;
    const shorts = Boolean(raw.shorts);
    const templates = (Array.isArray(raw.templates) ? raw.templates : [])
      .filter((tpl) => tpl && typeof tpl === "object" && String(tpl.text || "").trim())
      .map((tpl, i) => ({
        id: String(tpl.id || `template-${i + 1}`),
        name: String(tpl.name || `Template ${i + 1}`),
        hint: String(tpl.hint || ""),
        text: String(tpl.text),
      }));
    return {
      id,
      name,
      short: String(raw.short || name.slice(0, 1).toUpperCase() || "?").slice(0, 3),
      handle: String(raw.handle || `@${name.replace(/\s+/g, "")}`),
      url: String(raw.url || ""),
      about: String(raw.about || ""),
      blurb: String(raw.blurb || ""),
      tip: String(raw.tip || `${name}: presets are on.`),
      titlePlaceholder: String(raw.titlePlaceholder || (shorts ? "e.g. Why Does This Happen? #Shorts" : "Write a clear, clickable title…")),
      captionPlaceholder: String(raw.captionPlaceholder || (shorts ? "One-line hook → short explanation → question for viewers → hashtags…" : "Start with a one-line hook, then add what viewers will learn, links, timestamps and hashtags…")),
      shorts,
      category: String(raw.category || "People & Blogs"),
      titleSuffix: typeof raw.titleSuffix === "string" ? raw.titleSuffix : (shorts ? " #Shorts" : ""),
      defaultTags: String(raw.defaultTags || ""),
      colors: channelColors(raw, CHANNEL_COLOR_DEFAULT),
      darkColors: channelColors(raw.dark, CHANNEL_DARK_DEFAULT),
      templates,
    };
  }

  function injectChannelStyles() {
    let style = document.getElementById("channelStyles");
    if (!style) {
      style = document.createElement("style");
      style.id = "channelStyles";
      document.head.appendChild(style);
    }
    const vars = (colors) => CHANNEL_COLOR_KEYS.map((k) => `--ch-${k}:${colors[k]};`).join("");
    style.textContent = CHANNELS.map((c) => (
      `.ch-${c.id}{${vars(c.colors)}}\n:root[data-theme="dark"] .ch-${c.id}{${vars(c.darkColors)}}`
    )).join("\n");
  }

  function renderChannelPickers() {
    if (els.channelToggle) {
      els.channelToggle.innerHTML =
        CHANNELS.map((c) => (
          `<button type="button" data-channel="${esc(c.id)}" class="ch-${esc(c.id)}" aria-pressed="false">${esc(c.name)}</button>`
        )).join("") +
        `<button type="button" data-channel="" aria-pressed="false">No channel</button>`;
    }
    if (els.channelChoices) {
      els.channelChoices.innerHTML = CHANNELS.length
        ? CHANNELS.map((c) => (
            `<button type="button" class="channel-choice ch-${esc(c.id)}" data-channel="${esc(c.id)}">` +
            `<span class="channel-choice-mark" aria-hidden="true">${esc(c.short)}</span>` +
            `<span class="channel-choice-text">` +
            `<strong>${esc(c.name)}</strong>` +
            `<span>${esc(c.handle)}</span>` +
            (c.about ? `<em>${esc(c.about)}</em>` : "") +
            (c.blurb ? `<small>${esc(c.blurb)}</small>` : "") +
            `</span></button>`
          )).join("")
        : `<p class="hint">No channels are set up yet. Add one to <code>channels.json</code> and restart Upload Board, or skip and choose later.</p>`;
    }
    if (state.active) renderDerived();
  }

  function setChannels(list) {
    const seen = new Set();
    CHANNELS = [];
    for (const raw of (Array.isArray(list) ? list : [])) {
      const ch = normalizeChannel(raw);
      if (!ch || seen.has(ch.id)) continue;
      seen.add(ch.id);
      CHANNELS.push(ch);
    }
    CHANNEL_MAP = Object.fromEntries(CHANNELS.map((c) => [c.id, c]));
    injectChannelStyles();
    renderChannelPickers();
  }

  function channelOf(meta) {
    return CHANNEL_MAP[meta && meta.channel] || null;
  }

  function channelKey(meta) {
    return CHANNEL_MAP[meta && meta.channel] ? meta.channel : "";
  }

  /** Cover / thumbnail expectations depend on the format: 9:16 for Shorts, 16:9 for long videos. */
  function formatSpec(meta) {
    if (meta && meta.shorts) {
      return {
        short: true, ratio: 9 / 16, tolerance: 0.03, w: 1080, h: 1920,
        dims: "1080 × 1920", meta: "1080 × 1920 (9:16) works best",
      };
    }
    return {
      short: false, ratio: 16 / 9, tolerance: 0.025, w: 1280, h: 720,
      dims: "1280 × 720", meta: "1280 × 720 (16:9) works best",
    };
  }

  function templatesFor(meta) {
    const ch = channelOf(meta);
    if (ch && ch.templates.length) return { channel: ch, templates: ch.templates };
    if (meta && meta.shorts) {
      return {
        channel: ch || null,
        templates: [{ id: "short", name: "Short caption template", hint: "Hook → 2–3 sentence explanation → question for viewers → hashtags", text: GENERIC_SHORT_TEMPLATE }],
      };
    }
    return {
      channel: ch || null,
      templates: [{ id: "long", name: "Long video caption template", hint: "Hook → timestamps → about → hashtags", text: CAPTION_TEMPLATE }],
    };
  }

  function editablePayload(meta) {
    const payload = {};
    for (const field of EDITABLE_FIELDS) payload[field] = meta[field];
    return payload;
  }

  function activeIsUploading() {
    return state.uploads.size > 0;
  }

  // ------------------------------------------------------------------ api
  async function api(path, options = {}) {
    const { method = "GET", body } = options;
    const init = { method, cache: "no-store", headers: {} };
    if (body !== undefined) {
      init.headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(body);
    }
    let res;
    try {
      res = await fetch(path, init);
    } catch (err) {
      throw new Error("Could not reach the local app. Is the Upload Board window still running?");
    }
    let data = null;
    try { data = await res.json(); } catch (err) { data = null; }
    if (!res.ok) throw new Error((data && data.error) || `Request failed (${res.status})`);
    return data;
  }

  // ------------------------------------------------------------------ toasts
  function toast(message, kind = "success", duration) {
    const node = document.createElement("div");
    node.className = `toast ${kind}`;
    const icon = kind === "success" ? "✓" : kind === "error" ? "!" : "i";
    node.innerHTML = `<span class="toast-icon" aria-hidden="true">${icon}</span><span>${esc(message)}</span>`;
    while (els.toasts.children.length >= 4) els.toasts.firstElementChild.remove();
    els.toasts.appendChild(node);
    const remove = () => {
      if (!node.isConnected || node.classList.contains("is-leaving")) return;
      node.classList.add("is-leaving");
      window.setTimeout(() => node.remove(), 220);
    };
    // duration === 0 keeps the toast until it is clicked.
    let timer = null;
    if (duration !== 0) timer = window.setTimeout(remove, duration || (kind === "error" ? 5200 : 3400));
    node.addEventListener("click", () => { if (timer) window.clearTimeout(timer); remove(); });
  }

  // ------------------------------------------------------------------ theme (light / dark)
  function themeIsDark() {
    return document.documentElement.dataset.theme === "dark";
  }

  function updateThemeButton() {
    const dark = themeIsDark();
    const label = dark ? "Switch to light theme" : "Switch to dark theme";
    els.themeBtn.title = label;
    els.themeBtn.setAttribute("aria-label", label);
    els.themeBtn.setAttribute("aria-pressed", String(dark));
  }

  function setTheme(theme, remember = true) {
    const dark = theme === "dark";
    if (dark) document.documentElement.dataset.theme = "dark";
    else document.documentElement.removeAttribute("data-theme");
    if (remember) {
      try { window.localStorage.setItem(THEME_KEY, dark ? "dark" : "light"); } catch (err) { /* ignore */ }
    }
    updateThemeButton();
  }

  function toggleTheme() {
    const next = themeIsDark() ? "light" : "dark";
    setTheme(next);
    toast(next === "dark" ? "Dark theme on. Your choice is remembered on this device." : "Light theme on.", "info");
  }

  // ------------------------------------------------------------------ dashboard
  function renderStats() {
    const total = state.videos.length;
    const ready = state.videos.filter((v) => v.ready).length;
    const published = state.videos.filter((v) => v.status === "published").length;
    els.statTotal.textContent = String(total);
    els.statReady.textContent = String(ready);
    els.statPublished.textContent = String(published);
  }

  function channelFilterDefs() {
    const countFor = (id) => state.videos.filter((v) => channelKey(v) === id).length;
    const defs = [
      { id: "all", label: "All channels", mark: "A", cls: "channel-tab-all", count: state.videos.length },
      ...CHANNELS.map((c) => ({ id: c.id, label: c.name, mark: c.short, cls: `ch-${c.id}`, count: countFor(c.id) })),
    ];
    const unassigned = countFor("");
    if (unassigned > 0 || state.channelFilter === "none") {
      defs.push({ id: "none", label: "No channel", mark: "–", cls: "ch-none", count: unassigned });
    }
    return defs;
  }

  function renderChannelTabs() {
    const defs = channelFilterDefs();
    if (!defs.some((d) => d.id === state.channelFilter)) state.channelFilter = "all";
    const signature = defs.map((d) => `${d.id}:${d.count}`).join("|") + "|" + state.channelFilter;
    if (els.channelTabs.dataset.signature === signature) return;
    els.channelTabs.innerHTML = defs.map((d) => (
      `<button type="button" class="channel-tab ${d.cls}" data-channel-filter="${d.id}" aria-pressed="${state.channelFilter === d.id}">` +
      `<span class="channel-mark" aria-hidden="true">${esc(d.mark)}</span>` +
      `<span>${esc(d.label)}</span><span class="channel-count">${d.count}</span></button>`
    )).join("");
    els.channelTabs.dataset.signature = signature;
  }

  function filterDefs() {
    const counts = { all: state.videos.length };
    for (const s of STATUSES) counts[s.id] = state.videos.filter((v) => v.status === s.id).length;
    return [
      { id: "all", label: "All", count: counts.all },
      ...STATUSES.map((s) => ({ id: s.id, label: s.filter, count: counts[s.id] || 0 })),
    ];
  }

  function renderFilters() {
    const defs = filterDefs();
    const signature = defs.map((d) => `${d.id}:${d.count}`).join("|") + "|" + state.filter;
    if (els.statusFilters.dataset.signature !== signature) {
      els.statusFilters.innerHTML = defs.map((d) => (
        `<button type="button" class="filter-pill" data-filter="${d.id}" aria-pressed="${state.filter === d.id}">` +
        `${esc(d.label)}<span class="count">${d.count}</span></button>`
      )).join("");
      els.statusFilters.dataset.signature = signature;
    }
  }

  function visibleVideos() {
    const tokens = state.search.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const list = state.videos.filter((v) => {
      if (state.filter !== "all" && v.status !== state.filter) return false;
      const chan = channelKey(v);
      if (state.channelFilter === "none") {
        if (chan !== "") return false;
      } else if (state.channelFilter !== "all" && chan !== state.channelFilter) {
        return false;
      }
      if (!tokens.length) return true;
      const ch = CHANNEL_MAP[chan];
      const haystack = [
        v.title, v.caption, v.tags, v.playlist, v.notes, ch ? `${ch.name} ${ch.handle}` : "",
        v.video && v.video.originalName ? v.video.originalName : "",
      ].join(" ").toLowerCase();
      return tokens.every((token) => haystack.includes(token));
    });
    const sorted = list.slice();
    const emptyLast = (a, b) => (a ? 0 : 1) - (b ? 0 : 1);
    if (state.sort === "updated") {
      sorted.sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")));
    } else if (state.sort === "created") {
      sorted.sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
    } else if (state.sort === "title") {
      sorted.sort((a, b) => {
        const at = cleanOneLine(a.title);
        const bt = cleanOneLine(b.title);
        const e = emptyLast(at, bt);
        if (e !== 0) return e;
        return at.localeCompare(bt, undefined, { sensitivity: "base" });
      });
    } else if (state.sort === "publish") {
      sorted.sort((a, b) => {
        const e = emptyLast(a.publishAt, b.publishAt);
        if (e !== 0) return e;
        const c = String(a.publishAt || "").localeCompare(String(b.publishAt || ""));
        if (c !== 0) return c;
        return String(b.updatedAt || "").localeCompare(String(a.updatedAt || ""));
      });
    }
    return sorted;
  }

  function checkChip(label, done) {
    const mark = done
      ? '<svg viewBox="0 0 12 12" width="9" height="9" fill="none" aria-hidden="true"><path d="m2.2 6.2 2.4 2.4 5-5.2" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>'
      : "";
    return `<span class="check-chip${done ? " done" : ""}"><span class="check-dot">${mark}</span>${esc(label)}</span>`;
  }

  function cardHtml(v, index) {
    const title = cleanOneLine(v.title);
    const caption = cleanOneLine(v.caption);
    const checklist = computeChecklist(v);
    const done = Object.values(checklist).filter(Boolean).length;
    const ready = done === 4;
    const status = STATUS_MAP[v.status] || STATUS_MAP.idea;
    const tone = toneFor(v.id);
    const thumbUrl = safeMediaUrl(v.thumbnailUrl);
    const ch = channelOf(v);
    const chClass = ch ? `ch-${ch.id}` : "ch-none";
    const channelChip = ch
      ? `<span class="channel-chip ${chClass}">${esc(ch.name)}</span>`
      : `<span class="channel-chip ch-none">No channel</span>`;

    let thumbHtml = "";
    if (thumbUrl) {
      thumbHtml = `<img src="${esc(thumbUrl)}" alt="" loading="lazy" draggable="false">`;
    } else {
      let phTitle = "No clip yet";
      let phSub = "click to add clip + thumbnail";
      if (v.video && !v.thumbnail) { phTitle = "Clip added"; phSub = "add a thumbnail"; }
      else if (!v.video && v.thumbnail) { phTitle = "Thumbnail added"; phSub = "add the clip"; }
      thumbHtml =
        `<div class="card-placeholder">` +
        `<span class="placeholder-play" aria-hidden="true"><svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor"><path d="M8.5 5.6v12.8L19 12 8.5 5.6Z"/></svg></span>` +
        `<span class="placeholder-text">${esc(phTitle)}</span>` +
        `<span class="placeholder-sub">${esc(phSub)}</span>` +
        `</div>`;
    }

    let footLeft = `Updated ${relativeTime(v.updatedAt)}`;
    let footTitle = "";
    if (v.status === "scheduled" && parseDate(v.publishAt)) {
      footLeft = `Goes live ${formatPublishDate(v.publishAt, true)}`;
      footTitle = formatPublishDate(v.publishAt, false);
    } else if (v.status === "published" && v.publishedUrl) {
      footLeft = "Published";
    }

    return (
      `<article class="video-card tone-${tone}${v.shorts ? " is-short" : ""} ${chClass}" data-id="${esc(v.id)}" tabindex="0" role="button" ` +
      `aria-label="${esc(`Open box: ${title || "Untitled video"}`)}" style="--i:${Math.min(index, 8)}">` +
      `<div class="card-thumb">` +
      thumbHtml +
      `<span class="status-badge status-${esc(status.id)}"><span class="status-dot"></span>${esc(status.label)}</span>` +
      (v.shorts ? `<span class="format-chip">Short</span>` : "") +
      `</div>` +
      `<div class="card-body">` +
      channelChip +
      `<h3 class="card-title${title ? "" : " is-placeholder"}">${esc(title || "Untitled video")}</h3>` +
      `<p class="card-caption${caption ? "" : " is-placeholder"}">${esc(caption || "No caption yet — open this box to write one.")}</p>` +
      `<div class="checks" aria-label="${done} of 4 upload pieces ready">` +
      checkChip("Clip", checklist.clip) + checkChip("Thumb", checklist.thumb) +
      checkChip("Title", checklist.title) + checkChip("Caption", checklist.caption) +
      `</div>` +
      `<div class="card-foot">` +
      `<span class="card-updated" title="${esc(footTitle || footLeft)}">${esc(footLeft)}</span>` +
      (checklist.clip ? `<button class="card-upload" type="button" data-upload="${esc(v.id)}" title="Open the upload helper">Upload</button>` : "") +
      `<span class="card-flag ${ready ? "ready" : "pending"}">${esc(checklistFlagText(v))}</span>` +
      `</div>` +
      `</div>` +
      `</article>`
    );
  }

  function renderBoard() {
    const visible = visibleVideos();
    const total = state.videos.length;
    if (!visible.length) {
      els.board.innerHTML = "";
      els.board.hidden = true;
      els.emptyState.hidden = false;
      const activeChannel = CHANNEL_MAP[state.channelFilter] || null;
      const channelTotal = activeChannel
        ? state.videos.filter((v) => channelKey(v) === activeChannel.id).length
        : -1;
      if (total === 0 || (activeChannel && channelTotal === 0)) {
        if (activeChannel) {
          els.emptyTitle.textContent = `No ${activeChannel.name} boxes yet`;
          els.emptyText.textContent = `Create a box for ${activeChannel.name} — it gets the Short format, the ${activeChannel.category} category, starter tags and its caption template automatically.`;
          els.emptyActionText.textContent = `New ${activeChannel.name} video`;
        } else {
          els.emptyTitle.textContent = "No video boxes yet";
          els.emptyText.textContent = "Create a box for each video you want to upload. Or drop video clips anywhere on this page — each clip gets its own box automatically.";
          els.emptyActionText.textContent = "Create your first box";
        }
        els.emptyAction.hidden = false;
        els.emptyClear.hidden = true;
      } else {
        els.emptyTitle.textContent = "No boxes match";
        els.emptyText.textContent = "Try a different search or clear the filters to see all your videos again.";
        els.emptyAction.hidden = true;
        els.emptyClear.hidden = false;
      }
      return;
    }
    els.emptyState.hidden = true;
    els.emptyClear.hidden = true;
    els.board.hidden = false;
    els.board.innerHTML = visible.map((v, i) => cardHtml(v, i)).join("");
  }

  function renderAll() {
    renderStats();
    renderChannelTabs();
    renderFilters();
    renderBoard();
  }

  async function loadVideos() {
    try {
      const data = await api("/api/videos");
      state.videos = Array.isArray(data.videos) ? data.videos : [];
      if (state.filter !== "all" && !STATUSES.some((s) => s.id === state.filter)) state.filter = "all";
      renderAll();
    } catch (err) {
      toast(err.message, "error");
    }
  }

  async function loadAbout() {
    try {
      const data = await api("/api/about");
      state.about = data;
      setChannels(data.channels);
      renderAll();
      const offline = Boolean(data.offline);
      els.syncPcBtn.hidden = !offline;
      els.openLibraryBtn.hidden = offline;
      els.openFolderBtn.hidden = offline;
      const youtubeReady = Boolean(data.youtube && data.local && !offline);
      if (els.youtubeSettingsBtn) els.youtubeSettingsBtn.hidden = !youtubeReady;
      // The phone WebView opens YouTube links in the real browser; target=_blank
      // popups do not work there, so use the same tab.
      if (els.studioLink) els.studioLink.target = offline ? "_self" : "_blank";
      if (youtubeReady) {
        loadYoutubeStatus().then(() => {
          if (els.uploadDialog.open) renderUploadHelper();
          if (els.youtubeDialog.open) renderYoutubeDialog();
        });
      }
      if (els.brandSub) els.brandSub.textContent = offline ? "saved on this phone" : "one box per video";
      if (els.footPrefix) els.footPrefix.textContent = offline ? "Saved on this phone in " : "Saved in ";
      if (data.version && data.version !== APP_VERSION) {
        // The black window is still running an older copy of app.py. Static
        // files come from disk, so the page looks new while the old server
        // silently drops new fields (channel, audience). Say so clearly.
        toast(
          `The Upload Board server is still version ${data.version}, but this page is ${APP_VERSION}. Close the black Upload Board window, then start it again. Saving the channel and audience will not work until you restart.`,
          "error",
          0
        );
      }
      const libPath = data.library || "library";
      els.libraryPath.textContent = libPath;
      els.libraryPath.title = libPath;
      const categories = Array.isArray(data.categories) && data.categories.length ? data.categories : DEFAULT_CATEGORIES;
      els.categorySelect.innerHTML = categories.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join("");
    } catch (err) {
      els.categorySelect.innerHTML = DEFAULT_CATEGORIES.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join("");
      els.libraryPath.textContent = "library folder";
    }
  }

  // ------------------------------------------------------------------ editor: state & saving
  function setSaveState(kind) {
    const labels = { saved: "Saved", saving: "Saving…", dirty: "Unsaved changes", error: "Save failed — retry" };
    const classes = { saved: "is-saved", saving: "is-saving", dirty: "is-dirty", error: "is-error" };
    els.saveState.textContent = labels[kind] || "";
    els.saveState.className = `save-state ${classes[kind] || ""}`.trim();
  }

  function hasAdvancedSettings(meta) {
    const ch = channelOf(meta);
    const defaultCategory = ch ? ch.category : "People & Blogs";
    return Boolean(
      meta.playlist || meta.publishAt || meta.captions || meta.publishedUrl || meta.notes ||
      (meta.audience && meta.audience !== "all") || (meta.visibility && meta.visibility !== "private") ||
      (meta.category && meta.category !== defaultCategory)
    );
  }

  function closeChannelDialog() {
    if (els.channelDialog.open) els.channelDialog.close();
  }

  async function openEditor(id) {
    if (!id) return;
    if (els.editorDialog.open && state.activeId === id) return;
    if (state.saving) { try { await state.saving; } catch (err) { /* handled in saveNow */ } }
    if (state.activeId && state.activeId !== id) {
      if (activeIsUploading()) { abortUploads(); toast("Upload cancelled.", "info"); }
      if (els.frameDialog.open) closeFramePicker();
    }
    let meta;
    try {
      meta = await api(`/api/videos/${encodeURIComponent(id)}`);
    } catch (err) {
      toast(`Could not open that box: ${err.message}`, "error");
      await loadVideos();
      return;
    }
    state.activeId = meta.id;
    state.active = meta;
    state.dirty = false;
    if (state.saveTimer) { clearTimeout(state.saveTimer); state.saveTimer = null; }
    els.moreDetails.open = hasAdvancedSettings(meta);
    els.templateMenu.hidden = true;
    resetProgressUi();
    renderEditor();
    if (!els.editorDialog.open) {
      els.editorDialog.showModal();
      document.body.classList.add("modal-open");
    }
    els.editorBody.scrollTop = 0;
    setSaveState("saved");
    if (!String(meta.title || "").trim()) {
      window.setTimeout(() => {
        if (state.activeId === id) els.titleInput.focus();
      }, 70);
    }
  }

  function stopClipVideo() {
    try { els.clipVideo.pause(); } catch (err) { /* ignore */ }
    els.clipVideo.removeAttribute("src");
    els.clipVideo.removeAttribute("poster");
    delete els.clipVideo.dataset.rev;
    delete els.clipVideo.dataset.srcUrl;
    try { els.clipVideo.load(); } catch (err) { /* ignore */ }
  }

  function resetProgressUi() {
    for (const key of ["clip", "thumb"]) {
      els[`${key}Progress`].hidden = true;
      els[`${key}ProgressBar`].style.width = "0%";
    }
    els.clipStage.classList.remove("dragover");
    els.thumbDrop.classList.remove("dragover");
    els.clipVideo.hidden = true;
    els.clipVideo.removeAttribute("src");
    delete els.clipVideo.dataset.rev;
    delete els.clipVideo.dataset.srcUrl;
    els.thumbImg.removeAttribute("src");
    delete els.thumbImg.dataset.srcUrl;
    els.ytThumb.removeAttribute("src");
    delete els.ytThumb.dataset.srcUrl;
  }

  async function closeEditor() {
    if (!els.editorDialog.open) return;
    if (els.uploadDialog.open) els.uploadDialog.close();
    if (activeIsUploading()) {
      if (!window.confirm("A file is still uploading. Close this box and cancel the upload?")) return;
      abortUploads();
      toast("Upload cancelled.", "info");
    }
    if (els.frameDialog.open) closeFramePicker(true);
    if (state.activeId) {
      await saveNow();
      if (state.dirty) {
        toast("Your latest edits are not saved yet. Check the message above and try again.", "error");
        return;
      }
    }
    const previousId = state.activeId;
    state.activeId = null;
    state.active = null;
    state.dirty = false;
    els.templateMenu.hidden = true;
    if (state.saveTimer) { clearTimeout(state.saveTimer); state.saveTimer = null; }
    stopClipVideo();
    els.clipEmpty.hidden = false;
    els.clipMeta.textContent = "No clip yet";
    els.editorDialog.close();
    document.body.classList.remove("modal-open");
    if (previousId) await loadVideos();
  }

  async function saveNow() {
    if (!state.activeId) return;
    if (state.saveTimer) { clearTimeout(state.saveTimer); state.saveTimer = null; }
    if (state.saving) {
      try { await state.saving; } catch (err) { /* handled in saveNow */ }
      if (!state.activeId || !state.dirty) return;
    }
    if (!state.dirty) return;

    const id = state.activeId;
    const payload = editablePayload(state.active);
    state.dirty = false;
    setSaveState("saving");

    let p = null;
    p = (async () => {
      try {
        const meta = await api(`/api/videos/${encodeURIComponent(id)}`, { method: "PUT", body: payload });
        if (state.activeId === id) {
          state.active.updatedAt = meta.updatedAt;
          if (!state.dirty) setSaveState("saved");
        }
      } catch (err) {
        if (state.activeId === id) {
          state.dirty = true;
          setSaveState("error");
        }
        toast(`Couldn't save: ${err.message}`, "error");
      } finally {
        if (state.saving === p) state.saving = null;
      }
    })();
    state.saving = p;
    await p;

    // If more edits arrived while that request was running, save them too.
    if (state.activeId === id && state.dirty && !state.saveTimer) {
      await saveNow();
    }
  }

  function scheduleSave(immediate) {
    if (!state.activeId) return;
    state.dirty = true;
    if (immediate) {
      if (state.saveTimer) { clearTimeout(state.saveTimer); state.saveTimer = null; }
      saveNow();
      return;
    }
    setSaveState("dirty");
    if (state.saveTimer) clearTimeout(state.saveTimer);
    state.saveTimer = window.setTimeout(() => {
      state.saveTimer = null;
      saveNow();
    }, 650);
  }

  function updateField(field, value, immediate) {
    if (!state.active) return;
    if (state.active[field] === value) return;
    state.active[field] = value;
    renderDerived();
    scheduleSave(Boolean(immediate));
  }

  function setCategory(value) {
    const val = value || "People & Blogs";
    const exists = Array.from(els.categorySelect.options).some((o) => o.value === val);
    if (!exists) {
      const opt = document.createElement("option");
      opt.value = val;
      opt.textContent = val;
      els.categorySelect.appendChild(opt);
    }
    els.categorySelect.value = val;
  }

  // ------------------------------------------------------------------ editor: rendering
  function renderEditor() {
    const m = state.active;
    if (!m) return;
    els.titleInput.value = m.title || "";
    els.captionInput.value = m.caption || "";
    els.tagsInput.value = m.tags || "";
    els.statusSelect.value = STATUS_MAP[m.status] ? m.status : "idea";
    els.visibilitySelect.value = m.visibility || "private";
    els.publishAtInput.value = m.publishAt || "";
    els.playlistInput.value = m.playlist || "";
    setCategory(m.category);
    els.audienceSelect.value = AUDIENCE_MAP[m.audience] ? m.audience : "all";
    els.publishedUrlInput.value = m.publishedUrl || "";
    els.notesInput.value = m.notes || "";
    els.clipInput.value = "";
    els.thumbInput.value = "";
    els.captionsInput.value = "";
    for (const btn of els.formatToggle.querySelectorAll("button")) {
      const on = (btn.dataset.shorts === "true") === Boolean(m.shorts);
      btn.classList.toggle("active", on);
      btn.setAttribute("aria-pressed", String(on));
    }
    renderClip();
    renderThumb();
    renderCaptions();
    renderDerived();
  }

  function renderClip() {
    const m = state.active;
    if (!m) return;
    const v = m.video;
    const ext = v ? extOf(v.filename) : "";
    const canTry = Boolean(v) && PLAYABLE_EXTS.has(ext);
    els.clipProgress.hidden = true;

    if (!v) {
      els.clipMeta.textContent = "No clip yet";
      els.clipMeta.title = "";
      els.clipEmpty.hidden = false;
      els.clipUnplayable.hidden = true;
      els.clipActions.hidden = true;
      els.clipVideo.hidden = true;
      stopClipVideo();
      els.replaceClipBtn.disabled = false;
      els.removeClipBtn.disabled = false;
      els.captureFrameBtn.disabled = false;
      return;
    }

    els.clipEmpty.hidden = true;
    els.clipActions.hidden = false;
    const metaText = `${v.originalName || v.filename} · ${formatBytes(v.size)}${v.duration ? ` · ${formatDuration(v.duration)}` : ""}`;
    els.clipMeta.textContent = metaText;
    els.clipMeta.title = metaText;
    els.captureFrameBtn.hidden = !canTry;
    els.frameThumbBtn.hidden = !canTry;

    if (canTry) {
      els.clipUnplayable.hidden = true;
      els.clipVideo.hidden = false;
      const rev = String(v.rev || 0);
      if (els.clipVideo.dataset.rev !== rev || els.clipVideo.dataset.srcUrl !== m.videoUrl) {
        els.clipVideo.dataset.rev = rev;
        els.clipVideo.dataset.srcUrl = m.videoUrl;
        els.clipVideo.src = m.videoUrl;
        try { els.clipVideo.load(); } catch (err) { /* ignore */ }
      }
      if (m.thumbnailUrl) els.clipVideo.setAttribute("poster", m.thumbnailUrl);
      else els.clipVideo.removeAttribute("poster");
    } else {
      els.clipVideo.hidden = true;
      els.clipUnplayable.hidden = false;
      stopClipVideo();
    }

    els.replaceClipBtn.disabled = state.uploads.has("video");
    els.removeClipBtn.disabled = state.uploads.has("video");
    els.captureFrameBtn.disabled = state.uploads.has("video");
    els.frameThumbBtn.disabled = state.uploads.has("video") || state.uploads.has("thumbnail");
  }

  function renderThumb() {
    const m = state.active;
    if (!m) return;
    const t = m.thumbnail;
    const spec = formatSpec(m);
    els.thumbProgress.hidden = true;

    if (t) {
      els.thumbEmpty.hidden = true;
      els.thumbImg.hidden = false;
      els.removeThumbBtn.hidden = false;
      if (els.thumbImg.dataset.srcUrl !== m.thumbnailUrl) {
        els.thumbImg.dataset.srcUrl = m.thumbnailUrl;
        els.thumbImg.src = m.thumbnailUrl;
      }
      const w = Number(t.w) || 0;
      const h = Number(t.h) || 0;
      const metaText = `${w && h ? `${w} × ${h} · ` : ""}${formatBytes(t.size)}`;
      els.thumbMeta.textContent = metaText;
      els.thumbMeta.title = metaText;

      const warnings = [];
      if (Number(t.size) > THUMB_MAX_BYTES) {
        warnings.push(`It is ${formatBytes(t.size)} — YouTube's limit is 2 MB, so it may be rejected.`);
      }
      if (w && h) {
        if (spec.short) {
          if (Math.abs(w / h - spec.ratio) > spec.tolerance) warnings.push("It is not 9:16 — your Shorts covers are vertical, so a wide image may get cropped.");
        } else if (Math.abs(w / h - spec.ratio) > spec.tolerance) {
          warnings.push("It is not 16:9, so YouTube may crop it or add bars.");
        }
        if (w < spec.w || h < spec.h) warnings.push(`It is smaller than ${spec.dims}, so it may look blurry.`);
      }
      if (warnings.length) {
        els.thumbWarning.textContent = `Heads up: ${warnings.join(" ")}`;
        els.thumbWarning.hidden = false;
      } else {
        els.thumbWarning.hidden = true;
      }
    } else {
      els.thumbEmpty.hidden = false;
      els.thumbImg.hidden = true;
      els.thumbImg.removeAttribute("src");
      delete els.thumbImg.dataset.srcUrl;
      els.removeThumbBtn.hidden = true;
      els.thumbMeta.textContent = spec.meta;
      els.thumbMeta.title = "";
      els.thumbWarning.hidden = true;
    }

    // Keep the clip poster in sync with the thumbnail.
    const playable = m.video && PLAYABLE_EXTS.has(extOf(m.video.filename));
    if (playable) {
      if (m.thumbnailUrl) els.clipVideo.setAttribute("poster", m.thumbnailUrl);
      else els.clipVideo.removeAttribute("poster");
      els.frameThumbBtn.hidden = false;
      els.frameThumbBtn.disabled = state.uploads.has("video") || state.uploads.has("thumbnail");
    } else {
      els.frameThumbBtn.hidden = true;
    }

    els.uploadThumbBtn.disabled = state.uploads.has("thumbnail");
    els.removeThumbBtn.disabled = state.uploads.has("thumbnail");
  }

  function renderCaptions() {
    const m = state.active;
    if (!m) return;
    const c = m.captions;
    els.captionsName.textContent = c ? `${c.originalName || c.filename} · ${formatBytes(c.size)}` : "No file";
    els.removeCaptionsBtn.hidden = !c;
    els.uploadCaptionsBtn.textContent = c ? "Replace subtitles" : "Choose .srt / .vtt";
    els.uploadCaptionsBtn.disabled = state.uploads.has("captions");
    els.removeCaptionsBtn.disabled = state.uploads.has("captions");
  }

  function setCounter(el, length, limit) {
    el.textContent = `${formatCount(length)} / ${formatCount(limit)}`;
    el.classList.toggle("warn", length > limit);
    el.classList.toggle("near", length <= limit && length >= limit * 0.9);
  }

  function renderTagChips() {
    const parts = String(state.active.tags || "").split(",").map((s) => s.trim()).filter(Boolean);
    if (!parts.length) {
      els.tagChips.innerHTML = "";
      return;
    }
    const shown = parts.slice(0, 10).map((tag) => `<span class="tag-chip">${esc(tag)}</span>`).join("");
    const more = parts.length > 10 ? `<span class="tag-more">+${parts.length - 10} more</span>` : "";
    els.tagChips.innerHTML = shown + more;
  }

  function readyRow(stateName, icon, title, detail) {
    return (
      `<li class="ready-row ${stateName}">` +
      `<span class="ready-icon" aria-hidden="true">${esc(icon)}</span>` +
      `<div><strong>${esc(title)}</strong><span>${esc(detail)}</span></div>` +
      `</li>`
    );
  }

  function renderReady() {
    const m = state.active;
    const check = computeChecklist(m);
    const done = Object.values(check).filter(Boolean).length;
    const allReady = done === 4;
    const rows = [];

    if (m.video) {
      rows.push(readyRow("done", "✓", "Clip", `${m.video.originalName || m.video.filename} · ${formatBytes(m.video.size)}`));
    } else {
      rows.push(readyRow("missing", "", "Clip", "Add the video file for this upload."));
    }

    if (m.thumbnail) {
      const t = m.thumbnail;
      const dims = t.w && t.h ? `${t.w} × ${t.h} · ` : "";
      const origin = t.source === "frame" ? "from a video frame" : "uploaded image";
      rows.push(readyRow("done", "✓", "Thumbnail", `${dims}${formatBytes(t.size)} · ${origin}`));
    } else {
      rows.push(readyRow("missing", "", "Thumbnail", "Upload an image or grab a frame from the clip."));
    }

    const title = String(m.title || "");
    if (!title.trim()) {
      rows.push(readyRow("missing", "", "Title", "Write a clear title (up to 100 characters)."));
    } else if (title.length > LIMITS.title) {
      rows.push(readyRow("warn", "!", "Title", `${formatCount(title.length)} characters — YouTube allows 100. Shorten it a little.`));
    } else {
      rows.push(readyRow("done", "✓", "Title", `${formatCount(title.length)} / 100 characters`));
    }

    const caption = String(m.caption || "");
    if (!caption.trim()) {
      rows.push(readyRow("missing", "", "Caption", "Write the description that goes under your video."));
    } else if (caption.length > LIMITS.caption) {
      rows.push(readyRow("warn", "!", "Caption", `${formatCount(caption.length)} characters — YouTube allows 5,000.`));
    } else {
      rows.push(readyRow("done", "✓", "Caption", `${formatCount(caption.length)} / 5,000 characters`));
    }

    const tags = String(m.tags || "");
    const tagItems = tags.split(",").map((s) => s.trim()).filter(Boolean);
    if (!tagItems.length) {
      rows.push(readyRow("optional", "+", "Tags", "Optional — a few tags help people find your video."));
    } else if (tags.length > LIMITS.tags) {
      rows.push(readyRow("warn", "!", "Tags", `${formatCount(tags.length)} characters — YouTube allows 500. Remove a few.`));
    } else {
      const word = tagItems.length === 1 ? "tag" : "tags";
      rows.push(readyRow("done", "✓", "Tags", `${tagItems.length} ${word} · ${formatCount(tags.length)} / 500 characters`));
    }

    const problems = allReady ? { missing: 0, tooLong: 0 } : checklistProblems(m);
    els.readyList.innerHTML = rows.join("");
    if (allReady) {
      els.readyPill.textContent = "Upload-ready";
    } else {
      const bits = [];
      if (problems.missing) bits.push(`${problems.missing} missing`);
      if (problems.tooLong) bits.push(`${problems.tooLong} too long`);
      els.readyPill.textContent = bits.join(" · ") || "Not ready yet";
    }
    els.readyPill.classList.toggle("is-ok", allReady);

    const status = m.status;
    const link = toHref(m.publishedUrl);
    let hint = "";
    let showMarkReady = false;

    if (allReady) {
      if (status === "idea" || status === "filming" || status === "editing") {
        hint = "Everything YouTube needs is in this box. Move it to Ready when you are done.";
        showMarkReady = true;
      } else if (status === "ready") {
        hint = "Upload-ready. Open YouTube Studio, upload the clip, then copy the title, caption and tags.";
      } else if (status === "scheduled") {
        hint = parseDate(m.publishAt)
          ? `Ready and scheduled for ${formatPublishDate(m.publishAt, false)}.`
          : "Scheduled — add a publish date in More YouTube settings.";
      } else if (status === "published") {
        hint = link ? "Published — nice work." : "Published. Paste the YouTube link in More settings to keep it with this box.";
      }
    } else if (status === "published") {
      hint = link ? "Published — nice work." : "Published. Paste the YouTube link in More settings to keep it with this box.";
    } else if (problems.tooLong && !problems.missing) {
      hint = "Almost there — shorten the items marked above to fit YouTube's limits. Tags are optional.";
    } else if (problems.tooLong) {
      hint = "Add what is missing and shorten what is too long above. Tags are optional.";
    } else {
      hint = "Add the missing items above to make this box upload-ready. Tags are optional.";
    }
    els.readyHint.textContent = hint;
    els.markReadyBtn.hidden = !showMarkReady;
  }

  function renderYtPreview() {
    const m = state.active;
    if (m.thumbnailUrl) {
      if (els.ytThumb.dataset.srcUrl !== m.thumbnailUrl) {
        els.ytThumb.dataset.srcUrl = m.thumbnailUrl;
        els.ytThumb.src = m.thumbnailUrl;
      }
      els.ytThumb.hidden = false;
      els.ytThumbFallback.hidden = true;
    } else {
      els.ytThumb.hidden = true;
      els.ytThumb.removeAttribute("src");
      delete els.ytThumb.dataset.srcUrl;
      els.ytThumbFallback.hidden = false;
    }
    const titleText = cleanOneLine(m.title);
    els.ytTitle.textContent = titleText || "Your title will show here";
    els.ytTitle.classList.toggle("is-placeholder", !titleText);
    const ch = channelOf(m);
    els.ytAvatar.textContent = ch ? ch.short : "Y";
    els.ytAvatar.className = `yt-avatar ${ch ? `ch-${ch.id}` : "ch-none"}`;
    els.ytMeta.textContent = `${ch ? ch.handle : "Your channel"} · ${m.shorts ? "#Shorts · " : ""}Just now`;
    const duration = m.video && Number(m.video.duration) > 0 ? formatDuration(m.video.duration) : "";
    if (duration && !m.shorts) {
      els.ytDuration.textContent = duration;
      els.ytDuration.hidden = false;
    } else {
      els.ytDuration.hidden = true;
    }
  }

  function renderTitleHelper() {
    const m = state.active;
    if (!m) return;
    const ch = channelOf(m);
    const title = String(m.title || "").trim();
    const wantsShorts = Boolean(m.shorts);
    els.titleInput.placeholder = ch
      ? ch.titlePlaceholder
      : (wantsShorts ? "e.g. Why Does This Happen? #Shorts" : "Write a clear, clickable title…");
    els.captionInput.placeholder = ch
      ? ch.captionPlaceholder
      : (wantsShorts
        ? "One-line hook → short explanation → question for viewers → hashtags…"
        : "Start with a one-line hook, then add what viewers will learn, links, timestamps and hashtags…");

    let hint = "";
    let showBtn = false;
    let good = false;
    if (wantsShorts) {
      if (!title) {
        hint = "Shorts tip: end your title with #Shorts, like your other Shorts.";
      } else if (!/#shorts\b/i.test(title)) {
        hint = ch
          ? `Shorts tip: your other ${ch.name} titles end with #Shorts.`
          : "Shorts tip: add #Shorts at the end of the title.";
        showBtn = true;
      } else {
        hint = "Nice — #Shorts is in the title.";
        good = true;
      }
    }
    els.titleHint.textContent = hint;
    els.addShortsBtn.hidden = !showBtn;
    els.titleTools.hidden = !hint;
    els.titleTools.classList.toggle("is-good", good);
  }

  function renderFormatUi() {
    const m = state.active;
    if (!m) return;
    const short = Boolean(m.shorts);
    els.thumbRow.classList.toggle("is-short", short);
    els.ytCard.classList.toggle("is-short", short);
    els.frameDialog.classList.toggle("is-short", short);
    renderThumb();
  }

  function renderTemplateButton() {
    const m = state.active;
    if (!m) return;
    const ch = channelOf(m);
    els.captionTemplateBtn.textContent = ch ? `Insert ${ch.name} caption template` : "Insert caption template";
    const key = ch ? ch.id : (m.shorts ? "short" : "long");
    if (els.templateMenu.dataset.channel !== key) els.templateMenu.hidden = true;
    els.templateMenu.dataset.channel = key;
  }

  function renderDerived() {
    const m = state.active;
    if (!m) return;
    const status = STATUS_MAP[m.status] || STATUS_MAP.idea;
    els.editorStatusBadge.className = `status-badge status-${status.id}`;
    els.editorStatusBadge.innerHTML = `<span class="status-dot"></span>${esc(STATUS_MAP[m.status] ? status.label : "Idea")}`;

    const ch = channelOf(m);
    for (const btn of els.formatToggle.querySelectorAll("button")) {
      const on = (btn.dataset.shorts === "true") === Boolean(m.shorts);
      btn.classList.toggle("active", on);
      btn.setAttribute("aria-pressed", String(on));
    }
    for (const btn of els.channelToggle.querySelectorAll("button")) {
      const on = (btn.dataset.channel || "") === (ch ? ch.id : "");
      btn.classList.toggle("active", on);
      btn.setAttribute("aria-pressed", String(on));
    }
    els.channelTip.textContent = ch
      ? ch.tip
      : "No channel yet — pick one and this box gets its Short format, category, starter tags, caption template and #Shorts title helper.";

    setCounter(els.titleCount, String(m.title || "").length, LIMITS.title);
    setCounter(els.captionCount, String(m.caption || "").length, LIMITS.caption);
    setCounter(els.tagsCount, String(m.tags || "").length, LIMITS.tags);
    renderTagChips();
    renderReady();
    renderYtPreview();
    renderTitleHelper();
    renderFormatUi();
    renderTemplateButton();

    const href = toHref(m.publishedUrl);
    els.watchWrap.hidden = !href;
    if (href) els.watchOnYt.href = href;
    else els.watchOnYt.removeAttribute("href");
  }

  function setChannel(channelId) {
    const m = state.active;
    if (!m) return;
    const id = CHANNEL_MAP[channelId] ? channelId : "";
    if ((m.channel || "") === id) return;
    const oldCh = channelOf(m);
    const next = CHANNEL_MAP[id] || null;
    m.channel = id;
    const notes = [];
    if (next) {
      m.shorts = Boolean(next.shorts);
      if (next.shorts) notes.push("Short format");
      const genericCats = new Set(["", "People & Blogs"]);
      if (oldCh) genericCats.add(oldCh.category);
      if (genericCats.has(m.category || "People & Blogs") && m.category !== next.category) {
        m.category = next.category;
        notes.push(`${next.category} category`);
      }
      if (!String(m.tags || "").trim() && next.defaultTags) {
        m.tags = next.defaultTags;
        notes.push("starter tags");
      }
    }
    els.tagsInput.value = m.tags || "";
    setCategory(m.category);
    els.templateMenu.hidden = true;
    renderDerived();
    scheduleSave(true);
    if (next) toast(`${next.name} selected${notes.length ? ` — ${notes.join(" + ")} added` : ""}.`, "success");
    else toast("Channel cleared. Format, category and tags were left as they are.", "info");
  }

  function addShortsToTitle() {
    const m = state.active;
    if (!m) return;
    const ch = channelOf(m);
    let title = String(m.title || "").trimEnd();
    if (!title) {
      els.titleInput.focus();
      toast("Write the title first, then add #Shorts.", "info");
      return;
    }
    if (/#shorts\b/i.test(title)) return;
    const suffix = (ch && ch.titleSuffix) || " #Shorts";
    let next = `${title}${suffix}`;
    if (next.length > LIMITS.title) {
      const room = LIMITS.title - suffix.length;
      next = `${title.slice(0, Math.max(0, room)).trimEnd()}${suffix}`;
      toast("Shortened the title a little so #Shorts still fits in 100 characters.", "info");
    }
    els.titleInput.value = next;
    updateField("title", next, false);
    els.titleInput.focus();
  }

  // ------------------------------------------------------------------ editor: text actions
  function chooseTemplate() {
    const m = state.active;
    if (!m) return;
    const { channel, templates } = templatesFor(m);
    if (templates.length === 1) {
      applyCaptionTemplate(templates[0]);
      return;
    }
    if (!els.templateMenu.hidden) {
      els.templateMenu.hidden = true;
      return;
    }
    const heading = channel ? `Choose a ${channel.name} caption template` : "Choose a caption template";
    els.templateMenu.innerHTML =
      `<strong>${esc(heading)}</strong>` +
      templates.map((t) => (
        `<button type="button" role="menuitem" data-template="${esc(t.id)}">` +
        `${esc(t.name)}<small>${esc(t.hint || "")}</small></button>`
      )).join("");
    els.templateMenu.dataset.channel = channel ? channel.id : (m.shorts ? "short" : "long");
    els.templateMenu.hidden = false;
  }

  function applyCaptionTemplate(tpl) {
    const m = state.active;
    if (!m || !tpl) return;
    const existing = String(m.caption || "");
    if (existing.trim() && !window.confirm("Replace your current caption with the template?")) return;
    els.templateMenu.hidden = true;
    els.captionInput.value = tpl.text;
    updateField("caption", tpl.text, false);
    els.captionInput.focus();
    const start = tpl.text.indexOf("[");
    const end = start >= 0 ? tpl.text.indexOf("]", start) : -1;
    try {
      if (start >= 0 && end > start) els.captionInput.setSelectionRange(start, end + 1);
      else els.captionInput.setSelectionRange(0, 0);
    } catch (err) { /* ignore */ }
    toast(`${tpl.name} template inserted — replace the [bracketed] parts.`, "info");
  }

  async function copyText(text, label) {
    if (!String(text || "").trim()) {
      toast(`${label} is empty — write it first.`, "info");
      return false;
    }
    let ok = false;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        ok = true;
      }
    } catch (err) { ok = false; }
    if (!ok) {
      try {
        const area = document.createElement("textarea");
        area.value = text;
        area.setAttribute("readonly", "");
        area.style.position = "fixed";
        area.style.top = "-1000px";
        area.style.opacity = "0";
        document.body.appendChild(area);
        area.select();
        ok = document.execCommand("copy");
        area.remove();
      } catch (err) { ok = false; }
    }
    if (ok) toast(`${label} copied. Paste it into YouTube Studio.`, "success");
    else toast(`Couldn't copy automatically. Select the text and press Ctrl+C.`, "error");
    return ok;
  }

  function copySummary() {
    const m = state.active;
    if (!m) return;
    const parts = [];
    const ch = channelOf(m);
    parts.push(`TITLE:\n${m.title || ""}`);
    parts.push(`CAPTION:\n${m.caption || ""}`);
    parts.push(`TAGS:\n${m.tags || ""}`);
    if (ch) parts.push(`CHANNEL: ${ch.name}`);
    parts.push(`FORMAT: ${m.shorts ? "Short (vertical)" : "Long video"}`);
    parts.push(`AUDIENCE: ${(AUDIENCE_MAP[m.audience] || AUDIENCE_MAP.all).label}`);
    if (m.visibility) parts.push(`VISIBILITY: ${m.visibility}`);
    if (m.publishAt) parts.push(`PUBLISH AT: ${m.publishAt}`);
    if (m.playlist) parts.push(`PLAYLIST: ${m.playlist}`);
    copyText(parts.join("\n\n"), "Summary");
  }

  // ------------------------------------------------------------------ upload helper
  const CHECK_SVG = '<svg viewBox="0 0 12 12" width="11" height="11" fill="none" aria-hidden="true"><path d="m2.2 6.2 2.4 2.4 5-5.2" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

  function isPhoneBridge() {
    return Boolean(window.UploadBoardAndroid);
  }

  function youtubeAvailable() {
    const about = state.about;
    return Boolean(about && about.youtube && about.local && !about.offline);
  }

  function setTickAndRefresh(boxId, step, on = true) {
    setTick(boxId, step, on);
    if (els.uploadDialog.open) renderUploadHelper();
  }

  function downloadAsset(kind) {
    const m = state.active;
    if (!m) return;
    const asset = m[kind];
    const url = m[`${kind}Url`];
    const label = kind === "video" ? "Clip" : "Thumbnail";
    if (!asset || !url) { toast(`No ${label.toLowerCase()} in this box yet.`, "info"); return; }
    const a = document.createElement("a");
    a.href = url;
    a.download = asset.originalName || asset.filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTickAndRefresh(m.id, kind === "video" ? "clip" : "thumb");
    toast(`${label} saved to your Downloads folder.`, "success");
  }

  function shareAsset(kind) {
    const m = state.active;
    if (!m) return;
    if (isPhoneBridge() && typeof window.UploadBoardAndroid.shareAsset === "function") {
      try {
        window.UploadBoardAndroid.shareAsset(m.id, kind);
        setTickAndRefresh(m.id, kind === "video" ? "clip" : "thumb");
        toast(kind === "video" ? "Pick YouTube in the share menu — the clip opens ready to upload." : "Pick where to send the thumbnail image.", "info", 5000);
        return;
      } catch (err) { /* fall through to download */ }
    }
    downloadAsset(kind);
  }

  function saveAssetToDevice(kind) {
    const m = state.active;
    if (!m) return;
    if (isPhoneBridge() && typeof window.UploadBoardAndroid.saveAsset === "function") {
      let message = "";
      try { message = String(window.UploadBoardAndroid.saveAsset(m.id, kind) || ""); } catch (err) { message = ""; }
      if (message) {
        const failed = /could not|failed|missing|not found|not in this box|no clip|no thumbnail/i.test(message);
        toast(message, failed ? "error" : "success", 5000);
        if (!failed) setTickAndRefresh(m.id, kind === "video" ? "clip" : "thumb");
        return;
      }
    }
    downloadAsset(kind);
  }

  async function openUploadHelper(id) {
    if (id && !(els.editorDialog.open && state.activeId === id)) {
      if (els.editorDialog.open) await closeEditor();
      await openEditor(id);
    }
    if (!state.activeId || !state.active) return;
    if (state.dirty || state.saveTimer) {
      await saveNow();
      if (state.dirty) {
        toast("Your latest edits are not saved yet. Check the message above and try again.", "error");
        return;
      }
    }
    renderUploadHelper();
    if (!els.uploadDialog.open) els.uploadDialog.showModal();
  }

  function closeUploadHelper() {
    if (els.uploadDialog.open) els.uploadDialog.close();
    if (!els.editorDialog.open) document.body.classList.remove("modal-open");
  }

  function renderUploadHelper() {
    const m = state.active;
    if (!m) return;
    const ch = channelOf(m);
    const status = STATUS_MAP[m.status] || STATUS_MAP.idea;
    const ytInfo = m.youtube && m.youtube.videoId ? ` · on YouTube (${m.youtube.privacy || "private"})` : "";
    els.uploadSub.textContent = `${ch ? ch.name : "No channel chosen"} · ${m.shorts ? "Short" : "Long video"} · ${status.label}${ytInfo}`;
    renderUploadAuto(m);
    renderUploadSteps(m);
  }

  function renderUploadAuto(m) {
    const box = els.uploadAuto;
    if (!youtubeAvailable()) { box.hidden = true; return; }
    box.hidden = false;
    const yt = state.youtube;
    const ch = channelOf(m);
    const btn = els.uploadAutoBtn;
    const setup = els.uploadAutoSetup;
    const prog = els.uploadAutoProgress;
    const note = els.uploadAutoNote;
    setup.hidden = true;
    prog.hidden = true;
    note.hidden = true;
    btn.hidden = false;
    btn.disabled = false;
    btn.textContent = m.youtube && m.youtube.videoId ? "Upload again" : "Upload to YouTube";
    els.uploadAutoState.textContent = "";
    els.uploadAutoBar.style.width = "0%";
    const say = (text) => {
      setup.hidden = false;
      els.uploadAutoSetupText.textContent = text;
    };
    if (!yt) {
      btn.hidden = true;
      say("Checking YouTube settings…");
      return;
    }
    if (!yt.configured) {
      btn.hidden = true;
      say("Not set up yet. Add your Google keys once to turn this on.");
      return;
    }
    if (!m.channel) {
      btn.hidden = true;
      say("Choose a channel for this box first.");
      return;
    }
    const info = (yt.channels || []).find((c) => c.id === m.channel) || null;
    if (!info || !info.connected) {
      btn.hidden = true;
      say(`${ch ? ch.name : "This channel"} is not connected to YouTube yet.`);
      return;
    }
    els.uploadAutoState.textContent = ` · connected${info.channelTitle ? ` as ${info.channelTitle}` : ""}`;
    const job = state.uploadJob;
    if (job && job.boxId === m.id && job.state === "running") {
      btn.hidden = true;
      prog.hidden = false;
      els.uploadAutoBar.style.width = `${Math.max(0, Math.min(100, Number(job.percent) || 0))}%`;
      els.uploadAutoText.textContent = job.message || "Uploading…";
      return;
    }
    if (!m.video) {
      btn.hidden = true;
      say("Add the clip to this box first.");
      return;
    }
    if (!String(m.title || "").trim()) {
      btn.hidden = true;
      say("Add a title to this box first.");
      return;
    }
    if (job && job.boxId === m.id && job.state === "error") {
      els.uploadAutoState.textContent = ` · last try failed: ${job.message || "unknown error"}`;
    }
    if (m.youtube && m.youtube.videoId) {
      const link = toHref(m.youtube.url || m.publishedUrl || "");
      note.hidden = false;
      note.innerHTML = `Already on YouTube (${esc(m.youtube.privacy || "private")})` +
        (link ? ` — <a class="link-btn" href="${esc(link)}" target="_blank" rel="noopener">open it</a>` : "") + ".";
    } else if (m.visibility === "scheduled" && m.publishAt) {
      note.hidden = false;
      note.textContent = `It will be scheduled for ${formatPublishDate(m.publishAt, false)}.`;
    } else {
      note.hidden = false;
      note.textContent = `Privacy: ${m.visibility || "private"}. The thumbnail${m.captions ? ", subtitles" : ""}${m.playlist ? " and playlist" : ""} are sent too.`;
    }
  }

  function renderUploadSteps(m) {
    const offline = Boolean(state.about && state.about.offline);
    const existingInput = document.getElementById("uploadLinkInput");
    const linkValue = existingInput && document.activeElement === existingInput && existingInput.value.trim()
      ? existingInput.value
      : (m.publishedUrl || "");
    const steps = [];
    const done = (step) => hasTick(m.id, step);

    if (m.video) {
      steps.push({
        id: "clip",
        title: "Save the clip",
        desc: `${m.video.originalName || m.video.filename} · ${formatBytes(m.video.size)}`,
        actions: offline
          ? [["share-video", "Share to YouTube", true], ["save-video", "Save to Downloads", false]]
          : [["download-video", "Save clip", true], ["folder", "Show in folder", false]],
      });
    } else {
      steps.push({ id: "clip", title: "Add the clip", desc: "This box has no video clip yet. Close this, add the clip, then come back.", missing: true });
    }

    if (m.thumbnail) {
      const w = Number(m.thumbnail.w) || 0;
      const h = Number(m.thumbnail.h) || 0;
      steps.push({
        id: "thumb",
        title: "Save the thumbnail",
        desc: `${w && h ? `${w} × ${h} · ` : ""}${formatBytes(m.thumbnail.size)}`,
        actions: offline
          ? [["save-thumb", "Save to gallery", true], ["share-thumb", "Share image", false]]
          : [["download-thumb", "Save thumbnail", true], ["folder", "Show in folder", false]],
      });
    } else {
      steps.push({ id: "thumb", title: "Add a thumbnail", desc: "No thumbnail image in this box yet.", missing: true });
    }

    const hasTitle = Boolean(String(m.title || "").trim());
    steps.push({
      id: "title",
      title: "Copy the title",
      desc: hasTitle ? "Paste it into the Title box in YouTube Studio (or the title screen of the YouTube app)." : "Write a title in the box first.",
      preview: hasTitle ? m.title : "",
      missing: !hasTitle,
      actions: hasTitle ? [["copy-title", "Copy title", true]] : [],
    });

    const hasCaption = Boolean(String(m.caption || "").trim());
    steps.push({
      id: "caption",
      title: "Copy the caption",
      desc: hasCaption ? "Paste it into the Description box." : "Write a caption in the box first.",
      preview: hasCaption ? m.caption : "",
      missing: !hasCaption,
      actions: hasCaption ? [["copy-caption", "Copy caption", true]] : [],
    });

    const hasTags = Boolean(String(m.tags || "").trim());
    steps.push({
      id: "tags",
      title: "Copy the tags",
      desc: hasTags ? "Paste them into the Tags box under Show more." : "No tags yet — optional.",
      preview: hasTags ? m.tags : "",
      optional: !hasTags,
      actions: hasTags ? [["copy-tags", "Copy tags", true]] : [],
    });

    const ch = channelOf(m);
    steps.push({
      id: "studio",
      title: "Open YouTube Studio and upload",
      desc: `Click Create → Upload videos and choose the saved clip. Then paste the title, caption and tags, upload the thumbnail, and set visibility${m.playlist ? `, playlist (${m.playlist})` : ""}${m.publishAt ? ` and the publish time (${formatPublishDate(m.publishAt, false)})` : ""}.${ch ? ` Make sure ${ch.name} is the channel you are in.` : ""}`,
      actions: [["studio", "Open YouTube Studio", true]],
    });

    const link = toHref(m.publishedUrl || "");
    steps.push({
      id: "publish",
      title: "Mark as published",
      desc: m.status === "published"
        ? "This box is marked as published."
        : "When YouTube gives you the video link, paste it here and mark the box published.",
      actions: [],
      publish: true,
      publishedLink: link,
    });

    els.uploadSteps.innerHTML = steps.map((step, index) => {
      const isDone = step.publish ? m.status === "published" : done(step.id);
      const mark = isDone ? CHECK_SVG : String(index + 1);
      const cls = `upload-step${isDone ? " done" : ""}${step.missing ? " missing" : ""}${step.optional ? " optional" : ""}`;
      const actions = (step.actions || []).length
        ? `<div class="upload-step-actions">` + step.actions.map(([action, label, primary]) =>
            `<button class="btn btn-small${primary ? " btn-primary" : ""}" type="button" data-upload-action="${esc(action)}">${esc(label)}</button>`
          ).join("") + `</div>`
        : "";
      const preview = step.preview
        ? `<p class="upload-preview${step.id === "caption" ? " is-caption" : ""}">${esc(step.id === "caption" ? step.preview.trim() : cleanOneLine(step.preview))}</p>`
        : "";
      const publish = step.publish
        ? `<div class="upload-publish">` +
          `<input id="uploadLinkInput" type="url" inputmode="url" autocomplete="off" placeholder="https://youtu.be/…" aria-label="YouTube video link" value="${esc(linkValue)}">` +
          `<button class="btn btn-small btn-primary" type="button" data-upload-action="publish">Save link &amp; mark published</button>` +
          (step.publishedLink ? `<a class="link-btn" href="${esc(step.publishedLink)}" target="_blank" rel="noopener">Open on YouTube ↗</a>` : "") +
          `</div>`
        : "";
      return (
        `<li class="${cls}">` +
        `<span class="upload-step-mark" aria-hidden="true">${mark}</span>` +
        `<div class="upload-step-body">` +
        `<strong>${esc(step.title)}</strong>` +
        `<p>${esc(step.desc)}</p>` +
        preview +
        publish +
        actions +
        `</div>` +
        `</li>`
      );
    }).join("");
  }

  function handleUploadStepClick(event) {
    const btn = event.target.closest("[data-upload-action]");
    if (!btn) return;
    const m = state.active;
    if (!m) return;
    const action = btn.dataset.uploadAction;
    const offline = Boolean(state.about && state.about.offline);
    if (action === "download-video") downloadAsset("video");
    else if (action === "download-thumb") downloadAsset("thumbnail");
    else if (action === "share-video") shareAsset("video");
    else if (action === "share-thumb") shareAsset("thumbnail");
    else if (action === "save-video") saveAssetToDevice("video");
    else if (action === "save-thumb") saveAssetToDevice("thumbnail");
    else if (action === "folder") openBoxFolder(m.id);
    else if (action === "copy-title") copyText(m.title, "Title").then((ok) => { if (ok) setTickAndRefresh(m.id, "title"); });
    else if (action === "copy-caption") copyText(m.caption, "Caption").then((ok) => { if (ok) setTickAndRefresh(m.id, "caption"); });
    else if (action === "copy-tags") copyText(m.tags, "Tags").then((ok) => { if (ok) setTickAndRefresh(m.id, "tags"); });
    else if (action === "studio") {
      setTick(m.id, "studio", true);
      if (offline) window.location.href = "https://studio.youtube.com";
      else window.open("https://studio.youtube.com", "_blank", "noopener");
      renderUploadHelper();
    } else if (action === "publish") {
      markBoxPublished();
    }
  }

  async function markBoxPublished() {
    const m = state.active;
    if (!m) return;
    const input = document.getElementById("uploadLinkInput");
    const raw = input ? input.value.trim() : "";
    if (raw && !/^https?:\/\//i.test(raw)) {
      toast("Paste the full link — it starts with https://", "error");
      return;
    }
    if (!raw && m.status !== "published") {
      if (!window.confirm("No YouTube link pasted. Mark this box as published anyway?")) return;
    }
    m.publishedUrl = raw;
    m.status = "published";
    els.publishedUrlInput.value = raw;
    els.statusSelect.value = "published";
    if (state.saveTimer) { clearTimeout(state.saveTimer); state.saveTimer = null; }
    state.dirty = true;
    await saveNow();
    if (state.dirty) return;
    setTick(m.id, "publish", true);
    renderEditor();
    renderUploadHelper();
    await loadVideos();
    toast("Marked as published.", "success");
  }

  // ------------------------------------------------------------------ automatic YouTube upload (PC only)
  async function loadYoutubeStatus() {
    if (!youtubeAvailable()) { state.youtube = null; return null; }
    try {
      state.youtube = await api("/api/youtube/status");
    } catch (err) {
      state.youtube = null;
    }
    return state.youtube;
  }

  async function openYoutubeDialog() {
    await loadYoutubeStatus();
    renderYoutubeDialog();
    if (!els.youtubeDialog.open) els.youtubeDialog.showModal();
  }

  function closeYoutubeDialog() {
    if (state.ytWaitTimer) { clearTimeout(state.ytWaitTimer); state.ytWaitTimer = null; }
    state.ytWaitingChannel = "";
    if (els.youtubeDialog.open) els.youtubeDialog.close();
    if (els.uploadDialog.open) renderUploadHelper();
  }

  function renderYoutubeDialog() {
    const yt = state.youtube;
    els.ytClientId.value = yt && yt.clientId ? yt.clientId : "";
    els.ytClientSecret.value = "";
    els.ytClientSecret.placeholder = yt && yt.hasSecret ? "Saved — leave empty to keep it" : "Paste the client secret";
    els.ytSaveState.textContent = yt && yt.configured ? "Keys saved." : "No keys saved yet.";
    const configured = Boolean(yt && yt.configured);
    const channels = (yt && Array.isArray(yt.channels) && yt.channels.length)
      ? yt.channels
      : CHANNELS.map((c) => ({ id: c.id, name: c.name, connected: false }));
    els.ytChannels.innerHTML = channels.map((c) => {
      const ch = CHANNEL_MAP[c.id] || { name: c.name, short: String(c.name || "?").slice(0, 1) };
      const waiting = state.ytWaitingChannel === c.id;
      let statusText;
      let actions;
      if (waiting) {
        statusText = `<span class="yt-wait">Waiting for Google… finish the login in the browser window that opened.</span>`;
        actions = `<button class="btn btn-small" type="button" data-yt-action="cancel-wait">Cancel</button>`;
      } else if (c.connected) {
        statusText = `<span class="yt-connected">Connected${c.channelTitle ? ` as ${esc(c.channelTitle)}` : ""}</span>`;
        actions =
          `<button class="btn btn-small btn-ghost" type="button" data-yt-action="disconnect" data-channel="${esc(c.id)}">Disconnect</button>` +
          `<button class="btn btn-small" type="button" data-yt-action="connect" data-channel="${esc(c.id)}">Reconnect</button>`;
      } else {
        statusText = `<span class="yt-off">Not connected</span>`;
        actions = `<button class="btn btn-small btn-primary" type="button" data-yt-action="connect" data-channel="${esc(c.id)}"${configured ? "" : " disabled"}>Connect</button>`;
      }
      return (
        `<div class="yt-channel ch-${esc(c.id)}${c.connected ? " is-connected" : ""}">` +
        `<span class="yt-channel-mark" aria-hidden="true">${esc(ch.short || "?")}</span>` +
        `<div class="yt-channel-text"><strong>${esc(c.name)}</strong>${statusText}</div>` +
        `<div class="yt-channel-actions">${actions}</div>` +
        `</div>`
      );
    }).join("");
  }

  async function saveYoutubeKeys() {
    const clientId = els.ytClientId.value.trim();
    const clientSecret = els.ytClientSecret.value.trim();
    const hasSecret = Boolean(state.youtube && state.youtube.hasSecret);
    if (!clientId) { toast("Paste the Client ID first.", "info"); return; }
    if (!clientSecret && !hasSecret) { toast("Paste the Client secret too.", "info"); return; }
    els.ytSaveBtn.disabled = true;
    try {
      state.youtube = await api("/api/youtube/settings", {
        method: "POST",
        body: { clientId, clientSecret },
      });
      els.ytSaveState.textContent = "Keys saved.";
      renderYoutubeDialog();
      if (els.uploadDialog.open) renderUploadHelper();
      toast("Google keys saved on this computer.", "success");
    } catch (err) {
      toast(err.message, "error");
    } finally {
      els.ytSaveBtn.disabled = false;
    }
  }

  async function disconnectYoutubeChannel(channelId) {
    const name = (CHANNEL_MAP[channelId] || {}).name || channelId;
    if (!window.confirm(`Disconnect ${name} from YouTube? You can connect it again any time.`)) return;
    try {
      state.youtube = await api("/api/youtube/disconnect", { method: "POST", body: { channel: channelId } });
      renderYoutubeDialog();
      if (els.uploadDialog.open) renderUploadHelper();
      toast(`${name} disconnected.`, "info");
    } catch (err) {
      toast(err.message, "error");
    }
  }

  async function connectYoutubeChannel(channelId) {
    if (!state.youtube || !state.youtube.configured) { toast("Save your Google keys first.", "info"); return; }
    try {
      await api("/api/youtube/connect", { method: "POST", body: { channel: channelId } });
    } catch (err) {
      toast(err.message, "error");
      return;
    }
    state.ytWaitingChannel = channelId;
    renderYoutubeDialog();
    const name = (CHANNEL_MAP[channelId] || {}).name || "this channel";
    toast(`A Google login window opened in your browser. Sign in with the Google account that owns ${name} and click Allow.`, "info", 7000);
    pollYoutubeConnect(channelId, Date.now());
  }

  function pollYoutubeConnect(channelId, startedAt) {
    if (state.ytWaitTimer) { clearTimeout(state.ytWaitTimer); state.ytWaitTimer = null; }
    state.ytWaitTimer = window.setTimeout(async () => {
      state.ytWaitTimer = null;
      if (!els.youtubeDialog.open || state.ytWaitingChannel !== channelId) return;
      const yt = await loadYoutubeStatus();
      const info = yt && (yt.channels || []).find((c) => c.id === channelId);
      if (info && info.connected) {
        state.ytWaitingChannel = "";
        renderYoutubeDialog();
        if (els.uploadDialog.open) renderUploadHelper();
        toast(`${info.channelTitle || (CHANNEL_MAP[channelId] || {}).name || "Channel"} connected.`, "success");
        return;
      }
      if (Date.now() - startedAt > 5 * 60 * 1000) {
        state.ytWaitingChannel = "";
        renderYoutubeDialog();
        toast("Google login timed out. Click Connect to try again.", "error");
        return;
      }
      pollYoutubeConnect(channelId, startedAt);
    }, 1800);
  }

  function handleYoutubeChannelClick(event) {
    const btn = event.target.closest("[data-yt-action]");
    if (!btn) return;
    const action = btn.dataset.ytAction;
    const channelId = btn.dataset.channel || "";
    if (action === "connect") connectYoutubeChannel(channelId);
    else if (action === "disconnect") disconnectYoutubeChannel(channelId);
    else if (action === "cancel-wait") {
      if (state.ytWaitTimer) { clearTimeout(state.ytWaitTimer); state.ytWaitTimer = null; }
      state.ytWaitingChannel = "";
      renderYoutubeDialog();
      toast("Cancelled waiting for Google.", "info");
    }
  }

  async function startAutoUpload() {
    const m = state.active;
    if (!m) return;
    if (m.youtube && m.youtube.videoId) {
      if (!window.confirm("This box is already on YouTube. Upload it again as a new video?")) return;
    }
    if (state.saveTimer || state.dirty) {
      await saveNow();
      if (state.dirty) { toast("Your latest edits are not saved yet. Check the message above and try again.", "error"); return; }
    }
    try {
      const job = await api(`/api/youtube/upload/${encodeURIComponent(m.id)}`, { method: "POST" });
      state.uploadJob = { ...job, boxId: m.id };
      renderUploadHelper();
      pollUploadJob(job.id);
    } catch (err) {
      toast(err.message, "error");
    }
  }

  async function pollUploadJob(jobId) {
    let job;
    try {
      job = await api(`/api/youtube/job/${encodeURIComponent(jobId)}`);
    } catch (err) {
      if (state.uploadJob && state.uploadJob.id === jobId) state.uploadJob = null;
      if (els.uploadDialog.open) renderUploadHelper();
      toast(`Upload status lost: ${err.message}`, "error");
      return;
    }
    if (!state.uploadJob || state.uploadJob.id !== jobId) return;
    state.uploadJob = { ...job, boxId: job.boxId || state.uploadJob.boxId };
    if (els.uploadDialog.open) renderUploadHelper();
    if (job.state === "running") {
      window.setTimeout(() => {
        if (state.uploadJob && state.uploadJob.id === jobId) pollUploadJob(jobId);
      }, 1200);
      return;
    }
    const boxId = job.boxId;
    if (job.state === "done") {
      state.uploadJob = null;
      const where = job.privacy === "public"
        ? "It is public."
        : job.privacy === "scheduled" ? "It is scheduled." : "It is private — open YouTube Studio to publish it.";
      toast(`Uploaded to YouTube. ${where}`, "success", 7000);
      for (const warning of job.warnings || []) toast(warning, "info", 7500);
    } else {
      toast(job.error || job.message || "Upload failed.", "error");
    }
    if (state.activeId === boxId && !state.dirty) {
      try {
        state.active = await api(`/api/videos/${encodeURIComponent(boxId)}`);
        renderEditor();
      } catch (err) { /* ignore */ }
    }
    await loadVideos();
    if (els.uploadDialog.open) renderUploadHelper();
  }

  // ------------------------------------------------------------------ uploads
  function setProgress(prefix, pct, text) {
    const box = els[`${prefix}Progress`];
    const bar = els[`${prefix}ProgressBar`];
    const label = els[`${prefix}ProgressText`];
    box.hidden = false;
    bar.style.width = `${Math.max(0, Math.min(100, pct))}%`;
    label.textContent = text;
  }

  function syncUploadButtons() {
    const m = state.active;
    const videoBusy = state.uploads.has("video");
    const thumbBusy = state.uploads.has("thumbnail");
    const capBusy = state.uploads.has("captions");
    const hasPlayable = Boolean(m && m.video && PLAYABLE_EXTS.has(extOf(m.video.filename)));
    els.replaceClipBtn.disabled = videoBusy;
    els.removeClipBtn.disabled = videoBusy;
    els.captureFrameBtn.disabled = videoBusy || activeIsUploading();
    els.uploadThumbBtn.disabled = thumbBusy;
    els.removeThumbBtn.disabled = thumbBusy;
    els.frameThumbBtn.disabled = videoBusy || thumbBusy || !hasPlayable;
    els.uploadCaptionsBtn.disabled = capBusy;
    els.removeCaptionsBtn.disabled = capBusy;
  }

  function abortUploads() {
    for (const xhr of Array.from(state.uploads.values())) {
      try { xhr.abort(); } catch (err) { /* ignore */ }
    }
    state.uploads.clear();
  }

  /**
   * Send one raw file to the local server with progress events.
   * When trackActive is true, the request is registered in state.uploads
   * so closing the editor can warn the user and cancel it.
   */
  function sendAsset(id, kind, blob, params, onProgress, trackActive) {
    let xhr = null;
    const promise = new Promise((resolve, reject) => {
      if (!id) { reject(new Error("No video box is open.")); return; }
      const qs = new URLSearchParams();
      Object.entries(params || {}).forEach(([key, value]) => {
        if (value !== undefined && value !== null && value !== "") qs.set(key, String(value));
      });
      xhr = new XMLHttpRequest();
      xhr.open("PUT", `/api/videos/${encodeURIComponent(id)}/asset/${kind}?${qs.toString()}`, true);
      xhr.setRequestHeader("Content-Type", blob.type || "application/octet-stream");
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable && onProgress) onProgress(e.loaded, e.total);
      };
      xhr.onload = () => {
        let data = null;
        try { data = JSON.parse(xhr.responseText); } catch (err) { data = null; }
        if (xhr.status >= 200 && xhr.status < 300 && data && data.id) resolve(data);
        else reject(new Error((data && data.error) || `Upload failed (${xhr.status}).`));
      };
      xhr.onerror = () => reject(new Error("Network error while uploading. Is the Upload Board window still running?"));
      xhr.onabort = () => {
        const err = new Error("Upload cancelled.");
        err.aborted = true;
        reject(err);
      };
      if (trackActive && state.activeId === id) state.uploads.set(kind, xhr);
      xhr.send(blob);
    });
    return promise.finally(() => {
      if (trackActive && state.uploads.get(kind) === xhr) state.uploads.delete(kind);
    });
  }

  function uploadAsset(kind, blob, params, onProgress) {
    return sendAsset(state.activeId, kind, blob, params, onProgress, true);
  }

  function applyAssetMeta(meta) {
    if (!state.active || state.active.id !== meta.id) return;
    for (const key of ["video", "thumbnail", "captions", "videoUrl", "thumbnailUrl", "captionsUrl", "missing", "ready"]) {
      state.active[key] = meta[key];
    }
    if (!state.dirty) state.active.updatedAt = meta.updatedAt;
  }

  function readVideoDuration(file, timeoutMs = 3000) {
    return new Promise((resolve) => {
      let settled = false;
      let timer = null;
      const url = URL.createObjectURL(file);
      const probe = document.createElement("video");
      const finish = (value) => {
        if (settled) return;
        settled = true;
        if (timer) window.clearTimeout(timer);
        probe.removeAttribute("src");
        try { probe.load(); } catch (err) { /* ignore */ }
        URL.revokeObjectURL(url);
        resolve(Number.isFinite(value) && value > 0 ? value : 0);
      };
      timer = window.setTimeout(() => finish(0), timeoutMs);
      probe.preload = "metadata";
      probe.muted = true;
      probe.onloadedmetadata = () => finish(probe.duration);
      probe.onerror = () => finish(0);
      probe.src = url;
    });
  }

  function readImageSize(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        const w = img.naturalWidth || 0;
        const h = img.naturalHeight || 0;
        URL.revokeObjectURL(url);
        resolve({ w, h });
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error("Image could not be read."));
      };
      img.src = url;
    });
  }

  async function handleClipFile(file) {
    if (!file || !state.active) return;
    if (state.uploads.has("video")) {
      toast("A clip is already uploading. Give it a second.", "info");
      return;
    }
    const ext = extOf(file.name);
    if (!VIDEO_EXTS.has(ext)) {
      toast("That doesn't look like a video file. Try MP4, MOV, WEBM or MKV.", "error");
      return;
    }
    if (file.size === 0) {
      toast("That file is empty.", "error");
      return;
    }
    const id = state.activeId;
    setProgress("clip", 0, "Preparing clip…");
    let duration = 0;
    try { duration = await readVideoDuration(file, 2500); } catch (err) { duration = 0; }
    if (state.activeId !== id) return;
    try {
      setProgress("clip", 0, "Uploading clip… 0%");
      const job = uploadAsset(
        "video", file, { filename: file.name, duration: duration || undefined },
        (loaded, total) => {
          const pct = total ? Math.round((loaded / total) * 100) : 0;
          setProgress("clip", pct, `Uploading clip… ${pct}%`);
        }
      );
      syncUploadButtons();
      const meta = await job;
      if (state.activeId !== id) return;
      applyAssetMeta(meta);
      renderClip();
      renderThumb();
      renderCaptions();
      renderDerived();
      toast("Clip added to this box.", "success");
    } catch (err) {
      if (!err.aborted) toast(`Clip upload failed: ${err.message}`, "error");
    } finally {
      if (state.activeId === id) {
        els.clipProgress.hidden = true;
        syncUploadButtons();
      }
    }
  }

  async function handleThumbFile(file) {
    if (!file || !state.active) return;
    if (state.uploads.has("thumbnail")) {
      toast("A thumbnail is already uploading. Give it a second.", "info");
      return;
    }
    const ext = extOf(file.name);
    if (!THUMB_EXTS.has(ext)) {
      toast("Use a JPG, PNG or GIF image for the thumbnail.", "error");
      return;
    }
    if (file.size === 0) {
      toast("That file is empty.", "error");
      return;
    }
    const id = state.activeId;
    setProgress("thumb", 0, "Reading image…");
    let dims = null;
    try {
      dims = await readImageSize(file);
    } catch (err) {
      els.thumbProgress.hidden = true;
      toast("I couldn't read that image. Try another JPG or PNG.", "error");
      return;
    }
    if (state.activeId !== id) return;
    try {
      const job = uploadAsset(
        "thumbnail", file, { filename: file.name, w: dims.w, h: dims.h, source: "upload" },
        (loaded, total) => {
          const pct = total ? Math.round((loaded / total) * 100) : 0;
          setProgress("thumb", pct, `Uploading… ${pct}%`);
        }
      );
      syncUploadButtons();
      const meta = await job;
      if (state.activeId !== id) return;
      applyAssetMeta(meta);
      renderClip();
      renderThumb();
      renderDerived();
      if (file.size > THUMB_MAX_BYTES) toast("Thumbnail added — heads up: it is over YouTube's 2 MB limit.", "info");
      else toast("Thumbnail added.", "success");
    } catch (err) {
      if (!err.aborted) toast(`Thumbnail upload failed: ${err.message}`, "error");
    } finally {
      if (state.activeId === id) {
        els.thumbProgress.hidden = true;
        syncUploadButtons();
      }
    }
  }

  async function handleCaptionsFile(file) {
    if (!file || !state.active) return;
    if (state.uploads.has("captions")) {
      toast("A subtitles file is already uploading. Give it a second.", "info");
      return;
    }
    if (!CAPTION_EXTS.has(extOf(file.name))) {
      toast("Use an .srt, .vtt or .txt subtitles file.", "error");
      return;
    }
    if (file.size === 0) {
      toast("That file is empty.", "error");
      return;
    }
    const id = state.activeId;
    els.uploadCaptionsBtn.textContent = "Uploading…";
    try {
      const job = uploadAsset("captions", file, { filename: file.name });
      syncUploadButtons();
      const meta = await job;
      if (state.activeId !== id) return;
      applyAssetMeta(meta);
      renderCaptions();
      renderDerived();
      toast("Subtitles file added.", "success");
    } catch (err) {
      if (!err.aborted) toast(`Subtitles upload failed: ${err.message}`, "error");
    } finally {
      if (state.activeId === id) {
        renderCaptions();
        syncUploadButtons();
      }
    }
  }

  async function removeAssetWithConfirm(kind) {
    const m = state.active;
    if (!m || !m[kind]) return;
    if (state.uploads.has(kind)) {
      toast("That file is still uploading. Give it a second.", "info");
      return;
    }
    const info = {
      video: {
        label: "Clip",
        confirm: "Remove this clip from the box?\n\nThe copy inside the library folder will be deleted. Your original file is not touched.",
      },
      thumbnail: { label: "Thumbnail", confirm: "Remove this thumbnail from the box?" },
      captions: { label: "Subtitles file", confirm: "Remove the subtitles file from this box?" },
    }[kind];
    if (!info || !window.confirm(info.confirm)) return;
    const id = state.activeId;
    try {
      const meta = await api(`/api/videos/${encodeURIComponent(id)}/asset/${kind}`, { method: "DELETE" });
      if (state.activeId !== id) return;
      applyAssetMeta(meta);
      renderClip();
      renderThumb();
      renderCaptions();
      renderDerived();
      toast(`${info.label} removed.`, "info");
    } catch (err) {
      toast(`Couldn't remove: ${err.message}`, "error");
    }
  }

  // ------------------------------------------------------------------ frame picker
  function openFramePicker() {
    const m = state.active;
    if (!m || !m.video) return;
    if (activeIsUploading()) {
      toast("Wait for the current upload to finish first.", "info");
      return;
    }
    if (!PLAYABLE_EXTS.has(extOf(m.video.filename))) {
      toast("Frame capture only works with MP4, MOV or WEBM clips.", "info");
      return;
    }
    if (els.frameDialog.open) return;
    state.frameBusy = false;
    const spec = formatSpec(m);
    els.frameDialog.classList.toggle("is-short", spec.short);
    els.frameHint.textContent = spec.short
      ? "Scrub to a moment you like. The frame is cropped to 9:16 and saved as a 1080 × 1920 JPEG Shorts cover."
      : "Scrub to a moment you like. The frame is cropped to 16:9 and saved as a 1280 × 720 JPEG thumbnail.";
    els.frameCapture.disabled = false;
    els.frameCapture.textContent = "Use this frame";
    els.frameClose.disabled = false;
    els.frameCancel.disabled = false;
    els.framePlay.textContent = "Play";
    els.frameRange.value = "0";
    els.frameRange.max = "100";
    els.frameTime.textContent = "0:00.0";

    els.frameVideo.addEventListener("loadedmetadata", () => {
      const d = Number.isFinite(els.frameVideo.duration) ? els.frameVideo.duration : 0;
      els.frameRange.max = String(d || 0);
      const start = d > 0 ? Math.min(d * 0.1, Math.max(0, d - 0.1)) : 0;
      els.frameRange.value = String(start);
      els.frameTime.textContent = formatTimePrecise(start);
      try { els.frameVideo.currentTime = start; } catch (err) { /* ignore */ }
    }, { once: true });

    els.frameVideo.src = m.videoUrl;
    try { els.frameVideo.load(); } catch (err) { /* ignore */ }
    els.frameDialog.showModal();
  }

  function closeFramePicker(force = false) {
    if (!els.frameDialog.open) return;
    if (state.frameBusy && !force) return;
    try { els.frameVideo.pause(); } catch (err) { /* ignore */ }
    els.frameDialog.close();
    els.frameVideo.removeAttribute("src");
    try { els.frameVideo.load(); } catch (err) { /* ignore */ }
    state.frameBusy = false;
  }

  function scrubFrame() {
    const value = Number(els.frameRange.value) || 0;
    els.frameTime.textContent = formatTimePrecise(value);
    try {
      if (!els.frameVideo.paused) els.frameVideo.pause();
      els.frameVideo.currentTime = value;
    } catch (err) { /* ignore */ }
  }

  function toggleFramePlay() {
    if (state.frameBusy) return;
    const video = els.frameVideo;
    if (video.paused) {
      const result = video.play();
      if (result && typeof result.catch === "function") {
        result.catch(() => toast("Playback is not available for this clip. You can still scrub the slider.", "error"));
      }
    } else {
      video.pause();
    }
  }

  function canvasToBlob(canvas, type, quality) {
    return new Promise((resolve) => {
      try {
        canvas.toBlob((blob) => resolve(blob), type, quality);
      } catch (err) {
        resolve(null);
      }
    });
  }

  async function captureFrame() {
    if (state.frameBusy || !state.active) return;
    const video = els.frameVideo;
    if (!video.videoWidth || !video.videoHeight) {
      toast("The video is not ready yet — give it a second and try again.", "info");
      return;
    }
    const id = state.activeId;
    state.frameBusy = true;
    els.frameCapture.disabled = true;
    els.frameCapture.textContent = "Saving frame…";
    els.frameClose.disabled = true;
    els.frameCancel.disabled = true;
    try {
      video.pause();
      const spec = formatSpec(state.active);
      const outW = spec.w;
      const outH = spec.h;
      const canvas = document.createElement("canvas");
      canvas.width = outW;
      canvas.height = outH;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Canvas is not available in this browser.");
      const sw = video.videoWidth;
      const sh = video.videoHeight;
      const target = spec.ratio;
      let cw = sw;
      let ch = sw / target;
      if (ch > sh) { ch = sh; cw = sh * target; }
      const sx = (sw - cw) / 2;
      const sy = (sh - ch) / 2;
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(video, sx, sy, cw, ch, 0, 0, outW, outH);

      let blob = null;
      for (const quality of [0.92, 0.84, 0.76, 0.68, 0.6]) {
        blob = await canvasToBlob(canvas, "image/jpeg", quality);
        if (blob && blob.size <= THUMB_MAX_BYTES) break;
      }
      if (!blob) throw new Error("Could not create the thumbnail image.");
      const meta = await uploadAsset("thumbnail", blob, {
        filename: spec.short ? "frame-cover.jpg" : "frame-capture.jpg",
        w: outW,
        h: outH,
        source: "frame",
      });
      if (state.activeId !== id) return;
      applyAssetMeta(meta);
      state.frameBusy = false;
      closeFramePicker(true);
      renderClip();
      renderThumb();
      renderDerived();
      toast(spec.short ? "Shorts cover saved from this frame." : "Thumbnail saved from this frame.", "success");
    } catch (err) {
      if (!err.aborted) toast(`Could not save the frame: ${err.message}`, "error");
    } finally {
      state.frameBusy = false;
      els.frameCapture.disabled = false;
      els.frameCapture.textContent = "Use this frame";
      els.frameClose.disabled = false;
      els.frameCancel.disabled = false;
      if (els.frameDialog.open && state.activeId === id) syncUploadButtons();
    }
  }

  // ------------------------------------------------------------------ box actions
  function openChannelDialog() {
    if (!els.channelDialog.open) els.channelDialog.showModal();
  }

  async function createNewBox(channelId) {
    if (state.creatingBox) return;
    let channel = "";
    if (typeof channelId === "string") {
      channel = CHANNEL_MAP[channelId] ? channelId : "";
    } else if (CHANNEL_MAP[state.channelFilter]) {
      // A channel tab is active, so "New video" goes straight to that channel.
      channel = state.channelFilter;
    } else {
      openChannelDialog();
      return;
    }
    state.creatingBox = true;
    els.newVideoBtn.disabled = true;
    try {
      const meta = await api("/api/videos", { method: "POST", body: { title: "", channel } });
      state.videos.unshift(meta);
      renderAll();
      await openEditor(meta.id);
    } catch (err) {
      toast(`Couldn't create a new box: ${err.message}`, "error");
    } finally {
      state.creatingBox = false;
      els.newVideoBtn.disabled = false;
    }
  }

  async function openBoxFolder(id) {
    try {
      await api(`/api/videos/${encodeURIComponent(id)}/open`, { method: "POST" });
    } catch (err) {
      toast(`Couldn't open the folder: ${err.message}`, "error");
    }
  }

  async function openLibraryFolder() {
    try {
      await api("/api/open-library", { method: "POST" });
    } catch (err) {
      toast(`Couldn't open the library folder: ${err.message}`, "error");
    }
  }

  async function duplicateBox() {
    const m = state.active;
    if (!m) return;
    if (activeIsUploading()) {
      toast("Wait for the upload to finish before duplicating.", "info");
      return;
    }
    await saveNow();
    if (state.dirty) {
      toast("Your edits are not saved yet. Try duplicating again in a second.", "error");
      return;
    }
    const sourceId = state.activeId;
    try {
      const copy = await api(`/api/videos/${encodeURIComponent(sourceId)}/duplicate`, { method: "POST" });
      toast("Duplicated as a new box — text and settings only, no media files.", "success");
      await loadVideos();
      await openEditor(copy.id);
    } catch (err) {
      toast(`Couldn't duplicate: ${err.message}`, "error");
    }
  }

  async function deleteBox() {
    const m = state.active;
    if (!m) return;
    const title = cleanOneLine(m.title) || "Untitled video";
    const message = `Delete the box "${title}"?\n\nThis removes the copy of the clip, thumbnail and text files inside the library folder. It cannot be undone.`;
    if (!window.confirm(message)) return;
    if (activeIsUploading()) abortUploads();
    const id = state.activeId;
    if (state.saveTimer) { clearTimeout(state.saveTimer); state.saveTimer = null; }
    state.dirty = false;
    if (state.saving) { try { await state.saving; } catch (err) { /* ignore */ } }
    if (state.activeId !== id) return;
    if (els.frameDialog.open) closeFramePicker(true);
    try {
      await api(`/api/videos/${encodeURIComponent(id)}`, { method: "DELETE" });
    } catch (err) {
      toast(`Couldn't delete: ${err.message}`, "error");
      return;
    }
    state.activeId = null;
    state.active = null;
    state.dirty = false;
    stopClipVideo();
    els.editorDialog.close();
    document.body.classList.remove("modal-open");
    toast("Box deleted.", "info");
    await loadVideos();
  }

  // ------------------------------------------------------------------ global clip drop -> new boxes
  function hasFileDrag(event) {
    const dt = event.dataTransfer;
    if (!dt) return false;
    if (dt.types) {
      for (let i = 0; i < dt.types.length; i += 1) {
        if (dt.types[i] === "Files") return true;
      }
    }
    return false;
  }

  function hideDropOverlay() {
    state.dragDepth = 0;
    els.dropOverlay.hidden = true;
  }

  async function importDroppedVideos(fileList) {
    const files = Array.from(fileList || []);
    const videos = files.filter((f) => VIDEO_EXTS.has(extOf(f.name)));
    const images = files.filter((f) => THUMB_EXTS.has(extOf(f.name)));
    if (!videos.length) {
      if (images.length) toast("Those are images. Drop a video clip to make a new box, or open a box to add its thumbnail.", "info");
      else toast("No video clips found. Drop MP4, MOV, WEBM, MKV, AVI and similar files.", "info");
      return;
    }
    if (state.importing) {
      toast("Still adding the previous clips — one moment.", "info");
      return;
    }
    state.importing = true;
    // Clips dropped while a channel tab is selected go straight into that channel.
    const dropChannel = CHANNEL_MAP[state.channelFilter] ? state.channelFilter : "";
    const dropChannelLabel = dropChannel ? ` for ${CHANNEL_MAP[dropChannel].name}` : "";
    els.importBanner.hidden = false;
    els.importBannerBar.style.width = "0%";
    const failures = [];
    let created = 0;

    try {
      for (let i = 0; i < videos.length; i += 1) {
        const file = videos[i];
        els.importBannerText.textContent = videos.length > 1 ? "Creating boxes from your clips…" : "Creating a box from your clip…";
        els.importBannerCount.textContent = `${i + 1} of ${videos.length}`;
        els.importBannerFile.textContent = file.name;
        els.importBannerBar.style.width = `${Math.round((i / videos.length) * 100)}%`;
        let boxId = null;
        try {
          const meta = await api("/api/videos", { method: "POST", body: { title: prettyNameFromFile(file.name), channel: dropChannel } });
          boxId = meta.id;
          let duration = 0;
          try { duration = await readVideoDuration(file, 2500); } catch (err) { duration = 0; }
          await sendAsset(
            boxId, "video", file, { filename: file.name, duration: duration || undefined },
            (loaded, total) => {
              const frac = i + (total ? loaded / total : 0);
              els.importBannerBar.style.width = `${Math.round((frac / videos.length) * 100)}%`;
            },
            false
          );
          created += 1;
        } catch (err) {
          if (boxId) {
            try { await api(`/api/videos/${encodeURIComponent(boxId)}`, { method: "DELETE" }); } catch (cleanupErr) { /* ignore */ }
          }
          failures.push(`${file.name}: ${err.message}`);
        }
      }
      els.importBannerBar.style.width = "100%";
      if (created) {
        toast(
          created === 1
            ? `New box created${dropChannelLabel} from your clip.`
            : `${created} boxes created${dropChannelLabel} from your clips.`,
          "success"
        );
      }
      if (failures.length) {
        toast(`${failures.length} clip${failures.length === 1 ? "" : "s"} could not be added. ${failures[0]}`, "error");
      }
    } finally {
      state.importing = false;
      els.importBanner.hidden = true;
      hideDropOverlay();
      await loadVideos();
    }
  }

  // ------------------------------------------------------------------ events
  function bindTextInput(input, field) {
    input.addEventListener("input", () => updateField(field, input.value, false));
    input.addEventListener("blur", () => {
      if (state.activeId && state.dirty) saveNow();
    });
  }

  function bindImmediate(input, field, transform) {
    input.addEventListener("change", () => {
      const value = transform ? transform(input.value) : input.value;
      updateField(field, value, true);
    });
  }

  function bindEvents() {
    // ---- theme
    updateThemeButton();
    els.themeBtn.addEventListener("click", toggleTheme);
    if (window.matchMedia) {
      const media = window.matchMedia("(prefers-color-scheme: dark)");
      const follow = (event) => {
        let saved = null;
        try { saved = window.localStorage.getItem(THEME_KEY); } catch (err) { saved = null; }
        if (!saved) setTheme(event.matches ? "dark" : "light", false);
      };
      if (typeof media.addEventListener === "function") media.addEventListener("change", follow);
    }

    // ---- dashboard
    els.searchInput.addEventListener("input", () => {
      state.search = els.searchInput.value;
      renderBoard();
    });

    document.addEventListener("keydown", (event) => {
      const t = event.target;
      const typing = t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable);
      if (event.key === "/" && !typing && !els.editorDialog.open && !els.frameDialog.open && !els.channelDialog.open && !els.uploadDialog.open && !els.youtubeDialog.open) {
        event.preventDefault();
        els.searchInput.focus();
        els.searchInput.select();
        return;
      }
      if (event.key === "Escape" && t === els.searchInput && els.searchInput.value) {
        event.preventDefault();
        els.searchInput.value = "";
        state.search = "";
        renderBoard();
      }
    });

    els.channelTabs.addEventListener("click", (event) => {
      const btn = event.target.closest("button[data-channel-filter]");
      if (!btn) return;
      state.channelFilter = btn.dataset.channelFilter;
      renderChannelTabs();
      renderBoard();
      const refreshed = els.channelTabs.querySelector(`button[data-channel-filter="${state.channelFilter}"]`);
      if (refreshed && document.activeElement && document.activeElement.closest && document.activeElement.closest("#channelTabs")) refreshed.focus();
    });

    els.statusFilters.addEventListener("click", (event) => {
      const btn = event.target.closest("button[data-filter]");
      if (!btn) return;
      state.filter = btn.dataset.filter;
      renderFilters();
      renderBoard();
      const refreshed = els.statusFilters.querySelector(`button[data-filter="${state.filter}"]`);
      if (refreshed && document.activeElement && document.activeElement.closest && document.activeElement.closest("#statusFilters")) refreshed.focus();
    });

    els.sortSelect.addEventListener("change", () => {
      state.sort = els.sortSelect.value;
      renderBoard();
    });

    els.newVideoBtn.addEventListener("click", () => createNewBox());
    els.emptyAction.addEventListener("click", () => createNewBox());
    els.syncPcBtn.addEventListener("click", () => {
      if (window.UploadBoardAndroid && typeof window.UploadBoardAndroid.openPcSync === "function") {
        window.UploadBoardAndroid.openPcSync();
      } else {
        toast("Sync to PC works in the Upload Board phone app.", "info");
      }
    });
    els.emptyClear.addEventListener("click", () => {
      state.filter = "all";
      state.channelFilter = "all";
      state.search = "";
      state.sort = "updated";
      els.searchInput.value = "";
      els.sortSelect.value = "updated";
      renderAll();
    });
    els.openLibraryBtn.addEventListener("click", openLibraryFolder);

    // ---- new box: channel picker dialog
    els.channelDialog.addEventListener("cancel", (event) => {
      event.preventDefault();
      closeChannelDialog();
    });
    els.channelDialog.addEventListener("click", (event) => {
      if (event.target === els.channelDialog) {
        closeChannelDialog();
        return;
      }
      const choice = event.target.closest(".channel-choice[data-channel]");
      if (!choice) return;
      closeChannelDialog();
      createNewBox(choice.dataset.channel);
    });
    els.channelCancel.addEventListener("click", closeChannelDialog);
    els.channelSkip.addEventListener("click", () => {
      closeChannelDialog();
      createNewBox("");
    });

    els.board.addEventListener("click", (event) => {
      const uploadBtn = event.target.closest("[data-upload]");
      if (uploadBtn) {
        event.stopPropagation();
        openUploadHelper(uploadBtn.dataset.upload);
        return;
      }
      const card = event.target.closest(".video-card");
      if (card && card.dataset.id) openEditor(card.dataset.id);
    });
    els.board.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      if (event.target.closest("[data-upload]")) return; // let the Upload button handle its own keys
      const card = event.target.closest(".video-card");
      if (card && card.dataset.id) {
        event.preventDefault();
        openEditor(card.dataset.id);
      }
    });

    // ---- editor: shell
    els.editorBack.addEventListener("click", closeEditor);
    els.editorClose.addEventListener("click", closeEditor);
    els.editorDialog.addEventListener("cancel", (event) => {
      event.preventDefault();
      closeEditor();
    });
    els.editorDialog.addEventListener("click", (event) => {
      if (event.target === els.editorDialog) closeEditor();
    });
    els.openFolderBtn.addEventListener("click", () => { if (state.activeId) openBoxFolder(state.activeId); });
    els.duplicateBtn.addEventListener("click", duplicateBox);
    els.deleteBtn.addEventListener("click", deleteBox);

    // ---- editor: fields
    bindTextInput(els.titleInput, "title");
    bindTextInput(els.captionInput, "caption");
    bindTextInput(els.tagsInput, "tags");
    bindTextInput(els.playlistInput, "playlist");
    bindTextInput(els.publishedUrlInput, "publishedUrl");
    bindTextInput(els.notesInput, "notes");
    bindImmediate(els.statusSelect, "status");
    bindImmediate(els.visibilitySelect, "visibility");
    bindImmediate(els.publishAtInput, "publishAt");
    bindImmediate(els.categorySelect, "category");
    bindImmediate(els.audienceSelect, "audience", (value) => (AUDIENCE_MAP[value] ? value : "all"));

    els.formatToggle.addEventListener("click", (event) => {
      const btn = event.target.closest("button[data-shorts]");
      if (!btn) return;
      updateField("shorts", btn.dataset.shorts === "true", true);
    });

    els.channelToggle.addEventListener("click", (event) => {
      const btn = event.target.closest("button[data-channel]");
      if (!btn) return;
      setChannel(btn.dataset.channel || "");
    });

    els.addShortsBtn.addEventListener("click", addShortsToTitle);
    els.captionTemplateBtn.addEventListener("click", chooseTemplate);
    els.templateMenu.addEventListener("click", (event) => {
      const btn = event.target.closest("button[data-template]");
      if (!btn || !state.active) return;
      const tpl = templatesFor(state.active).templates.find((t) => t.id === btn.dataset.template);
      if (tpl) applyCaptionTemplate(tpl);
    });
    document.addEventListener("click", (event) => {
      if (els.templateMenu.hidden) return;
      if (event.target.closest && (event.target.closest("#templateMenu") || event.target.closest("#captionTemplateBtn"))) return;
      els.templateMenu.hidden = true;
    });
    els.markReadyBtn.addEventListener("click", () => {
      if (!state.active) return;
      els.statusSelect.value = "ready";
      updateField("status", "ready", true);
      toast("Moved to Ready to upload.", "success");
    });

    els.copyTitleBtn.addEventListener("click", () => copyText(state.active ? state.active.title : "", "Title").then((ok) => { if (ok && state.activeId) setTick(state.activeId, "title", true); }));
    els.copyCaptionBtn.addEventListener("click", () => copyText(state.active ? state.active.caption : "", "Caption").then((ok) => { if (ok && state.activeId) setTick(state.activeId, "caption", true); }));
    els.copyTagsBtn.addEventListener("click", () => copyText(state.active ? state.active.tags : "", "Tags").then((ok) => { if (ok && state.activeId) setTick(state.activeId, "tags", true); }));
    els.copyAllBtn.addEventListener("click", copySummary);

    // ---- upload helper
    els.uploadHelperBtn.addEventListener("click", () => openUploadHelper());
    els.uploadDialog.addEventListener("cancel", (event) => {
      event.preventDefault();
      closeUploadHelper();
    });
    els.uploadDialog.addEventListener("click", (event) => {
      if (event.target === els.uploadDialog) closeUploadHelper();
    });
    els.uploadClose.addEventListener("click", closeUploadHelper);
    els.uploadCloseBtn.addEventListener("click", closeUploadHelper);
    els.uploadResetBtn.addEventListener("click", () => {
      if (!state.active) return;
      delete state.uploadTicks[state.active.id];
      saveUploadTicks();
      renderUploadHelper();
    });
    els.uploadSteps.addEventListener("click", handleUploadStepClick);
    els.uploadSteps.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && event.target && event.target.id === "uploadLinkInput") {
        event.preventDefault();
        markBoxPublished();
      }
    });
    els.uploadAutoBtn.addEventListener("click", startAutoUpload);
    els.uploadAutoSetupBtn.addEventListener("click", openYoutubeDialog);

    // ---- YouTube settings (PC only)
    els.youtubeSettingsBtn.addEventListener("click", openYoutubeDialog);
    els.youtubeDialog.addEventListener("cancel", (event) => {
      event.preventDefault();
      closeYoutubeDialog();
    });
    els.youtubeDialog.addEventListener("click", (event) => {
      if (event.target === els.youtubeDialog) closeYoutubeDialog();
    });
    els.youtubeClose.addEventListener("click", closeYoutubeDialog);
    els.youtubeDoneBtn.addEventListener("click", closeYoutubeDialog);
    els.ytSaveBtn.addEventListener("click", saveYoutubeKeys);
    els.ytChannels.addEventListener("click", handleYoutubeChannelClick);

    // ---- editor: clip
    const pickClip = () => {
      if (!state.active || state.uploads.has("video")) return;
      els.clipInput.click();
    };
    els.clipEmpty.addEventListener("click", (event) => {
      event.stopPropagation();
      pickClip();
    });
    els.clipEmpty.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        event.stopPropagation();
        pickClip();
      }
    });
    els.clipStage.addEventListener("click", () => {
      if (state.active && !state.active.video) pickClip();
    });
    els.clipInput.addEventListener("change", () => {
      const file = els.clipInput.files && els.clipInput.files[0];
      els.clipInput.value = "";
      if (file) handleClipFile(file);
    });
    els.replaceClipBtn.addEventListener("click", pickClip);
    els.captureFrameBtn.addEventListener("click", openFramePicker);
    els.removeClipBtn.addEventListener("click", () => removeAssetWithConfirm("video"));

    els.clipStage.addEventListener("dragover", (event) => {
      if (!hasFileDrag(event) || !state.active) return;
      event.preventDefault();
      event.stopPropagation();
      event.dataTransfer.dropEffect = "copy";
      els.clipStage.classList.add("dragover");
    });
    els.clipStage.addEventListener("dragleave", (event) => {
      if (!els.clipStage.contains(event.relatedTarget)) els.clipStage.classList.remove("dragover");
    });
    els.clipStage.addEventListener("drop", (event) => {
      if (!state.active) return;
      event.preventDefault();
      event.stopPropagation();
      els.clipStage.classList.remove("dragover");
      const files = Array.from((event.dataTransfer && event.dataTransfer.files) || []);
      const video = files.find((f) => VIDEO_EXTS.has(extOf(f.name)));
      if (!video) {
        toast("Drop a video file here (MP4, MOV, WEBM, MKV…).", "info");
        return;
      }
      handleClipFile(video);
    });

    els.clipVideo.addEventListener("error", () => {
      if (!state.active || !state.active.video || !els.clipVideo.getAttribute("src")) return;
      els.clipUnplayable.hidden = false;
      els.clipVideo.hidden = true;
    });
    els.clipVideo.addEventListener("loadeddata", () => {
      if (!state.active || !state.active.video) return;
      els.clipUnplayable.hidden = true;
      els.clipVideo.hidden = false;
    });
    els.clipVideo.addEventListener("loadedmetadata", () => {
      if (!state.active || !state.active.video) return;
      const d = Number(els.clipVideo.duration);
      if (Number.isFinite(d) && d > 0 && !state.active.video.duration) {
        state.active.video.duration = d;
        renderClip();
        renderYtPreview();
      }
    });

    // ---- editor: thumbnail
    const pickThumb = () => {
      if (!state.active || state.uploads.has("thumbnail")) return;
      els.thumbInput.click();
    };
    els.thumbDrop.addEventListener("click", pickThumb);
    els.thumbDrop.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        pickThumb();
      }
    });
    els.uploadThumbBtn.addEventListener("click", pickThumb);
    els.frameThumbBtn.addEventListener("click", openFramePicker);
    els.removeThumbBtn.addEventListener("click", () => removeAssetWithConfirm("thumbnail"));
    els.thumbInput.addEventListener("change", () => {
      const file = els.thumbInput.files && els.thumbInput.files[0];
      els.thumbInput.value = "";
      if (file) handleThumbFile(file);
    });
    els.thumbDrop.addEventListener("dragover", (event) => {
      if (!hasFileDrag(event) || !state.active) return;
      event.preventDefault();
      event.stopPropagation();
      event.dataTransfer.dropEffect = "copy";
      els.thumbDrop.classList.add("dragover");
    });
    els.thumbDrop.addEventListener("dragleave", (event) => {
      if (!els.thumbDrop.contains(event.relatedTarget)) els.thumbDrop.classList.remove("dragover");
    });
    els.thumbDrop.addEventListener("drop", (event) => {
      if (!state.active) return;
      event.preventDefault();
      event.stopPropagation();
      els.thumbDrop.classList.remove("dragover");
      const files = Array.from((event.dataTransfer && event.dataTransfer.files) || []);
      const image = files.find((f) => THUMB_EXTS.has(extOf(f.name)));
      if (!image) {
        toast("Drop a JPG, PNG or GIF image here for the thumbnail.", "info");
        return;
      }
      handleThumbFile(image);
    });

    // ---- editor: captions
    els.uploadCaptionsBtn.addEventListener("click", () => {
      if (!state.active || state.uploads.has("captions")) return;
      els.captionsInput.click();
    });
    els.captionsInput.addEventListener("change", () => {
      const file = els.captionsInput.files && els.captionsInput.files[0];
      els.captionsInput.value = "";
      if (file) handleCaptionsFile(file);
    });
    els.removeCaptionsBtn.addEventListener("click", () => removeAssetWithConfirm("captions"));

    // ---- frame picker
    els.frameDialog.addEventListener("cancel", (event) => {
      event.preventDefault();
      closeFramePicker();
    });
    els.frameDialog.addEventListener("click", (event) => {
      if (event.target === els.frameDialog) closeFramePicker();
    });
    els.frameClose.addEventListener("click", () => closeFramePicker());
    els.frameCancel.addEventListener("click", () => closeFramePicker());
    els.frameRange.addEventListener("input", scrubFrame);
    els.framePlay.addEventListener("click", toggleFramePlay);
    els.frameCapture.addEventListener("click", captureFrame);
    els.frameVideo.addEventListener("play", () => { els.framePlay.textContent = "Pause"; });
    els.frameVideo.addEventListener("pause", () => { els.framePlay.textContent = "Play"; });
    els.frameVideo.addEventListener("ended", () => { els.framePlay.textContent = "Play"; });
    els.frameVideo.addEventListener("timeupdate", () => {
      const current = Number(els.frameVideo.currentTime) || 0;
      if (document.activeElement !== els.frameRange) els.frameRange.value = String(current);
      els.frameTime.textContent = formatTimePrecise(current);
    });
    els.frameVideo.addEventListener("error", () => {
      if (!els.frameDialog.open || state.frameBusy) return;
      els.frameCapture.disabled = true;
      toast("This clip could not be previewed here, so frame capture is unavailable. Upload a thumbnail image instead.", "error");
    });

    // ---- global drag & drop (clips dropped on the dashboard become new boxes)
    window.addEventListener("dragenter", (event) => {
      if (!hasFileDrag(event)) return;
      if (els.editorDialog.open || els.frameDialog.open) return;
      if (!state.activeId) {
        event.preventDefault();
        state.dragDepth += 1;
        if (!state.importing) els.dropOverlay.hidden = false;
      }
    });
    window.addEventListener("dragover", (event) => {
      if (!hasFileDrag(event)) return;
      // Always stop the browser from navigating to a dropped file.
      if (els.editorDialog.open || els.frameDialog.open || state.activeId) {
        event.preventDefault();
        if (event.dataTransfer) event.dataTransfer.dropEffect = "none";
        return;
      }
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
    });
    window.addEventListener("dragleave", (event) => {
      if (els.editorDialog.open || els.frameDialog.open) return;
      if (state.dragDepth > 0) state.dragDepth -= 1;
      if (state.dragDepth === 0) els.dropOverlay.hidden = true;
    });
    window.addEventListener("drop", (event) => {
      if (!hasFileDrag(event) && !(event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files.length)) return;
      if (els.editorDialog.open || els.frameDialog.open || state.activeId) {
        event.preventDefault();
        return;
      }
      event.preventDefault();
      hideDropOverlay();
      importDroppedVideos(event.dataTransfer ? event.dataTransfer.files : null);
    });

    // ---- channel dialog: Escape / backdrop are handled by the dialog itself above

    // ---- warn before leaving with unsaved edits or an import in progress
    window.addEventListener("beforeunload", (event) => {
      if ((els.editorDialog.open && (state.dirty || state.saving)) || state.importing) {
        event.preventDefault();
        event.returnValue = "";
      }
    });
  }

  // ------------------------------------------------------------------ start
  bindEvents();
  loadAbout();
  loadVideos();
})();
