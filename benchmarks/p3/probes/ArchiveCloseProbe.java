import java.nio.file.FileSystem;
import java.nio.file.FileSystems;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;
import java.util.zip.ZipOutputStream;

/** Reproduce resource closure using public inputs. Emit operation names and exception types only. */
class ArchiveCloseProbe {
    interface Operation { void run() throws Exception; }

    static void check(String name, Operation operation) {
        try {
            operation.run();
            System.out.println(name + "=ok");
        } catch (Exception e) {
            System.out.println(name + "=" + e.getClass().getSimpleName());
        }
    }

    static void probe(String name, Path jar) {
        check(name + ".read", () -> {
            try (ZipFile zip = new ZipFile(jar.toFile())) {
                if (zip.size() == 0) throw new IllegalStateException();
            }
        });
        check(name + ".realpath", jar::toRealPath);
        try {
            FileSystem zip = FileSystems.newFileSystem(jar);
            try {
                check(name + ".mounted", () -> {
                    if (!Files.isDirectory(zip.getPath("/"))) throw new IllegalStateException();
                });
            } finally {
                check(name + ".close", zip::close);
            }
        } catch (Exception e) {
            System.out.println(name + ".mounted=" + e.getClass().getSimpleName());
        }
    }

    public static void main(String[] args) throws Exception {
        Path scratch = Path.of(args[0]);
        for (String key : new String[]{"TEMP", "TMP"}) {
            System.out.println(key + "=" + scratch.equals(Path.of(System.getenv(key))));
        }
        boolean localTemp = scratch.equals(Path.of(System.getProperty("java.io.tmpdir")));
        System.out.println("javaTemp=" + localTemp);
        if (!localTemp) throw new IllegalStateException("Scratch mismatch");
        Path local = Files.createTempFile("mana-public-", ".jar");
        if (!scratch.equals(local.getParent())) throw new IllegalStateException("Scratch mismatch");
        try (ZipOutputStream zip = new ZipOutputStream(Files.newOutputStream(local))) {
            zip.putNextEntry(new ZipEntry("public.txt"));
            zip.write(65);
            zip.closeEntry();
        }
        probe("scratch", local);
        probe("cache", Path.of(args[1]));
    }
}
