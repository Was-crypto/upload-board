package com.uploadboard.phone;

import java.net.URI;
import java.net.URISyntaxException;
import java.util.Locale;

/** Small pure-Java helpers for the PC address the user types (no Android imports, easy to test). */
final class NetUtil {
    static final String DEFAULT_PORT = "8777";

    private NetUtil() {
    }

    /**
     * Turns "192.168.1.23:8777", "192.168.1.23" or "http://192.168.1.23:8777/"
     * into a clean base URL ("http://192.168.1.23:8777"), or null if the text
     * is not a usable address.
     */
    static String normalizeBase(String raw) {
        if (raw == null) {
            return null;
        }
        String s = raw.trim();
        if (s.isEmpty()) {
            return null;
        }
        if (s.contains("://")) {
            try {
                URI u = new URI(s);
                String scheme = u.getScheme() == null ? "" : u.getScheme().toLowerCase(Locale.ROOT);
                if (!scheme.equals("http") && !scheme.equals("https")) {
                    return null;
                }
                String host = u.getHost();
                if (host == null || host.isEmpty()) {
                    return null;
                }
                int port = u.getPort();
                if (port == 0 || port > 65535) {
                    return null;
                }
                return scheme + "://" + host + (port > 0 ? ":" + port : "");
            } catch (URISyntaxException e) {
                return null;
            }
        }
        int slash = s.indexOf('/');
        if (slash >= 0) {
            s = s.substring(0, slash);
        }
        s = s.replace(" ", "");
        if (s.isEmpty() || !s.matches("[A-Za-z0-9.\\-]+(:\\d{1,5})?")) {
            return null;
        }
        int colon = s.indexOf(':');
        if (colon < 0) {
            s = s + ":" + DEFAULT_PORT;
        } else {
            int port;
            try {
                port = Integer.parseInt(s.substring(colon + 1));
            } catch (NumberFormatException e) {
                return null;
            }
            if (port < 1 || port > 65535) {
                return null;
            }
            s = s.substring(0, colon) + ":" + port;
        }
        return "http://" + s;
    }

    /** "http://192.168.1.23:8777/" -> "192.168.1.23:8777" (for showing in the address box). */
    static String cleanDisplay(String url) {
        if (url == null) {
            return "";
        }
        String s = url.trim();
        if (s.startsWith("http://")) {
            s = s.substring(7);
        } else if (s.startsWith("https://")) {
            s = s.substring(8);
        }
        while (s.endsWith("/")) {
            s = s.substring(0, s.length() - 1);
        }
        return s;
    }
}
