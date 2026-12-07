//! Snapshot the existing assembled workspace graph for the differential corpus.
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let cwd = std::env::current_dir()?;
    let home = mana_core::execute::mana_home().ok_or("Mana home unavailable")?;
    let graph = mana_core::graph_workspace::workspace_graph(&cwd, std::path::Path::new(&home))?;
    println!("{}", serde_json::to_string(&graph)?);
    Ok(())
}
