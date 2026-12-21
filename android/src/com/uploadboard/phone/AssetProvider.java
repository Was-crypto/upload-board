package com.uploadboard.phone;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;

import java.io.File;
import java.io.FileNotFoundException;
import java.util.List;
import java.util.Locale;

/**
 * Hands the phone board's clip / thumbnail / captions files to other apps
 * (YouTube, Gallery, ...) as read-only content:// URIs. Only this app's own
 * boxes are served, and other apps get access one file at a time through the
 * share intent's temporary permission.
 */
public class AssetProvider extends ContentProvider {
    static final String AUTHORITY = "com.uploadboard.phone.assets";

    static Uri uriFor(String boxId, String filename) {
        return new Uri.Builder()
                .scheme("content")
                .authority(AUTHORITY)
                .appendPath(boxId)
                .appendPath(filename)
                .build();
    }

    private File resolve(Uri uri) throws FileNotFoundException {
        if (uri == null || getContext() == null) {
            throw new FileNotFoundException("No file");
        }
        List<String> parts = uri.getPathSegments();
        if (parts == null || parts.size() != 2) {
            throw new FileNotFoundException("Bad path");
        }
        OfflineLibrary library = new OfflineLibrary(new File(getContext().getFilesDir(), "offline-library"));
        File file = library.mediaFile(parts.get(0), parts.get(1));
        if (file == null || !file.isFile()) {
            throw new FileNotFoundException("File not found");
        }
        return file;
    }

    @Override
    public boolean onCreate() {
        return true;
    }

    @Override
    public Cursor query(Uri uri, String[] projection, String selection, String[] selectionArgs, String sortOrder) {
        File file;
        try {
            file = resolve(uri);
        } catch (FileNotFoundException e) {
            return null;
        }
        String[] cols = (projection != null && projection.length > 0)
                ? projection
                : new String[] { OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE };
        MatrixCursor cursor = new MatrixCursor(cols, 1);
        Object[] row = new Object[cols.length];
        for (int i = 0; i < cols.length; i++) {
            if (OpenableColumns.DISPLAY_NAME.equals(cols[i])) {
                row[i] = file.getName();
            } else if (OpenableColumns.SIZE.equals(cols[i])) {
                row[i] = file.length();
            }
        }
        cursor.addRow(row);
        return cursor;
    }

    @Override
    public String getType(Uri uri) {
        String name = uri == null || uri.getLastPathSegment() == null ? "" : uri.getLastPathSegment();
        int dot = name.lastIndexOf('.');
        String ext = dot >= 0 ? name.substring(dot + 1).toLowerCase(Locale.ROOT) : "";
        String mime = OfflineLibrary.MIME_BY_EXT.get(ext);
        if (mime == null) {
            return "application/octet-stream";
        }
        int semi = mime.indexOf(';');
        return semi >= 0 ? mime.substring(0, semi) : mime;
    }

    @Override
    public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        return ParcelFileDescriptor.open(resolve(uri), ParcelFileDescriptor.MODE_READ_ONLY);
    }

    @Override
    public Uri insert(Uri uri, ContentValues values) {
        return null;
    }

    @Override
    public int delete(Uri uri, String selection, String[] selectionArgs) {
        return 0;
    }

    @Override
    public int update(Uri uri, ContentValues values, String selection, String[] selectionArgs) {
        return 0;
    }
}
