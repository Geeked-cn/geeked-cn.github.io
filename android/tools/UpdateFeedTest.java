package cc.eu.xhxh.suk;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.IOException;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

/** Offline checks for the reader's release metadata and APK verification. */
public final class UpdateFeedTest {
    private static final String PACKAGE = "cc.eu.xhxh.suk";
    private static final String VERSION = "1.1.0";
    private static final String SHA256_ABC = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
    private static final byte[] ABC = "abc".getBytes(StandardCharsets.UTF_8);

    private interface Action { void run() throws Exception; }

    private static void expectFailure(Action action) throws Exception {
        try {
            action.run();
        } catch (IOException expected) {
            return;
        }
        throw new AssertionError("Expected IOException");
    }

    private static UpdateFeed release(long size) throws IOException {
        return new UpdateFeed(1, PACKAGE, 2, VERSION, size, SHA256_ABC, "支持应用更新。");
    }

    private static void metadata() throws Exception {
        UpdateFeed feed = release(3);
        assert feed.newerThan(1);
        assert !feed.newerThan(2);
        assert !feed.newerThan(3);
        assert feed.apkUrl().equals("https://github.com/Geeked-cn/geeked-cn.github.io/releases/"
                + "download/reader-v1.1.0/Suk-Blog-1.1.0.apk");

        new UpdateFeed(1, PACKAGE, 1, VERSION, 1, SHA256_ABC, "");
        new UpdateFeed(1, PACKAGE, 2100000000L, VERSION, 64L * 1024 * 1024, SHA256_ABC, "更新");
        expectFailure(() -> new UpdateFeed(2, PACKAGE, 2, VERSION, 3, SHA256_ABC, ""));
        expectFailure(() -> new UpdateFeed(1, PACKAGE + ".other", 2, VERSION, 3, SHA256_ABC, ""));
        for (long code : new long[]{0, -1, 2100000001L}) {
            expectFailure(() -> new UpdateFeed(1, PACKAGE, code, VERSION, 3, SHA256_ABC, ""));
        }
        for (String name : new String[]{"v1.1.0", "1.1", "1.1.0/other", "1234567890123.1.0"}) {
            expectFailure(() -> new UpdateFeed(1, PACKAGE, 2, name, 3, SHA256_ABC, ""));
        }
        for (long size : new long[]{0, -1, 64L * 1024 * 1024 + 1}) {
            expectFailure(() -> release(size));
        }
        for (String hash : new String[]{SHA256_ABC.substring(1), SHA256_ABC + "0", "z" + SHA256_ABC.substring(1), SHA256_ABC.toUpperCase()}) {
            expectFailure(() -> new UpdateFeed(1, PACKAGE, 2, VERSION, 3, hash, ""));
        }
        expectFailure(() -> new UpdateFeed(1, PACKAGE, 2, VERSION, 3, SHA256_ABC, new String(new char[601])));
    }

    private static void addresses() throws Exception {
        String url = release(3).apkUrl();
        for (String address : new String[]{url, "https://release-assets.githubusercontent.com/file",
                "https://api.github.com/repos/Geeked-cn/geeked-cn.github.io/releases/assets/123",
                "https://objects.githubusercontent.com:443/file", "https://github-releases.githubusercontent.com/file"}) {
            assert UpdateFeed.trusted(new URL(address)) : address;
        }
        for (String address : new String[]{url.replace("https:", "http:"), url.replace("Geeked-cn/", "other/"),
                "https://api.github.com/repos/other/geeked-cn.github.io/releases/assets/123",
                url.replace("github.com", "github.com.example.org"), url.replace("github.com", "user@github.com"),
                "https://objects.githubusercontent.com:8080/file", "https://example.org/file"}) {
            assert !UpdateFeed.trusted(new URL(address)) : address;
        }
    }

    private static void transfer(File part) throws Exception {
        UpdateFeed feed = release(3);
        List<Integer> progress = new ArrayList<>();
        ByteArrayInputStream input = new ByteArrayInputStream(ABC) {
            @Override public int read(byte[] bytes, int offset, int length) {
                return super.read(bytes, offset, Math.min(length, 1));
            }
        };
        feed.transfer(input, part, progress::add);
        assert progress.equals(Arrays.asList(33, 66, 100)) : progress;
        assert Arrays.equals(ABC, Files.readAllBytes(part.toPath()));
        feed.checkFile(part);

        byte[] changed = "abd".getBytes(StandardCharsets.UTF_8);
        expectFailure(() -> feed.transfer(new ByteArrayInputStream(changed), part, null));
        Files.write(part.toPath(), changed);
        expectFailure(() -> feed.checkFile(part));
        // Keep the digest correct to exercise both length checks independently.
        expectFailure(() -> release(4).transfer(new ByteArrayInputStream(ABC), part, null));
        expectFailure(() -> release(2).transfer(new ByteArrayInputStream(ABC), part, null));
    }

    public static void main(String[] args) throws Exception {
        if (!UpdateFeedTest.class.desiredAssertionStatus()) throw new AssertionError("Run with -ea");
        metadata();
        addresses();
        transfer(new File("reader.apk.part"));
    }
}
