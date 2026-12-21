package com.uploadboard.phone;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.security.SecureRandom;
import java.time.Instant;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * Offline Upload Board storage on the phone. Same box layout and API data as
 * app.py, kept in the app's private files folder. No Android imports, so it
 * can also be tested on a normal desktop JVM.
 */
final class OfflineLibrary {
    static final String APP_NAME = "Upload Board";
    static final String VERSION = "1.5.0";

    static final Pattern ID_RE = Pattern.compile("^v_[a-z0-9]{6,24}$");
    static final Pattern ASSET_FILE_RE = Pattern.compile("^(video|thumbnail|captions)\\.[a-z0-9]{2,5}$");

    static final long THUMB_MAX_BYTES = 25L * 1024L * 1024L;
    static final long CAPTION_MAX_BYTES = 10L * 1024L * 1024L;

    static final List<String> STATUSES = Arrays.asList("idea", "filming", "editing", "ready", "scheduled", "published");
    static final Map<String, String> STATUS_LABELS = new LinkedHashMap<>();
    static final List<String> VISIBILITIES = Arrays.asList("private", "unlisted", "public", "scheduled");
    static final List<String> AUDIENCES = Arrays.asList("all", "kids", "not_kids");
    static final Map<String, String> AUDIENCE_LABELS = new LinkedHashMap<>();
    static final List<String> CATEGORIES = Arrays.asList(
            "People & Blogs", "Entertainment", "Education", "Howto & Style",
            "Science & Technology", "Gaming", "Music", "Comedy", "Film & Animation",
            "Autos & Vehicles", "Sports", "Travel & Events", "News & Politics",
            "Pets & Animals", "Nonprofits & Activism"
    );
    static final Map<String, Integer> STRING_FIELDS = new LinkedHashMap<>();

    static final Map<String, String> MIME_BY_EXT = new LinkedHashMap<>();
    static final Map<String, AssetRule> ASSETS = new LinkedHashMap<>();

    static {
        STATUS_LABELS.put("idea", "Idea");
        STATUS_LABELS.put("filming", "Filming");
        STATUS_LABELS.put("editing", "Editing");
        STATUS_LABELS.put("ready", "Ready to upload");
        STATUS_LABELS.put("scheduled", "Scheduled");
        STATUS_LABELS.put("published", "Published");

        AUDIENCE_LABELS.put("all", "Made for all");
        AUDIENCE_LABELS.put("kids", "Made for kids");
        AUDIENCE_LABELS.put("not_kids", "Not made for kids");

        STRING_FIELDS.put("title", 300);
        STRING_FIELDS.put("caption", 30000);
        STRING_FIELDS.put("tags", 2000);
        STRING_FIELDS.put("notes", 20000);
        STRING_FIELDS.put("publishAt", 64);
        STRING_FIELDS.put("playlist", 300);
        STRING_FIELDS.put("category", 100);
        STRING_FIELDS.put("publishedUrl", 500);
        STRING_FIELDS.put("channel", 40);
        STRING_FIELDS.put("audience", 20);

        for (String ext : new String[]{"mp4", "m4v", "mov", "webm", "mkv", "avi", "flv", "3gp",
                "mts", "m2ts", "wmv", "mpeg", "mpg"}) {
            MIME_BY_EXT.put(ext, "video/" + (ext.equals("mkv") ? "x-matroska"
                    : ext.equals("mov") ? "quicktime"
                    : ext.equals("avi") ? "x-msvideo"
                    : ext.equals("flv") ? "x-flv"
                    : ext.equals("3gp") ? "3gpp"
                    : ext.equals("mts") || ext.equals("m2ts") ? "mp2t"
                    : ext.equals("wmv") ? "x-ms-wmv"
                    : ext.equals("mpeg") || ext.equals("mpg") ? "mpeg" : "mp4"));
        }
        MIME_BY_EXT.put("jpg", "image/jpeg");
        MIME_BY_EXT.put("jpeg", "image/jpeg");
        MIME_BY_EXT.put("png", "image/png");
        MIME_BY_EXT.put("gif", "image/gif");
        MIME_BY_EXT.put("srt", "application/x-subrip; charset=utf-8");
        MIME_BY_EXT.put("vtt", "text/vtt; charset=utf-8");
        MIME_BY_EXT.put("txt", "text/plain; charset=utf-8");

        ASSETS.put("video", new AssetRule("video",
                new String[]{"mp4", "m4v", "mov", "webm", "mkv", "avi", "flv", "3gp", "mts", "m2ts", "wmv", "mpeg", "mpg"},
                null));
        ASSETS.put("thumbnail", new AssetRule("thumbnail",
                new String[]{"jpg", "jpeg", "png", "gif"}, THUMB_MAX_BYTES));
        ASSETS.put("captions", new AssetRule("captions",
                new String[]{"srt", "vtt", "txt"}, CAPTION_MAX_BYTES));
    }

    static final class AssetRule {
        final String prefix;
        final Set<String> exts;
        final Long maxBytes;

        AssetRule(String prefix, String[] exts, Long maxBytes) {
            this.prefix = prefix;
            this.exts = new HashSet<>(Arrays.asList(exts));
            this.maxBytes = maxBytes;
        }
    }

    static final class Channel {
        final String id;
        final String name;
        final String handle;
        final String url;
        final boolean shorts;
        final String category;
        final String defaultTags;
        final Map<String, Object> raw;

        Channel(String id, String name, String handle, String url, boolean shorts, String category, String defaultTags, Map<String, Object> raw) {
            this.id = id;
            this.name = name;
            this.handle = handle;
            this.url = url;
            this.shorts = shorts;
            this.category = category;
            this.defaultTags = defaultTags;
            this.raw = raw;
        }
    }

    static final Map<String, Channel> CHANNELS = new LinkedHashMap<>();
    private static final Pattern CHANNEL_ID_RE = Pattern.compile("^[a-z0-9][a-z0-9_-]{0,31}$");

    /** Read channels from the bundled channels.json (same file as the PC app). */
    static synchronized void loadChannels(String json) {
        CHANNELS.clear();
        Object parsed = null;
        if (json != null && !json.trim().isEmpty()) {
            try {
                parsed = MiniJson.parse(json);
            } catch (RuntimeException e) {
                parsed = null;
            }
        }
        Object list = null;
        if (parsed instanceof Map) {
            list = ((Map<?, ?>) parsed).get("channels");
        } else if (parsed instanceof List) {
            list = parsed;
        }
        if (list instanceof List) {
            for (Object item : (List<?>) list) {
                Map<String, Object> raw = mapOf(item);
                if (raw == null) {
                    continue;
                }
                Channel channel = toChannel(raw);
                if (channel != null && !CHANNELS.containsKey(channel.id)) {
                    CHANNELS.put(channel.id, channel);
                }
            }
        }
        if (CHANNELS.isEmpty()) {
            Map<String, Object> raw = new LinkedHashMap<>();
            raw.put("id", "my-channel");
            raw.put("name", "My Channel");
            raw.put("short", "M");
            raw.put("handle", "@YourChannel");
            raw.put("url", "https://www.youtube.com/@YourChannel");
            raw.put("shorts", Boolean.TRUE);
            raw.put("category", "Howto & Style");
            raw.put("defaultTags", "shorts, how to, tips, tutorial, mychannel");
            raw.put("titleSuffix", " #Shorts");
            Channel channel = toChannel(raw);
            if (channel != null) {
                CHANNELS.put(channel.id, channel);
            }
        }
    }

    static Channel toChannel(Map<String, Object> raw) {
        String id = str(raw.get("id")).trim().toLowerCase(Locale.ROOT);
        if (!CHANNEL_ID_RE.matcher(id).matches()) {
            return null;
        }
        String name = str(raw.get("name")).trim();
        if (name.isEmpty()) {
            name = id;
        }
        if (name.length() > 60) {
            name = name.substring(0, 60);
        }
        boolean shorts = MiniJson.truthy(raw.get("shorts"));
        String category = str(raw.get("category")).trim();
        if (category.isEmpty()) {
            category = "People & Blogs";
        }
        String handle = str(raw.get("handle")).trim();
        if (handle.isEmpty()) {
            handle = "@" + name.replaceAll("\\s+", "");
        }
        String url = str(raw.get("url")).trim();
        String defaultTags = str(raw.get("defaultTags")).trim();
        Map<String, Object> clean = new LinkedHashMap<>(raw);
        clean.put("id", id);
        clean.put("name", name);
        clean.put("handle", handle);
        clean.put("url", url);
        clean.put("shorts", shorts);
        clean.put("category", category);
        clean.put("defaultTags", defaultTags);
        return new Channel(id, name, handle, url, shorts, category, defaultTags, clean);
    }

    static final class Fail extends Exception {
        final int status;

        Fail(int status, String message) {
            super(message);
            this.status = status;
        }
    }

    private static final DateTimeFormatter ISO = DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'")
            .withZone(ZoneOffset.UTC);
    private static final SecureRandom RANDOM = new SecureRandom();
    private static final Set<String> DECORATED_KEYS = new HashSet<>(Arrays.asList(
            "videoUrl", "thumbnailUrl", "captionsUrl", "channelName",
            "audienceLabel", "madeForKids", "missing", "ready"));

    private final Path root;
    private final Object lock = new Object();

    OfflineLibrary(File rootDir) {
        this(rootDir, null);
    }

    OfflineLibrary(File rootDir, String channelsJson) {
        loadChannels(channelsJson);
        this.root = rootDir.toPath().toAbsolutePath().normalize();
        try {
            Files.createDirectories(this.root);
        } catch (IOException e) {
            throw new IllegalStateException("Could not create phone storage: " + e.getMessage(), e);
        }
    }

    File rootDir() {
        return root.toFile();
    }

    static String nowIso() {
        return ISO.format(Instant.now());
    }

    // ------------------------------------------------------------------ paths

    private static String checkId(String boxId) throws Fail {
        if (boxId == null || !ID_RE.matcher(boxId).matches()) {
            throw new Fail(404, "Video box not found.");
        }
        return boxId;
    }

    private Path boxDir(String boxId) throws Fail {
        Path path = root.resolve(checkId(boxId)).normalize();
        if (!root.equals(path.getParent())) {
            throw new Fail(404, "Video box not found.");
        }
        return path;
    }

    private Path mediaPath(String boxId, String filename) throws Fail {
        if (filename == null || !ASSET_FILE_RE.matcher(filename).matches()) {
            throw new Fail(404, "File not found.");
        }
        Path box = boxDir(boxId);
        Path path = box.resolve(filename).normalize();
        if (!box.equals(path.getParent()) || !Files.isRegularFile(path)) {
            throw new Fail(404, "File not found.");
        }
        return path;
    }

    File mediaFile(String boxId, String filename) {
        try {
            return mediaPath(boxId, filename).toFile();
        } catch (Fail e) {
            return null;
        }
    }

    /** The clip / thumbnail / captions file of a box, for sharing or saving. */
    File assetFile(String boxId, String kind) {
        if (!"video".equals(kind) && !"thumbnail".equals(kind) && !"captions".equals(kind)) {
            return null;
        }
        try {
            LinkedHashMap<String, Object> meta = readMeta(boxId);
            if (meta == null) {
                return null;
            }
            Map<String, Object> asset = mapOf(meta.get(kind));
            if (asset == null) {
                return null;
            }
            Object name = asset.get("filename");
            if (!(name instanceof String)) {
                return null;
            }
            return mediaFile(boxId, (String) name);
        } catch (Exception e) {
            return null;
        }
    }

    /** The name the user's file had before it was added to the box. */
    String assetOriginalName(String boxId, String kind) {
        if (!"video".equals(kind) && !"thumbnail".equals(kind) && !"captions".equals(kind)) {
            return "";
        }
        try {
            LinkedHashMap<String, Object> meta = readMeta(boxId);
            Map<String, Object> asset = meta == null ? null : mapOf(meta.get(kind));
            if (asset == null) {
                return "";
            }
            String original = str(asset.get("originalName"));
            return original.isEmpty() ? str(asset.get("filename")) : original;
        } catch (Exception e) {
            return "";
        }
    }

    // ------------------------------------------------------------- meta helpers

    static LinkedHashMap<String, Object> defaultMeta(String boxId) {
        String stamp = nowIso();
        LinkedHashMap<String, Object> meta = new LinkedHashMap<>();
        meta.put("id", boxId);
        meta.put("createdAt", stamp);
        meta.put("updatedAt", stamp);
        meta.put("status", "idea");
        meta.put("channel", "");
        meta.put("title", "");
        meta.put("caption", "");
        meta.put("tags", "");
        meta.put("shorts", Boolean.FALSE);
        meta.put("visibility", "private");
        meta.put("publishAt", "");
        meta.put("playlist", "");
        meta.put("category", "People & Blogs");
        meta.put("audience", "all");
        meta.put("notes", "");
        meta.put("publishedUrl", "");
        meta.put("video", null);
        meta.put("thumbnail", null);
        meta.put("captions", null);
        return meta;
    }

    static String str(Object value) {
        return value == null ? "" : String.valueOf(value);
    }

    @SuppressWarnings("unchecked")
    static Map<String, Object> mapOf(Object value) {
        if (value instanceof Map) {
            return (Map<String, Object>) value;
        }
        return null;
    }

    static String channelName(Object channelId) {
        Channel ch = CHANNELS.get(str(channelId));
        return ch == null ? "" : ch.name;
    }

    static void applyChannelPresets(Map<String, Object> meta, String channelId, boolean setCategory, boolean fillTags) {
        Channel channel = CHANNELS.get(channelId == null ? "" : channelId);
        if (channel == null) {
            return;
        }
        meta.put("shorts", channel.shorts);
        if (setCategory) {
            String current = str(meta.get("category"));
            meta.put("category", channel.category.isEmpty() ? (current.isEmpty() ? "People & Blogs" : current) : channel.category);
        }
        if (fillTags && str(meta.get("tags")).trim().isEmpty() && !channel.defaultTags.isEmpty()) {
            meta.put("tags", channel.defaultTags);
        }
    }

    @SuppressWarnings("unchecked")
    static List<String> missingParts(Map<String, Object> meta) {
        List<String> missing = new ArrayList<>();
        if (!MiniJson.truthy(meta.get("video"))) {
            missing.add("Clip");
        }
        if (!MiniJson.truthy(meta.get("thumbnail"))) {
            missing.add("Thumbnail");
        }
        String title = str(meta.get("title"));
        if (title.trim().isEmpty()) {
            missing.add("Title");
        } else if (title.length() > 100) {
            missing.add("Title over 100 characters");
        }
        String caption = str(meta.get("caption"));
        if (caption.trim().isEmpty()) {
            missing.add("Caption");
        } else if (caption.length() > 5000) {
            missing.add("Caption over 5000 characters");
        }
        return missing;
    }

    LinkedHashMap<String, Object> decorate(Map<String, Object> meta) {
        LinkedHashMap<String, Object> out = new LinkedHashMap<>(meta);
        for (String kind : new String[]{"video", "thumbnail", "captions"}) {
            String url = "";
            Map<String, Object> asset = mapOf(out.get(kind));
            if (asset != null && !str(asset.get("filename")).isEmpty()) {
                url = "/media/" + str(meta.get("id")) + "/" + str(asset.get("filename"))
                        + "?v=" + MiniJson.asLong(asset.get("rev"), 0);
            }
            out.put(kind + "Url", url);
        }
        out.put("channelName", channelName(out.get("channel")));
        String audience = str(out.get("audience"));
        if (!AUDIENCE_LABELS.containsKey(audience)) {
            audience = "all";
        }
        out.put("audience", audience);
        out.put("audienceLabel", AUDIENCE_LABELS.get(audience));
        out.put("madeForKids", "kids".equals(audience));
        List<String> missing = missingParts(out);
        out.put("missing", missing);
        out.put("ready", missing.isEmpty());
        return out;
    }

    LinkedHashMap<String, Object> readMeta(String boxId) throws Fail {
        String id = checkId(boxId);
        Path metaPath = boxDir(id).resolve("meta.json");
        if (!Files.isRegularFile(metaPath)) {
            return null;
        }
        Object parsed;
        try {
            parsed = MiniJson.parse(new String(Files.readAllBytes(metaPath), StandardCharsets.UTF_8));
        } catch (Exception e) {
            return null;
        }
        Map<String, Object> data = mapOf(parsed);
        if (data == null || !id.equals(str(data.get("id")))) {
            return null;
        }
        LinkedHashMap<String, Object> meta = defaultMeta(id);
        boolean hadAudience = data.containsKey("audience");
        meta.putAll(data);
        if (!hadAudience) {
            meta.put("audience", MiniJson.truthy(data.get("madeForKids")) ? "kids" : "all");
        }
        if (!AUDIENCE_LABELS.containsKey(str(meta.get("audience")))) {
            meta.put("audience", "all");
        }
        meta.remove("madeForKids");
        for (String key : DECORATED_KEYS) {
            meta.remove(key);
        }
        return meta;
    }

    static void writeAtomic(Path target, byte[] bytes) throws IOException {
        Path dir = target.getParent();
        if (dir != null) {
            Files.createDirectories(dir);
        }
        Path tmp = target.resolveSibling(target.getFileName().toString() + ".tmp-"
                + Thread.currentThread().getId() + "-" + System.nanoTime());
        try {
            Files.write(tmp, bytes);
            try {
                Files.move(tmp, target, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
            } catch (IOException atomicFailed) {
                Files.move(tmp, target, StandardCopyOption.REPLACE_EXISTING);
            }
        } finally {
            try {
                Files.deleteIfExists(tmp);
            } catch (IOException ignored) {
            }
        }
    }

    private void writeMeta(Map<String, Object> meta) throws Fail {
        String id = checkId(str(meta.get("id")));
        LinkedHashMap<String, Object> raw = new LinkedHashMap<>();
        for (Map.Entry<String, Object> entry : meta.entrySet()) {
            if (!DECORATED_KEYS.contains(entry.getKey())) {
                raw.put(entry.getKey(), entry.getValue());
            }
        }
        Path box = boxDir(id);
        try {
            Files.createDirectories(box);
            writeAtomic(box.resolve("meta.json"), (MiniJson.pretty(raw) + "\n").getBytes(StandardCharsets.UTF_8));
        } catch (IOException e) {
            throw new Fail(500, "Could not save the box: " + e.getMessage());
        }
    }

    // -------------------------------------------------------------------- read

    List<Map<String, Object>> loadAllRaw() {
        List<Map<String, Object>> metas = new ArrayList<>();
        File[] children = root.toFile().listFiles();
        if (children == null) {
            return metas;
        }
        for (File child : children) {
            if (!child.isDirectory() || !ID_RE.matcher(child.getName()).matches()) {
                continue;
            }
            try {
                LinkedHashMap<String, Object> meta = readMeta(child.getName());
                if (meta != null) {
                    metas.add(meta);
                }
            } catch (Fail ignored) {
            }
        }
        metas.sort((a, b) -> str(b.get("updatedAt")).compareTo(str(a.get("updatedAt"))));
        return metas;
    }

    List<Map<String, Object>> listVideos() {
        synchronized (lock) {
            List<Map<String, Object>> out = new ArrayList<>();
            for (Map<String, Object> meta : loadAllRaw()) {
                out.add(decorate(meta));
            }
            return out;
        }
    }

    LinkedHashMap<String, Object> getVideo(String boxId) throws Fail {
        synchronized (lock) {
            LinkedHashMap<String, Object> meta = readMeta(boxId);
            if (meta == null) {
                throw new Fail(404, "Video box not found.");
            }
            return decorate(meta);
        }
    }

    // ------------------------------------------------------------------- write

    private String newId() {
        for (int attempt = 0; attempt < 50; attempt++) {
            String candidate = "v_" + Long.toString(System.currentTimeMillis(), 36)
                    + String.format(Locale.ROOT, "%04x", RANDOM.nextInt(0x10000));
            if (!Files.exists(root.resolve(candidate))) {
                return candidate;
            }
        }
        throw new IllegalStateException("Could not create a box id.");
    }

    LinkedHashMap<String, Object> createVideo(String title, String channel) throws Fail {
        title = title == null ? "" : title;
        if (title.length() > STRING_FIELDS.get("title")) {
            title = title.substring(0, STRING_FIELDS.get("title"));
        }
        channel = channel == null ? "" : channel;
        if (!CHANNELS.containsKey(channel)) {
            channel = "";
        }
        synchronized (lock) {
            String boxId;
            Path box;
            int attempts = 0;
            while (true) {
                boxId = newId();
                box = root.resolve(boxId);
                try {
                    Files.createDirectory(box);
                    break;
                } catch (IOException e) {
                    if (++attempts >= 5) {
                        throw new Fail(500, "Could not create a box folder.");
                    }
                }
            }
            LinkedHashMap<String, Object> meta = defaultMeta(boxId);
            meta.put("title", title);
            if (!channel.isEmpty()) {
                meta.put("channel", channel);
                applyChannelPresets(meta, channel, true, true);
            }
            writeMeta(meta);
            return decorate(meta);
        }
    }

    LinkedHashMap<String, Object> updateVideo(String boxId, Map<String, Object> patch) throws Fail {
        if (patch == null) {
            throw new Fail(400, "Expected a JSON object.");
        }
        synchronized (lock) {
            LinkedHashMap<String, Object> meta = readMeta(boxId);
            if (meta == null) {
                throw new Fail(404, "Video box not found.");
            }
            boolean changed = false;
            String oldChannel = str(meta.get("channel"));
            if (patch.containsKey("channel")) {
                String wanted = patch.get("channel") == null ? "" : str(patch.get("channel"));
                if (!wanted.isEmpty() && !CHANNELS.containsKey(wanted)) {
                    throw new Fail(400, "Unknown channel.");
                }
            }
            Map<String, Object> work = patch;
            if (patch.containsKey("audience")) {
                String wantedAudience = patch.get("audience") == null ? "" : str(patch.get("audience"));
                if (wantedAudience.isEmpty()) {
                    wantedAudience = "all";
                }
                if (!AUDIENCE_LABELS.containsKey(wantedAudience)) {
                    throw new Fail(400, "Unknown audience.");
                }
                work = new LinkedHashMap<>(patch);
                work.put("audience", wantedAudience);
            }
            for (Map.Entry<String, Integer> field : STRING_FIELDS.entrySet()) {
                String name = field.getKey();
                if (!work.containsKey(name)) {
                    continue;
                }
                Object raw = work.get(name);
                String value = raw == null ? "" : String.valueOf(raw);
                int limit = field.getValue();
                if (value.length() > limit) {
                    value = value.substring(0, limit);
                }
                if ("publishedUrl".equals(name)) {
                    value = value.trim();
                }
                if (!value.equals(str(meta.get(name)))) {
                    meta.put(name, value);
                    changed = true;
                }
            }
            if (work.containsKey("shorts")) {
                boolean value = MiniJson.truthy(work.get("shorts"));
                boolean current = MiniJson.truthy(meta.get("shorts"));
                if (current != value) {
                    meta.put("shorts", value);
                    changed = true;
                }
            }
            String newChannel = str(meta.get("channel"));
            if (!newChannel.equals(oldChannel) && CHANNELS.containsKey(newChannel)) {
                Channel preset = CHANNELS.get(newChannel);
                String tags = str(meta.get("tags"));
                if (!work.containsKey("tags") && tags.trim().isEmpty() && !preset.defaultTags.isEmpty()) {
                    meta.put("tags", preset.defaultTags);
                    changed = true;
                }
                if (!work.containsKey("shorts") && MiniJson.truthy(meta.get("shorts")) != preset.shorts) {
                    meta.put("shorts", preset.shorts);
                    changed = true;
                }
                if (!work.containsKey("category")) {
                    String category = str(meta.get("category"));
                    if (!CHANNELS.containsKey(oldChannel)
                            && (category.isEmpty() || "People & Blogs".equals(category) || preset.category.equals(category))
                            && !category.equals(preset.category)) {
                        meta.put("category", preset.category);
                        changed = true;
                    } else if (CHANNELS.containsKey(oldChannel)
                            && category.equals(CHANNELS.get(oldChannel).category)
                            && !category.equals(preset.category)) {
                        meta.put("category", preset.category);
                        changed = true;
                    }
                }
            }
            if (work.containsKey("status")) {
                String value = str(work.get("status"));
                if (!STATUSES.contains(value)) {
                    throw new Fail(400, "Unknown status.");
                }
                if (!value.equals(str(meta.get("status")))) {
                    meta.put("status", value);
                    changed = true;
                }
            }
            if (work.containsKey("visibility")) {
                String value = str(work.get("visibility"));
                if (!VISIBILITIES.contains(value)) {
                    throw new Fail(400, "Unknown visibility.");
                }
                if (!value.equals(str(meta.get("visibility")))) {
                    meta.put("visibility", value);
                    changed = true;
                }
            }
            if (changed) {
                meta.put("updatedAt", nowIso());
                writeMeta(meta);
            }
            return decorate(meta);
        }
    }

    void deleteVideo(String boxId) throws Fail {
        synchronized (lock) {
            Path box = boxDir(boxId);
            if (!Files.isDirectory(box)) {
                throw new Fail(404, "Video box not found.");
            }
            deleteTree(box);
        }
    }

    private static void deleteTree(Path path) throws Fail {
        try {
            if (Files.isDirectory(path)) {
                File[] children = path.toFile().listFiles();
                if (children != null) {
                    for (File child : children) {
                        deleteTree(child.toPath());
                    }
                }
            }
            Files.deleteIfExists(path);
        } catch (IOException e) {
            throw new Fail(500, "Could not delete: " + e.getMessage());
        }
    }

    LinkedHashMap<String, Object> duplicateVideo(String boxId) throws Fail {
        synchronized (lock) {
            LinkedHashMap<String, Object> source = readMeta(boxId);
            if (source == null) {
                throw new Fail(404, "Video box not found.");
            }
            String title = str(source.get("title")).trim();
            if (title.isEmpty()) {
                title = "Untitled video";
            }
            title = title + " (copy)";
            if (title.length() > STRING_FIELDS.get("title")) {
                title = title.substring(0, STRING_FIELDS.get("title"));
            }
            LinkedHashMap<String, Object> copy = defaultMeta(newId());
            for (String field : STRING_FIELDS.keySet()) {
                if ("publishedUrl".equals(field)) {
                    continue;
                }
                copy.put(field, source.containsKey(field) ? source.get(field) : str(copy.get(field)));
            }
            copy.put("title", title);
            copy.put("status", "idea");
            copy.put("visibility", "private");
            copy.put("publishAt", "");
            copy.put("shorts", MiniJson.truthy(source.get("shorts")));
            writeMeta(copy);
            return decorate(copy);
        }
    }

    // ------------------------------------------------------------------ assets

    static String cleanFilename(String name) {
        String value = name == null ? "" : name;
        value = value.replace('\\', '/');
        int slash = value.lastIndexOf('/');
        if (slash >= 0) {
            value = value.substring(slash + 1);
        }
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < value.length(); i++) {
            char c = value.charAt(i);
            if (c >= 0x20 && c != 0x7f) {
                sb.append(c);
            }
        }
        String cleaned = sb.toString().trim();
        if (cleaned.isEmpty()) {
            cleaned = "file";
        }
        return cleaned.length() > 200 ? cleaned.substring(0, 200) : cleaned;
    }

    static String extension(String name) {
        int dot = name == null ? -1 : name.lastIndexOf('.');
        if (dot < 0) {
            return "";
        }
        return name.substring(dot + 1).trim().toLowerCase(Locale.ROOT);
    }

    static long parseLong(Object value, long fallback) {
        if (value == null) {
            return fallback;
        }
        try {
            return Long.parseLong(String.valueOf(value).trim());
        } catch (NumberFormatException e) {
            return fallback;
        }
    }

    static double parseDouble(Object value, double fallback) {
        if (value == null) {
            return fallback;
        }
        try {
            double d = Double.parseDouble(String.valueOf(value).trim());
            return Double.isFinite(d) ? d : fallback;
        } catch (NumberFormatException e) {
            return fallback;
        }
    }

    LinkedHashMap<String, Object> saveAsset(
            String boxId, String kind, InputStream stream, long length,
            String originalName, Map<String, String> params) throws Fail {
        AssetRule rule = ASSETS.get(kind);
        if (rule == null) {
            throw new Fail(404, "Unknown file type.");
        }
        if (params == null) {
            params = new LinkedHashMap<>();
        }
        originalName = cleanFilename(originalName);
        String ext = extension(originalName);
        if ("jpeg".equals(ext)) {
            ext = "jpg";
        }
        if (!rule.exts.contains(ext)) {
            throw new Fail(400, "That file type is not supported here. Allowed: "
                    + join(rule.exts, ", ") + ".");
        }
        if (length <= 0) {
            throw new Fail(400, "The file is empty.");
        }
        if (rule.maxBytes != null && length > rule.maxBytes) {
            throw new Fail(413, "File is too large.");
        }
        synchronized (lock) {
            LinkedHashMap<String, Object> meta = readMeta(boxId);
            if (meta == null) {
                throw new Fail(404, "Video box not found.");
            }
            Path box = boxDir(boxId);
            String filename = rule.prefix + "." + ext;
            Path target = box.resolve(filename);
            Path tmp = box.resolve("." + rule.prefix + ".uploading.tmp");
            long remaining = length;
            try {
                Files.createDirectories(box);
                try (FileOutputStream out = new FileOutputStream(tmp.toFile())) {
                    byte[] buffer = new byte[256 * 1024];
                    while (remaining > 0) {
                        int want = (int) Math.min(buffer.length, remaining);
                        int read = stream.read(buffer, 0, want);
                        if (read < 0) {
                            throw new Fail(400, "The upload was interrupted.");
                        }
                        out.write(buffer, 0, read);
                        remaining -= read;
                    }
                }
                Map<String, Object> old = mapOf(meta.get(kind));
                if (old != null) {
                    String oldName = str(old.get("filename"));
                    if (!oldName.isEmpty() && !oldName.equals(filename)) {
                        try {
                            Files.deleteIfExists(box.resolve(oldName));
                        } catch (IOException ignored) {
                        }
                    }
                }
                try {
                    Files.move(tmp, target, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
                } catch (IOException atomicFailed) {
                    Files.move(tmp, target, StandardCopyOption.REPLACE_EXISTING);
                }
            } catch (Fail e) {
                try {
                    Files.deleteIfExists(tmp);
                } catch (IOException ignored) {
                }
                throw e;
            } catch (IOException e) {
                try {
                    Files.deleteIfExists(tmp);
                } catch (IOException ignored) {
                }
                throw new Fail(500, "Upload failed: " + e.getMessage());
            }
            long rev = parseLong(params.get("rev"), 0L);
            if (rev <= 0) {
                rev = System.currentTimeMillis();
            }
            LinkedHashMap<String, Object> asset = new LinkedHashMap<>();
            asset.put("filename", filename);
            asset.put("originalName", originalName);
            asset.put("size", length);
            asset.put("mime", MIME_BY_EXT.containsKey(ext) ? MIME_BY_EXT.get(ext) : "application/octet-stream");
            asset.put("rev", rev);
            if ("video".equals(kind)) {
                double duration = parseDouble(params.get("duration"), 0.0);
                asset.put("duration", Math.max(0.0, duration));
            }
            if ("thumbnail".equals(kind)) {
                asset.put("w", Math.max(0L, parseLong(params.get("w"), 0L)));
                asset.put("h", Math.max(0L, parseLong(params.get("h"), 0L)));
                String source = params.get("source") == null ? "upload" : params.get("source");
                asset.put("source", ("upload".equals(source) || "frame".equals(source)) ? source : "upload");
            }
            meta.put(kind, asset);
            meta.put("updatedAt", nowIso());
            writeMeta(meta);
            return decorate(meta);
        }
    }

    LinkedHashMap<String, Object> removeAsset(String boxId, String kind) throws Fail {
        if (!ASSETS.containsKey(kind)) {
            throw new Fail(404, "Unknown file type.");
        }
        synchronized (lock) {
            LinkedHashMap<String, Object> meta = readMeta(boxId);
            if (meta == null) {
                throw new Fail(404, "Video box not found.");
            }
            Map<String, Object> old = mapOf(meta.get(kind));
            if (old != null) {
                String oldName = str(old.get("filename"));
                if (!oldName.isEmpty()) {
                    try {
                        Files.deleteIfExists(boxDir(boxId).resolve(oldName));
                    } catch (IOException | Fail ignored) {
                    }
                }
                meta.put(kind, null);
                meta.put("updatedAt", nowIso());
                writeMeta(meta);
            }
            return decorate(meta);
        }
    }

    // ---------------------------------------------------------------- exports

    LinkedHashMap<String, Object> backup() {
        synchronized (lock) {
            LinkedHashMap<String, Object> out = new LinkedHashMap<>();
            out.put("app", APP_NAME);
            out.put("version", VERSION);
            out.put("exportedAt", nowIso());
            out.put("library", "app storage");
            List<Map<String, Object>> videos = new ArrayList<>();
            for (Map<String, Object> meta : loadAllRaw()) {
                videos.add(decorate(meta));
            }
            out.put("videos", videos);
            return out;
        }
    }

    private static String csvCell(Object value) {
        String s = value == null ? "" : String.valueOf(value);
        if (s.contains(",") || s.contains("\"") || s.contains("\n") || s.contains("\r")) {
            return "\"" + s.replace("\"", "\"\"") + "\"";
        }
        return s;
    }

    private String csvRow(List<Object> cells) {
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < cells.size(); i++) {
            if (i > 0) {
                sb.append(',');
            }
            sb.append(csvCell(cells.get(i)));
        }
        sb.append("\r\n");
        return sb.toString();
    }

    String exportCsv() {
        synchronized (lock) {
            StringBuilder sb = new StringBuilder("\ufeff");
            sb.append(csvRow(Arrays.asList(
                    "Box ID", "Channel", "Status", "Ready?", "Missing", "Title", "Caption", "Tags",
                    "Format", "Visibility", "Publish At", "Playlist", "Category",
                    "Audience", "Clip File", "Thumbnail File", "Subtitles File",
                    "YouTube URL", "Notes", "Created At", "Updated At")));
            for (Map<String, Object> meta : loadAllRaw()) {
                Map<String, Object> video = mapOf(meta.get("video"));
                Map<String, Object> thumb = mapOf(meta.get("thumbnail"));
                Map<String, Object> caps = mapOf(meta.get("captions"));
                List<String> missing = missingParts(meta);
                String channel = channelName(meta.get("channel"));
                if (channel.isEmpty()) {
                    channel = "Unassigned";
                }
                String status = str(meta.get("status"));
                String statusLabel = STATUS_LABELS.containsKey(status) ? STATUS_LABELS.get(status) : status;
                sb.append(csvRow(Arrays.asList(
                        str(meta.get("id")),
                        channel,
                        statusLabel,
                        missing.isEmpty() ? "Yes" : "No",
                        join(missing, ", "),
                        str(meta.get("title")),
                        str(meta.get("caption")),
                        str(meta.get("tags")),
                        MiniJson.truthy(meta.get("shorts")) ? "Short" : "Long video",
                        str(meta.get("visibility")),
                        str(meta.get("publishAt")),
                        str(meta.get("playlist")),
                        str(meta.get("category")),
                        AUDIENCE_LABELS.containsKey(str(meta.get("audience")))
                                ? AUDIENCE_LABELS.get(str(meta.get("audience"))) : AUDIENCE_LABELS.get("all"),
                        video == null ? "" : str(video.get("filename")),
                        thumb == null ? "" : str(thumb.get("filename")),
                        caps == null ? "" : str(caps.get("filename")),
                        str(meta.get("publishedUrl")),
                        str(meta.get("notes")),
                        str(meta.get("createdAt")),
                        str(meta.get("updatedAt"))
                )));
            }
            return sb.toString();
        }
    }

    static String join(Iterable<String> items, String sep) {
        StringBuilder sb = new StringBuilder();
        boolean first = true;
        for (String item : items) {
            if (!first) {
                sb.append(sep);
            }
            first = false;
            sb.append(item);
        }
        return sb.toString();
    }

    // ------------------------------------------------------------------ about

    LinkedHashMap<String, Object> about() {
        LinkedHashMap<String, Object> out = new LinkedHashMap<>();
        out.put("app", APP_NAME);
        out.put("version", VERSION);
        out.put("library", "app storage");
        out.put("categories", new ArrayList<>(CATEGORIES));
        List<Map<String, Object>> channels = new ArrayList<>();
        for (Channel ch : CHANNELS.values()) {
            channels.add(new LinkedHashMap<>(ch.raw));
        }
        out.put("channels", channels);
        List<Map<String, Object>> audiences = new ArrayList<>();
        for (String id : AUDIENCES) {
            LinkedHashMap<String, Object> item = new LinkedHashMap<>();
            item.put("id", id);
            item.put("label", AUDIENCE_LABELS.get(id));
            audiences.add(item);
        }
        out.put("audiences", audiences);
        out.put("sync", 1);
        out.put("offline", Boolean.TRUE);
        out.put("phoneApp", Boolean.TRUE);
        LinkedHashMap<String, Object> max = new LinkedHashMap<>();
        max.put("title", 100);
        max.put("caption", 5000);
        max.put("tags", 500);
        max.put("thumbnailBytes", 2 * 1024 * 1024);
        out.put("max", max);
        return out;
    }
}
