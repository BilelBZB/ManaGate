//! Storage V2 protocol demonstration. Refuses any root without a synthetic fixture marker.
#[path = "../src/l8_os_lock.rs"]
mod l8_os_lock;
use l8_os_lock::with_os_lock;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::fs::{self, File, OpenOptions};
use std::io::{self, Read, Write};
use std::path::Path;
use std::time::Duration;

const PROTOCOL: &str = "mana.storage.fixture.v2";
const MARKER: &[u8] = b"synthetic Mana Gate storage protocol\n";

fn rejected(reason: &str) -> io::Error {
    io::Error::other(reason)
}

fn digest(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

fn read_local(root: &Path, path: &Path, limit: u64) -> io::Result<Vec<u8>> {
    if !path.starts_with(root)
        || fs::canonicalize(path)? != path
        || !fs::symlink_metadata(path)?.is_file()
    {
        return Err(rejected("Expected an unlinked file in the synthetic store"));
    }
    let file = File::open(path)?;
    let mut bytes = Vec::new();
    file.take(limit + 1).read_to_end(&mut bytes)?;
    if bytes.len() as u64 > limit {
        return Err(rejected("Synthetic store file exceeds its limit"));
    }
    Ok(bytes)
}

fn new_file(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let mut file = OpenOptions::new().create_new(true).write(true).open(path)?;
    file.write_all(bytes)?;
    file.sync_all()
}

fn verify_copy(root: &Path, directory: &Path, legacy_hash: &str) -> io::Result<()> {
    let manifest = read_local(root, &directory.join("format.v2.json"), 4096)?;
    let manifest: Value = serde_json::from_slice(&manifest)?;
    if manifest["version"] != 2
        || manifest["lock"] != "os"
        || manifest["protocol"] != PROTOCOL
        || manifest["legacySha256"] != legacy_hash
    {
        return Err(rejected(
            "Unsupported storage layout or changed legacy copy",
        ));
    }
    let snapshot = read_local(root, &directory.join("snapshot.v2.json"), 1024 * 1024)?;
    if digest(&snapshot) != legacy_hash {
        return Err(rejected("V2 snapshot hash differs"));
    }
    Ok(())
}

fn run(root: &Path, operation: &str) -> io::Result<Value> {
    let root = fs::canonicalize(root)?;
    if read_local(&root, &root.join("fixture.marker"), 128)? != MARKER {
        return Err(rejected("Refusing non-synthetic storage"));
    }
    let source = root.join("legacy-copy.json");
    let v2 = root.join("native-v2");
    let stage = root.join("native-v2.staged");
    let legacy = read_local(&root, &source, 1024 * 1024)?;
    let legacy_hash = digest(&legacy);
    let lock = root.join("storage-v2.oslock");
    with_os_lock(
        &lock,
        Duration::from_secs(3),
        Duration::from_millis(10),
        || match operation {
            "stage" => {
                if v2.exists() {
                    return Err(rejected("V2 already present"));
                }
                fs::create_dir(&stage)?;
                let record =
                    json!({"protocol":PROTOCOL,"version":2,"lock":"os","legacySha256":legacy_hash});
                new_file(&stage.join("format.v2.json"), &serde_json::to_vec(&record)?)?;
                new_file(&stage.join("snapshot.v2.json"), &legacy)?;
                Ok(json!({"active":1,"staged":2,"legacySha256":legacy_hash}))
            }
            "commit" => {
                verify_copy(&root, &stage, &legacy_hash)?;
                if v2.exists() {
                    return Err(rejected("V2 already present"));
                }
                fs::rename(&stage, &v2)?;
                Ok(json!({"active":2,"legacySha256":legacy_hash}))
            }
            "status" if !v2.try_exists()? => Ok(json!({
                "active":1, "staged":stage.try_exists()?, "legacySha256":legacy_hash
            })),
            "status" | "write" | "rollback" => {
                verify_copy(&root, &v2, &legacy_hash)?;
                if operation == "write" {
                    if v2.join("rollback.v2.json").exists() {
                        return Err(rejected("V2 was rolled back"));
                    }
                    new_file(
                        &v2.join("delta.v2.json"),
                        b"{\"event\":\"native synthetic copy only\"}\n",
                    )?;
                }
                if operation == "rollback" {
                    new_file(
                        &v2.join("rollback.v2.json"),
                        &serde_json::to_vec(&json!({"active":1,"legacySha256":legacy_hash}))?,
                    )?;
                }
                Ok(
                    json!({"active":if v2.join("rollback.v2.json").exists() {1} else {2},"legacySha256":legacy_hash}),
                )
            }
            _ => Err(rejected("Unknown fixture operation")),
        },
    )
}

fn main() -> io::Result<()> {
    let args: Vec<_> = std::env::args_os().skip(1).collect();
    if args.len() == 1 && args[0] == "storage-protocol" {
        println!("{}", json!({"protocol":PROTOCOL,"version":2,"lock":"os"}));
        return Ok(());
    }
    let [operation, root] = args.as_slice() else {
        return Err(rejected("Expected operation and synthetic fixture root"));
    };
    if operation == "stage-pause" {
        println!("{}", run(Path::new(root), "stage")?);
        io::stdout().flush()?;
        io::stdin().read(&mut [0])?;
        return Ok(());
    }
    println!(
        "{}",
        run(
            Path::new(root),
            operation
                .to_str()
                .ok_or_else(|| rejected("Invalid operation"))?
        )?
    );
    Ok(())
}
