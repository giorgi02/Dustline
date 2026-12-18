use std::{env, fs, path::Path};
fn add(dir: &Path, code: &mut String) {
    for entry in fs::read_dir(dir).unwrap() {
        let path = entry.unwrap().path();
        if path.is_dir() {
            add(&path, code);
            continue;
        }
        let route = path
            .strip_prefix("../client/dist")
            .unwrap()
            .to_string_lossy()
            .replace('\\', "/");
        let mime = match path.extension().and_then(|p| p.to_str()) {
            Some("html") => "text/html; charset=utf-8",
            Some("css") => "text/css",
            Some("js") => "text/javascript",
            Some("png") => "image/png",
            Some("svg") => "image/svg+xml",
            Some("glb") => "model/gltf-binary",
            Some("wav") => "audio/wav",
            Some("woff2") => "font/woff2",
            _ => "application/octet-stream",
        };
        // FNV-1a of the content is the entity tag browsers revalidate with.
        let hash = fs::read(&path)
            .unwrap()
            .iter()
            .fold(0xcbf29ce484222325u64, |h, &b| {
                (h ^ b as u64).wrapping_mul(0x100000001b3)
            });
        code.push_str(&format!(
            "{:?} => Some(({:?}, {:?}, include_bytes!({:?}))),\n",
            route,
            mime,
            format!("\"{hash:016x}\""),
            path.canonicalize().unwrap()
        ));
    }
}
fn main() {
    println!("cargo:rerun-if-changed=../client/dist");
    let dist = Path::new("../client/dist");
    let mut code =
        "fn asset(route:&str)->Option<(&'static str,&'static str,&'static [u8])>{match route{\n"
            .to_string();
    if dist.exists() {
        add(dist, &mut code);
    }
    code.push_str("_=>None}}");
    fs::write(
        Path::new(&env::var("OUT_DIR").unwrap()).join("assets.rs"),
        code,
    )
    .unwrap();
}
