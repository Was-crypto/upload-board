package com.uploadboard.phone;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * Sends the phone's offline boxes to Upload Board on the PC over the home
 * Wi-Fi. Also finds the PC with the same UDP broadcast that app.py answers.
 * Pure Java (no Android imports) so the syncing logic can be tested on a JVM.
 */
final class SyncClient {
    static final int DISCOVERY_PORT = 8778;
    static final String DISCOVERY_MSG = "UPLOADBOARD_DISCOVER_V1";

    interface Listener {
        void onProgress(String message);
    }

    static final class PcInfo {
        String baseUrl;
        String version;
        boolean supportsSync;
    }

    static final class Result {
        int synced;
        int unchanged;
        int skipped;
        int failed;
        String pcUrl = "";
        final List<String> errors = new ArrayList<>();
        final List<String> skippedTitles = new ArrayList<>();

        boolean ok() {
            return failed == 0;
        }
    }

    static {
        // Sync runs in short bursts and some servers/proxies do not echo
        // "Connection: close", which can leave a dead socket in the reuse
        // pool. Turning keep-alive off for this process avoids that.
        System.setProperty("http.keepAlive", "false");
    }

    private SyncClient() {
    }

    // ------------------------------------------------------------- discovery

    static String discoverPc(int timeoutMs, InetAddress extraTarget) {
        String found = null;
        try (DatagramSocket sock = new DatagramSocket()) {
            sock.setBroadcast(true);
            sock.setSoTimeout(350);
            byte[] msg = DISCOVERY_MSG.getBytes(StandardCharsets.UTF_8);
            List<InetAddress> targets = new ArrayList<>();
            targets.add(InetAddress.getByName("255.255.255.255"));
            if (extraTarget != null && !targets.contains(extraTarget)) {
                targets.add(extraTarget);
            }
            long deadline = System.currentTimeMillis() + Math.max(500, timeoutMs);
            while (found == null && System.currentTimeMillis() < deadline) {
                for (InetAddress target : targets) {
                    try {
                        sock.send(new DatagramPacket(msg, msg.length, target, DISCOVERY_PORT));
                    } catch (Exception ignored) {
                    }
                }
                long roundEnd = Math.min(deadline, System.currentTimeMillis() + 800L);
                while (found == null && System.currentTimeMillis() < roundEnd) {
                    try {
                        byte[] buf = new byte[512];
                        DatagramPacket in = new DatagramPacket(buf, buf.length);
                        sock.receive(in);
                        String txt = new String(in.getData(), 0, in.getLength(), StandardCharsets.UTF_8);
                        Object parsed = MiniJson.parse(txt);
                        Map<String, Object> o = OfflineLibrary.mapOf(parsed);
                        if (o != null && OfflineLibrary.APP_NAME.equals(MiniJson.str(o, "app"))) {
                            long port = MiniJson.asLong(o.get("port"), 8777);
                            if (port > 0 && port <= 65535) {
                                found = "http://" + in.getAddress().getHostAddress() + ":" + port;
                            }
                        }
                    } catch (SocketTimeoutException te) {
                        break;
                    } catch (Exception ignored) {
                    }
                }
            }
        } catch (Exception ignored) {
        }
        return found;
    }

    // ------------------------------------------------------------------ HTTP

    private static final class HttpResult {
        int status;
        byte[] body = new byte[0];

        Map<String, Object> json() {
            try {
                Object parsed = MiniJson.parse(new String(body, StandardCharsets.UTF_8));
                return OfflineLibrary.mapOf(parsed);
            } catch (Exception e) {
                return null;
            }
        }

        String errorMessage() {
            Map<String, Object> map = json();
            if (map != null && map.get("error") != null) {
                return String.valueOf(map.get("error"));
            }
            return "PC answered with error " + status + ".";
        }

        boolean ok() {
            return status >= 200 && status < 300;
        }
    }

    private static byte[] readAll(InputStream in) throws IOException {
        if (in == null) {
            return new byte[0];
        }
        try (InputStream stream = in) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[16 * 1024];
            int n;
            while ((n = stream.read(buf)) >= 0) {
                out.write(buf, 0, n);
            }
            return out.toByteArray();
        }
    }

    private static HttpResult request(String url, String method, byte[] body, String contentType,
                                      int connectTimeoutMs, int readTimeoutMs) throws IOException {
        HttpURLConnection conn = (HttpURLConnection) new URL(url).openConnection();
        try {
            conn.setRequestMethod(method);
            conn.setInstanceFollowRedirects(false);
            conn.setUseCaches(false);
            conn.setConnectTimeout(connectTimeoutMs);
            conn.setReadTimeout(readTimeoutMs);
            conn.setRequestProperty("Accept", "application/json");
            conn.setRequestProperty("Connection", "close");
            if (body != null) {
                conn.setDoOutput(true);
                conn.setFixedLengthStreamingMode(body.length);
                if (contentType != null) {
                    conn.setRequestProperty("Content-Type", contentType);
                }
                try (OutputStream os = conn.getOutputStream()) {
                    os.write(body);
                }
            }
            HttpResult result = new HttpResult();
            result.status = conn.getResponseCode();
            InputStream stream;
            try {
                stream = conn.getInputStream();
            } catch (IOException e) {
                stream = conn.getErrorStream();
            }
            result.body = readAll(stream);
            return result;
        } finally {
            conn.disconnect();
        }
    }

    private static HttpResult uploadFile(String url, File file, int connectTimeoutMs, int readTimeoutMs)
            throws IOException {
        HttpURLConnection conn = (HttpURLConnection) new URL(url).openConnection();
        try {
            long length = file.length();
            conn.setRequestMethod("PUT");
            conn.setInstanceFollowRedirects(false);
            conn.setUseCaches(false);
            conn.setConnectTimeout(connectTimeoutMs);
            conn.setReadTimeout(readTimeoutMs);
            conn.setRequestProperty("Accept", "application/json");
            conn.setRequestProperty("Content-Type", "application/octet-stream");
            conn.setRequestProperty("Connection", "close");
            conn.setDoOutput(true);
            conn.setFixedLengthStreamingMode(length);
            try (OutputStream os = conn.getOutputStream(); FileInputStream fis = new FileInputStream(file)) {
                byte[] buf = new byte[128 * 1024];
                int n;
                while ((n = fis.read(buf)) >= 0) {
                    os.write(buf, 0, n);
                }
            }
            HttpResult result = new HttpResult();
            result.status = conn.getResponseCode();
            InputStream stream;
            try {
                stream = conn.getInputStream();
            } catch (IOException e) {
                stream = conn.getErrorStream();
            }
            result.body = readAll(stream);
            return result;
        } finally {
            conn.disconnect();
        }
    }

    private static String jsonBody(Map<String, Object> data) {
        return MiniJson.stringify(data);
    }

    // ------------------------------------------------------------------ probe

    static PcInfo probePc(String baseUrl, int timeoutMs) {
        if (baseUrl == null || baseUrl.isEmpty()) {
            return null;
        }
        try {
            HttpResult res = request(baseUrl + "/api/about", "GET", null, null, timeoutMs, timeoutMs);
            if (!res.ok()) {
                return null;
            }
            Map<String, Object> data = res.json();
            if (data == null || !OfflineLibrary.APP_NAME.equals(MiniJson.str(data, "app"))) {
                return null;
            }
            PcInfo info = new PcInfo();
            info.baseUrl = baseUrl;
            info.version = MiniJson.str(data, "version");
            info.supportsSync = MiniJson.asLong(data.get("sync"), 0) >= 1;
            return info;
        } catch (Exception e) {
            return null;
        }
    }

    // ------------------------------------------------------------------- sync

    private static boolean sameAsset(Map<String, Object> phone, Map<String, Object> pc, String kind) {
        if (phone == null || pc == null) {
            return phone == null && pc == null;
        }
        String phoneFile = MiniJson.str(phone, "filename");
        String pcFile = MiniJson.str(pc, "filename");
        if (phoneFile.isEmpty()) {
            return pcFile.isEmpty();
        }
        if (pcFile.isEmpty() || !phoneFile.equals(pcFile)) {
            return false;
        }
        if (!MiniJson.str(phone, "originalName").equals(MiniJson.str(pc, "originalName"))) {
            return false;
        }
        if (MiniJson.asLong(phone.get("size"), -1) != MiniJson.asLong(pc.get("size"), -2)) {
            return false;
        }
        if (MiniJson.asLong(phone.get("rev"), 0) != MiniJson.asLong(pc.get("rev"), -1)) {
            return false;
        }
        if ("video".equals(kind)) {
            double a = MiniJson.asDouble(phone.get("duration"), 0.0);
            double b = MiniJson.asDouble(pc.get("duration"), 0.0);
            if (Math.abs(a - b) > 0.0001) {
                return false;
            }
        } else if ("thumbnail".equals(kind)) {
            if (MiniJson.asLong(phone.get("w"), 0) != MiniJson.asLong(pc.get("w"), -1)) {
                return false;
            }
            if (MiniJson.asLong(phone.get("h"), 0) != MiniJson.asLong(pc.get("h"), -1)) {
                return false;
            }
            String a = MiniJson.str(phone, "source");
            String b = MiniJson.str(pc, "source");
            if (a.isEmpty()) {
                a = "upload";
            }
            if (b.isEmpty()) {
                b = "upload";
            }
            if (!a.equals(b)) {
                return false;
            }
        }
        return true;
    }

    private static String assetKindKey(String kind) {
        return kind;
    }

    private static String uploadQuery(Map<String, Object> phoneAsset, String kind) {
        List<String> pairs = new ArrayList<>();
        String name = MiniJson.str(phoneAsset, "originalName");
        if (name.isEmpty()) {
            name = MiniJson.str(phoneAsset, "filename");
        }
        pairs.add("filename=" + urlEncode(name));
        long rev = MiniJson.asLong(phoneAsset.get("rev"), 0);
        if (rev > 0) {
            pairs.add("rev=" + rev);
        }
        if ("video".equals(kind)) {
            double duration = MiniJson.asDouble(phoneAsset.get("duration"), 0.0);
            if (duration > 0) {
                pairs.add("duration=" + formatNumber(phoneAsset.get("duration")));
            }
        } else if ("thumbnail".equals(kind)) {
            long w = MiniJson.asLong(phoneAsset.get("w"), 0);
            long h = MiniJson.asLong(phoneAsset.get("h"), 0);
            if (w > 0) {
                pairs.add("w=" + w);
            }
            if (h > 0) {
                pairs.add("h=" + h);
            }
            String source = MiniJson.str(phoneAsset, "source");
            if (!source.isEmpty()) {
                pairs.add("source=" + urlEncode(source));
            }
        }
        return String.join("&", pairs);
    }

    private static String formatNumber(Object value) {
        if (value instanceof Number) {
            double d = ((Number) value).doubleValue();
            if (d == Math.rint(d) && Math.abs(d) < 1e15) {
                return String.valueOf((long) d);
            }
            return String.valueOf(d);
        }
        return String.valueOf(value);
    }

    private static String urlEncode(String value) {
        try {
            return URLEncoder.encode(value == null ? "" : value, "UTF-8");
        } catch (Exception e) {
            return "";
        }
    }

    private static String shorten(String title, int max) {
        String t = title == null ? "" : title.replaceAll("\\s+", " ").trim();
        if (t.isEmpty()) {
            return "Untitled video";
        }
        return t.length() <= max ? t : t.substring(0, max - 1) + "...";
    }

    static Result syncAll(OfflineLibrary library, String baseUrl, boolean replace, Listener listener) {
        Result result = new Result();
        result.pcUrl = baseUrl;
        PcInfo info = probePc(baseUrl, 3500);
        if (info == null) {
            result.failed = 1;
            result.errors.add("Could not reach Upload Board on your PC. Open \"Start Upload Board (Phone).bat\" on the PC and check that both devices use the same Wi-Fi.");
            return result;
        }
        if (!info.supportsSync) {
            result.failed = 1;
            result.errors.add("Your PC has an older Upload Board (" + (info.version.isEmpty() ? "unknown" : info.version)
                    + "). Close it, update the app folder to version " + OfflineLibrary.VERSION
                    + ", then start \"Start Upload Board (Phone).bat\" again.");
            return result;
        }

        List<Map<String, Object>> metas = library.loadAllRaw();
        int total = metas.size();
        if (total == 0) {
            return result;
        }
        for (int i = 0; i < total; i++) {
            Map<String, Object> meta = metas.get(i);
            String id = MiniJson.str(meta, "id");
            String title = shorten(MiniJson.str(meta, "title"), 42);
            if (listener != null) {
                listener.onProgress("Saving box " + (i + 1) + " of " + total + "\n" + title);
            }
            try {
                Map<String, Object> payload = new LinkedHashMap<>();
                payload.put("meta", meta);
                payload.put("replace", replace);
                HttpResult res = request(
                        baseUrl + "/api/sync/box",
                        "POST",
                        jsonBody(payload).getBytes(StandardCharsets.UTF_8),
                        "application/json; charset=utf-8",
                        5000, 20000
                );
                if (!res.ok()) {
                    result.failed++;
                    result.errors.add(title + ": " + res.errorMessage());
                    continue;
                }
                Map<String, Object> response = res.json();
                if (response == null) {
                    result.failed++;
                    result.errors.add(title + ": PC sent an unexpected reply.");
                    continue;
                }
                String status = MiniJson.str(response, "status");
                Map<String, Object> pcVideo = OfflineLibrary.mapOf(response.get("video"));
                if ("skipped".equals(status)) {
                    result.skipped++;
                    result.skippedTitles.add(title);
                    continue;
                }
                if (!"accepted".equals(status) || pcVideo == null) {
                    result.failed++;
                    result.errors.add(title + ": PC did not accept this box.");
                    continue;
                }
                boolean changed = MiniJson.truthy(response.get("changed"));
                boolean boxOk = true;

                for (String kind : new String[]{"video", "thumbnail", "captions"}) {
                    Map<String, Object> phoneAsset = OfflineLibrary.mapOf(meta.get(kind));
                    if (phoneAsset != null && MiniJson.str(phoneAsset, "filename").isEmpty()) {
                        phoneAsset = null;
                    }
                    Map<String, Object> pcAsset = OfflineLibrary.mapOf(pcVideo.get(kind));
                    if (pcAsset != null && MiniJson.str(pcAsset, "filename").isEmpty()) {
                        pcAsset = null;
                    }
                    if (phoneAsset != null) {
                        if (sameAsset(phoneAsset, pcAsset, kind)) {
                            continue;
                        }
                        File local = library.mediaFile(id, MiniJson.str(phoneAsset, "filename"));
                        if (local == null || !local.isFile()) {
                            boxOk = false;
                            result.failed++;
                            result.errors.add(title + ": " + assetLabel(kind) + " file is missing on the phone.");
                            break;
                        }
                        if (listener != null && "video".equals(kind)) {
                            listener.onProgress("Uploading clip for box " + (i + 1) + " of " + total + "\n" + title);
                        }
                        String url = baseUrl + "/api/sync/box/" + urlEncode(id) + "/asset/" + kind
                                + "?" + uploadQuery(phoneAsset, kind);
                        HttpResult up = uploadFile(url, local, 5000, 120000);
                        if (!up.ok()) {
                            boxOk = false;
                            result.failed++;
                            result.errors.add(title + ": " + assetLabel(kind) + " upload failed - " + up.errorMessage());
                            break;
                        }
                        Map<String, Object> updated = up.json();
                        if (updated != null) {
                            pcVideo = updated;
                        }
                        changed = true;
                    } else if (pcAsset != null) {
                        HttpResult del = request(
                                baseUrl + "/api/sync/box/" + urlEncode(id) + "/asset/" + kind,
                                "DELETE", null, null, 5000, 20000
                        );
                        if (!del.ok()) {
                            boxOk = false;
                            result.failed++;
                            result.errors.add(title + ": could not remove the old " + assetLabel(kind) + " on the PC.");
                            break;
                        }
                        Map<String, Object> updated = del.json();
                        if (updated != null) {
                            pcVideo = updated;
                        }
                        changed = true;
                    }
                }
                if (!boxOk) {
                    continue;
                }
                if (changed) {
                    result.synced++;
                } else {
                    result.unchanged++;
                }
            } catch (SocketTimeoutException e) {
                result.failed++;
                result.errors.add(title + ": the PC took too long to answer.");
            } catch (IOException e) {
                result.failed++;
                result.errors.add(title + ": lost the connection to the PC.");
            } catch (Exception e) {
                result.failed++;
                result.errors.add(title + ": " + (e.getMessage() == null ? "could not sync." : e.getMessage()));
            }
        }
        return result;
    }

    private static String assetLabel(String kind) {
        if ("video".equals(kind)) {
            return "clip";
        }
        if ("thumbnail".equals(kind)) {
            return "thumbnail";
        }
        if ("captions".equals(kind)) {
            return "subtitles";
        }
        return kind;
    }
}
