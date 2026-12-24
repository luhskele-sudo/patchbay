//! Artist trackers: the spreadsheets fans keep of an artist's songs, read from Google Sheets and sorted into eras and songs.
//! Only the information is kept. Links to files are dropped as a sheet is read.
use crate::{env::data, finder, grab, images, jobs::hub, media::re, say, util::*};
use serde_json::{json, Map, Value};
use sha1::Digest;
use std::{collections::{BTreeMap, HashMap}, fs, path::PathBuf, sync::{atomic::{AtomicUsize, Ordering::SeqCst}, Mutex, OnceLock}};

const HUB: &str = "1Z8aANbxXbnUGoZPRvJfWL3gz6jrzPPrwVt3d0c1iJ_4";
const SITE: &str = "https://docs.google.com/spreadsheets/d/";

fn dir() -> PathBuf { data().join("trackers") }
fn tag(t: &str) -> String { sha1::Sha1::digest(t.as_bytes()).iter().take(8).map(|x| format!("{x:02x}")).collect() }
fn put(name: &str, v: &Value) { let _ = fs::create_dir_all(dir()); let (a, b) = (dir().join(name), dir().join(format!("{name}.{}", hex(3)))); if fs::write(&b, v.to_string()).is_ok() && fs::rename(&b, a).is_err() { let _ = fs::remove_file(b); } }
fn read(name: &str) -> Option<Value> { serde_json::from_slice(&fs::read(dir().join(name)).ok()?).ok() }

// ---------------------------------------------------------------- a sheet as a grid
#[derive(Default, Clone)]
struct Cell { t: String, link: String, pic: String }
#[derive(Default)]
struct Tab { name: String, gid: String, rows: Vec<(usize, Vec<Cell>)> }

/// One attribute of a tag, whichever quotes it was written with.
fn attr(tag: &str, k: &str) -> String {
    for q in ['"', '\''] {
        let p = format!("{k}={q}");
        if let Some(i) = tag.find(&p) { let r = &tag[i + p.len()..]; if let Some(e) = r.find(q) { return html_escape::decode_html_entities(&r[..e]).into_owned() } }
    }
    s("")
}
/// A picture in a cell: an image, or a background drawn behind it.
fn drawn(h: &str) -> String {
    let mut u = re!(r"(?is)<img\b[^>]*>").find(h).map_or(s(""), |m| { let t = m.as_str(); [" src", " data-src"].iter().map(|k| attr(t, k)).find(|u| !u.is_empty()).unwrap_or_else(|| re!(r"(?i)\ssrc=([^\s>'\x22]+)").captures(t).map_or(s(""), |m| html_escape::decode_html_entities(&m[1]).into_owned())) });
    if u.is_empty() { u = re!(r"(?is)background(?:-image)?\s*:[^;>]*?url\((.*?)\)").captures(h).map_or(s(""), |m| s(html_escape::decode_html_entities(&m[1]).trim_matches(|c| c == '"' || c == '\''))) }
    let u = u.trim();
    if u.starts_with("//") { format!("https:{u}") } else if u.starts_with('/') { format!("https://docs.google.com{u}") } else { s(u) }
}
/// Google wraps outside links in one of its own.
fn unwrapped(u: &str) -> String { match re!(r"^https://www\.google\.com/url\?(?:.*&)?q=([^&]+)").captures(u) { Some(m) => finder::unquote(&m[1]), None => s(u) } }
fn cell(h: &str) -> Cell {
    let mut c = Cell::default();
    c.pic = drawn(h);
    if let Some(m) = re!(r"(?is)<a\s[^>]*>").find(h) { c.link = unwrapped(&attr(m.as_str(), "href")) }
    let t = re!(r"(?i)<br\s*/?>|</p>|</div>\s*<div").replace_all(h, "\n$0");
    let t = re!(r"(?s)<[^>]*>").replace_all(&t, "");
    c.t = tidy(&html_escape::decode_html_entities(&t).replace('\u{a0}', " "));
    c
}
fn tidy(t: &str) -> String { t.replace('\r', "").split('\n').map(|l| l.split_whitespace().collect::<Vec<_>>().join(" ")).collect::<Vec<_>>().join("\n").trim().to_string() }
/// The table Google draws for a sheet on the web.
fn table(h: &str) -> Vec<(usize, Vec<Cell>)> {
    let (mut out, mut at): (Vec<(usize, Vec<Cell>)>, usize) = (vec![], h.find("<tbody").unwrap_or(0));
    let mut held: BTreeMap<usize, usize> = BTreeMap::new();                 // columns taken by a taller cell above
    let mut n = 0;
    while let Some(i) = h[at..].find("<tr") {
        let a = at + i;
        let b = h[a..].find("</tr>").map_or(h.len(), |x| a + x);
        at = (b + 5).min(h.len());
        let row = &h[a..b];
        n = re!(r#"row-header-wrapper"[^>]*>(\d+)<"#).captures(row).and_then(|m| m[1].parse().ok()).unwrap_or(n + 1);
        let (mut cells, mut p) = (vec![], 0);
        let mut next = BTreeMap::new();
        for (c, left) in &held { if *left > 1 { next.insert(*c, left - 1); } }
        while let Some(i) = row[p..].find("<td") {
            let a = p + i;
            let open = a + row[a..].find('>').unwrap_or(row.len() - a - 1) + 1;
            let b = row[open..].find("</td>").map_or(row.len(), |x| open + x);
            p = (b + 5).min(row.len());
            let head = &row[a..open];
            if head.contains("freezebar") { continue }
            while held.contains_key(&cells.len()) { cells.push(Cell::default()) }
            let (cs, rs) = (attr(head, "colspan").parse().unwrap_or(1usize).clamp(1, 200), attr(head, "rowspan").parse().unwrap_or(1usize));
            if rs > 1 { for c in 0..cs { next.insert(cells.len() + c, rs - 1); } }
            cells.push(cell(&row[open..b]));
            for _ in 1..cs { cells.push(Cell::default()) }
        }
        held = next;
        if cells.iter().any(|c| !c.t.is_empty() || !c.pic.is_empty()) { out.push((n, cells)) }
    }
    out
}

/// The same thing from an Excel copy, for sheets whose web form doesn't answer.
fn workbook(d: &[u8]) -> Res<Vec<Tab>> {
    let mut f: HashMap<String, Vec<u8>> = HashMap::new();
    grab::unpack(d, &|n| n.starts_with("xl/") && !n.contains("/theme/"), &mut |n, b| { f.insert(s(n), b); Ok(()) })?;
    let x = |n: &str| f.get(n).map_or(s(""), |b| String::from_utf8_lossy(b).into_owned());
    let rels = |n: &str| -> HashMap<String, String> {
        let (d, b) = n.rsplit_once('/').unwrap_or(("", n));
        re!(r"<Relationship\s[^>]*>").find_iter(&x(&format!("{d}/_rels/{b}.rels"))).map(|m| {
            let t = attr(m.as_str(), "Target");
            let t = if attr(m.as_str(), "TargetMode") == "External" { t } else if let Some(r) = t.strip_prefix('/') { s(r) } else { let mut p: Vec<&str> = d.split('/').collect(); for w in t.split('/') { if w == ".." { p.pop(); } else { p.push(w) } } p.join("/") };
            (attr(m.as_str(), "Id"), t)
        }).collect()
    };
    let say = |h: &str| re!(r"(?s)<(?:\w+:)?t(?:\s[^>]*)?>(.*?)</(?:\w+:)?t>").captures_iter(&re!(r"(?s)<rPh.*?</rPh>").replace_all(h, "")).map(|m| html_escape::decode_html_entities(&m[1]).into_owned()).collect::<String>();
    let shared: Vec<String> = re!(r"(?s)<si>(.*?)</si>|<si/>").captures_iter(&x("xl/sharedStrings.xml")).map(|m| m.get(1).map_or(s(""), |t| say(t.as_str()))).collect();
    let st = x("xl/styles.xml");
    let own: HashMap<String, String> = re!(r"<numFmt\s[^>]*>").find_iter(&st).map(|m| (attr(m.as_str(), "numFmtId"), attr(m.as_str(), "formatCode").to_lowercase())).collect();
    let looks: Vec<String> = st.split("<cellXfs").nth(1).and_then(|t| t.split("</cellXfs>").next()).map_or(vec![], |t| re!(r"<xf\s[^>]*>").find_iter(t).map(|m| { let i = attr(m.as_str(), "numFmtId"); own.get(&i).cloned().unwrap_or(s(match i.as_str() { "14" | "15" | "16" | "17" | "22" => "d mmm yyyy", "18" | "20" => "h:mm", "19" | "21" | "46" => "h:mm:ss", "45" | "47" => "mm:ss", _ => "" })) }).collect());
    let shown = |v: &str, style: usize| -> String {
        let (Ok(n), Some(k)) = (v.parse::<f64>(), looks.get(style).filter(|k| !k.is_empty())) else { return s(v) };
        let k = re!(r#""[^"]*"|\[\$[^\]]*\]|\\."#).replace_all(k, "").into_owned();
        if k.contains('y') || (k.contains('d') && k.contains('m')) { return chrono::NaiveDate::from_ymd_opt(1899, 12, 30).and_then(|d| d.checked_add_signed(chrono::Duration::days(n as i64))).map_or(s(v), |d| d.format("%b %-d, %Y").to_string()) }
        if !k.contains(':') { return s(v) }
        let t = (n * 86400.0).round() as i64;
        if k.contains('h') && k.contains('s') { if t >= 3600 { format!("{}:{:02}:{:02}", t / 3600, t / 60 % 60, t % 60) } else { format!("{}:{:02}", t / 60, t % 60) } } else if k.contains('h') { format!("{}:{:02}", t / 3600, t / 60 % 60) } else { format!("{}:{:02}", t / 60, t % 60) }
    };
    let col = |r: &str| r.bytes().take_while(|b| b.is_ascii_uppercase()).fold(0usize, |a, b| a * 26 + (b - b'A') as usize + 1).saturating_sub(1).min(400);
    let book = rels("xl/workbook.xml");
    let mut tabs = vec![];
    for m in re!(r"<sheet\s[^>]*>").find_iter(&x("xl/workbook.xml")) {
        if attr(m.as_str(), "state").contains("idden") { continue }
        let Some(file) = book.get(&attr(m.as_str(), "r:id")) else { continue };
        let (h, rl) = (x(file), rels(file));
        let mut g: BTreeMap<usize, Vec<Cell>> = BTreeMap::new();
        let spot = |g: &mut BTreeMap<usize, Vec<Cell>>, r: usize, c: usize, f: &mut dyn FnMut(&mut Cell)| { let v = g.entry(r).or_default(); if v.len() <= c { v.resize(c + 1, Cell::default()) } f(&mut v[c]) };
        for m in re!(r"(?s)<c\s([^>]*?)(?:/>|>(.*?)</c>)").captures_iter(&h) {
            let (hd, b) = (format!("<c {}>", &m[1]), m.get(2).map_or("", |x| x.as_str()));
            let r = attr(&hd, " r"); let Ok(row) = r.trim_start_matches(|c: char| c.is_ascii_alphabetic()).parse::<usize>() else { continue };
            let v = re!(r"(?s)<v>(.*?)</v>").captures(b).map_or(s(""), |m| html_escape::decode_html_entities(&m[1]).into_owned());
            let t = match attr(&hd, " t").as_str() { "s" => v.parse::<usize>().ok().and_then(|i| shared.get(i).cloned()).unwrap_or_default(), "inlineStr" => say(b), "str" | "e" => v, "b" => s(if v == "1" { "Yes" } else { "No" }), _ => shown(&v, attr(&hd, " s").parse().unwrap_or(0)) };
            let link = re!(r#"(?i)HYPERLINK\(\s*(?:&quot;|")(.*?)(?:&quot;|")"#).captures(b).map_or(s(""), |m| html_escape::decode_html_entities(&m[1]).into_owned());
            let t = tidy(&t);
            if !t.is_empty() || !link.is_empty() { spot(&mut g, row, col(&r), &mut |c| { c.t = t.clone(); c.link = link.clone() }) }
        }
        for m in re!(r"<hyperlink\s[^>]*>").find_iter(&h) { let r = attr(m.as_str(), "ref"); let r = r.split(':').next().unwrap_or(""); if let (Some(u), Ok(row)) = (rl.get(&attr(m.as_str(), "r:id")), r.trim_start_matches(|c: char| c.is_ascii_alphabetic()).parse()) { spot(&mut g, row, col(r), &mut |c| c.link = u.clone()) } }
        if let Some(dw) = re!(r#"<drawing\s[^>]*>"#).find(&h).and_then(|m| rl.get(&attr(m.as_str(), "r:id"))) {
            let pics = rels(dw);
            for m in re!(r"(?s)<(?:xdr:)?(?:one|two)CellAnchor.*?</(?:xdr:)?(?:one|two)CellAnchor>").find_iter(&x(dw)) {
                let n = |k: &str| m.as_str().replace("<xdr:", "<").split(&format!("<{k}>")).nth(1).and_then(|t| t.split('<').next().and_then(|t| t.parse::<usize>().ok()));
                if let (Some(c), Some(r), Some(d)) = (n("col"), n("row"), re!(r#"r:embed="([^"]+)""#).captures(m.as_str()).and_then(|m| pics.get(&m[1])).and_then(|p| f.get(p))) {
                    let id = tag(&sha1::Sha1::digest(d).iter().map(|b| format!("{b:02x}")).collect::<String>());
                    let to = dir().join("pics"); let _ = fs::create_dir_all(&to); let to = to.join(format!("{id}.jpg"));
                    if to.is_file() || images::shrink(d, 640, false, 88).map_or(false, |j| fs::write(&to, j).is_ok()) { spot(&mut g, r + 1, c.min(400), &mut |c| c.pic = format!("#{id}")) }
                }
            }
        }
        tabs.push(Tab { name: attr(m.as_str(), "name"), gid: s(""), rows: g.into_iter().collect() });
    }
    if tabs.is_empty() { say!("That spreadsheet is empty") }
    Ok(tabs)
}

// ---------------------------------------------------------------- what a row says
fn nothing(t: &str) -> bool { matches!(t.trim().to_lowercase().as_str(), "" | "n/a" | "na" | "-" | "none" | "not available" | "link needed" | "date needed" | "source needed") }
const MARKS: [(&str, &str); 7] = [("⭐", "best"), ("🌟", "best"), ("✨", "special"), ("🏆", "grail"), ("🥇", "wanted"), ("🏅", "wanted"), ("🗑", "worst")];
/// "⭐ Song [V2]\n(feat. A)\n(prod. B)\n(Other name)" in its parts.
fn name(raw: &str) -> Map<String, Value> {
    let (mut t, mut o, mut mk) = (s(raw), Map::new(), vec![]);
    for (e, k) in MARKS { if t.contains(e) { t = t.replace(e, ""); if !mk.contains(&k) { mk.push(k) } } }
    if t.contains('🤖') { t = t.replace('🤖', ""); mk.push("ai") }
    let t = t.replace('\u{fe0f}', "");
    let (mut title, mut alt, mut ver, mut who): (String, Vec<String>, Vec<String>, BTreeMap<&str, Vec<String>>) = (s(""), vec![], vec![], BTreeMap::new());
    for (ln, line) in t.lines().enumerate() {
        let (mut plain, mut depth, mut from) = (s(""), 0, 0);
        for (i, c) in line.char_indices() {
            match c {
                '(' | '[' => { if depth == 0 { from = i + 1 } depth += 1 }
                ')' | ']' if depth > 0 => {
                    depth -= 1;
                    if depth > 0 { continue }
                    let g = line[from..i].trim();
                    let low = g.to_lowercase();
                    let after = |n: usize| s(g[n..].trim_start_matches(['.', ':', ' ']));
                    if g.is_empty() || nothing(g) { if g.is_empty() { continue } }
                    if low.starts_with("feat") || low.starts_with("ft") { who.entry("f").or_default().push(after(if low.starts_with("feat") { 4 } else { 2 })) }
                    else if low.starts_with("with ") { who.entry("w").or_default().push(after(4)) }
                    else if low.starts_with("prod") { who.entry("p").or_default().push(re!(r"(?i)^(uced)?\.?\s*(by\s+)?").replace(&g[4..], "").trim().to_string()) }
                    else if low.starts_with("ref") { who.entry("ref").or_default().push(re!(r"(?i)^ref(erence)?\.?\s*(by\s+)?").replace(g, "").trim().to_string()) }
                    else if c == ']' { ver.push(s(g)) }
                    else if ln == 0 && re!(r"(?i)\b(remix|live|freestyle|interlude|intro|outro|pt\.?|part|demo|version|mix|acoustic|sped|slowed|skit|extended|solo)\b").is_match(g) { plain += &format!("({g})") }
                    else { alt.push(s(g)) }
                }
                _ if depth == 0 => plain.push(c),
                _ => {}
            }
        }
        if depth > 0 { plain += &line[from.saturating_sub(1)..] }
        let p = plain.split_whitespace().collect::<Vec<_>>().join(" ");
        if p.is_empty() { continue }
        if title.is_empty() { title = p } else { alt.push(p) }
    }
    if title.is_empty() && !alt.is_empty() { title = alt.remove(0) }
    if let Some((a, b)) = title.clone().split_once(" - ") { if !a.trim().is_empty() && !b.trim().is_empty() { o.insert(s("by"), json!(a.trim())); title = s(b.trim()) } }
    o.insert(s("t"), json!(title));
    if !ver.is_empty() { o.insert(s("v"), json!(ver.join(", "))); }
    if !alt.is_empty() { o.insert(s("alt"), json!(alt)); }
    for (k, v) in who { let v = v.into_iter().filter(|x| !x.is_empty()).collect::<Vec<_>>().join(", "); if !v.is_empty() { o.insert(s(k), json!(v)); } }
    if !mk.is_empty() { o.insert(s("mk"), json!(mk)); }
    o
}
/// Which column holds what, from whatever this tracker calls them.
fn columns(r: &[Cell]) -> HashMap<&'static str, usize> {
    let mut m = HashMap::new();
    for (i, c) in r.iter().enumerate() {
        let t = c.t.lines().next().unwrap_or("").to_lowercase();
        let t = t.trim();
        if t.is_empty() || t.len() > 60 { continue }
        let k = if t.starts_with("era") { "era" } else if t == "name" || t.starts_with("name") || t.starts_with("song") || t.starts_with("track name") || t.starts_with("track title") || t == "title" || t == "track" { "name" } else if t.starts_with("note") || t.starts_with("info") || t.starts_with("description") { "n" }
            else if t.starts_with("available") || t.starts_with("portion") { "av" } else if t.contains("length") || t.starts_with("duration") { "len" } else if t.starts_with("og file leak") { "ol" } else if t.contains("leak") { "lk" } else if t.starts_with("file date") || t.starts_with("record") { "fd" }
            else if t.contains("preview") { "pv" } else if t.starts_with("release") { "rd" } else if t.starts_with("type") || t.starts_with("category") { "ty" } else if t.starts_with("quality") { "q" } else if t.starts_with("link") || t.contains("link(s)") { "link" } else if t.starts_with("prod") { "p" } else { continue };
        m.entry(k).or_insert(i);
    }
    m
}
/// Remember where a picture is, under a short name. It is only fetched when someone looks at it.
fn hold(u: &str) -> Option<String> {
    if u.is_empty() { return None }
    if let Some(id) = u.strip_prefix('#') { return Some(s(id)) }
    let id = tag(u);
    if let Some(d) = u.strip_prefix("data:image/") {
        // drawn into the page itself, so there is nothing to fetch later
        use base64::Engine;
        let to = dir().join("pics"); let f = to.join(format!("{id}.jpg"));
        if f.is_file() { return Some(id) }
        let raw = base64::engine::general_purpose::STANDARD.decode(d.split_once("base64,")?.1.trim()).ok()?;
        let j = images::shrink(&raw, 640, false, 88).ok()?;
        fs::create_dir_all(&to).ok()?; fs::write(f, j).ok()?;
        return Some(id);
    }
    if !re!(r"(?i)^https?://\S+$").is_match(u) { return None }
    pics().lock().unwrap().insert(id.clone(), s(u));
    Some(id)
}
fn sorted(t: &Tab, seen: &mut Map<String, Value>, first: bool) -> Value {
    let head = t.rows.iter().take(15).enumerate().map(|(i, r)| (i, columns(&r.1))).filter(|(_, m)| m.contains_key("name") && m.len() >= 3).max_by_key(|(i, m)| (m.len(), usize::MAX - i));
    let Some((h, c)) = head else {
        // not a list of songs: keep it as plain rows, which is what a key or a guide is
        let rows: Vec<Value> = t.rows.iter().take(400).map(|r| json!(r.1.iter().map(|c| c.t.as_str()).filter(|t| !t.is_empty()).collect::<Vec<_>>())).filter(|r| !r.as_array().unwrap().is_empty()).collect();
        return json!({"name": t.name, "gid": t.gid, "kind": "text", "rows": rows});
    };
    let (mut eras, mut songs, mut era, mut sub): (Vec<Value>, Vec<Value>, String, String) = (vec![], vec![], s(""), s(""));
    let nc = c["name"];
    let mut again: HashMap<String, u32> = HashMap::new();
    for (n, r) in &t.rows[h + 1..] {
        let g = |k: &str| c.get(k).and_then(|i| r.get(*i)).map_or("", |x| x.t.as_str());
        let (a, b) = (g("era"), r.get(nc).map_or("", |x| x.t.as_str()));
        let pic = r.iter().find_map(|x| hold(&x.pic));
        let stats = re!(r"(?i)\d+\s*(og files?|total|full|tagged|partial|snippets?|stems?|unavailable|recordings?|edited|confirmed)").find_iter(a).count();
        if (stats >= 2 || (stats == 1 && a.lines().count() > 1)) && !b.is_empty() {
            let mut l = b.lines();
            era = s(l.next().unwrap_or("").trim()); sub = s("");
            let more: Vec<&str> = l.map(|x| x.trim()).filter(|x| !x.is_empty()).collect();
            let about = r.iter().enumerate().filter(|(i, _)| *i != nc && c.get("era") != Some(i) && c.get("n") != Some(i)).map(|x| x.1.t.as_str()).max_by_key(|t| t.len()).unwrap_or("");
            let mut e = json!({"n": era, "st": a, "more": more, "tl": g("n"), "about": about});
            if let Some(p) = pic { e["pic"] = json!(p) }
            e.as_object_mut().unwrap().retain(|_, v| v != "" && v != &json!([]));
            eras.push(e);
            continue;
        }
        if b.is_empty() || b.chars().count() > 600 { continue }
        let filled = ["len", "q", "av", "ty", "lk", "fd", "rd", "pv", "link"].iter().filter(|k| !g(k).is_empty()).count();
        if filled == 0 && a.is_empty() { sub = s(b.lines().next().unwrap_or("")); continue }                    // a divider inside an era
        if filled == 0 && g("n").is_empty() { continue }
        let mut o = name(b);
        if text(&Value::Object(o.clone()), "t").is_empty() { continue }
        let e = if a.is_empty() { era.clone() } else { s(a.lines().next().unwrap_or("").trim()) };
        o.insert(s("e"), json!(e));
        if !sub.is_empty() && (a.is_empty() || e.eq_ignore_ascii_case(&era)) { o.insert(s("sub"), json!(sub)); }
        for k in ["n", "len", "fd", "pv", "lk", "ol", "rd", "ty", "av", "q"] { let v = g(k); if !nothing(v) || (k == "q" || k == "av") && !v.is_empty() { o.insert(s(k), json!(re!(r"https?://\S+").replace_all(v, "").trim())); } }
        if !o.contains_key("p") && !nothing(g("p")) { o.insert(s("p"), json!(g("p"))); }
        o.insert(s("r"), json!(n));
        // the same name can be there several times in one era ("???" often is), so count them
        let k = format!("{}|{}", e.to_lowercase(), b.split_whitespace().collect::<Vec<_>>().join(" ").to_lowercase());
        let nth = again.entry(k.clone()).and_modify(|n| *n += 1).or_insert(1);
        let k = tag(&if *nth > 1 { format!("{k}|{nth}") } else { k });
        let at = seen.entry(k.clone()).or_insert_with(|| json!(if first { 0 } else { now() as i64 })).as_i64().unwrap_or(0);
        if at > 0 && now() as i64 - at < 30 * 86400 { o.insert(s("nw"), json!(at)); }
        o.insert(s("k"), json!(k));
        songs.push(Value::Object(o));
    }
    json!({"name": t.name, "gid": t.gid, "kind": "songs", "eras": eras, "songs": songs})
}

// ---------------------------------------------------------------- getting sheets
fn sheet_id(u: &str) -> Option<String> { re!(r"spreadsheets/(?:u/\d+/)?d/(?:e/)?([\w-]{20,})").captures(u).map(|m| s(&m[1])) }
fn base(id: &str) -> String { if id.starts_with("2PACX") { format!("{SITE}e/{id}/pubhtml") } else { format!("{SITE}{id}/htmlview") } }
fn valid(id: &str) -> Res<()> { if re!(r"^[\w-]{20,200}$").is_match(id) { Ok(()) } else { say!("That isn't a Google Sheets link") } }
fn closed(code: u16, at: &str) -> Option<Fail> { if at.contains("accounts.google.com") || code == 401 || code == 403 { return Some(Fail::Msg(s("That sheet is private. Its owner has to share it with anyone who has the link"))) } match code { 404 | 410 => Some(Fail::Msg(s("That sheet no longer exists"))), 429 => Some(Fail::Msg(s("Google is asking for a break. Wait a few minutes and try again"))), 400.. => Some(Fail::Msg(format!("Google answered with an error ({code})"))), _ => None } }
/// Every tab that `want` asks for, with the spreadsheet's title.
fn sheet(id: &str, want: &(dyn Fn(usize, &str, &str) -> bool + Sync), step: &(dyn Fn(usize, usize) + Sync)) -> Res<(String, Vec<Tab>)> {
    valid(id)?;
    let (code, d, at) = finder::page(&base(id), 60_000_000)?;
    if let Some(e) = closed(code, &at) { return Err(e) }
    let h = String::from_utf8_lossy(&d).into_owned();
    let title = re!(r"(?is)<title>(.*?)</title>").captures(&h).map_or(s(""), |m| s(re!(r"\s*-\s*Google (Drive|Sheets)$").replace(&html_escape::decode_html_entities(&m[1]), "").trim()));
    let mut list: Vec<(String, String)> = re!(r#"(?s)items\.push\(\{\s*name:\s*"((?:[^"\\]|\\.)*)".*?gid:\s*"(\d+)""#).captures_iter(&h).map(|m| (unjs(&m[1]), s(&m[2]))).collect();
    if list.is_empty() { list = re!(r#"(?s)id="sheet-button-(\d+)"[^>]*>(?:<a[^>]*>)?(.*?)</"#).captures_iter(&h).map(|m| (cell(&m[2]).t, s(&m[1]))).collect() }
    if list.is_empty() { list = re!(r#"(?s)name["']?\s*:\s*"((?:[^"\\]|\\.)*)"[^{}]{0,600}?gid(?:["']?\s*:\s*["']?|=|\\x3d|\\u003d)(\d+)"#).captures_iter(&h).map(|m| (unjs(&m[1]), s(&m[2]))).collect() }
    if list.is_empty() && h.contains("<table") { return Ok((title, vec![Tab { name: s("Sheet"), gid: s("0"), rows: table(&h) }])) }
    let todo: Vec<(String, String)> = list.into_iter().enumerate().filter(|(i, x)| want(*i, &x.0, &x.1)).map(|x| x.1).take(80).collect();
    if !todo.is_empty() {
        let (all, done, next) = (todo.len(), AtomicUsize::new(0), Mutex::new(todo.into_iter().enumerate()));
        let got: Mutex<BTreeMap<usize, Tab>> = Default::default();
        step(0, all);
        // three at a time is quick without leaning on Google
        std::thread::scope(|sc| for _ in 0..3 { sc.spawn(|| loop {
            let Some((i, (name, gid))) = ({ let mut n = next.lock().unwrap(); n.next() }) else { break };
            for go in 0..2 {
                let r = finder::page(&format!("{}/sheet?headers=true&gid={gid}", base(id)), 60_000_000);
                if let Ok((200, d, _)) = r { let rows = table(&String::from_utf8_lossy(&d)); if !rows.is_empty() { got.lock().unwrap().insert(i, Tab { name: name.clone(), gid: gid.clone(), rows }); } break }
                if go == 0 { std::thread::sleep(std::time::Duration::from_millis(900)) }
            }
            step(done.fetch_add(1, SeqCst) + 1, all);
        }); });
        let got = got.into_inner().unwrap();
        if !got.is_empty() { return Ok((title, got.into_values().collect())) }
    }
    // the web form gave nothing, so ask for an Excel copy instead
    let (code, d, at) = finder::page(&format!("{SITE}{id}/export?format=xlsx"), 200_000_000)?;
    if let Some(e) = closed(code, &at) { return Err(e) }
    if !d.starts_with(b"PK") { say!("Google didn't hand over that sheet. Try again in a minute") }
    let t = workbook(&d)?;
    Ok((title, t.into_iter().enumerate().filter(|(i, x)| want(*i, &x.name, "")).map(|x| x.1).collect()))
}
fn unjs(t: &str) -> String { serde_json::from_str::<String>(&format!("\"{}\"", re!(r"\\x([0-9a-fA-F]{2})").replace_all(t, "\\u00$1").replace("\\'", "'"))).unwrap_or(s(t)) }

fn clean(t: &str) -> String { s(t.lines().next().unwrap_or("").trim_matches(|c: char| !(c.is_alphanumeric() || "$!?'.()[]&*".contains(c))).trim()) }
fn hub_list(id: &str) -> Res<Value> {
    let (title, tabs) = sheet(id, &|_, _, _| true, &|_, _| {})?;
    let mut best: Vec<Value> = vec![];
    for t in &tabs {
        let Some((h, nc)) = t.rows.iter().take(12).enumerate().find_map(|(i, r)| r.1.iter().position(|c| re!(r"(?i)^\W*(artist|tracker)s?( name)?\W*$").is_match(&c.t)).map(|c| (i, c))) else { continue };
        let find = |w: &str| t.rows[h].1.iter().position(|c| c.t.to_lowercase().contains(w));
        let (cr, up, wl) = (find("credit"), find("date"), find("working"));
        let l: Vec<Value> = t.rows[h + 1..].iter().filter_map(|(_, r)| {
            let c = r.get(nc)?;
            let link = if c.link.is_empty() { r.iter().map(|x| x.link.as_str()).find(|l| l.contains("docs.google.com/spreadsheets"))? } else { &c.link };
            let n = clean(&c.t);
            if n.is_empty() || n.chars().count() > 60 { return None }
            let g = |i: Option<usize>| i.and_then(|i| r.get(i)).map_or("", |x| x.t.as_str());
            let no = |t: &str| t.trim().to_lowercase().starts_with("no");
            Some(json!({"name": n, "id": sheet_id(link), "url": link, "best": c.t.contains('⭐') || c.t.contains('🌟'), "by": g(cr), "old": no(g(up)), "broken": no(g(wl))}))
        }).collect();
        if l.len() > best.len() { best = l }
    }
    if best.is_empty() { say!("No artists were found in that sheet. Check that it's a list of trackers") }
    let mut had = std::collections::HashSet::new();
    best.retain(|x| had.insert(format!("{}{}", text(x, "name"), text(x, "url"))));
    Ok(json!({"id": id, "title": title, "at": now(), "artists": best}))
}
/// Some lists link to a short address or a page of their own that leads to the sheet.
fn resolve(url: &str) -> Res<String> {
    let u = url.trim();
    if let Some(i) = sheet_id(u) { return Ok(i) }
    if re!(r"^[\w-]{40,60}$").is_match(u) { return Ok(s(u)) }
    if !re!(r"(?i)^https?://").is_match(u) { say!("Paste the link to a Google Sheets tracker") }
    let (_, d, at) = finder::page(u, 6_000_000)?;
    sheet_id(&at).or_else(|| sheet_id(&String::from_utf8_lossy(&d).replace("\\/", "/"))).ok_or(Fail::Msg(s("That tracker isn't a Google Sheet, so Patchbay can't read it")))
}
fn busy() -> &'static Mutex<Vec<String>> { static B: Mutex<Vec<String>> = Mutex::new(vec![]); &B }
fn load(id: &str) -> Res<Value> {
    { let mut b = busy().lock().unwrap(); if b.iter().any(|x| x == id) { say!("That tracker is already loading") } b.push(s(id)); }
    struct Off<'a>(&'a str); impl Drop for Off<'_> { fn drop(&mut self) { busy().lock().unwrap().retain(|x| x != self.0) } }
    let _off = Off(id);
    let file = format!("{id}.json");
    let old = read(&file);
    let (title, tabs) = sheet(id, &|_, _, _| true, &|a, b| hub().send(json!({"type": "tracker", "id": id, "done": a, "total": b})))?;
    let mut seen = old.as_ref().and_then(|o| at(o, "seen").as_object().cloned()).unwrap_or_default();
    let first = seen.is_empty();
    let mut made: Vec<Value> = tabs.iter().map(|t| sorted(t, &mut seen, first)).filter(|t| !(at(t, "songs").as_array().map_or(false, |a| a.is_empty()) && at(t, "eras").as_array().map_or(true, |a| a.is_empty())) || text(t, "kind") == "text").collect();
    if !made.iter().any(|t| text(t, "kind") == "songs") { say!("No list of songs was found in that sheet. It may be laid out in a way Patchbay doesn't know") }
    // a tab that didn't answer this time keeps what it said last time
    if let Some(o) = &old { for t in at(o, "tabs").as_array().into_iter().flatten() { if !text(t, "gid").is_empty() && text(&made[0], "gid") != "" && tabs.len() < at(o, "tabs").as_array().unwrap().len() && !made.iter().any(|m| text(m, "gid") == text(t, "gid")) { made.push(t.clone()) } } }
    let mut used = std::collections::HashSet::new();
    for t in &made { for e in at(t, "eras").as_array().into_iter().flatten() { used.insert(s(text(e, "pic"))); } }
    let p: Map<String, Value> = pics().lock().unwrap().iter().filter(|(k, _)| used.contains(*k)).map(|(k, v)| (k.clone(), json!(v))).collect();
    let v = json!({"id": id, "v": 2, "title": title, "at": now(), "tabs": made, "seen": seen, "pics": p});
    put(&file, &v);
    Ok(v)
}
fn shown(mut v: Value) -> Value { if let Some(o) = v.as_object_mut() { o.remove("seen"); o.remove("pics"); } v }

fn pics() -> &'static Mutex<HashMap<String, String>> { static P: OnceLock<Mutex<HashMap<String, String>>> = OnceLock::new(); P.get_or_init(Default::default) }
/// An era's cover, fetched the first time it is looked at.
pub fn picture(id: &str) -> Res<PathBuf> {
    let to = dir().join("pics");
    let f = to.join(format!("{id}.jpg"));
    if f.is_file() { return Ok(f) }
    let u = pics().lock().unwrap().get(id).cloned().ok_or(Fail::Msg(s("No picture")))?;
    // sheets show small copies; the same address gives a bigger one when asked
    let big = re!(r"=[wsh]\d+(-[a-z]+\d*)*$").replace(&u, "=w640").into_owned();
    let get = |u: &str| finder::page(u, 30_000_000).ok().filter(|r| r.0 == 200).and_then(|r| images::shrink(&r.1, 640, false, 88).ok());
    let j = get(&big).or_else(|| if big != u { get(&u) } else { None }).ok_or(Fail::Msg(s("No picture")))?;
    fs::create_dir_all(&to)?;
    let part = to.join(format!("{}.tmp", hex(5)));
    fs::write(&part, j)?; fs::rename(&part, &f)?;
    Ok(f)
}

pub fn handle(name: &str, b: &Value) -> Res<Value> {
    Ok(match name {
        "trackhub" => {
            let id = if on(b, "url") { resolve(text(b, "url"))? } else { s(HUB) };
            let old = read("hub.json").filter(|h| text(h, "id") == id);
            if let Some(h) = old.as_ref().filter(|h| !on(b, "refresh") && now() - num(h, "at", 0.0) < 3.0 * 86400.0) { return Ok(h.clone()) }
            match hub_list(&id) { Ok(h) => { put("hub.json", &h); h } Err(e) => match old { Some(h) if !on(b, "refresh") => h, _ => return Err(e) } }
        }
        "trackfind" => json!({"id": resolve(text(b, "url"))?}),
        "trackopen" => {
            let id = text(b, "id"); valid(id)?;
            let old = read(&format!("{id}.json"));
            match old {
                Some(o) if !on(b, "refresh") => {
                    for (k, v) in at(&o, "pics").as_object().into_iter().flatten() { pics().lock().unwrap().insert(k.clone(), plain(v)); }
                    // shown at once, and brought up to date behind the scenes
                    if now() - num(&o, "at", 0.0) > 12.0 * 3600.0 || num(&o, "v", 1.0) < 2.0 { let id = s(id); std::thread::spawn(move || { let ok = std::panic::catch_unwind(|| load(&id)).map_or(false, |r| r.is_ok()); hub().send(json!({"type": "tracker", "id": id, "ready": ok, "quiet": true})) }); }
                    shown(o)
                }
                _ => shown(load(id)?),
            }
        }
        "tracktidy" => {                               // forget the sheets and pictures of artists no longer followed
            let keep: Vec<String> = at(b, "keep").as_array().map_or(vec![], |a| a.iter().map(plain).collect());
            let (mut gone, mut kept) = (0, s(""));
            for f in fs::read_dir(dir()).map_or(vec![], |r| r.flatten().collect()) {
                let n = f.file_name().to_string_lossy().into_owned();
                let Some(id) = n.strip_suffix(".json").filter(|n| !["hub", "faces"].contains(n)) else { continue };
                if keep.iter().any(|k| k == id) { kept += &fs::read_to_string(f.path()).unwrap_or_default() } else if fs::remove_file(f.path()).is_ok() { gone += 1 }
            }
            // faces belong to artist names, so they are kept
            for v in read("faces.json").iter().flat_map(|v| v.as_object().into_iter().flatten()) { if let Some(i) = hold(&plain(v.1)) { kept += &i } }
            if gone > 0 { for f in fs::read_dir(dir().join("pics")).map_or(vec![], |r| r.flatten().collect()) { let n = f.file_name().to_string_lossy().into_owned(); if n.strip_suffix(".jpg").map_or(false, |i| !kept.contains(i)) { let _ = fs::remove_file(f.path()); } } }
            json!({"count": gone})
        }
        "trackface" => {
            let n = text(b, "name");
            static ONE: Mutex<()> = Mutex::new(()); let _g = ONE.lock().unwrap_or_else(|e| e.into_inner());
            let mut f = read("faces.json").unwrap_or(json!({}));
            let k = finder::words(n);
            if !at(&f, &k).is_string() { f[&k] = json!(finder::face(n).unwrap_or_default()); put("faces.json", &f) }
            json!({"pic": hold(text(&f, &k))})
        }
        "trackart" => { let p = match picture(text(b, "pic")) { Ok(p) => p, Err(e) if text(b, "cv").is_empty() => return Err(e), Err(_) => { let c = text(b, "cv"); if !c.bytes().all(|x| x.is_ascii_alphanumeric()) { return Err(Fail::Msg(s("No picture"))) } crate::library::art(c, 1200)? } }; let d = images::shrink(&fs::read(p)?, 1200, true, 93)?; let f = crate::env::tmp("era", ".jpg"); fs::write(&f, d)?; crate::server::register(&f.to_string_lossy(), true)? }
        "trackweb" => { let id = text(b, "id"); valid(id)?; let g: String = text(b, "gid").chars().filter(|c| c.is_ascii_digit()).collect(); let r = int_or(b, "row", 0); let u = if id.starts_with("2PACX") { base(id) } else if g.is_empty() { format!("{SITE}{id}/edit") } else { format!("{SITE}{id}/edit#gid={g}{}", if r > 0 { format!("&range=A{r}:L{r}") } else { s("") }) }; crate::server::browse(&u); json!({}) }
        _ => return Err(Fail::Other(format!("Unknown request {name}"))),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    fn n(t: &str) -> Value { Value::Object(name(t)) }
    #[test]
    fn names() {
        let x = n("⭐ Grind\n(prod. Chris Lucci)\n(Balmains)"); assert_eq!((text(&x, "t"), text(&x, "p"), plain(&at(&x, "alt")[0]).as_str(), plain(&at(&x, "mk")[0]).as_str()), ("Grind", "Chris Lucci", "Balmains", "best"));
        let x = n("Bad (feat. TyFontaine) (prod. Lil Presley)"); assert_eq!((text(&x, "t"), text(&x, "f"), text(&x, "p")), ("Bad", "TyFontaine", "Lil Presley"));
        let x = n("FUNNY [V1] (with ELI BLXCK)"); assert_eq!((text(&x, "t"), text(&x, "v"), text(&x, "w")), ("FUNNY", "V1", "ELI BLXCK"));
        let x = n("Childish Gambino - Cruisin' [V1] (Cruisin' Thru Africa)"); assert_eq!((text(&x, "by"), text(&x, "t")), ("Childish Gambino", "Cruisin'"));
        let x = n("??? (with YNGROY)"); assert_eq!((text(&x, "t"), text(&x, "w")), ("???", "YNGROY"));
        let x = n("Song (Remix) (feat. A (of B))"); assert_eq!((text(&x, "t"), text(&x, "f")), ("Song (Remix)", "A (of B)"));
        assert_eq!(text(&n("broken (feat. x"), "t"), "broken (feat. x");
        assert_eq!(clean("⭐ A$AP Rocky"), "A$AP Rocky"); assert_eq!(clean("🌟$uicideboy$ "), "$uicideboy$");
        assert_eq!(unjs(r"Ref\x27s \u0026 Best"), "Ref's & Best");
        assert_eq!(unwrapped("https://www.google.com/url?q=https://docs.google.com/spreadsheets/d/abc%3Fx%3D1&sa=D"), "https://docs.google.com/spreadsheets/d/abc?x=1");
    }
}
