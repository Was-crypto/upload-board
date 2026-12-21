package com.uploadboard.phone;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ClipData;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.res.Configuration;
import android.graphics.Color;
import android.net.Uri;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
import android.view.View;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputMethodManager;
import android.webkit.JavascriptInterface;
import android.webkit.JsResult;
import android.webkit.URLUtil;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Locale;

/**
 * Upload Board phone app.
 *
 * Opens the full board straight away in offline mode, saved in the app's own
 * storage on the phone. The "Sync" button in the page sends the phone's boxes
 * to Upload Board on the PC over the home Wi-Fi (same box ids, clips,
 * thumbnails, subtitles and settings). From the sync result you can also open
 * the live PC board in the same window.
 */
public class MainActivity extends Activity {
    private static final String PREFS = "uploadboard";
    private static final String KEY_URL = "base_url";
    private static final int REQ_FILE = 4101;
    private static final long LOAD_TIMEOUT_MS = 12000L;

    private static final String PURPOSE_SYNC = "sync";
    private static final String PURPOSE_SYNC_REPLACE = "sync_replace";
    private static final String PURPOSE_LIVE = "live";

    private WebView webView;
    private ScrollView gate;
    private TextView gateTitle;
    private TextView gateText;
    private TextView gateStatus;
    private EditText addressInput;
    private Button connectBtn;
    private Button findBtn;
    private Button retryBtn;
    private Button changeBtn;
    private Button offlineBtn;

    private ValueCallback<Uri[]> fileCallback;
    private String pcBaseUrl = "";
    private String offlineBaseUrl = "";
    private OfflineServer offlineServer;
    private OfflineLibrary offlineLibrary;

    private boolean onOfflineBoard = true;
    private boolean loadingBoard = false;
    private boolean discovering = false;
    private boolean retryOffline = false;
    private String gatePurpose = PURPOSE_LIVE;

    private AlertDialog searchDialog;
    private AlertDialog syncDialog;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable loadTimeout = new Runnable() {
        @Override
        public void run() {
            if (loadingBoard) {
                loadingBoard = false;
                if (webView != null) {
                    webView.stopLoading();
                }
                if (onOfflineBoard) {
                    showOfflineFail();
                } else {
                    showUnreachable();
                }
            }
        }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_main);

        webView = findViewById(R.id.web);
        gate = findViewById(R.id.gate);
        gateTitle = findViewById(R.id.gateTitle);
        gateText = findViewById(R.id.gateText);
        gateStatus = findViewById(R.id.gateStatus);
        addressInput = findViewById(R.id.addressInput);
        connectBtn = findViewById(R.id.connectBtn);
        findBtn = findViewById(R.id.findBtn);
        retryBtn = findViewById(R.id.retryBtn);
        changeBtn = findViewById(R.id.changeBtn);
        offlineBtn = findViewById(R.id.offlineBtn);

        SharedPreferences prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        String saved = prefs.getString(KEY_URL, "");
        if (saved != null) {
            pcBaseUrl = saved;
        }

        try {
            String channelsJson = null;
            try {
                channelsJson = new String(loadAsset("channels.json"), StandardCharsets.UTF_8);
            } catch (IOException ignored) {
                // channels.json is optional; the library falls back to an example channel.
            }
            offlineLibrary = new OfflineLibrary(new File(getFilesDir(), "offline-library"), channelsJson);
            offlineServer = new OfflineServer(offlineLibrary, this::loadAsset);
            offlineServer.start();
            offlineBaseUrl = offlineServer.baseUrl();
        } catch (Exception e) {
            offlineBaseUrl = "";
        }

        setupWebView();

        connectBtn.setOnClickListener(v -> connectFromInput());
        addressInput.setOnEditorActionListener((v, actionId, event) -> {
            if (actionId == EditorInfo.IME_ACTION_GO || actionId == EditorInfo.IME_ACTION_DONE) {
                connectFromInput();
                return true;
            }
            return false;
        });
        findBtn.setOnClickListener(v -> findFromGate());
        retryBtn.setOnClickListener(v -> {
            if (retryOffline) {
                loadOfflineBoard();
            } else if (!pcBaseUrl.isEmpty()) {
                loadPcBoard(pcBaseUrl);
            } else {
                showGateForPurpose(PURPOSE_LIVE, "");
            }
        });
        changeBtn.setOnClickListener(v -> showGateForPurpose(gatePurpose, ""));
        offlineBtn.setOnClickListener(v -> goOfflineBoard());

        if (!offlineBaseUrl.isEmpty()) {
            loadOfflineBoard();
        } else {
            showOfflineFail();
        }
    }

    private byte[] loadAsset(String name) throws IOException {
        try (InputStream in = getAssets().open(name)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[32 * 1024];
            int n;
            while ((n = in.read(buf)) >= 0) {
                out.write(buf, 0, n);
            }
            return out.toByteArray();
        }
    }

    // ------------------------------------------------------------------ WebView

    private void setupWebView() {
        boolean night = (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
        webView.setBackgroundColor(Color.parseColor(night ? "#13110E" : "#F2EEE4"));

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setAllowFileAccess(true);
        settings.setAllowContentAccess(true);
        settings.setUseWideViewPort(true);
        settings.setLoadWithOverviewMode(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);

        webView.addJavascriptInterface(new PhoneBridge(), "UploadBoardAndroid");

        // "Save clip" / "Save thumbnail" links in the upload helper: fetch the
        // file from the local board and put it in the phone's Downloads folder.
        webView.setDownloadListener((url, userAgent, contentDisposition, mimetype, contentLength) -> {
            if (url == null || !(url.startsWith("http://") || url.startsWith("https://"))) {
                return;
            }
            Toast.makeText(this, "Saving file…", Toast.LENGTH_SHORT).show();
            new Thread(() -> downloadToDownloads(url, contentDisposition, mimetype), "ub-download").start();
        });

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (uri == null) {
                    return false;
                }
                String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
                String host = uri.getHost() == null ? "" : uri.getHost().toLowerCase(Locale.ROOT);
                if (scheme.equals("http") || scheme.equals("https")) {
                    // YouTube links (Studio, published video) open in the real browser / YouTube app.
                    if (host.equals("youtube.com") || host.endsWith(".youtube.com") || host.equals("youtu.be")) {
                        try {
                            startActivity(new Intent(Intent.ACTION_VIEW, uri));
                        } catch (Exception ignored) {
                        }
                        return true;
                    }
                    return false;
                }
                return !scheme.equals("about") && !scheme.equals("data") && !scheme.equals("javascript");
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                loadingBoard = false;
                handler.removeCallbacks(loadTimeout);
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request != null && request.isForMainFrame()) {
                    loadingBoard = false;
                    handler.removeCallbacks(loadTimeout);
                    if (onOfflineBoard) {
                        showOfflineFail();
                    } else {
                        showUnreachable();
                    }
                }
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (fileCallback != null) {
                    fileCallback.onReceiveValue(null);
                }
                fileCallback = callback;
                String mime = "*/*";
                try {
                    String[] accept = params != null ? params.getAcceptTypes() : null;
                    if (accept != null) {
                        for (String a : accept) {
                            String t = a == null ? "" : a.trim().toLowerCase(Locale.ROOT);
                            if (t.startsWith("video/")) {
                                mime = "video/*";
                                break;
                            }
                            if (t.startsWith("image/")) {
                                mime = "image/*";
                                break;
                            }
                        }
                    }
                } catch (Exception ignored) {
                }
                Intent pick = new Intent(Intent.ACTION_GET_CONTENT);
                pick.addCategory(Intent.CATEGORY_OPENABLE);
                pick.setType(mime);
                try {
                    startActivityForResult(Intent.createChooser(pick, "Choose a file"), REQ_FILE);
                    return true;
                } catch (Exception e) {
                    fileCallback = null;
                    callback.onReceiveValue(null);
                    return false;
                }
            }

            @Override
            public boolean onJsAlert(WebView view, String url, String message, final JsResult result) {
                new AlertDialog.Builder(MainActivity.this)
                        .setMessage(message)
                        .setPositiveButton(android.R.string.ok, (d, w) -> result.confirm())
                        .setOnCancelListener(d -> result.confirm())
                        .show();
                return true;
            }

            @Override
            public boolean onJsConfirm(WebView view, String url, String message, final JsResult result) {
                new AlertDialog.Builder(MainActivity.this)
                        .setMessage(message)
                        .setPositiveButton(android.R.string.ok, (d, w) -> result.confirm())
                        .setNegativeButton(android.R.string.cancel, (d, w) -> result.cancel())
                        .setOnCancelListener(d -> result.cancel())
                        .show();
                return true;
            }
        });
    }

    private final class PhoneBridge {
        @JavascriptInterface
        public void openPcSync() {
            runOnUiThread(() -> {
                if (isFinishing() || isDestroyed()) {
                    return;
                }
                if ((searchDialog != null && searchDialog.isShowing()) || (syncDialog != null && syncDialog.isShowing())) {
                    return;
                }
                startFindAndThen(PURPOSE_SYNC);
            });
        }

        /** Open the Android share sheet for the box's clip or thumbnail (e.g. choose YouTube). */
        @JavascriptInterface
        public void shareAsset(final String boxId, final String kind) {
            runOnUiThread(() -> {
                if (isFinishing() || isDestroyed()) {
                    return;
                }
                shareAssetOnUi(boxId, kind);
            });
        }

        /** Save the box's clip or thumbnail to Movies / Pictures (the phone's gallery). */
        @JavascriptInterface
        public String saveAsset(String boxId, String kind) {
            return saveAssetToGallery(boxId, kind);
        }
    }

    // ------------------------------------------------------- upload helper bridge

    private static String mimeOf(File file) {
        String name = file.getName();
        int dot = name.lastIndexOf('.');
        String ext = dot >= 0 ? name.substring(dot + 1).toLowerCase(Locale.ROOT) : "";
        String mime = OfflineLibrary.MIME_BY_EXT.get(ext);
        if (mime == null) {
            return "application/octet-stream";
        }
        int semi = mime.indexOf(';');
        return semi >= 0 ? mime.substring(0, semi) : mime;
    }

    private static String safeFileName(String original, String fallback) {
        String name = original == null ? "" : original.replaceAll("[\\\\/:*?\"<>|\\x00-\\x1f]", "_").trim();
        if (name.isEmpty() || name.equals(".") || name.equals("..")) {
            name = fallback;
        }
        return name.length() > 120 ? name.substring(name.length() - 120) : name;
    }

    private static void copyStream(InputStream in, OutputStream out) throws IOException {
        byte[] buf = new byte[64 * 1024];
        int n;
        while ((n = in.read(buf)) >= 0) {
            out.write(buf, 0, n);
        }
    }

    private void shareAssetOnUi(String boxId, String kind) {
        if (offlineLibrary == null) {
            return;
        }
        boolean isVideo = "video".equals(kind);
        File file = offlineLibrary.assetFile(boxId, kind);
        if (file == null) {
            Toast.makeText(this,
                    isVideo ? "This box has no clip saved on the phone yet." : "This box has no thumbnail saved on the phone yet.",
                    Toast.LENGTH_LONG).show();
            return;
        }
        Uri uri = AssetProvider.uriFor(boxId, file.getName());
        Intent send = new Intent(Intent.ACTION_SEND);
        send.setType(mimeOf(file));
        send.putExtra(Intent.EXTRA_STREAM, uri);
        send.setClipData(ClipData.newUri(getContentResolver(), file.getName(), uri));
        send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        try {
            startActivity(Intent.createChooser(send, isVideo ? "Upload clip with…" : "Share thumbnail with…"));
        } catch (Exception e) {
            Toast.makeText(this, "No app can share this file.", Toast.LENGTH_LONG).show();
        }
    }

    private String saveAssetToGallery(String boxId, String kind) {
        if (offlineLibrary == null) {
            return "Could not open the phone library.";
        }
        boolean isVideo = "video".equals(kind);
        File file = offlineLibrary.assetFile(boxId, kind);
        if (file == null) {
            return isVideo ? "This box has no clip saved on the phone yet." : "This box has no thumbnail saved on the phone yet.";
        }
        String mime = mimeOf(file);
        boolean video = mime.startsWith("video/");
        String displayName = safeFileName(offlineLibrary.assetOriginalName(boxId, kind), file.getName());
        try {
            if (Build.VERSION.SDK_INT >= 29) {
                ContentValues values = new ContentValues();
                values.put(MediaStore.MediaColumns.DISPLAY_NAME, displayName);
                values.put(MediaStore.MediaColumns.MIME_TYPE, mime);
                values.put(MediaStore.MediaColumns.RELATIVE_PATH,
                        video ? Environment.DIRECTORY_MOVIES : Environment.DIRECTORY_PICTURES);
                values.put(MediaStore.MediaColumns.IS_PENDING, 1);
                Uri collection = video
                        ? MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
                        : MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY);
                Uri target = getContentResolver().insert(collection, values);
                if (target == null) {
                    return "Could not save the file.";
                }
                try (InputStream in = new FileInputStream(file);
                     OutputStream out = getContentResolver().openOutputStream(target)) {
                    if (out == null) {
                        throw new IOException("No output stream");
                    }
                    copyStream(in, out);
                }
                values.clear();
                values.put(MediaStore.MediaColumns.IS_PENDING, 0);
                getContentResolver().update(target, values, null, null);
            } else {
                File base = getExternalFilesDir(video ? Environment.DIRECTORY_MOVIES : Environment.DIRECTORY_PICTURES);
                if (base == null) {
                    return "Could not open the phone storage.";
                }
                File dir = new File(base, "Upload Board");
                if (!dir.exists() && !dir.mkdirs()) {
                    return "Could not create the Upload Board folder.";
                }
                File dest = new File(dir, displayName);
                try (InputStream in = new FileInputStream(file); OutputStream out = new FileOutputStream(dest)) {
                    copyStream(in, out);
                }
            }
        } catch (Exception e) {
            final String msg = "Could not save the file. " + (e.getMessage() == null ? "" : e.getMessage());
            runOnUiThread(() -> Toast.makeText(this, msg, Toast.LENGTH_LONG).show());
            return msg;
        }
        final String msg = video ? "Clip saved to Movies." : "Thumbnail saved to your gallery (Pictures).";
        runOnUiThread(() -> Toast.makeText(this, msg, Toast.LENGTH_LONG).show());
        return msg;
    }

    /** Fetch a board file (clip / thumbnail download link) and save it to Downloads. */
    private void downloadToDownloads(String url, String contentDisposition, String mimetype) {
        String name = null;
        try {
            name = URLUtil.guessFileName(url, contentDisposition, mimetype);
        } catch (Exception ignored) {
        }
        name = safeFileName(name, "upload-board-download");
        String mime = mimetype == null || mimetype.trim().isEmpty() ? "application/octet-stream" : mimetype;
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(url).openConnection();
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(120000);
            int code = conn.getResponseCode();
            if (code != 200) {
                throw new IOException("Server said " + code);
            }
            if (Build.VERSION.SDK_INT >= 29) {
                ContentValues values = new ContentValues();
                values.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
                values.put(MediaStore.MediaColumns.MIME_TYPE, mime);
                values.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
                values.put(MediaStore.MediaColumns.IS_PENDING, 1);
                Uri target = getContentResolver().insert(
                        MediaStore.Downloads.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY), values);
                if (target == null) {
                    throw new IOException("Could not save the file");
                }
                try (InputStream in = conn.getInputStream();
                     OutputStream out = getContentResolver().openOutputStream(target)) {
                    if (out == null) {
                        throw new IOException("No output stream");
                    }
                    copyStream(in, out);
                }
                values.clear();
                values.put(MediaStore.MediaColumns.IS_PENDING, 0);
                getContentResolver().update(target, values, null, null);
            } else {
                File dir = getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
                if (dir == null) {
                    throw new IOException("No download folder");
                }
                File dest = new File(dir, name);
                try (InputStream in = conn.getInputStream(); OutputStream out = new FileOutputStream(dest)) {
                    copyStream(in, out);
                }
            }
            final String msg = "Saved " + name + " to Downloads.";
            runOnUiThread(() -> Toast.makeText(this, msg, Toast.LENGTH_LONG).show());
        } catch (Exception e) {
            final String msg = "Could not save the file: " + (e.getMessage() == null ? "download failed" : e.getMessage());
            runOnUiThread(() -> Toast.makeText(this, msg, Toast.LENGTH_LONG).show());
        } finally {
            if (conn != null) {
                conn.disconnect();
            }
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == REQ_FILE) {
            if (fileCallback != null) {
                Uri[] result = WebChromeClient.FileChooserParams.parseResult(resultCode, data);
                fileCallback.onReceiveValue(result);
                fileCallback = null;
            }
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    // ------------------------------------------------------------- page loading

    private void loadWebUrl(String url, boolean offline) {
        gate.setVisibility(View.GONE);
        webView.setVisibility(View.VISIBLE);
        onOfflineBoard = offline;
        loadingBoard = true;
        handler.removeCallbacks(loadTimeout);
        handler.postDelayed(loadTimeout, LOAD_TIMEOUT_MS);
        webView.loadUrl(url);
    }

    private void loadOfflineBoard() {
        if (offlineBaseUrl == null || offlineBaseUrl.isEmpty()) {
            showOfflineFail();
            return;
        }
        retryOffline = false;
        loadWebUrl(offlineBaseUrl + "/", true);
    }

    private void goOfflineBoard() {
        loadOfflineBoard();
    }

    private void loadPcBoard(String base) {
        if (base == null || base.isEmpty()) {
            showGateForPurpose(PURPOSE_LIVE, "");
            return;
        }
        pcBaseUrl = base;
        getSharedPreferences(PREFS, MODE_PRIVATE).edit().putString(KEY_URL, pcBaseUrl).apply();
        retryOffline = false;
        loadWebUrl(base + "/", false);
    }

    private void savePcBase(String url) {
        pcBaseUrl = url;
        getSharedPreferences(PREFS, MODE_PRIVATE).edit().putString(KEY_URL, pcBaseUrl).apply();
    }

    // ------------------------------------------------------------------ gate (PC)

    private void showGate() {
        gate.setVisibility(View.VISIBLE);
        webView.setVisibility(View.GONE);
    }

    private void showGateForPurpose(String purpose, String statusMsg) {
        gatePurpose = purpose == null ? PURPOSE_LIVE : purpose;
        retryOffline = false;
        showGate();
        gateTitle.setText("Connect to your PC");
        if (isSyncPurpose(gatePurpose)) {
            gateText.setText("Open \"Start Upload Board (Phone).bat\" on your PC and keep the black window open. On the same Wi-Fi, tap \"Find my PC\" or type the PC address shown in that window to save your phone boxes to the PC.");
        } else {
            gateText.setText("Open \"Start Upload Board (Phone).bat\" on your PC and keep the black window open. On the same Wi-Fi, tap \"Find my PC\" or type the PC address to open the PC board.");
        }
        gateStatus.setText(statusMsg == null ? "" : statusMsg);
        retryBtn.setVisibility(View.GONE);
        addressInput.setVisibility(View.VISIBLE);
        addressInput.setText(NetUtil.cleanDisplay(pcBaseUrl));
        connectBtn.setVisibility(View.VISIBLE);
        connectBtn.setEnabled(true);
        connectBtn.setText("Connect");
        findBtn.setVisibility(View.VISIBLE);
        findBtn.setEnabled(!discovering);
        findBtn.setText("Find my PC");
        changeBtn.setVisibility(View.GONE);
        if (offlineBaseUrl != null && !offlineBaseUrl.isEmpty()) {
            offlineBtn.setVisibility(View.VISIBLE);
            offlineBtn.setText("Open my phone board");
        } else {
            offlineBtn.setVisibility(View.GONE);
        }
    }

    private void showUnreachable() {
        gatePurpose = PURPOSE_LIVE;
        retryOffline = false;
        showGate();
        gateTitle.setText("Can't reach your PC");
        gateText.setText("Could not open " + NetUtil.cleanDisplay(pcBaseUrl) + ".\n\n"
                + "- Is the black Upload Board window still open on your PC?\n"
                + "- Is your phone on the same Wi-Fi as your PC?\n"
                + "- Did your PC's Wi-Fi address change? Tap \"Find my PC\".");
        gateStatus.setText("");
        addressInput.setVisibility(View.GONE);
        connectBtn.setVisibility(View.GONE);
        retryBtn.setVisibility(View.VISIBLE);
        retryBtn.setText("Try again");
        retryBtn.setEnabled(true);
        findBtn.setVisibility(View.VISIBLE);
        findBtn.setEnabled(!discovering);
        findBtn.setText("Find my PC");
        changeBtn.setVisibility(View.VISIBLE);
        changeBtn.setText("Type address instead");
        if (offlineBaseUrl != null && !offlineBaseUrl.isEmpty()) {
            offlineBtn.setVisibility(View.VISIBLE);
            offlineBtn.setText("Open my phone board");
        } else {
            offlineBtn.setVisibility(View.GONE);
        }
    }

    private void showOfflineFail() {
        retryOffline = true;
        showGate();
        gateTitle.setText("Could not open the phone board");
        gateText.setText("Close the Upload Board app completely, then open it again.");
        gateStatus.setText("");
        addressInput.setVisibility(View.GONE);
        connectBtn.setVisibility(View.GONE);
        findBtn.setVisibility(View.GONE);
        changeBtn.setVisibility(View.GONE);
        offlineBtn.setVisibility(View.GONE);
        retryBtn.setVisibility(View.VISIBLE);
        retryBtn.setText("Try again");
        retryBtn.setEnabled(true);
    }

    private boolean isSyncPurpose(String purpose) {
        return PURPOSE_SYNC.equals(purpose) || PURPOSE_SYNC_REPLACE.equals(purpose);
    }

    private void hideKeyboard() {
        try {
            InputMethodManager imm = (InputMethodManager) getSystemService(Context.INPUT_METHOD_SERVICE);
            if (imm != null) {
                imm.hideSoftInputFromWindow(addressInput.getWindowToken(), 0);
            }
        } catch (Exception ignored) {
        }
        addressInput.clearFocus();
    }

    private void setGateButtonsEnabled(boolean enabled) {
        connectBtn.setEnabled(enabled);
        findBtn.setEnabled(enabled && !discovering);
        retryBtn.setEnabled(enabled);
    }

    private void connectFromInput() {
        String url = NetUtil.normalizeBase(addressInput.getText().toString());
        if (url == null) {
            gateStatus.setText("Type the address shown in the black window on your PC, for example 192.168.1.23:8777");
            return;
        }
        savePcBase(url);
        hideKeyboard();
        if (isSyncPurpose(gatePurpose)) {
            probeAndSyncFromGate();
        } else {
            loadPcBoard(url);
        }
    }

    private void probeAndSyncFromGate() {
        final String url = pcBaseUrl;
        gateStatus.setText("Connecting to " + NetUtil.cleanDisplay(url) + "...");
        setGateButtonsEnabled(false);
        new Thread(() -> {
            SyncClient.PcInfo info = SyncClient.probePc(url, 3500);
            runOnUiThread(() -> {
                if (isFinishing() || isDestroyed()) {
                    return;
                }
                setGateButtonsEnabled(true);
                if (info == null) {
                    gateStatus.setText("Could not reach " + NetUtil.cleanDisplay(url) + ". Check that \"Start Upload Board (Phone).bat\" is open on the PC, and that both devices use the same Wi-Fi.");
                } else {
                    gateStatus.setText("Connected.");
                    hideKeyboard();
                    startSyncWithPc(info, PURPOSE_SYNC_REPLACE.equals(gatePurpose));
                }
            });
        }).start();
    }

    private void findFromGate() {
        if (discovering) {
            return;
        }
        discovering = true;
        findBtn.setEnabled(false);
        findBtn.setText("Looking for your PC...");
        connectBtn.setEnabled(false);
        retryBtn.setEnabled(false);
        gateStatus.setText("Searching this Wi-Fi for Upload Board...");
        final boolean wantSync = isSyncPurpose(gatePurpose);
        final boolean replace = PURPOSE_SYNC_REPLACE.equals(gatePurpose);
        new Thread(() -> {
            String found = SyncClient.discoverPc(4000, subnetBroadcast());
            SyncClient.PcInfo info = null;
            if (found != null) {
                String normalized = NetUtil.normalizeBase(found);
                if (normalized != null) {
                    info = SyncClient.probePc(normalized, 3000);
                }
            }
            final SyncClient.PcInfo resultInfo = info;
            runOnUiThread(() -> {
                discovering = false;
                if (isFinishing() || isDestroyed()) {
                    return;
                }
                findBtn.setEnabled(true);
                findBtn.setText("Find my PC");
                connectBtn.setEnabled(true);
                retryBtn.setEnabled(true);
                if (resultInfo != null) {
                    savePcBase(resultInfo.baseUrl);
                    addressInput.setText(NetUtil.cleanDisplay(resultInfo.baseUrl));
                    gateStatus.setText("Found your PC - connecting...");
                    hideKeyboard();
                    if (wantSync) {
                        startSyncWithPc(resultInfo, replace);
                    } else {
                        loadPcBoard(resultInfo.baseUrl);
                    }
                } else {
                    gateStatus.setText("No PC found on this Wi-Fi. Make sure \"Start Upload Board (Phone).bat\" is open on your PC and both devices use the same Wi-Fi. Or type the address shown in that window (for example 192.168.1.23:8777) and tap Connect.");
                }
            });
        }).start();
    }

    private InetAddress subnetBroadcast() {
        try {
            WifiManager wm = (WifiManager) getApplicationContext().getSystemService(Context.WIFI_SERVICE);
            if (wm != null && wm.getDhcpInfo() != null) {
                int ip = wm.getDhcpInfo().ipAddress;
                int mask = wm.getDhcpInfo().netmask;
                if (ip != 0 && mask != 0) {
                    int b = (ip & mask) | ~mask;
                    byte[] octets = new byte[]{
                            (byte) (b & 0xff), (byte) ((b >> 8) & 0xff),
                            (byte) ((b >> 16) & 0xff), (byte) ((b >> 24) & 0xff)
                    };
                    return InetAddress.getByAddress(octets);
                }
            }
        } catch (Exception ignored) {
        }
        return null;
    }

    // ------------------------------------------------------------------ finding + syncing

    private SyncClient.PcInfo findPcBlocking(boolean trySavedFirst) {
        if (trySavedFirst && pcBaseUrl != null && !pcBaseUrl.isEmpty()) {
            SyncClient.PcInfo saved = SyncClient.probePc(pcBaseUrl, 2500);
            if (saved != null) {
                return saved;
            }
        }
        String found = SyncClient.discoverPc(4000, subnetBroadcast());
        if (found != null) {
            String normalized = NetUtil.normalizeBase(found);
            if (normalized != null) {
                SyncClient.PcInfo info = SyncClient.probePc(normalized, 3000);
                if (info != null) {
                    return info;
                }
            }
        }
        return null;
    }

    private static void dismissDialog(AlertDialog dialog) {
        try {
            if (dialog != null && dialog.isShowing()) {
                dialog.dismiss();
            }
        } catch (Exception ignored) {
        }
    }

    private void startFindAndThen(String purpose) {
        if ((searchDialog != null && searchDialog.isShowing()) || (syncDialog != null && syncDialog.isShowing())) {
            return;
        }
        final String targetPurpose = purpose == null ? PURPOSE_SYNC : purpose;
        final AlertDialog dialog = new AlertDialog.Builder(this)
                .setTitle("Looking for your PC")
                .setMessage("Searching this Wi-Fi for Upload Board...\n\nKeep \"Start Upload Board (Phone).bat\" open on your PC.")
                .setCancelable(false)
                .create();
        searchDialog = dialog;
        dialog.show();
        new Thread(() -> {
            SyncClient.PcInfo info = findPcBlocking(true);
            runOnUiThread(() -> {
                dismissDialog(dialog);
                if (searchDialog == dialog) {
                    searchDialog = null;
                }
                if (isFinishing() || isDestroyed()) {
                    return;
                }
                if (info == null) {
                    showGateForPurpose(targetPurpose, "No PC found on this Wi-Fi. Make sure \"Start Upload Board (Phone).bat\" is open on your PC and both devices use the same Wi-Fi. Tap \"Find my PC\" to search again, or type the address shown in the black window.");
                } else {
                    savePcBase(info.baseUrl);
                    if (isSyncPurpose(targetPurpose)) {
                        startSyncWithPc(info, PURPOSE_SYNC_REPLACE.equals(targetPurpose));
                    } else {
                        loadPcBoard(info.baseUrl);
                    }
                }
            });
        }).start();
    }

    private void startSyncWithPc(SyncClient.PcInfo info, boolean replace) {
        if (syncDialog != null && syncDialog.isShowing()) {
            return;
        }
        savePcBase(info.baseUrl);
        final AlertDialog dialog = new AlertDialog.Builder(this)
                .setTitle("Saving to your PC")
                .setMessage("Getting ready...")
                .setCancelable(false)
                .create();
        syncDialog = dialog;
        dialog.show();
        new Thread(() -> {
            SyncClient.Result result = SyncClient.syncAll(offlineLibrary, info.baseUrl, replace, message ->
                    runOnUiThread(() -> {
                        if (syncDialog == dialog && dialog.isShowing()) {
                            dialog.setMessage(message);
                        }
                    }));
            runOnUiThread(() -> {
                dismissDialog(dialog);
                if (syncDialog == dialog) {
                    syncDialog = null;
                }
                if (isFinishing() || isDestroyed()) {
                    return;
                }
                handleSyncResult(result, replace);
            });
        }).start();
    }

    private void handleSyncResult(SyncClient.Result res, boolean wasReplace) {
        int total = res.synced + res.unchanged + res.skipped + res.failed;
        if (total == 0 && res.ok()) {
            new AlertDialog.Builder(this)
                    .setTitle("Nothing to save yet")
                    .setMessage("Your phone board has no video boxes yet.\n\nCreate a box first, then tap Sync again.")
                    .setPositiveButton("OK", null)
                    .show();
            return;
        }
        StringBuilder msg = new StringBuilder();
        if (res.synced > 0) {
            msg.append("Saved to PC: ").append(res.synced).append(res.synced == 1 ? " box" : " boxes").append("\n");
        }
        if (res.unchanged > 0) {
            msg.append("Already up to date on PC: ").append(res.unchanged).append("\n");
        }
        if (res.skipped > 0) {
            msg.append("Kept the PC copy (edited later on the PC): ").append(res.skipped).append("\n");
            for (int i = 0; i < Math.min(2, res.skippedTitles.size()); i++) {
                msg.append("  - ").append(res.skippedTitles.get(i)).append("\n");
            }
            if (res.skippedTitles.size() > 2) {
                msg.append("  - ...\n");
            }
        }
        if (res.failed > 0) {
            msg.append("Not saved: ").append(res.failed).append("\n");
            for (int i = 0; i < Math.min(3, res.errors.size()); i++) {
                msg.append("  - ").append(res.errors.get(i)).append("\n");
            }
            if (res.errors.size() > 3) {
                msg.append("  - ...\n");
            }
        }
        if (res.pcUrl != null && !res.pcUrl.isEmpty()) {
            msg.append("\nPC: ").append(NetUtil.cleanDisplay(res.pcUrl));
        }
        if (res.synced > 0 && res.failed == 0) {
            msg.append("\n\nOpen Upload Board on your PC to see the boxes there.");
        }

        String title;
        if (res.failed > 0) {
            title = "Some boxes were not saved";
        } else if (res.skipped > 0 && !wasReplace) {
            title = "Saved - some PC copies kept";
        } else if (res.synced > 0) {
            title = "Saved to your PC";
        } else if (res.skipped > 0) {
            title = "PC copies kept";
        } else {
            title = "Already up to date";
        }

        AlertDialog.Builder builder = new AlertDialog.Builder(this)
                .setTitle(title)
                .setMessage(msg.toString().trim());
        if (res.failed > 0) {
            builder.setPositiveButton("Try again", (d, w) -> startFindAndThen(wasReplace ? PURPOSE_SYNC_REPLACE : PURPOSE_SYNC));
            builder.setNegativeButton("Close", null);
        } else if (res.skipped > 0 && !wasReplace) {
            builder.setPositiveButton("Replace PC copies", (d, w) -> confirmReplacePc());
            builder.setNeutralButton("Open PC board", (d, w) -> startFindAndThen(PURPOSE_LIVE));
            builder.setNegativeButton("OK", null);
        } else {
            builder.setPositiveButton("OK", null);
            builder.setNeutralButton("Open PC board", (d, w) -> startFindAndThen(PURPOSE_LIVE));
        }
        builder.show();
    }

    private void confirmReplacePc() {
        new AlertDialog.Builder(this)
                .setTitle("Replace the PC copies?")
                .setMessage("This overwrites the boxes on the PC with the copies from your phone, including boxes that were edited later on the PC.")
                .setPositiveButton("Replace", (d, w) -> startFindAndThen(PURPOSE_SYNC_REPLACE))
                .setNegativeButton("Cancel", null)
                .show();
    }

    // ------------------------------------------------------------------ back

    private void confirmOfflineLeave() {
        new AlertDialog.Builder(this)
                .setTitle("Upload Board")
                .setMessage("Your boxes are saved on this phone.\n\nExit the app, or sync them to your PC?")
                .setPositiveButton("Sync to PC", (d, w) -> startFindAndThen(PURPOSE_SYNC))
                .setNeutralButton("Exit", (d, w) -> finish())
                .setNegativeButton("Cancel", null)
                .show();
    }

    private void confirmPcLeave() {
        new AlertDialog.Builder(this)
                .setTitle("Upload Board")
                .setMessage("Connected to " + NetUtil.cleanDisplay(pcBaseUrl) + ".\n\nGo back to the board saved on your phone, or exit the app?")
                .setPositiveButton("Phone board", (d, w) -> loadOfflineBoard())
                .setNeutralButton("Exit", (d, w) -> finish())
                .setNegativeButton("Cancel", null)
                .show();
    }

    @Override
    public void onBackPressed() {
        if ((searchDialog != null && searchDialog.isShowing()) || (syncDialog != null && syncDialog.isShowing())) {
            return;
        }
        if (gate.getVisibility() == View.VISIBLE || webView.getVisibility() != View.VISIBLE) {
            if (offlineBaseUrl != null && !offlineBaseUrl.isEmpty()) {
                loadOfflineBoard();
            } else {
                super.onBackPressed();
            }
            return;
        }
        // Let the web app close its own dialogs first (frame picker, channel
        // chooser, template menu, editor). "exit" means we are on the board.
        String js = "(function(){"
                + "var f=document.getElementById('frameDialog');if(f&&f.open){var b=document.getElementById('frameCancel');if(b){b.click();return 'handled';}}"
                + "var c=document.getElementById('channelDialog');if(c&&c.open){var x=document.getElementById('channelCancel');if(x){x.click();return 'handled';}}"
                + "var t=document.getElementById('templateMenu');if(t&&!t.hidden){var tb=document.getElementById('captionTemplateBtn');if(tb){tb.click();return 'handled';}}"
                + "var e=document.getElementById('editorDialog');if(e&&e.open){var eb=document.getElementById('editorClose');if(eb){eb.click();return 'handled';}}"
                + "return 'exit';})()";
        webView.evaluateJavascript(js, value -> {
            if (value == null || value.contains("exit")) {
                if (onOfflineBoard) {
                    confirmOfflineLeave();
                } else {
                    confirmPcLeave();
                }
            }
        });
    }

    @Override
    protected void onDestroy() {
        handler.removeCallbacksAndMessages(null);
        dismissDialog(searchDialog);
        dismissDialog(syncDialog);
        if (offlineServer != null) {
            offlineServer.stop();
        }
        if (webView != null) {
            webView.destroy();
        }
        super.onDestroy();
    }
}
