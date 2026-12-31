PATCHBAY 3.15.0, SOURCE

Not needed to use Patchbay. This is what Patchbay.exe is built from.

  src/      the engine (Rust)
  native/   a thin layer over the picture libraries (C)
  ui/       the window's contents (HTML, CSS, JavaScript)
  vendor/   webview2-com-sys with one change: its DLL is loaded when needed
  assets/   icon, manifest and version details

To build it you also need, in assets/:
  WebView2Loader.dll  from the webview2-com-sys crate
  ffmpeg.zst          gyan.dev's FFmpeg 9.0.2 essentials ffmpeg.exe, packed with zstd
  qjs.zst             QuickJS-NG 0.18.0's qjs-windows-x86_64.exe, packed with zstd
  ffmpeg.size         its unpacked size in bytes, as 8 bytes, lowest first
and static Windows builds of libwebp, libheif, x265, libde265, libavif, aom and
libjpeg-turbo in the folder named by PATCHBAY_WINLIBS. Then:
  cargo build --release --target x86_64-pc-windows-gnu

Updates: Patchbay reads latest.json in the "download" branch of the repository
named in src/update.rs (REPO). That branch holds Patchbay-<version>.exe and
latest.json with its version and SHA-256, and a copy of CHANGES.md, which the
update screen reads and which is also built into the program for the rundown
after an update. Headings such as "### New" group a version's points.
The version is set in src/env.rs, Cargo.toml, Cargo.lock, assets/app.rc,
assets/app.manifest, ui/licences.txt and here.

Licence: GPL version 3 or later. Others' licences are in ui/licences.txt.
