//! Lets the tests ask the engine questions directly, one JSON request per line.
use crate::{details, env, finder, images, media, quality, tags, util::*};
use serde_json::{json, Value};
use std::io::BufRead;

fn info(p: &Value) -> Res<media::Info> { media::probe(text(p, "path")) }
fn go(v: &Value) -> Res<Value> {
    let (p, out) = (at(v, "p"), text(v, "out"));
    let fmt = text(v, "fmt");
    let m = at(v, "measured").as_f64();
    Ok(match text(v, "do") {
        "probe" => { let i = info(v)?; json!({"kind": i.kind, "duration": i.duration, "bitrate": i.bitrate, "cover": i.cover, "vcodec": i.vcodec, "w": i.w, "h": i.h, "fps": i.fps, "pix": i.pix, "matrix": i.matrix, "hdr": i.hdr, "acodec": i.acodec, "rate": i.rate, "channels": i.channels, "abitrate": i.abitrate, "deep": i.deep, "sar": i.sar, "animated": i.animated, "frames": i.frames, "audio_tracks": i.audio_tracks}) }
        "convert" => json!(media::convert_cmds(&info(v)?, fmt, p, out, m, on(v, "soft"))?),
        "audio" => { let r = media::audio_cmd(&info(v)?, p, fmt, out, m)?; json!([r.0, r.1]) }
        "video" => { let r = media::video_cmd(&info(v)?, p, fmt, out, m, on(v, "soft"))?; json!([r.0, r.1]) }
        "gif" => { let r = media::gif_cmd(&info(v)?, p, fmt, out, num(v, "scale", 1.0))?; json!([r.0, r.1]) }
        "measure" => json!(media::measure_cmd(&info(v)?, Some(p))?),
        "lossless" => json!([media::lossless_cmd(&info(v)?, p, out)?, media::clean_edit(p)]),
        "join" => { let i = at(v, "paths").as_array().unwrap().iter().map(|x| media::probe(x.as_str().unwrap())).collect::<Res<Vec<_>>>()?; let r = media::join_cmd(&i, p, fmt, out)?; json!([r.0, r.1]) }
        "peaks" => { let i = info(v)?; let r = media::peaks(&i.path, i.duration)?; use base64::Engine; json!([base64::engine::general_purpose::STANDARD.encode(r.0), r.1]) }
        "room" => { let r = media::reverb_ir()?; json!([r.0.to_string_lossy(), r.1]) }
        "quality" => { let i = info(v)?; let k = Default::default(); let j = quality::measure(&i, &k)?; let mut o = json!({"full": j.full, "solid": j.solid, "trace": j.trace, "top": j.top, "line": j.opus}); for f in ["mp3", "m4a", "opus", "ogg", "wma", "flac"] { o[f] = quality::Plan::json(quality::plan(&i, &k, f)?) } o }
        "settings" => env::save_settings(p)?,
        "row" => Value::Object(tags::row(text(v, "path"))?),
        "write" => { let c = match text(v, "cover") { "" => tags::Cover::Keep, "none" => tags::Cover::Remove, f => tags::Cover::Put(std::sync::Arc::new(tags::cover_bytes(f, int_or(v, "limit", 0) as u32)?)) }; let path = text(v, "path"); let b = tags::write(path, p, &c, int_or(v, "limit", 0) as u32, on(v, "clear"), on(v, "keep"))?; if on(v, "back") { tags::save(&b, path)? } json!({}) }
        "carry" => { tags::carry(text(v, "path"), out, Some(p).filter(|p| p.is_object()), Some(text(v, "cover")).filter(|c| !c.is_empty()), on(v, "strip"), on(v, "changed"))?; json!({}) }
        "imgprobe" => { let r = images::probe(text(v, "path"))?; json!([r.w, r.h, r.frames, r.format]) }
        "imgconvert" => { images::convert(text(v, "path"), fmt, out, p)?; json!({}) }
        "imgedit" => { images::edit(text(v, "path"), fmt, out, p)?; json!({}) }
        "films" => json!(crate::artists::films(text(v, "title"), text(v, "by"), num(v, "secs", 0.0))?.iter().map(|x| json!([x["v"], x["t"], x["by"]])).collect::<Vec<_>>()),
        "align" => { let t = std::time::Instant::now(); let r = crate::clip::fit(text(v, "path"), out)?; with(&r, &[("ms", json!(t.elapsed().as_millis() as u64))]) }
        "details" => details::read(text(v, "path"))?,
        "find" => match text(v, "source") { "link" => json!(finder::link(text(v, "term"))?), "art" => json!(finder::artwork(text(v, "term"), int_or(v, "size", 1200) as u32, on(v, "any"), on(v, "square"))?), "deezer" => json!(finder::deezer(text(v, "term"), text(v, "what"))?), "musicbrainz" => json!(finder::musicbrainz(text(v, "term"))?), _ => json!(finder::apple(text(v, "term"), text(v, "what"), "US")?) },
        #[cfg(windows)]
        "webview" => json!(format!("{:?}", wry::webview_version())),
        x => return Err(Fail::Other(format!("? {x}"))),
    })
}
pub fn run() {
    for l in std::io::stdin().lock().lines().map_while(Result::ok) {
        let v: Value = serde_json::from_str(&l).unwrap();
        println!("{}", match std::panic::catch_unwind(|| go(&v)).unwrap_or_else(|_| Err(Fail::Other(s("PANIC")))) { Ok(x) => json!({"ok": x}), Err(e) => json!({"error": e.to_string()}) });
    }
    env::clean_tmp();
}
