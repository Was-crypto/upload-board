package com.uploadboard.phone;

import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * Tiny loopback HTTP server that serves the normal Upload Board web UI and
 * the offline API on the phone (127.0.0.1, random port). Uses only plain Java
 * sockets so it also runs in a desktop JVM test.
 */
final class OfflineServer {
    interface AssetSource {
        byte[] load(String name) throws IOException;
    }

    private static final int MAX_JSON_BYTES = 2 * 1024 * 1024;
    private static final Map<String, String[]> STATIC_FILES = new LinkedHashMap<>();

    static {
        STATIC_FILES.put("/", new String[]{"index.html", "text/html; charset=utf-8"});
        STATIC_FILES.put("/index.html", new String[]{"index.html", "text/html; charset=utf-8"});
        STATIC_FILES.put("/static/styles.css", new String[]{"styles.css", "text/css; charset=utf-8"});
        STATIC_FILES.put("/static/app.js", new String[]{"app.js", "text/javascript; charset=utf-8"});
        STATIC_FILES.put("/favicon.svg", new String[]{"favicon.svg", "image/svg+xml"});
    }

    private final OfflineLibrary library;
    private final AssetSource assets;
    private ServerSocket server;
    private Thread thread;
    private volatile boolean running;

    OfflineServer(OfflineLibrary library, AssetSource assets) {
        this.library = library;
        this.assets = assets;
    }

    void start() throws IOException {
        if (running) {
            return;
        }
        server = new ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"));
        running = true;
        thread = new Thread(this::acceptLoop, "ub-offline-http");
        thread.setDaemon(true);
        thread.start();
    }

    int port() {
        return server == null ? 0 : server.getLocalPort();
    }

    String baseUrl() {
        return "http://127.0.0.1:" + port();
    }

    void stop() {
        running = false;
        if (server != null) {
            try {
                server.close();
            } catch (IOException ignored) {
            }
        }
    }

    private void acceptLoop() {
        while (running) {
            try {
                final Socket socket = server.accept();
                Thread worker = new Thread(() -> handle(socket), "ub-offline-req");
                worker.setDaemon(true);
                worker.start();
            } catch (IOException e) {
                if (!running) {
                    break;
                }
            }
        }
    }

    private static final class Request {
        String method;
        String rawPath;
        String rawQuery;
        final Map<String, String> headers = new LinkedHashMap<>();
        final Map<String, String> query = new LinkedHashMap<>();
        List<String> parts = new ArrayList<>();
        String path;
        InputStream body;
    }

    private void handle(Socket socket) {
        try (Socket sock = socket) {
            sock.setSoTimeout(45000);
            BufferedInputStream in = new BufferedInputStream(sock.getInputStream(), 64 * 1024);
            BufferedOutputStream out = new BufferedOutputStream(sock.getOutputStream(), 64 * 1024);
            Request req;
            try {
                req = readRequest(in);
            } catch (OfflineLibrary.Fail e) {
                sendJson(out, e.status, errorMap(e.getMessage()), false);
                return;
            }
            if (req == null) {
                return;
            }
            try {
                route(req, in, out);
            } catch (OfflineLibrary.Fail e) {
                sendJson(out, e.status, errorMap(e.getMessage()), false);
            } catch (Exception e) {
                sendJson(out, 500, errorMap("Something went wrong in the phone app."), false);
            }
            out.flush();
        } catch (IOException ignored) {
            // The browser closed the connection (normal when a video is paused or skipped).
        }
    }

    private static Map<String, Object> errorMap(String message) {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("error", message);
        return body;
    }

    private static Request readRequest(InputStream in) throws IOException, OfflineLibrary.Fail {
        String requestLine = readLine(in, 8192);
        if (requestLine == null || requestLine.isEmpty()) {
            return null;
        }
        String[] bits = requestLine.split(" ");
        if (bits.length < 3) {
            throw new OfflineLibrary.Fail(400, "Bad request.");
        }
        Request req = new Request();
        req.method = bits[0].toUpperCase(Locale.ROOT);
        String target = bits[1];
        int q = target.indexOf('?');
        if (q >= 0) {
            req.rawPath = target.substring(0, q);
            req.rawQuery = target.substring(q + 1);
        } else {
            req.rawPath = target;
            req.rawQuery = "";
        }
        int lines = 0;
        while (true) {
            String line = readLine(in, 8192);
            if (line == null || line.isEmpty()) {
                break;
            }
            if (++lines > 120) {
                throw new OfflineLibrary.Fail(400, "Too many headers.");
            }
            int colon = line.indexOf(':');
            if (colon <= 0) {
                continue;
            }
            String key = line.substring(0, colon).trim().toLowerCase(Locale.ROOT);
            String value = line.substring(colon + 1).trim();
            req.headers.put(key, value);
        }
        req.path = URLDecoder.decode(req.rawPath, "UTF-8");
        for (String seg : req.rawPath.split("/")) {
            if (!seg.isEmpty()) {
                req.parts.add(URLDecoder.decode(seg, "UTF-8"));
            }
        }
        if (!req.rawQuery.isEmpty()) {
            for (String pair : req.rawQuery.split("&")) {
                if (pair.isEmpty()) {
                    continue;
                }
                int eq = pair.indexOf('=');
                String k = eq >= 0 ? pair.substring(0, eq) : pair;
                String v = eq >= 0 ? pair.substring(eq + 1) : "";
                req.query.put(URLDecoder.decode(k, "UTF-8"), URLDecoder.decode(v, "UTF-8"));
            }
        }
        req.body = in;
        return req;
    }

    private static String readLine(InputStream in, int max) throws IOException {
        ByteArrayOutputStream buf = new ByteArrayOutputStream();
        int b;
        boolean any = false;
        while ((b = in.read()) >= 0) {
            any = true;
            if (b == '\n') {
                break;
            }
            if (b != '\r') {
                if (buf.size() >= max) {
                    break;
                }
                buf.write(b);
            }
        }
        if (!any) {
            return null;
        }
        return new String(buf.toByteArray(), StandardCharsets.ISO_8859_1);
    }

    // ------------------------------------------------------------------ routes

    private void route(Request req, InputStream in, OutputStream out) throws IOException, OfflineLibrary.Fail {
        String method = req.method;
        boolean head = "HEAD".equals(method);
        if (head) {
            method = "GET";
        }
        boolean isGet = "GET".equals(method);
        boolean isPost = "POST".equals(method);
        boolean isPut = "PUT".equals(method);
        boolean isDelete = "DELETE".equals(method);

        if (isGet && STATIC_FILES.containsKey(req.rawPath)) {
            String[] info = STATIC_FILES.get(req.rawPath);
            byte[] body = assets.load("web/" + info[0]);
            Map<String, String> headers = new LinkedHashMap<>();
            headers.put("Cache-Control", "no-cache");
            send(out, 200, info[1], body, headers, head);
            return;
        }

        List<String> p = req.parts;

        if (isGet) {
            if (p.size() == 2 && "api".equals(p.get(0)) && "videos".equals(p.get(1))) {
                Map<String, Object> body = new LinkedHashMap<>();
                body.put("videos", library.listVideos());
                sendJson(out, 200, body, false);
                return;
            }
            if (p.size() == 3 && "api".equals(p.get(0)) && "videos".equals(p.get(1))) {
                sendJson(out, 200, library.getVideo(p.get(2)), false);
                return;
            }
            if ("/api/about".equals(req.rawPath)) {
                sendJson(out, 200, library.about(), false);
                return;
            }
            if ("/api/backup.json".equals(req.rawPath)) {
                byte[] body = (MiniJson.pretty(library.backup()) + "\n").getBytes(StandardCharsets.UTF_8);
                Map<String, String> headers = new LinkedHashMap<>();
                headers.put("Content-Disposition", "attachment; filename=\"upload-board-backup.json\"");
                headers.put("Cache-Control", "no-store");
                send(out, 200, "application/json; charset=utf-8", body, headers, head);
                return;
            }
            if ("/api/export.csv".equals(req.rawPath)) {
                byte[] body = library.exportCsv().getBytes(StandardCharsets.UTF_8);
                Map<String, String> headers = new LinkedHashMap<>();
                headers.put("Content-Disposition", "attachment; filename=\"upload-plan.csv\"");
                headers.put("Cache-Control", "no-store");
                send(out, 200, "text/csv; charset=utf-8", body, headers, head);
                return;
            }
            if (p.size() == 3 && "media".equals(p.get(0))) {
                serveMedia(req, p.get(1), p.get(2), req.query.containsKey("v"), head, out);
                return;
            }
        }

        if (isPost) {
            if (p.size() == 2 && "api".equals(p.get(0)) && "videos".equals(p.get(1))) {
                Map<String, Object> data = readJsonObject(req);
                String title = data.get("title") == null ? "" : String.valueOf(data.get("title"));
                String channel = data.get("channel") == null ? "" : String.valueOf(data.get("channel"));
                sendJson(out, 201, library.createVideo(title, channel), false);
                return;
            }
            if (p.size() == 4 && "api".equals(p.get(0)) && "videos".equals(p.get(1)) && "duplicate".equals(p.get(3))) {
                sendJson(out, 201, library.duplicateVideo(p.get(2)), false);
                return;
            }
            if (p.size() == 4 && "api".equals(p.get(0)) && "videos".equals(p.get(1)) && "open".equals(p.get(3))) {
                // Folders live inside the app on a phone; nothing to open in a file manager.
                library.getVideo(p.get(2));
                Map<String, Object> body = new LinkedHashMap<>();
                body.put("ok", Boolean.TRUE);
                body.put("path", "Saved on this phone (app storage)");
                sendJson(out, 200, body, false);
                return;
            }
            if ("/api/open-library".equals(req.rawPath)) {
                Map<String, Object> body = new LinkedHashMap<>();
                body.put("ok", Boolean.TRUE);
                body.put("path", "Saved on this phone (app storage)");
                sendJson(out, 200, body, false);
                return;
            }
        }

        if (isPut) {
            if (p.size() == 3 && "api".equals(p.get(0)) && "videos".equals(p.get(1))) {
                Map<String, Object> patch = readJsonObject(req);
                sendJson(out, 200, library.updateVideo(p.get(2), patch), false);
                return;
            }
            if (p.size() == 5 && "api".equals(p.get(0)) && "videos".equals(p.get(1)) && "asset".equals(p.get(3))) {
                Map<String, Object> updated = receiveAsset(p.get(2), p.get(4), req);
                sendJson(out, 200, updated, false);
                return;
            }
        }

        if (isDelete) {
            if (p.size() == 3 && "api".equals(p.get(0)) && "videos".equals(p.get(1))) {
                library.deleteVideo(p.get(2));
                Map<String, Object> body = new LinkedHashMap<>();
                body.put("ok", Boolean.TRUE);
                sendJson(out, 200, body, false);
                return;
            }
            if (p.size() == 5 && "api".equals(p.get(0)) && "videos".equals(p.get(1)) && "asset".equals(p.get(3))) {
                sendJson(out, 200, library.removeAsset(p.get(2), p.get(4)), false);
                return;
            }
        }

        sendJson(out, 404, errorMap("Not found."), false);
    }

    private Map<String, Object> receiveAsset(String boxId, String kind, Request req)
            throws OfflineLibrary.Fail, IOException {
        String rawLen = req.headers.get("content-length");
        if (rawLen == null) {
            throw new OfflineLibrary.Fail(411, "Missing Content-Length.");
        }
        long length;
        try {
            length = Long.parseLong(rawLen.trim());
        } catch (NumberFormatException e) {
            throw new OfflineLibrary.Fail(400, "Invalid Content-Length.");
        }
        String filename = req.query.containsKey("filename") ? req.query.get("filename")
                : ("thumbnail".equals(kind) ? "capture.jpg" : "file");
        Map<String, String> params = new LinkedHashMap<>(req.query);
        return library.saveAsset(boxId, kind, req.body, length, filename, params);
    }

    private static Map<String, Object> readJsonObject(Request req) throws IOException, OfflineLibrary.Fail {
        String te = req.headers.get("transfer-encoding");
        String rawLen = req.headers.get("content-length");
        byte[] raw;
        if (te != null && te.toLowerCase(Locale.ROOT).contains("chunked")) {
            raw = readChunked(req.body, MAX_JSON_BYTES);
        } else if (rawLen == null) {
            return new LinkedHashMap<>();
        } else {
            long length;
            try {
                length = Long.parseLong(rawLen.trim());
            } catch (NumberFormatException e) {
                throw new OfflineLibrary.Fail(400, "Invalid Content-Length.");
            }
            if (length < 0 || length > MAX_JSON_BYTES) {
                throw new OfflineLibrary.Fail(413, "Request is too large.");
            }
            if (length == 0) {
                return new LinkedHashMap<>();
            }
            raw = readExactly(req.body, (int) length);
        }
        if (raw.length == 0) {
            return new LinkedHashMap<>();
        }
        Object parsed;
        try {
            parsed = MiniJson.parse(new String(raw, StandardCharsets.UTF_8));
        } catch (RuntimeException e) {
            throw new OfflineLibrary.Fail(400, "Invalid JSON.");
        }
        Map<String, Object> map = OfflineLibrary.mapOf(parsed);
        if (map == null) {
            throw new OfflineLibrary.Fail(400, "Expected a JSON object.");
        }
        return map;
    }

    private static byte[] readExactly(InputStream in, int length) throws IOException, OfflineLibrary.Fail {
        byte[] buf = new byte[length];
        int off = 0;
        while (off < length) {
            int n = in.read(buf, off, length - off);
            if (n < 0) {
                throw new OfflineLibrary.Fail(400, "The request body was interrupted.");
            }
            off += n;
        }
        return buf;
    }

    private static byte[] readChunked(InputStream in, int maxBytes) throws IOException, OfflineLibrary.Fail {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        while (true) {
            String sizeLine = readLine(in, 128);
            if (sizeLine == null) {
                throw new OfflineLibrary.Fail(400, "Invalid chunked body.");
            }
            int semi = sizeLine.indexOf(';');
            if (semi >= 0) {
                sizeLine = sizeLine.substring(0, semi);
            }
            int size;
            try {
                size = Integer.parseInt(sizeLine.trim(), 16);
            } catch (NumberFormatException e) {
                throw new OfflineLibrary.Fail(400, "Invalid chunked body.");
            }
            if (size == 0) {
                // Consume trailer lines.
                String line;
                while ((line = readLine(in, 8192)) != null && !line.isEmpty()) {
                    // ignore trailers
                }
                break;
            }
            if (size < 0 || out.size() + size > maxBytes) {
                throw new OfflineLibrary.Fail(413, "Request is too large.");
            }
            byte[] chunk = readExactly(in, size);
            out.write(chunk);
            readLine(in, 8); // trailing CRLF after chunk data
        }
        return out.toByteArray();
    }

    // ----------------------------------------------------------------- media

    private void serveMedia(Request req, String boxId, String filename, boolean versioned, boolean head, OutputStream out)
            throws IOException, OfflineLibrary.Fail {
        File file = library.mediaFile(boxId, filename);
        if (file == null) {
            throw new OfflineLibrary.Fail(404, "File not found.");
        }
        long size = file.length();
        String ext = OfflineLibrary.extension(filename);
        String contentType = OfflineLibrary.MIME_BY_EXT.containsKey(ext)
                ? OfflineLibrary.MIME_BY_EXT.get(ext) : "application/octet-stream";
        long start = 0;
        long end = size - 1;
        int status = 200;
        String range = req.headers.get("range");
        if (range != null && !range.isEmpty() && size > 0) {
            long[] parsed = parseRange(range, size);
            if (parsed == null) {
                Map<String, String> headers = new LinkedHashMap<>();
                headers.put("Content-Range", "bytes */" + size);
                headers.put("Accept-Ranges", "bytes");
                send(out, 416, contentType, new byte[0], headers, head);
                return;
            }
            start = parsed[0];
            end = parsed[1];
            status = 206;
        }
        long length = end >= start ? (end - start + 1) : 0;
        if (size == 0) {
            length = 0;
        }
        StringBuilder headText = new StringBuilder();
        headText.append("HTTP/1.1 ").append(status).append(' ').append(statusText(status)).append("\r\n");
        headText.append("Content-Type: ").append(contentType).append("\r\n");
        headText.append("Content-Length: ").append(length).append("\r\n");
        headText.append("Accept-Ranges: bytes\r\n");
        headText.append("Cache-Control: ").append(versioned ? "public, max-age=31536000, immutable" : "no-cache").append("\r\n");
        headText.append("X-Content-Type-Options: nosniff\r\n");
        headText.append("Content-Disposition: inline; filename=\"").append(filename).append("\"\r\n");
        if (status == 206) {
            headText.append("Content-Range: bytes ").append(start).append('-').append(end).append('/').append(size).append("\r\n");
        }
        headText.append("Connection: close\r\n\r\n");
        out.write(headText.toString().getBytes(StandardCharsets.ISO_8859_1));
        if (head || length <= 0) {
            out.flush();
            return;
        }
        try (FileInputStream fis = new FileInputStream(file)) {
            long skipped = 0;
            while (skipped < start) {
                long n = fis.skip(start - skipped);
                if (n <= 0) {
                    break;
                }
                skipped += n;
            }
            byte[] buffer = new byte[64 * 1024];
            long remaining = length;
            while (remaining > 0) {
                int want = (int) Math.min(buffer.length, remaining);
                int read = fis.read(buffer, 0, want);
                if (read < 0) {
                    break;
                }
                out.write(buffer, 0, read);
                remaining -= read;
            }
            out.flush();
        }
    }

    private static long[] parseRange(String header, long size) {
        if (!header.startsWith("bytes=")) {
            return null;
        }
        String spec = header.substring(6).split(",")[0].trim();
        int dash = spec.indexOf('-');
        if (dash < 0) {
            return null;
        }
        String first = spec.substring(0, dash).trim();
        String last = spec.substring(dash + 1).trim();
        long start;
        long end;
        try {
            if (first.isEmpty()) {
                long suffix = Long.parseLong(last);
                if (suffix <= 0) {
                    return null;
                }
                start = Math.max(0, size - suffix);
                end = size - 1;
            } else {
                start = Long.parseLong(first);
                end = last.isEmpty() ? size - 1 : Long.parseLong(last);
            }
        } catch (NumberFormatException e) {
            return null;
        }
        if (start < 0 || start >= size || start > end) {
            return null;
        }
        return new long[]{start, Math.min(end, size - 1)};
    }

    // --------------------------------------------------------------- responses

    private static String statusText(int status) {
        switch (status) {
            case 200: return "OK";
            case 201: return "Created";
            case 206: return "Partial Content";
            case 400: return "Bad Request";
            case 404: return "Not Found";
            case 405: return "Method Not Allowed";
            case 411: return "Length Required";
            case 413: return "Payload Too Large";
            case 416: return "Range Not Satisfiable";
            case 500: return "Internal Server Error";
            default: return "Response";
        }
    }

    private static void send(OutputStream out, int status, String contentType, byte[] body,
                             Map<String, String> extraHeaders, boolean headOnly) throws IOException {
        StringBuilder sb = new StringBuilder();
        sb.append("HTTP/1.1 ").append(status).append(' ').append(statusText(status)).append("\r\n");
        sb.append("Content-Type: ").append(contentType).append("\r\n");
        sb.append("Content-Length: ").append(body.length).append("\r\n");
        sb.append("X-Content-Type-Options: nosniff\r\n");
        sb.append("Referrer-Policy: no-referrer\r\n");
        if (extraHeaders != null) {
            for (Map.Entry<String, String> e : extraHeaders.entrySet()) {
                sb.append(e.getKey()).append(": ").append(e.getValue()).append("\r\n");
            }
        }
        sb.append("Connection: close\r\n\r\n");
        out.write(sb.toString().getBytes(StandardCharsets.ISO_8859_1));
        if (!headOnly && body.length > 0) {
            out.write(body);
        }
        out.flush();
    }

    private static void sendJson(OutputStream out, int status, Object data, boolean headOnly) throws IOException {
        byte[] body = MiniJson.stringify(data).getBytes(StandardCharsets.UTF_8);
        Map<String, String> headers = new LinkedHashMap<>();
        headers.put("Cache-Control", "no-store");
        send(out, status, "application/json; charset=utf-8", body, headers, headOnly);
    }
}
