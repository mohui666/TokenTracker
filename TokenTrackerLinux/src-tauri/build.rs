fn main() {
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&[
            "pet_bridge",
            "set_ui_zoom",
            "save_local_usage_export",
        ]),
    ))
    .expect("failed to run tauri-build");
}
