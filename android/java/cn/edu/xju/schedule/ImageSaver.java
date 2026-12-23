package cn.edu.xju.schedule;

import android.content.ContentValues;
import android.content.Context;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.util.Log;

import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;

/** 把 JS 生成的 dataURL PNG 存到相册（Pictures/新大课表）。 */
public final class ImageSaver {

    private static final String TAG = "XjuImageSaver";
    private static final String ALBUM = "新大课表";

    private ImageSaver() {
    }

    static String save(Context ctx, String dataUrl) {
        if (dataUrl == null || dataUrl.length() > 14 * 1024 * 1024) return "";
        boolean png = dataUrl.startsWith("data:image/png;base64,");
        boolean jpeg = dataUrl.startsWith("data:image/jpeg;base64,");
        if (!png && !jpeg) return "";
        int comma = dataUrl.indexOf(',');
        String b64 = dataUrl.substring(comma + 1);
        byte[] bytes;
        try {
            bytes = Base64.decode(b64, Base64.DEFAULT);
        } catch (Throwable t) {
            Log.w(TAG, "bad base64: " + t);
            return "";
        }
        if (bytes == null || bytes.length == 0 || bytes.length > 10 * 1024 * 1024) return "";
        boolean validPng = bytes.length >= 8 && (bytes[0] & 0xff) == 0x89 && bytes[1] == 0x50
                && bytes[2] == 0x4e && bytes[3] == 0x47 && bytes[4] == 0x0d && bytes[5] == 0x0a
                && bytes[6] == 0x1a && bytes[7] == 0x0a;
        boolean validJpeg = bytes.length >= 3 && (bytes[0] & 0xff) == 0xff
                && (bytes[1] & 0xff) == 0xd8 && (bytes[2] & 0xff) == 0xff;
        if ((png && !validPng) || (jpeg && !validJpeg)) return "";
        String mime = png ? "image/png" : "image/jpeg";
        String name = "xju-schedule-" + System.currentTimeMillis() + (png ? ".png" : ".jpg");
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ContentValues cv = new ContentValues();
                cv.put(MediaStore.Images.Media.DISPLAY_NAME, name);
                cv.put(MediaStore.Images.Media.MIME_TYPE, mime);
                cv.put(MediaStore.Images.Media.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/" + ALBUM);
                cv.put(MediaStore.Images.Media.IS_PENDING, 1);
                Uri uri = ctx.getContentResolver().insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, cv);
                if (uri == null) return "";
                OutputStream out = ctx.getContentResolver().openOutputStream(uri);
                if (out == null) return "";
                out.write(bytes);
                out.close();
                cv.clear();
                cv.put(MediaStore.Images.Media.IS_PENDING, 0);
                ctx.getContentResolver().update(uri, cv, null, null);
                return uri.toString();
            }
            File dir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_PICTURES), ALBUM);
            if (!dir.exists() && !dir.mkdirs()) return "";
            File file = new File(dir, name);
            FileOutputStream fos = new FileOutputStream(file);
            fos.write(bytes);
            fos.close();
            MediaScannerConnection.scanFile(ctx, new String[]{file.getAbsolutePath()}, new String[]{mime}, null);
            return file.getAbsolutePath();
        } catch (Throwable t) {
            Log.e(TAG, "save image failed: " + t);
            return "";
        }
    }
}
