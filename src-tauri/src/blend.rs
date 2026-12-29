use base64::{engine::general_purpose::STANDARD, Engine};
use serde::Serialize;
use serde_json::Value;
use std::collections::VecDeque;
use std::io::{self, BufRead, BufReader, Read};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

const SCAN_LIMIT: u64 = 128 * 1024 * 1024;
const FILE_LIMIT: usize = 24 * 1024 * 1024;

#[derive(Clone, Default, Serialize)]
pub(super) struct Preview {
    version: String,
    image: Option<String>,
    scenes: u32,
    objects: u32,
    materials: u32,
    meshes: u32,
    names: Vec<String>,
    pub references: Vec<String>,
    pub partial: bool,
    pub damaged: bool,
}

fn invalid() -> io::Error {
    io::Error::new(
        io::ErrorKind::InvalidData,
        "Unknown or damaged Blender file",
    )
}

struct Layout {
    header: usize,
    big: bool,
    old_id: bool,
    version: String,
}
impl Layout {
    fn read(input: &mut impl Read) -> io::Result<Self> {
        let mut bytes = [0; 17];
        input.read_exact(&mut bytes[..12])?;
        if &bytes[..7] != b"BLENDER" {
            return Err(invalid());
        }
        let (header, version) = match &bytes[7..12] {
            b"17-01" => {
                input.read_exact(&mut bytes[12..])?;
                if bytes[12] != b'v' {
                    return Err(invalid());
                }
                (32, &bytes[13..])
            }
            [width @ (b'-' | b'_'), b'v' | b'V', ..] => {
                (if *width == b'-' { 24 } else { 20 }, &bytes[9..12])
            }
            _ => return Err(invalid()),
        };
        let number = std::str::from_utf8(version)
            .map_err(|_| invalid())?
            .parse::<u32>()
            .map_err(|_| invalid())?;
        Ok(Self {
            header,
            big: bytes[8] == b'V',
            old_id: number < 292,
            version: format!("{}.{}", number / 100, number % 100),
        })
    }
    fn word(&self, bytes: &[u8]) -> u32 {
        let word = bytes[..4].try_into().unwrap();
        if self.big {
            u32::from_be_bytes(word)
        } else {
            u32::from_le_bytes(word)
        }
    }
    fn thumbnail(&self, bytes: &[u8]) -> Option<String> {
        if bytes.len() < 8 {
            return None;
        }
        let (width, height) = (self.word(bytes), self.word(&bytes[4..]));
        if !(1..=512).contains(&width)
            || !(1..=512).contains(&height)
            || (width * height * 4) as usize != bytes.len() - 8
        {
            return None;
        }
        let mut pixels = Vec::with_capacity(bytes.len() - 8);
        for line in bytes[8..].chunks_exact(width as usize * 4).rev() {
            pixels.extend_from_slice(line);
        }
        if pixels.iter().skip(3).step_by(4).all(|a| *a == 0) {
            return None;
        }
        let mut png = Vec::new();
        let mut encoder = png::Encoder::new(&mut png, width, height);
        encoder.set_color(png::ColorType::Rgba);
        encoder.set_depth(png::BitDepth::Eight);
        encoder
            .write_header()
            .ok()?
            .write_image_data(&pixels)
            .ok()?;
        Some(STANDARD.encode(png))
    }
}

fn reference(bytes: &[u8]) -> Option<String> {
    bytes.split(|n| *n == 0).find_map(|s| {
        let path = std::str::from_utf8(s.strip_prefix(b"//")?)
            .ok()?
            .replace('\\', "/");
        (path.len() <= 1024
            && !path.starts_with('/')
            && !path.contains(':')
            && !path.chars().any(char::is_control)
            && Path::new(&path).extension().is_some())
        .then_some(path)
    })
}

fn parse(mut input: impl Read, tile: bool) -> io::Result<Preview> {
    let layout = Layout::read(&mut input)?;
    let mut result = Preview {
        version: layout.version.clone(),
        ..Preview::default()
    };
    if let Err(error) = scan(&mut input, &layout, tile, &mut result) {
        if result.image.is_none() && result.objects == 0 && result.scenes == 0 {
            return Err(error);
        }
        result.damaged = true;
    }
    Ok(result)
}

fn scan(mut input: impl Read, layout: &Layout, tile: bool, result: &mut Preview) -> io::Result<()> {
    let mut remaining = if tile { 2 * 1024 * 1024 } else { SCAN_LIMIT };
    let mut header = [0; 32];
    for _ in 0..100_000 {
        input.read_exact(&mut header[..layout.header])?;
        let id = &header[..4];
        if id == b"ENDB" || (tile && id != b"REND" && id != b"TEST") {
            return Ok(());
        }
        let len = if layout.header == 32 {
            u64::from_le_bytes(header[16..24].try_into().unwrap())
        } else {
            layout.word(&header[4..]) as u64
        };
        if len > remaining {
            break;
        }
        remaining -= len;
        let prefix = match id {
            b"TEST" if result.image.is_none() && len <= 512 * 512 * 4 + 8 => len,
            b"SC\0\0" => {
                result.scenes += 1;
                0
            }
            b"ME\0\0" => {
                result.meshes += 1;
                0
            }
            b"MA\0\0" => {
                result.materials += 1;
                0
            }
            b"OB\0\0" => {
                result.objects += 1;
                if result.names.len() < 128 {
                    len.min(320)
                } else {
                    0
                }
            }
            b"IM\0\0" | b"LI\0\0" | b"SO\0\0" | b"VF\0\0" | b"MC\0\0" | b"CF\0\0" | b"VO\0\0"
                if result.references.len() < 128 =>
            {
                len.min(4096)
            }
            _ => 0,
        };
        if prefix > 0 {
            let mut data = vec![0; prefix as usize];
            input.read_exact(&mut data)?;
            if id == b"TEST" {
                result.image = layout.thumbnail(&data);
                if tile {
                    return Ok(());
                }
            } else if id == b"OB\0\0" {
                let offset =
                    if layout.header == 20 { 4 } else { 8 } * if layout.old_id { 4 } else { 5 };
                if let Some(name) = data
                    .get(offset..)
                    .and_then(|bytes| bytes.strip_prefix(b"OB"))
                    .and_then(|bytes| bytes.split(|n| *n == 0).next())
                    .and_then(|bytes| std::str::from_utf8(bytes).ok())
                    .filter(|name| !name.is_empty() && !name.chars().any(char::is_control))
                {
                    result.names.push(name.to_owned());
                }
            } else if let Some(path) = reference(&data) {
                if !result.references.contains(&path) {
                    result.references.push(path);
                }
            }
        }
        if len > prefix
            && io::copy(&mut input.by_ref().take(len - prefix), &mut io::sink())? != len - prefix
        {
            return Err(invalid());
        }
    }
    result.partial = true;
    Ok(())
}

fn inspect(input: impl Read, tile: bool) -> io::Result<Preview> {
    let mut reader = BufReader::new(input.take(SCAN_LIMIT + 4 * 1024 * 1024));
    match reader.fill_buf()? {
        [0x28, 0xb5, 0x2f, 0xfd, ..] => {
            let mut decoder = zstd::stream::read::Decoder::with_buffer(reader)?;
            decoder.window_log_max(25)?;
            parse(decoder, tile)
        }
        [0x1f, 0x8b, ..] => parse(flate2::bufread::GzDecoder::new(reader), tile),
        bytes if bytes.starts_with(b"version https://git-lfs.github.com/spec/v1") => Err(
            io::Error::other("Download the Git LFS object to preview this source."),
        ),
        _ => parse(reader, tile),
    }
}

pub(super) fn project(root: &Path, path: &str, tile: bool) -> Result<Preview, String> {
    if !path.to_ascii_lowercase().ends_with(".blend") {
        return Err("Expected a Blender file".into());
    }
    let source = super::inside(root, path)?;
    if !source.is_file() {
        return Err("Missing Blender source".into());
    }
    type Cache = Mutex<VecDeque<(PathBuf, String, Preview)>>;
    static TILES: Cache = Mutex::new(VecDeque::new());
    static SCENES: Cache = Mutex::new(VecDeque::new());
    let mut cache = if tile { &TILES } else { &SCENES }
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    let version = super::version(root, path).ok_or("Unable to read Blender source")?;
    if let Some((_, _, preview)) = cache
        .iter()
        .find(|(file, stamp, _)| file == &source && stamp == &version)
    {
        return Ok(preview.clone());
    }
    let file = std::fs::File::open(&source).map_err(|e| e.to_string())?;
    let result = inspect(file, tile).map_err(|e| e.to_string())?;
    if result
        .image
        .as_ref()
        .is_none_or(|image| image.len() <= 256 * 1024)
    {
        cache.push_front((source, version, result.clone()));
        cache.truncate(if tile { 64 } else { 12 });
    }
    Ok(result)
}

pub(super) fn preview(root: &Path, args: &Value) -> Result<Value, String> {
    let tile = args["tile"] == true;
    let result = if let Some(encoded) = args["data"].as_str() {
        static UPLOAD: Mutex<()> = Mutex::new(());
        let _guard = UPLOAD.lock().unwrap_or_else(|e| e.into_inner());
        if encoded.len() > FILE_LIMIT * 4 / 3 {
            return Err("Blender attachment exceeds 24 MiB".into());
        }
        let data = STANDARD.decode(encoded).map_err(|e| e.to_string())?;
        inspect(data.as_slice(), tile).map_err(|e| e.to_string())?
    } else {
        let root = root.canonicalize().map_err(|e| e.to_string())?;
        project(&root, args["path"].as_str().unwrap_or_default(), tile)?
    };
    serde_json::to_value(result).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn block(code: &[u8; 4], data: &[u8]) -> Vec<u8> {
        let mut block = code.to_vec();
        block.extend((data.len() as u32).to_le_bytes());
        block.extend([0; 16]);
        block.extend(data);
        block
    }

    fn sample() -> Vec<u8> {
        let mut bytes = b"BLENDER-v403".to_vec();
        bytes.extend(block(
            b"TEST",
            &[1, 0, 0, 0, 2, 0, 0, 0, 255, 0, 0, 255, 0, 255, 0, 255],
        ));
        bytes.extend(block(b"IM\0\0", b"//../art/plate.png\0"));
        bytes.extend(block(b"LI\0\0", b"//../../outside.blend\0"));
        bytes.extend(block(
            b"OB\0\0",
            &[[0; 40].as_slice(), b"OBPlate\0"].concat(),
        ));
        bytes.extend(block(b"TEXT", b"//arbitrary-script.py\0"));
        bytes.extend(block(b"ENDB", b""));
        bytes
    }

    #[test]
    fn legacy_ids_and_damaged_tail() {
        let mut data = b"BLENDER-v280".to_vec();
        data.extend(block(
            b"OB\0\0",
            &[[0; 32].as_slice(), b"OBLegacy\0"].concat(),
        ));
        data.extend([0; 4]);
        let result = inspect(data.as_slice(), false).unwrap();
        assert_eq!(result.names, ["Legacy"]);
        assert!(result.damaged);
        let mut big = b"BLENDER_V279".to_vec();
        big.extend(b"OB\0\0");
        big.extend(22u32.to_be_bytes());
        big.extend([0; 28]);
        big.extend(b"OBBig\0");
        big.extend([b'X'; 20]);
        assert_eq!(inspect(big.as_slice(), false).unwrap().names, ["Big"]);
    }

    #[test]
    fn compressed_sources_preserve_orientation_and_object_names() {
        let raw = sample();
        let zstd = zstd::stream::encode_all(raw.as_slice(), 1).unwrap();
        let mut gzip = flate2::read::GzEncoder::new(raw.as_slice(), flate2::Compression::fast());
        let mut gz = vec![];
        gzip.read_to_end(&mut gz).unwrap();
        for bytes in [raw, zstd, gz] {
            let result = inspect(bytes.as_slice(), false).unwrap();
            assert_eq!(result.version, "4.3");
            assert_eq!(result.names, ["Plate"]);
            assert_eq!(result.references.len(), 2);
            let png = STANDARD.decode(result.image.unwrap()).unwrap();
            let mut reader = png::Decoder::new(io::Cursor::new(png)).read_info().unwrap();
            let mut pixels = [0; 8];
            reader.next_frame(&mut pixels).unwrap();
            assert_eq!(pixels, [0, 255, 0, 255, 255, 0, 0, 255]);
            assert_eq!(inspect(bytes.as_slice(), true).unwrap().objects, 0);
        }
    }

    #[test]
    fn references_stay_inside_indexed_paths() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().canonicalize().unwrap();
        std::fs::create_dir(root.join("props")).unwrap();
        let scene = "props/plate.blend";
        std::fs::write(root.join(scene), sample()).unwrap();
        let refs = super::super::related(
            &root,
            &["outside.blend".into(), "art/plate.png".into(), scene.into()],
            scene,
        );
        assert_eq!(refs["uses"], serde_json::json!(["art/plate.png"]));
        assert_eq!(refs["incomplete"], true);
        assert!(project(&root, "../plate.blend", false).is_err());
    }

    #[test]
    fn reject_truncation_and_cap_allocation() {
        let mut bytes = sample();
        bytes.truncate(50);
        assert!(inspect(bytes.as_slice(), false).is_err());
        bytes[16..20].copy_from_slice(&u32::MAX.to_le_bytes());
        assert!(inspect(bytes.as_slice(), false).unwrap().partial);
        bytes[16..20].copy_from_slice(&16u32.to_le_bytes());
        bytes[36..40].copy_from_slice(&u32::MAX.to_le_bytes());
        bytes.extend([0, 0]);
        assert!(inspect(bytes.as_slice(), true).unwrap().image.is_none());
    }
}
