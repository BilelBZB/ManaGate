#[path = "../src/l8_doctor_probe.rs"]
mod l8_doctor_probe;
fn main() {
    let result = l8_doctor_probe::embedded_sqlite_probe();
    println!("{result}");
    if result["fts5"].as_bool() != Some(true) {
        std::process::exit(1);
    }
}
