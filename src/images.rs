//! Still pictures: reading, changing and writing them.
use crate::{media::{data_url, sat_matrix}, say, util::*};
use fast_image_resize as fir;
use image::{codecs, imageops, AnimationDecoder, DynamicImage, ImageDecoder, ImageFormat, ImageReader, Rgb, RgbImage, Rgba, RgbaImage};
use serde_json::Value;
use std::{fs, io::{BufReader, BufWriter, Cursor, Seek, Write}, os::raw::{c_int, c_void}, path::Path};

pub const OUTPUTS: &[&str] = &["png", "jpg", "webp", "avif", "heic", "tiff", "bmp", "ico", "gif", "pdf"];

// ---------------------------------------------------------------- the C libraries
#[repr(C)]
struct CPic { px: *mut u8, w: c_int, h: c_int, alpha: c_int, frames: c_int, orient: c_int, ms: c_int, icc: *mut u8, icc_n: usize, exif: *mut u8, exif_n: usize }
#[repr(C)]
struct CMeta { icc: *const u8, icc_n: usize, exif: *const u8, exif_n: usize }
extern "C" {
    fn pb_free(p: *mut c_void);
    fn pb_jpeg_encode(rgb: *const u8, w: c_int, h: c_int, q: c_int, full: c_int, m: *const CMeta, out: *mut *mut u8, n: *mut usize) -> c_int;
    fn pb_webp_encode(px: *const u8, w: c_int, h: c_int, alpha: c_int, q: c_int, m: *const CMeta, out: *mut *mut u8, n: *mut usize) -> c_int;
    fn pb_webp_anim_new(w: c_int, h: c_int) -> *mut c_void;
    fn pb_webp_anim_add(e: *mut c_void, px: *const u8, w: c_int, h: c_int, at: c_int, q: c_int) -> c_int;
    fn pb_webp_anim_end(e: *mut c_void, at: c_int, out: *mut *mut u8, n: *mut usize) -> c_int;
    fn pb_heif_decode(d: *const u8, n: usize, pixels: c_int, o: *mut CPic) -> c_int;
    fn pb_heif_encode(px: *const u8, w: c_int, h: c_int, alpha: c_int, q: c_int, m: *const CMeta, out: *mut *mut u8, n: *mut usize) -> c_int;
    fn pb_avif_decode(d: *const u8, n: usize, pixels: c_int, nth: c_int, threads: c_int, o: *mut CPic) -> c_int;
    fn pb_avif_encode(px: *const u8, w: c_int, h: c_int, alpha: c_int, q: c_int, threads: c_int, m: *const CMeta, out: *mut *mut u8, n: *mut usize) -> c_int;
}
unsafe fn take(p: *mut u8, n: usize) -> Vec<u8> { if p.is_null() { return vec![] } let v = std::slice::from_raw_parts(p, n).to_vec(); pb_free(p.cast()); v }
fn cores() -> c_int { std::thread::available_parallelism().map_or(2, |n| n.get().min(16)) as c_int }
struct Raw { px: Vec<u8>, w: u32, h: u32, alpha: bool, frames: u32, orient: u8, ms: u32, icc: Vec<u8>, exif: Vec<u8> }
fn native(d: &[u8], avif: bool, pixels: bool, nth: u32) -> Option<Raw> {
    unsafe {
        let mut o: CPic = std::mem::zeroed();
        let ok = if avif { pb_avif_decode(d.as_ptr(), d.len(), pixels as c_int, nth as c_int, cores(), &mut o) } else { pb_heif_decode(d.as_ptr(), d.len(), pixels as c_int, &mut o) };
        let r = Raw { px: take(o.px, o.w as usize * o.h as usize * 4), w: o.w as u32, h: o.h as u32, alpha: o.alpha != 0, frames: o.frames.max(1) as u32, orient: o.orient as u8, ms: o.ms as u32, icc: take(o.icc, o.icc_n), exif: take(o.exif, o.exif_n) };
        (ok != 0).then_some(r)
    }
}
fn encoded(f: impl FnOnce(*mut *mut u8, *mut usize) -> c_int) -> Res<Vec<u8>> {
    let (mut p, mut n) = (std::ptr::null_mut(), 0);
    if f(&mut p, &mut n) == 0 { say!("This picture couldn't be saved in that format. It may be too large") }
    Ok(unsafe { take(p, n) })
}

// ---------------------------------------------------------------- what kind of file it is
#[derive(PartialEq, Clone, Copy, Debug)]
pub enum Kind { Std(ImageFormat), Heif, Avif, Other }
pub fn kind_of(head: &[u8], ext: &str) -> Kind {
    if head.len() > 11 && &head[4..8] == b"ftyp" {
        let brands = &head[8..head.len().min(64)];
        if brands.chunks_exact(4).any(|b| b == b"avif" || b == b"avis") { return Kind::Avif }
        if brands.chunks_exact(4).any(|b| [&b"heic"[..], b"heix", b"hevc", b"mif1", b"msf1"].contains(&b)) { return Kind::Heif }
    }
    match image::guess_format(head) {
        Ok(ImageFormat::Avif) => Kind::Avif,
        Ok(f) => Kind::Std(f),
        Err(_) if ext == "tga" => Kind::Std(ImageFormat::Tga),
        Err(_) => Kind::Other,
    }
}
fn head(path: &str) -> Res<Vec<u8>> { use std::io::Read; let mut b = vec![]; fs::File::open(path)?.take(64).read_to_end(&mut b)?; Ok(b) }

pub struct Probe { pub w: u32, pub h: u32, pub frames: u32, pub format: &'static str }
fn format_name(k: Kind) -> &'static str {
    match k { Kind::Heif => "HEIF", Kind::Avif => "AVIF", Kind::Other => "Picture",
        Kind::Std(f) => match f { ImageFormat::Png => "PNG", ImageFormat::Jpeg => "JPEG", ImageFormat::Gif => "GIF", ImageFormat::WebP => "WEBP", ImageFormat::Tiff => "TIFF", ImageFormat::Bmp => "BMP", ImageFormat::Ico => "ICO", ImageFormat::Tga => "TGA", ImageFormat::Pnm => "PPM", ImageFormat::Qoi => "QOI", ImageFormat::Dds => "DDS", _ => "Picture" } }
}
fn frame_count(path: &str, k: Kind) -> Res<u32> {
    Ok(match k {
        Kind::Std(ImageFormat::Gif) => {
            let mut o = gif::DecodeOptions::new();
            o.skip_frame_decoding(true);
            let mut d = o.read_info(BufReader::new(fs::File::open(path)?)).map_err(|e| Fail::Other(e.to_string()))?;
            let mut n = 0;
            while let Ok(Some(_)) = d.next_frame_info() { n += 1 }
            n.max(1)
        }
        Kind::Std(ImageFormat::Png) => { let d = png::Decoder::new(BufReader::new(fs::File::open(path)?)).read_info().map_err(|e| Fail::Other(e.to_string()))?; d.info().animation_control.map_or(1, |a| a.num_frames.max(1)) }
        Kind::Std(ImageFormat::WebP) => riff(&fs::read(path)?).iter().filter(|(t, _)| t == b"ANMF").count().max(1) as u32,
        Kind::Std(ImageFormat::Tiff) => { let mut d = tiff::decoder::Decoder::new(BufReader::new(fs::File::open(path)?)).map_err(|e| Fail::Other(e.to_string()))?; let mut n = 1; while d.more_images() && d.next_image().is_ok() { n += 1 } n }
        _ => 1,
    })
}
pub fn riff(d: &[u8]) -> Vec<([u8; 4], &[u8])> {
    let (mut a, mut o) = (12, vec![]);
    while a + 8 <= d.len() { let n = u32::from_le_bytes(d[a + 4..a + 8].try_into().unwrap()) as usize; o.push((d[a..a + 4].try_into().unwrap(), &d[a + 8..(a + 8 + n).min(d.len())])); a += 8 + n + (n & 1) }
    o
}
pub fn probe(path: &str) -> Res<Probe> {
    let k = kind_of(&head(path)?, &ext_of(path));
    let format = format_name(k);
    match k {
        Kind::Heif | Kind::Avif => {
            let r = native(&fs::read(path)?, k == Kind::Avif, false, 0).ok_or(Fail::Other(s("unreadable")))?;
            let (w, h) = if r.orient > 4 { (r.h, r.w) } else { (r.w, r.h) };
            Ok(Probe { w, h, frames: r.frames, format })
        }
        Kind::Other => { let im = through_ffmpeg(path)?; Ok(Probe { w: im.width(), h: im.height(), frames: 1, format }) }
        Kind::Std(f) => {
            let mut r = ImageReader::new(BufReader::new(fs::File::open(path)?));
            r.set_format(f);
            let mut d = r.into_decoder()?;
            let (mut w, mut h) = d.dimensions();
            if d.exif_metadata().ok().flatten().map_or(1, |e| orientation(&e)) > 4 { std::mem::swap(&mut w, &mut h) }
            Ok(Probe { w, h, frames: frame_count(path, k)?, format })
        }
    }
}
/// Width and height of a picture in memory, or zeros.
pub fn size_of(d: &[u8]) -> (u32, u32) {
    match kind_of(&d[..d.len().min(64)], "") {
        k @ (Kind::Avif | Kind::Heif) => native(d, k == Kind::Avif, false, 0).map_or((0, 0), |r| (r.w, r.h)),
        _ => ImageReader::new(Cursor::new(d)).with_guessed_format().ok().and_then(|r| r.into_dimensions().ok()).unwrap_or((0, 0)),
    }
}
/// JPEG 2000, Photoshop files and the like: FFmpeg knows them.
fn through_ffmpeg(path: &str) -> Res<DynamicImage> {
    let o = crate::env::ff_cmd(&["-v", "error", "-i", path, "-map", "0:v:0", "-frames:v", "1", "-f", "image2pipe", "-c:v", "png", "-"])?.output()?;
    Ok(image::load_from_memory_with_format(&o.stdout, ImageFormat::Png)?)
}

// ---------------------------------------------------------------- EXIF, just enough to turn pictures the right way up
/// Where the orientation value sits in a block of EXIF, and what it is.
fn orient_at(e: &[u8]) -> Option<(usize, bool, u8)> {
    let le = match e.get(..4)? { b"II*\0" => true, b"MM\0*" => false, _ => return None };
    let u16_ = |a: usize| e.get(a..a + 2).map(|b| if le { u16::from_le_bytes([b[0], b[1]]) } else { u16::from_be_bytes([b[0], b[1]]) });
    let b = e.get(4..8)?;
    let ifd = (if le { u32::from_le_bytes(b.try_into().unwrap()) } else { u32::from_be_bytes(b.try_into().unwrap()) }) as usize;
    for i in 0..u16_(ifd)? as usize { let a = ifd + 2 + i * 12; if u16_(a)? == 0x112 { return Some((a + 8, le, u16_(a + 8)? as u8)) } }
    None
}
pub fn orientation(exif: &[u8]) -> u8 { orient_at(bare(exif)).map_or(1, |x| x.2).clamp(1, 8) }
fn bare(e: &[u8]) -> &[u8] { e.strip_prefix(b"Exif\0\0").unwrap_or(e) }
fn upright(exif: &[u8]) -> Vec<u8> {
    let mut e = bare(exif).to_vec();
    if let Some((a, le, _)) = orient_at(&e) { e[a..a + 2].copy_from_slice(&if le { 1u16.to_le_bytes() } else { 1u16.to_be_bytes() }) }
    e
}
fn turned(im: DynamicImage, o: u8) -> DynamicImage {
    match o { 2 => im.fliph(), 3 => im.rotate180(), 4 => im.flipv(), 5 => im.rotate90().fliph(), 6 => im.rotate90(), 7 => im.rotate270().fliph(), 8 => im.rotate270(), _ => im }
}

// ---------------------------------------------------------------- opening
#[derive(Clone)]
pub struct Pic { pub im: DynamicImage, pub icc: Vec<u8>, pub exif: Vec<u8> }
impl Pic { fn alpha(&self) -> bool { self.im.color().has_alpha() } }
fn plain8(im: DynamicImage) -> DynamicImage { if im.color().has_alpha() { DynamicImage::ImageRgba8(im.into_rgba8()) } else { DynamicImage::ImageRgb8(im.into_rgb8()) } }
fn from_raw(r: Raw) -> Res<Pic> {
    let im = RgbaImage::from_raw(r.w, r.h, r.px).ok_or(Fail::Other(s("unreadable")))?;
    let im = if r.alpha { DynamicImage::ImageRgba8(im) } else { DynamicImage::ImageRgb8(DynamicImage::ImageRgba8(im).into_rgb8()) };
    Ok(Pic { im: turned(im, r.orient), icc: r.icc, exif: if r.exif.is_empty() { vec![] } else { upright(&r.exif) } })
}
/// Refuse sizes that would use up the computer's memory, which damaged files sometimes claim.
fn sane(w: u32, h: u32, frames: u64) -> Res<()> { if w as u64 * h as u64 > 300_000_000 || w as u64 * h as u64 * frames > 900_000_000 { say!("This picture is too large to open") } Ok(()) }
pub fn load_bytes(d: &[u8], ext: &str, path: Option<&str>) -> Res<Pic> {
    let broken = || Fail::Msg(s("This image is damaged or in a format Patchbay can't read"));
    match kind_of(&d[..d.len().min(64)], ext) {
        k @ (Kind::Heif | Kind::Avif) => { let r = native(d, k == Kind::Avif, false, 0).ok_or_else(broken)?; sane(r.w, r.h, 1)?; from_raw(native(d, k == Kind::Avif, true, 0).ok_or_else(broken)?) }
        Kind::Other => Ok(Pic { im: plain8(through_ffmpeg(path.ok_or_else(broken)?)?), icc: vec![], exif: vec![] }),
        Kind::Std(f) => {
            let mut r = ImageReader::new(Cursor::new(d));
            r.set_format(f);
            r.no_limits();
            let mut c = r.into_decoder()?;
            sane(c.dimensions().0, c.dimensions().1, 1)?;
            let (icc, exif) = (c.icc_profile().ok().flatten().unwrap_or_default(), c.exif_metadata().ok().flatten().unwrap_or_default());
            let cmyk = f == ImageFormat::Jpeg && jpeg_parts(d) == 4;
            let im = plain8(DynamicImage::from_decoder(c)?);
            let o = if exif.is_empty() { 1 } else { orientation(&exif) };
            Ok(Pic { im: turned(im, o), icc: if cmyk { vec![] } else { icc }, exif: if exif.is_empty() || f == ImageFormat::Tiff { vec![] } else { upright(&exif) } })
        }
    }
}
pub fn load(path: &str) -> Res<Pic> { load_bytes(&fs::read(path)?, &ext_of(path), Some(path)) }

/// JPEG's sections, up to where the picture itself starts.
pub fn jpeg_sections(d: &[u8]) -> Vec<(u8, usize, usize)> {
    let (mut a, mut o) = (2, vec![]);
    while a + 4 <= d.len() && d[a] == 0xFF {
        if d[a + 1] == 0xFF { a += 1; continue }
        let (m, n) = (d[a + 1], u16::from_be_bytes([d[a + 2], d[a + 3]]) as usize);
        o.push((m, a, n));
        if m == 0xDA { break }
        a += 2 + n;
    }
    o
}
fn jpeg_parts(d: &[u8]) -> u8 { jpeg_sections(d).iter().find(|(m, ..)| (0xC0..=0xCF).contains(m) && ![0xC4, 0xC8, 0xCC].contains(m)).and_then(|(_, a, _)| d.get(a + 9).copied()).unwrap_or(3) }
/// Best guess at the quality a JPEG was saved with, from its own tables.
pub fn jpeg_quality(d: &[u8]) -> Option<i64> {
    if !d.starts_with(b"\xff\xd8") { return None }
    const STD: f64 = 3691.0;                  // sum of the standard brightness table
    for (_, a, n) in jpeg_sections(d).into_iter().filter(|x| x.0 == 0xDB) {
        let (mut p, end) = (a + 4, a + 2 + n);
        while p < end.min(d.len()) {
            let (wide, id) = (d[p] >> 4 != 0, d[p] & 15);
            let len = if wide { 128 } else { 64 };
            let t = d.get(p + 1..p + 1 + len)?;
            if id == 0 {
                let sum: f64 = if wide { t.chunks(2).map(|b| u16::from_be_bytes([b[0], b[1]]) as f64).sum() } else { t.iter().map(|b| *b as f64).sum() };
                let s = 100.0 * sum / STD;
                return Some(round(if s <= 100.0 { 100.0 - s / 2.0 } else { 5000.0 / s }).max(1.0).min(100.0) as i64);
            }
            p += 1 + len;
        }
    }
    None
}

// ---------------------------------------------------------------- changing
pub fn flat(im: &DynamicImage, c: [u8; 3]) -> RgbImage {
    match im {
        DynamicImage::ImageRgb8(i) => i.clone(),
        _ => { let a = im.to_rgba8(); RgbImage::from_fn(a.width(), a.height(), |x, y| { let p = a.get_pixel(x, y).0; let k = p[3] as u32; Rgb(std::array::from_fn(|i| ((p[i] as u32 * k + c[i] as u32 * (255 - k) + 127) / 255) as u8)) }) }
    }
}
pub fn resized(im: &DynamicImage, w: u32, h: u32) -> DynamicImage {
    let (w, h) = (w.max(1), h.max(1));
    if (im.width(), im.height()) == (w, h) { return im.clone() }
    let mut o = if im.color().has_alpha() { DynamicImage::new_rgba8(w, h) } else { DynamicImage::new_rgb8(w, h) };
    let src = if matches!(im, DynamicImage::ImageRgb8(_) | DynamicImage::ImageRgba8(_)) { std::borrow::Cow::Borrowed(im) } else { std::borrow::Cow::Owned(plain8(im.clone())) };
    match fir::Resizer::new().resize(&*src, &mut o, &fir::ResizeOptions::new().resize_alg(fir::ResizeAlg::Convolution(fir::FilterType::Lanczos3))) { Ok(_) => o, Err(_) => src.resize_exact(w, h, imageops::FilterType::Lanczos3) }
}
pub fn thumbnail(im: &DynamicImage, lim: u32) -> DynamicImage {
    let (w, h) = (im.width() as f64, im.height() as f64);
    let k = lim as f64 / w.max(h);
    if k >= 1.0 { im.clone() } else { resized(im, round(w * k) as u32, round(h * k) as u32) }
}
fn resize_by(im: DynamicImage, o: &Value) -> DynamicImage {
    let (w, h, v) = (im.width() as f64, im.height() as f64, num_in(o, "resizeValue", 0.0, 0.0, 30000.0));
    let k = match text(o, "resize") { _ if v == 0.0 => return im, "percent" => v / 100.0, "width" => v / w, "height" => v / h, "long" => (v / w.max(h)).min(1.0), _ => return im };
    resized(&im, round(w * k) as u32, round(h * k) as u32)
}

// ---------------------------------------------------------------- writing
fn jpeg(im: &RgbImage, q: i64, full: bool, icc: &[u8], exif: &[u8]) -> Res<Vec<u8>> {
    let (w, h) = im.dimensions();
    if w > 65500 || h > 65500 { say!("JPG pictures can be at most 65,500 pixels wide or tall") }
    let meta = CMeta { icc: icc.as_ptr(), icc_n: icc.len(), exif: exif.as_ptr(), exif_n: exif.len() };
    encoded(|d, n| unsafe { pb_jpeg_encode(im.as_ptr(), w as c_int, h as c_int, q as c_int, full as c_int, &meta, d, n) })
}
/// A flat picture as JPEG, for covers and previews.
pub fn as_jpeg(im: &DynamicImage, q: i64) -> Res<Vec<u8>> { jpeg(&flat(im, [255; 3]), q, true, &[], &[]) }

fn png_out(w: impl Write, im: &DynamicImage, icc: &[u8], exif: &[u8], fast: bool) -> Res<()> {
    let er = |e: png::EncodingError| Fail::Other(e.to_string());
    let mut i = png::Info::with_size(im.width(), im.height());
    i.color_type = if im.color().has_alpha() { png::ColorType::Rgba } else { png::ColorType::Rgb };
    i.bit_depth = png::BitDepth::Eight;
    if !icc.is_empty() { i.icc_profile = Some(icc.into()) }
    if !exif.is_empty() { i.exif_metadata = Some(exif.to_vec().into()) }
    let mut e = png::Encoder::with_info(w, i).map_err(er)?;
    e.set_compression(if fast { png::Compression::Fast } else { png::Compression::High });
    let mut wr = e.write_header().map_err(er)?;
    wr.write_image_data(im.as_bytes()).map_err(er)?;
    wr.finish().map_err(er)
}
fn tiff_out<W: Write + Seek>(w: W, pages: &[DynamicImage], icc: &[u8], exif: &[u8]) -> Res<()> {
    use tiff::{encoder::{colortype, Compression, TiffEncoder}, tags::Tag};
    let er = |e: tiff::TiffError| Fail::Other(e.to_string());
    let mut t = TiffEncoder::new(w).map_err(er)?.with_compression(Compression::Lzw).with_predictor(tiff::encoder::Predictor::Horizontal);
    let keep: Vec<(u16, String)> = exif::Reader::new().read_raw(exif.to_vec()).map_or(vec![], |e| e.fields().filter(|f| f.ifd_num == exif::In::PRIMARY && [0x10e, 0x10f, 0x110, 0x131, 0x132, 0x13b, 0x8298].contains(&f.tag.number()))
        .filter_map(|f| if let exif::Value::Ascii(v) = &f.value { Some((f.tag.number(), v.iter().map(|b| b.iter().map(|c| if c.is_ascii() { *c as char } else { '?' }).collect::<String>()).collect::<Vec<_>>().join(" "))) } else { None }).collect());
    for p in pages {
        macro_rules! page { ($c:ty) => {{
            let mut i = t.new_image::<$c>(p.width(), p.height()).map_err(er)?;
            if !icc.is_empty() { i.encoder().write_tag(Tag::Unknown(34675), icc).map_err(er)?; }
            for (k, v) in &keep { i.encoder().write_tag(Tag::from_u16_exhaustive(*k), v.as_str()).map_err(er)?; }
            i.write_data(p.as_bytes()).map_err(er)?;
        }} }
        if p.color().has_alpha() { page!(colortype::RGBA8) } else { page!(colortype::RGB8) }
    }
    Ok(())
}
/// Pictures on pages of their own, at 150 dots per inch.
fn pdf(pages: &[RgbImage]) -> Res<Vec<u8>> {
    let mut o = b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n".to_vec();
    let mut at = vec![];
    let n = pages.len();
    let kids: String = (0..n).map(|i| format!("{} 0 R ", 3 + i * 3)).collect();
    fn obj(o: &mut Vec<u8>, at: &mut Vec<usize>, head: String, stream: Option<&[u8]>) {
        at.push(o.len());
        o.extend(format!("{} 0 obj\n{head}\n", at.len()).bytes());
        if let Some(d) = stream { o.extend(b"stream\n"); o.extend(d); o.extend(b"\nendstream\n") }
        o.extend(b"endobj\n");
    }
    obj(&mut o, &mut at, s("<< /Type /Catalog /Pages 2 0 R >>"), None);
    obj(&mut o, &mut at, format!("<< /Type /Pages /Count {n} /Kids [ {kids}] >>"), None);
    for (i, p) in pages.iter().enumerate() {
        let (w, h) = (p.width() as f64 * 72.0 / 150.0, p.height() as f64 * 72.0 / 150.0);
        obj(&mut o, &mut at, format!("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 {w:.3} {h:.3}] /Resources << /XObject << /im {} 0 R >> >> /Contents {} 0 R >>", 4 + i * 3, 5 + i * 3), None);
        let j = jpeg(p, 92, true, &[], &[])?;
        obj(&mut o, &mut at, format!("<< /Type /XObject /Subtype /Image /Width {} /Height {} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length {} >>", p.width(), p.height(), j.len()), Some(&j));
        let c = format!("q {w:.3} 0 0 {h:.3} 0 0 cm /im Do Q");
        obj(&mut o, &mut at, format!("<< /Length {} >>", c.len()), Some(c.as_bytes()));
    }
    let x = o.len();
    o.extend(format!("xref\n0 {}\n0000000000 65535 f \n", at.len() + 1).bytes());
    for a in &at { o.extend(format!("{a:010} 00000 n \n").bytes()) }
    o.extend(format!("trailer\n<< /Size {} /Root 1 0 R >>\nstartxref\n{x}\n%%EOF\n", at.len() + 1).bytes());
    Ok(o)
}
fn gif_frame(im: &DynamicImage, ms: u32) -> gif::Frame<'static> {
    let mut a = im.to_rgba8();
    for p in a.pixels_mut() { p.0[3] = if p.0[3] < 128 { 0 } else { 255 } }
    let mut f = gif::Frame::from_rgba_speed(a.width() as u16, a.height() as u16, a.as_mut(), 4);
    f.delay = ((ms + 5) / 10).max(1) as u16;
    f.dispose = gif::DisposalMethod::Background;
    f
}
fn gif_out(w: impl Write, frames: &[(DynamicImage, u32)]) -> Res<()> {
    let er = |e: gif::EncodingError| Fail::Other(e.to_string());
    let (iw, ih) = (frames[0].0.width(), frames[0].0.height());
    if iw > 65535 || ih > 65535 { say!("GIF pictures can be at most 65,535 pixels wide or tall") }
    let mut e = gif::Encoder::new(w, iw as u16, ih as u16, &[]).map_err(er)?;
    if frames.len() > 1 { e.set_repeat(gif::Repeat::Infinite).map_err(er)? }
    for (im, ms) in frames { e.write_frame(&gif_frame(im, *ms)).map_err(er)? }
    Ok(())
}

pub fn colour(name: &str) -> [u8; 3] {
    let h = name.trim_start_matches('#');
    if h.len() == 6 { if let Ok(v) = u32::from_str_radix(h, 16) { return [(v >> 16) as u8, (v >> 8) as u8, v as u8] } }
    if name == "black" { [0; 3] } else { [255; 3] }
}
fn save(p: &Pic, fmt: &str, out: &str, o: &Value) -> Res<()> {
    let q = num_in(o, "imgq", 88.0, 1.0, 100.0) as i64;
    let none = vec![];
    let exif = if on(o, "strip") { &none } else { &p.exif };
    let (w, h) = (p.im.width(), p.im.height());
    let meta = CMeta { icc: p.icc.as_ptr(), icc_n: p.icc.len(), exif: exif.as_ptr(), exif_n: exif.len() };
    let back = if on(o, "background") { colour(text(o, "background")) } else { [255; 3] };
    let file = || -> Res<BufWriter<fs::File>> { Ok(BufWriter::new(fs::File::create(out)?)) };
    match fmt {
        "jpg" => fs::write(out, jpeg(&flat(&p.im, back), q, q >= 90, &p.icc, exif)?)?,
        "png" => png_out(file()?, &p.im, &p.icc, exif, w.max(h) >= 5000)?,
        "webp" | "avif" | "heic" => {
            let a = p.im.to_rgba8();
            let (px, al, w, h, q) = (a.as_ptr(), p.alpha() as c_int, w as c_int, h as c_int, q as c_int);
            if fmt == "webp" && w.max(h) > 16383 { say!("WebP pictures can be at most 16,383 pixels wide or tall") }
            fs::write(out, encoded(|d, n| unsafe { match fmt { "webp" => pb_webp_encode(px, w, h, al, q, &meta, d, n), "avif" => pb_avif_encode(px, w, h, al, q, cores(), &meta, d, n), _ => pb_heif_encode(px, w, h, al, q, &meta, d, n) } })?)?;
        }
        "tiff" => tiff_out(file()?, std::slice::from_ref(&p.im), &p.icc, exif)?,
        "ico" => {
            let side = w.max(h);
            let mut sq = RgbaImage::new(side, side);
            imageops::overlay(&mut sq, &p.im.to_rgba8(), ((side - w) / 2) as i64, ((side - h) / 2) as i64);
            let big = resized(&DynamicImage::ImageRgba8(sq), 256, 256);
            let f = [16u32, 24, 32, 48, 64, 128, 256].iter().map(|n| { let i = resized(&big, *n, *n); let mut b = vec![]; png_out(&mut b, &i, &[], &[], false)?; Ok(codecs::ico::IcoFrame::with_encoded(b, *n, *n, image::ExtendedColorType::Rgba8)?) }).collect::<Res<Vec<_>>>()?;
            codecs::ico::IcoEncoder::new(file()?).encode_images(&f)?;
        }
        "gif" => gif_out(file()?, &[(p.im.clone(), 0)])?,
        "pdf" => fs::write(out, pdf(&[flat(&p.im, back)])?)?,
        _ => { let mut f = file()?; codecs::bmp::BmpEncoder::new(&mut f).encode(&flat(&p.im, back), w, h, image::ExtendedColorType::Rgb8)?; }
    }
    Ok(())
}

/// Every frame of a moving picture, whole, with how long each one shows.
fn frames(d: &[u8], k: Kind, many: u32) -> Res<Vec<(DynamicImage, u32)>> {
    if k == Kind::Avif {
        let n = native(d, true, false, 0).map_or(0, |r| r.frames);
        return (0..n).map(|i| { let r = native(d, true, true, i).ok_or(Fail::Other(s("unreadable")))?; let ms = if r.ms == 0 { 100 } else { r.ms }; Ok((from_raw(r)?.im, ms)) }).collect();
    }
    let (w, h) = size_of(d);
    sane(w, h, many as u64)?;
    let c = Cursor::new(d);
    let f = match k {
        Kind::Std(ImageFormat::Gif) => codecs::gif::GifDecoder::new(c)?.into_frames(),
        Kind::Std(ImageFormat::Png) => codecs::png::PngDecoder::new(c)?.apng()?.into_frames(),
        _ => codecs::webp::WebPDecoder::new(c)?.into_frames(),
    };
    f.map(|f| { let f = f?; let (a, b) = f.delay().numer_denom_ms(); let ms = a / b.max(1); Ok((DynamicImage::ImageRgba8(f.into_buffer()), if ms == 0 { 100 } else { ms })) }).collect()
}

/// Write out the frames of an animated picture, with a list FFmpeg can follow. Returns how long it lasts.
pub fn unroll(path: &str, folder: &Path) -> Res<f64> {
    let d = fs::read(path)?;
    let k = kind_of(&d[..d.len().min(64)], &ext_of(path));
    let many = if k == Kind::Avif { native(&d, true, false, 0).map_or(1, |r| r.frames) } else { frame_count(path, k)? };
    let (mut list, mut total) = (s("ffconcat version 1.0\n"), 0.0);
    for (i, (im, ms)) in frames(&d, k, many)?.into_iter().enumerate() {
        im.save_with_format(folder.join(format!("{i:05}.png")), ImageFormat::Png)?;
        list += &format!("file '{i:05}.png'\nduration {:.3}\n", ms as f64 / 1000.0);
        total += ms as f64 / 1000.0;
    }
    fs::write(folder.join("list.txt"), list)?;
    Ok(total)
}

pub fn convert(path: &str, fmt: &str, out: &str, o: &Value) -> Res<()> {
    let d = fs::read(path)?;
    let k = kind_of(&d[..d.len().min(64)], &ext_of(path));
    let mut o = o.clone();
    if on(&o, "imgmatch") { o = with(&o, &[("imgq", jpeg_quality(&d).unwrap_or(92).clamp(40, 96).into())]) }
    let moving = matches!(k, Kind::Avif | Kind::Std(ImageFormat::Gif | ImageFormat::Png | ImageFormat::WebP | ImageFormat::Tiff));
    let many = if !moving { 1 } else if k == Kind::Avif { native(&d, true, false, 0).map_or(1, |r| r.frames) } else { frame_count(path, k)? };
    if many > 1 {
        if ["gif", "webp", "png"].contains(&fmt) && k != Kind::Std(ImageFormat::Tiff) {
            let f: Vec<_> = frames(&d, k, many)?.into_iter().map(|(i, ms)| (resize_by(i, &o), ms)).collect();
            return animation(&f, fmt, out, num_in(&o, "imgq", 88.0, 1.0, 100.0) as i64);
        }
        if (fmt == "pdf" || fmt == "tiff") && k == Kind::Std(ImageFormat::Tiff) {
            let mut t = tiff::decoder::Decoder::new(Cursor::new(&d)).map_err(|e| Fail::Other(e.to_string()))?;
            let mut pages = vec![];
            loop {
                // each page is lifted out through a decoder positioned on it
                pages.push(resize_by(DynamicImage::ImageRgb8(flat(&tiff_page(&mut t)?, [255; 3])), &o));
                if !t.more_images() || t.next_image().is_err() { break }
            }
            if fmt == "pdf" { fs::write(out, pdf(&pages.iter().map(|p| flat(p, [255; 3])).collect::<Vec<_>>())?)? } else { tiff_out(BufWriter::new(fs::File::create(out)?), &pages, &[], &[])? }
            return Ok(());
        }
    }
    let mut p = load_bytes(&d, &ext_of(path), Some(path))?;
    p.im = resize_by(p.im, &o);
    save(&p, fmt, out, &o)
}
fn tiff_page(t: &mut tiff::decoder::Decoder<Cursor<&Vec<u8>>>) -> Res<DynamicImage> {
    use tiff::{decoder::DecodingResult as D, ColorType as C};
    let er = |e: tiff::TiffError| Fail::Other(e.to_string());
    let (w, h) = t.dimensions().map_err(er)?;
    sane(w, h, 1)?;
    let c = t.colortype().map_err(er)?;
    let px: Vec<u8> = match t.read_image().map_err(er)? { D::U8(v) => v, D::U16(v) => v.iter().map(|x| (x >> 8) as u8).collect(), _ => say!("One of the pages uses a kind of colour Patchbay can't read") };
    let bad = || Fail::Msg(s("One of the pages uses a kind of colour Patchbay can't read"));
    Ok(match c {
        C::Gray(1) => { let row = (w as usize + 7) / 8; DynamicImage::ImageLuma8(image::GrayImage::from_fn(w, h, |x, y| image::Luma([if px.get(y as usize * row + x as usize / 8).map_or(false, |b| b >> (7 - x % 8) & 1 == 1) { 255 } else { 0 }]))) }
        C::Gray(_) => DynamicImage::ImageLuma8(image::GrayImage::from_raw(w, h, px).ok_or_else(bad)?),
        C::RGB(_) => DynamicImage::ImageRgb8(RgbImage::from_raw(w, h, px).ok_or_else(bad)?),
        C::RGBA(_) => DynamicImage::ImageRgba8(RgbaImage::from_raw(w, h, px).ok_or_else(bad)?),
        _ => return Err(bad()),
    })
}
fn animation(f: &[(DynamicImage, u32)], fmt: &str, out: &str, q: i64) -> Res<()> {
    let (w, h) = (f[0].0.width(), f[0].0.height());
    match fmt {
        "gif" => gif_out(BufWriter::new(fs::File::create(out)?), f),
        "webp" => unsafe {
            let e = pb_webp_anim_new(w as c_int, h as c_int);
            if e.is_null() { say!("This picture couldn't be saved in that format. It may be too large") }
            let mut t = 0;
            for (im, ms) in f {
                let a = im.to_rgba8();
                if pb_webp_anim_add(e, a.as_ptr(), w as c_int, h as c_int, t, q as c_int) == 0 { pb_webp_anim_end(e, 0, std::ptr::null_mut(), std::ptr::null_mut()); say!("This picture couldn't be saved in that format. It may be too large") }
                t += *ms as c_int;
            }
            fs::write(out, encoded(|d, n| pb_webp_anim_end(e, t, d, n))?)?;
            Ok(())
        },
        _ => {
            let er = |e: png::EncodingError| Fail::Other(e.to_string());
            let mut e = png::Encoder::new(BufWriter::new(fs::File::create(out)?), w, h);
            e.set_color(png::ColorType::Rgba);
            e.set_animated(f.len() as u32, 0).map_err(er)?;
            let mut wr = e.write_header().map_err(er)?;
            for (im, ms) in f { wr.set_frame_delay((*ms).min(65535) as u16, 1000).map_err(er)?; wr.write_image_data(&im.to_rgba8()).map_err(er)? }
            wr.finish().map_err(er)
        }
    }
}

pub fn edit(path: &str, fmt: &str, out: &str, p: &Value) -> Res<()> {
    let mut pic = load(path)?;
    let mut im = pic.im;
    im = match (num(p, "rotate", 0.0) as i64).rem_euclid(360) { 90 => im.rotate90(), 180 => im.rotate180(), 270 => im.rotate270(), _ => im };
    if on(p, "flipH") { im = im.fliph() }
    if on(p, "flipV") { im = im.flipv() }
    let c = at(p, "crop");
    if truthy(c) {
        let (w, h) = (im.width() as f64, im.height() as f64);
        let (cw, ch) = (num_in(c, "w", 1.0, 0.001, 1.0), num_in(c, "h", 1.0, 0.001, 1.0));
        let (x, y) = (round(num_in(c, "x", 0.0, 0.0, 1.0 - cw) * w), round(num_in(c, "y", 0.0, 0.0, 1.0 - ch) * h));
        im = im.crop_imm(x as u32, y as u32, round(cw * w).max(1.0).min(w - x) as u32, round(ch * h).max(1.0).min(h - y) as u32);
    }
    let (w, mut h) = (num_in(p, "width", 0.0, 0.0, 30000.0) as u32, num_in(p, "outH", 0.0, 0.0, 30000.0) as u32);
    if w > 0 { if h == 0 { h = (round(im.height() as f64 * w as f64 / im.width() as f64) as u32).max(1) } im = resized(&im, w, h) }
    let (b, k, sa) = (num_in(p, "bright", 1.0, 0.0, 3.0), num_in(p, "contrast", 1.0, 0.0, 3.0), num_in(p, "sat", 1.0, 0.0, 3.0));
    if [b, k, sa].iter().any(|v| (v - 1.0).abs() > 0.004) {
        let lut: Vec<u8> = (0..256).map(|v| round(((v as f64 * b).min(255.0) - 127.5) * k + 127.5).max(0.0).min(255.0) as u8).collect();
        let m = ((sa - 1.0).abs() > 0.004).then(|| sat_matrix(sa));
        let n = im.color().channel_count() as usize;
        let mut raw = im.as_bytes().to_vec();
        for c in raw.chunks_exact_mut(n) {
            for x in &mut c[..3] { *x = lut[*x as usize] }
            if let Some(m) = &m { let v = [c[0] as f64, c[1] as f64, c[2] as f64]; for i in 0..3 { c[i] = (m[i * 3] * v[0] + m[i * 3 + 1] * v[1] + m[i * 3 + 2] * v[2] + 0.5).max(0.0).min(255.0) as u8 } }
        }
        im = if n == 4 { DynamicImage::ImageRgba8(RgbaImage::from_raw(im.width(), im.height(), raw).unwrap()) } else { DynamicImage::ImageRgb8(RgbImage::from_raw(im.width(), im.height(), raw).unwrap()) };
    }
    for cap in at(p, "captions").as_array().map(|a| a.as_slice()).unwrap_or(&[]) {
        let Some(d) = data_url(text(cap, "png")) else { continue };
        let layer = resized(&plain8(image::load_from_memory(&d)?), im.width(), im.height()).to_rgba8();
        let solid = !im.color().has_alpha();
        let mut a = im.to_rgba8();
        for (p, l) in a.pixels_mut().zip(layer.pixels()) { *p = over(*p, *l) }
        im = if solid { DynamicImage::ImageRgb8(DynamicImage::ImageRgba8(a).into_rgb8()) } else { DynamicImage::ImageRgba8(a) };
    }
    pic.im = im;
    save(&pic, fmt, out, p)
}
fn over(d: Rgba<u8>, l: Rgba<u8>) -> Rgba<u8> {
    let (la, da) = (l.0[3] as f32 / 255.0, d.0[3] as f32 / 255.0);
    let a = la + da * (1.0 - la);
    if a <= 0.0 { return Rgba([0; 4]) }
    let mix = |i: usize| ((l.0[i] as f32 * la + d.0[i] as f32 * da * (1.0 - la)) / a + 0.5) as u8;
    Rgba([mix(0), mix(1), mix(2), (a * 255.0 + 0.5) as u8])
}

/// A picture the window can show, whatever the original format.
/// The whole picture, upright, as a PNG that is quick to write.
pub fn whole(path: &str, out: &str) -> Res<()> { let p = load(path)?; png_out(BufWriter::new(fs::File::create(out)?), &p.im, &p.icc, &[], true) }
/// A picture drawn in the editor. Camera details come from the photo it started as.
pub fn finish(path: &str, photo: Option<&str>, fmt: &str, out: &str, p: &Value) -> Res<()> {
    let mut pic = load_bytes(&fs::read(path)?, "png", None)?;
    if pic.im.color().has_alpha() && pic.im.to_rgba8().pixels().all(|x| x[3] == 255) { pic.im = DynamicImage::ImageRgb8(pic.im.into_rgb8()) }
    let w = num_in(p, "width", 0.0, 0.0, 16000.0) as u32;
    if w > 0 { let h = (round(pic.im.height() as f64 * w as f64 / pic.im.width() as f64) as u32).max(1); pic.im = resized(&pic.im, w, h) }
    if let (Some(f), false) = (photo, on(p, "strip")) { if let Ok(x) = load(f) { pic.exif = x.exif } }
    save(&pic, fmt, out, p)
}
pub fn proxy(path: &str, out: &str) -> Res<String> {
    let p = load(path)?;
    let im = thumbnail(&p.im, 2600);
    if im.color().has_alpha() { let f = format!("{out}.png"); png_out(BufWriter::new(fs::File::create(&f)?), &im, &p.icc, &[], true)?; return Ok(f) }
    let f = format!("{out}.jpg");
    fs::write(&f, jpeg(&flat(&im, [255; 3]), 93, true, &p.icc, &[])?)?;
    Ok(f)
}
pub fn thumb(path: &str, out: &str) -> Res<()> {
    let im = thumbnail(&load(path)?.im, 160);
    Ok(fs::write(out, jpeg(&flat(&im, [0x2a, 0x2c, 0x31]), 82, false, &[], &[])?)?)
}
/// Same-size numbered pictures for turning a set of images into a clip.
pub fn frames_for_gif(paths: &[String], folder: &Path, width: i64, fit: &str) -> Res<()> {
    let first = load(&paths[0])?.im;
    let (fw, fh) = (first.width() as f64, first.height() as f64);
    let w = ((if width > 0 { width } else { fw as i64 }).min(1920) / 2 * 2).max(2) as u32;
    let h = (round(w as f64 * fh / fw / 2.0) as u32 * 2).max(2);
    for (i, p) in paths.iter().enumerate() {
        let im = DynamicImage::ImageRgb8(flat(&load(p)?.im, [0; 3]));
        let (iw, ih) = (im.width() as f64, im.height() as f64);
        let r = match fit {
            "stretch" => resized(&im, w, h),
            "fill" => {
                let k = (w as f64 / iw).max(h as f64 / ih);
                let (cw, ch) = ((w as f64 / k).round().min(iw).max(1.0), (h as f64 / k).round().min(ih).max(1.0));
                resized(&im.crop_imm(((iw - cw) / 2.0) as u32, ((ih - ch) / 2.0) as u32, cw as u32, ch as u32), w, h)
            }
            _ => {
                let k = (w as f64 / iw).min(h as f64 / ih);
                let s = resized(&im, (iw * k).round().min(w as f64) as u32, (ih * k).round().min(h as f64) as u32);
                let mut b = DynamicImage::new_rgb8(w, h);
                imageops::overlay(&mut b, &s, ((w - s.width()) / 2) as i64, ((h - s.height()) / 2) as i64);
                b
            }
        };
        png_out(BufWriter::new(fs::File::create(folder.join(format!("{i:05}.png")))?), &r, &[], &[], true)?;
    }
    Ok(())
}
/// A picture in memory shrunk to fit, as JPEG. Square cuts the middle out first.
pub fn shrink(raw: &[u8], limit: u32, square: bool, q: i64) -> Res<Vec<u8>> {
    let mut im = DynamicImage::ImageRgb8(flat(&load_bytes(raw, "", None)?.im, [255; 3]));
    if square && im.width() != im.height() { let s = im.width().min(im.height()); im = im.crop_imm((im.width() - s) / 2, (im.height() - s) / 2, s, s) }
    as_jpeg(&thumbnail(&im, limit), q)
}
