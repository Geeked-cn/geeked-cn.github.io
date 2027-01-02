package cc.eu.xhxh.studio;

import android.content.ContentResolver;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Matrix;
import android.graphics.Paint;
import android.media.ExifInterface;
import android.net.Uri;
import android.util.Base64;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.UUID;

/** Accept only the single image selected in the Android system picker. */
final class ImageUpload {
    private static final int MAX_EDGE = 1920;
    private static final int MAX_BYTES = 1024 * 1024;

    private static int rotation(ContentResolver resolver, Uri uri) {
        try (InputStream stream = resolver.openInputStream(uri)) {
            if (stream == null) return 1;
            return new ExifInterface(stream).getAttributeInt(ExifInterface.TAG_ORIENTATION, 1);
        } catch (IOException | RuntimeException ignored) {
            // A PNG or another bitmap without EXIF can still be used.
            return 1;
        }
    }

    private static Bitmap prepare(ContentResolver resolver, Uri uri) throws IOException {
        BitmapFactory.Options options = new BitmapFactory.Options();
        options.inJustDecodeBounds = true;
        try (InputStream in = resolver.openInputStream(uri)) {
            BitmapFactory.decodeStream(in, null, options);
        }
        int len = Math.max(options.outWidth, options.outHeight);
        if (Math.min(options.outWidth, options.outHeight) <= 0 || len > 65000) throw new IOException();
        options.inJustDecodeBounds = false;
        options.inSampleSize = 1;
        while (len / options.inSampleSize > 2560) options.inSampleSize *= 2;
        final Bitmap src;
        try (InputStream in = resolver.openInputStream(uri)) {
            src = BitmapFactory.decodeStream(in, null, options);
        }
        if (src == null) throw new IOException();
        try {
            int orient = rotation(resolver, uri);
            float scale = Math.min(1f, (float) MAX_EDGE / Math.max(src.getWidth(), src.getHeight()));
            int w = Math.max(1, Math.round(src.getWidth() * scale));
            int h = Math.max(1, Math.round(src.getHeight() * scale));
            boolean transpose = orient >= 5 && orient <= 8;
            Bitmap target = Bitmap.createBitmap(transpose ? h : w, transpose ? w : h, Bitmap.Config.ARGB_8888);
            Canvas canvas = new Canvas(target);
            canvas.drawColor(Color.WHITE);
            Matrix transform = new Matrix();
            transform.setTranslate(-src.getWidth()/2f, -src.getHeight()/2f);
            transform.postScale(scale, scale);
            switch (orient) {
                case 2: transform.postScale(-1, 1); break;
                case 3: transform.postRotate(180); break;
                case 4: transform.postScale(1, -1); break;
                case 5: transform.postRotate(90); transform.postScale(-1, 1); break;
                case 6: transform.postRotate(90); break;
                case 7: transform.postRotate(90); transform.postScale(1, -1); break;
                case 8: transform.postRotate(270); break;
                default: break;
            }
            transform.postTranslate(target.getWidth()/2f, target.getHeight()/2f);
            canvas.drawBitmap(src, transform, new Paint(Paint.FILTER_BITMAP_FLAG));
            return target;
        } finally { src.recycle(); }
    }

    static JSONObject read(ContentResolver resolver, Uri uri) throws Exception {
        if (uri == null || !"content".equals(uri.getScheme())) throw new IOException();
        Bitmap bitmap = prepare(resolver, uri);
        try {
            ByteArrayOutputStream encoded = new ByteArrayOutputStream();
            for (int quality : new int[]{88, 80, 70, 60, 50}) {
                encoded.reset();
                if (!bitmap.compress(Bitmap.CompressFormat.JPEG, quality, encoded)) throw new IOException();
                if (encoded.size() <= MAX_BYTES) break;
            }
            if (encoded.size() > MAX_BYTES) throw new IOException();
            // Generate a fresh filename. No local path, EXIF or camera metadata goes to the blog.
            return new JSONObject().put("name", "studio-" + UUID.randomUUID() + ".jpg")
                    .put("dataUrl", "data:image/jpeg;base64," + Base64.encodeToString(
                            encoded.toByteArray(), Base64.NO_WRAP));
        } finally { bitmap.recycle(); }
    }
}
