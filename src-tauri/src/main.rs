// Stops an extra console window from opening next to the app on Windows
// (only in release builds, so you still see logs while developing).
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    roundtable_lib::run()
}
