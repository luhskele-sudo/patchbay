//! Small helpers shared everywhere: errors, loose JSON reading, number formatting.
use serde_json::Value;
use std::{fmt, io, path::Path, time::{SystemTime, UNIX_EPOCH}};

/// What can go wrong. `Msg` is worded for the person using the program.
#[derive(Debug, Clone)]
pub enum Fail { Msg(String), Cancelled, Denied, Io(String), Other(String) }
pub type Res<T> = Result<T, Fail>;

impl fmt::Display for Fail {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        match self {
            Fail::Msg(s) | Fail::Io(s) | Fail::Other(s) => f.write_str(s),
            Fail::Cancelled => f.write_str("Stopped"),
            Fail::Denied => f.write_str("Windows blocked writing to this folder. Pick another output folder in Settings"),
        }
    }
}
impl From<io::Error> for Fail {
    fn from(e: io::Error) -> Self {
        if e.kind() == io::ErrorKind::PermissionDenied { return Fail::Denied }
        let s = e.to_string();
        if e.kind() == io::ErrorKind::StorageFull || s.contains("os error 112") { return Fail::Msg("The drive is full. Free some space or pick another output folder".into()) }
        Fail::Io(s)
    }
}
impl From<image::ImageError> for Fail { fn from(e: image::ImageError) -> Self { Fail::Other(e.to_string()) } }
impl From<serde_json::Error> for Fail { fn from(e: serde_json::Error) -> Self { Fail::Other(e.to_string()) } }
pub fn msg<T>(s: impl Into<String>) -> Res<T> { Err(Fail::Msg(s.into())) }
#[macro_export]
macro_rules! say { ($($a:tt)*) => { return Err($crate::util::Fail::Msg(format!($($a)*))) } }

// ---------------------------------------------------------------- JSON, read the forgiving way
static NULL: Value = Value::Null;
pub fn at<'a>(p: &'a Value, k: &str) -> &'a Value { p.get(k).unwrap_or(&NULL) }
pub fn truthy(v: &Value) -> bool {
    match v {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64().map_or(false, |x| x != 0.0),
        Value::String(s) => !s.is_empty(),
        Value::Array(a) => !a.is_empty(),
        Value::Object(o) => !o.is_empty(),
    }
}
pub fn on(p: &Value, k: &str) -> bool { truthy(at(p, k)) }
pub fn text<'a>(p: &'a Value, k: &str) -> &'a str { at(p, k).as_str().unwrap_or("") }
/// Any plain value as text, the way it would be typed.
pub fn plain(v: &Value) -> String {
    match v { Value::Null => String::new(), Value::String(s) => s.clone(), Value::Bool(b) => (if *b { "1" } else { "0" }).into(), v => v.to_string() }
}
pub fn float(v: &Value) -> Option<f64> {
    match v { Value::Number(n) => n.as_f64(), Value::String(s) => s.trim().parse().ok(), Value::Bool(b) => Some(*b as u8 as f64), _ => None }.filter(|x| x.is_finite())
}
pub fn num(p: &Value, k: &str, d: f64) -> f64 { float(at(p, k)).unwrap_or(d) }
pub fn num_in(p: &Value, k: &str, d: f64, lo: f64, hi: f64) -> f64 { num(p, k, d).max(lo).min(hi) }
pub fn int_or(p: &Value, k: &str, d: i64) -> i64 { float(at(p, k)).filter(|x| *x != 0.0).map_or(d, |x| x as i64) }
/// A copy of an object with some entries changed.
pub fn with(p: &Value, set: &[(&str, Value)]) -> Value {
    let mut o = p.as_object().cloned().unwrap_or_default();
    for (k, v) in set { o.insert(k.to_string(), v.clone()); }
    Value::Object(o)
}

// ---------------------------------------------------------------- numbers as text
/// Six significant digits without padding, like C's %g.
pub fn g(x: f64) -> String {
    if x == 0.0 || !x.is_finite() { return "0".into() }
    let e = format!("{:.5e}", x);
    let exp: i32 = e.split('e').nth(1).and_then(|s| s.parse().ok()).unwrap_or(0);
    let trim = |s: String| if s.contains('.') { s.trim_end_matches('0').trim_end_matches('.').to_string() } else { s };
    if exp < -4 || exp >= 6 {
        let m = trim(e.split('e').next().unwrap().to_string());
        format!("{m}e{}{:02}", if exp < 0 { '-' } else { '+' }, exp.abs())
    } else { trim(format!("{:.*}", (5 - exp).max(0) as usize, x)) }
}
/// Rounds halves to even.
pub fn round(x: f64) -> f64 { let r = x.round(); if (x - x.trunc()).abs() == 0.5 { 2.0 * (x / 2.0).round() } else { r } }
pub fn commas(n: u64) -> String {
    let s = n.to_string(); let mut o = String::new();
    for (i, c) in s.chars().enumerate() { if i > 0 && (s.len() - i) % 3 == 0 { o.push(',') } o.push(c) }
    o
}

// ---------------------------------------------------------------- odds and ends
pub fn hex(n: usize) -> String { let mut b = vec![0u8; n]; let _ = getrandom::fill(&mut b); b.iter().map(|x| format!("{x:02x}")).collect() }
pub fn now() -> f64 { SystemTime::now().duration_since(UNIX_EPOCH).map_or(0.0, |d| d.as_secs_f64()) }
pub fn ext_of(p: &str) -> String { Path::new(p).extension().map_or(String::new(), |e| e.to_string_lossy().to_lowercase()) }
pub fn stem_of(p: &str) -> String { Path::new(p).file_stem().map_or(String::new(), |e| e.to_string_lossy().into_owned()) }
pub fn name_of(p: &str) -> String { Path::new(p).file_name().map_or(String::new(), |e| e.to_string_lossy().into_owned()) }
pub fn s(x: &str) -> String { x.to_string() }
/// Leaves out what Windows doesn't allow in a file name.
pub fn safe_name(n: &str) -> String { n.chars().map(|c| if matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') || (c as u32) < 32 { '_' } else { c }).collect() }
pub fn cut(s: &str, n: usize) -> String { s.chars().take(n).collect() }
/// A name in the folder that nothing uses yet.
pub fn free(folder: &Path, stem: &str, ext: &str) -> std::path::PathBuf {
    let mut p = folder.join(format!("{stem}{ext}")); let mut n = 1;
    while p.exists() { n += 1; p = folder.join(format!("{stem} ({n}){ext}")); }
    p
}
