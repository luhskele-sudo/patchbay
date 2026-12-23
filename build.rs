use std::env;
fn main() {
    println!("cargo:rerun-if-changed=native/shim.c");
    let win = env::var("CARGO_CFG_TARGET_OS").unwrap() == "windows";
    let mut c = cc::Build::new();
    c.file("native/shim.c").opt_level(2).warnings(false);
    if win {
        let p = env::var("PATCHBAY_WINLIBS").expect("PATCHBAY_WINLIBS: folder with the Windows picture libraries");
        c.include(format!("{p}/include")).define("LIBHEIF_STATIC_BUILD", None).compile("pbshim");
        println!("cargo:rustc-link-search=native={p}/lib");
        for l in ["heif", "x265", "de265", "avif", "aom", "webpmux", "webpdemux", "webp", "sharpyuv", "jpeg"] { println!("cargo:rustc-link-lib=static={l}"); }
        let gcc = String::from_utf8(std::process::Command::new("x86_64-w64-mingw32-g++-posix").arg("-print-file-name=libstdc++.a").output().unwrap().stdout).unwrap();
        println!("cargo:rustc-link-search=native={}", std::path::Path::new(gcc.trim()).parent().unwrap().display());
        println!("cargo:rustc-link-lib=static=stdc++");
        // icon, version and manifest
        let out = env::var("OUT_DIR").unwrap();
        println!("cargo:rerun-if-changed=assets/app.rc");
        println!("cargo:rerun-if-changed=assets/patchbay.ico");
        println!("cargo:rerun-if-changed=assets/app.manifest");
        assert!(std::process::Command::new("x86_64-w64-mingw32-windres").args(["-I", "assets", "assets/app.rc", "-O", "coff", "-o", &format!("{out}/app.o")]).status().unwrap().success());
        println!("cargo:rustc-link-arg-bins={out}/app.o");
    } else {
        c.compile("pbshim");
        for l in ["heif", "avif", "webpmux", "webp", "jpeg"] { println!("cargo:rustc-link-lib={l}"); }
    }
}
