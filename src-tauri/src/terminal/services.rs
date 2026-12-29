use regex::bytes::Regex;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr, TcpStream};
use std::sync::OnceLock;
use std::time::Duration;

#[derive(Default)]
pub(super) struct Detector {
    pub(super) origins: Vec<String>,
    line: Vec<u8>,
    overflow: bool,
    string: bool,
    escape: bool,
}

impl Detector {
    pub(super) fn feed(&mut self, data: &[u8]) -> Option<String> {
        let mut found = None;
        for &b in data {
            if self.string {
                if b == 7 || (b == b'\\' && self.escape) {
                    self.string = false;
                }
                self.escape = b == 27;
                continue;
            }
            if self.escape && matches!(b, b']' | b'P' | b'_' | b'^' | b'X') {
                self.string = true;
                self.overflow = true;
            }
            self.escape = b == 27;
            if b == b'\n' {
                if !self.overflow {
                    if let Some(value) = announced(&self.line) {
                        if !self.origins.contains(&value) {
                            if self.origins.len() == 8 {
                                self.origins.remove(0);
                            }
                            self.origins.push(value.clone());
                        }
                        found = Some(value);
                    }
                }
                self.line.clear();
                self.overflow = false;
            } else if self.line.len() >= 4096 {
                self.overflow = true;
            } else if !self.overflow {
                self.line.push(b);
            }
        }
        found
    }
}

fn announced(line: &[u8]) -> Option<String> {
    static COLOR: OnceLock<Regex> = OnceLock::new();
    static ADDRESS: OnceLock<Regex> = OnceLock::new();
    if !line.windows(4).any(|s| s.eq_ignore_ascii_case(b"http")) {
        return None;
    }
    let clean = COLOR
        .get_or_init(|| Regex::new(r"\x1b\[(?:[0-9;:]*[mABCDEFGHJKXf]|\?25[lh])").unwrap())
        .replace_all(line, b"" as &[u8]);
    let line = std::str::from_utf8(&clean)
        .ok()?
        .trim_end_matches(['\r', ' ', '\t', '.', ';', ',', ')']);
    let pattern = ADDRESS
        .get_or_init(|| Regex::new(r"(?i)(?:^|[ \t(])(?P<origin>https?://[^\s/]+)/?$").unwrap());
    let capture = pattern.captures(line.as_bytes())?.name("origin")?;
    let prefix = &line[..capture.start()];
    if prefix.chars().any(|c| c.is_control() && c != '\t') || prefix.contains("://") {
        return None;
    }
    let origin = line[capture.range()].to_ascii_lowercase();
    addresses(&origin)?;
    Some(origin)
}

fn addresses(origin: &str) -> Option<Vec<SocketAddr>> {
    let host_port = origin
        .strip_prefix("http://")
        .or_else(|| origin.strip_prefix("https://"))?;
    let (host, raw) = host_port.rsplit_once(':')?;
    let port = raw.parse::<u16>().ok()?;
    if port < 1024 || raw != port.to_string() {
        return None;
    }
    let v4 = SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), port);
    let v6 = SocketAddr::new(IpAddr::V6(Ipv6Addr::LOCALHOST), port);
    match host {
        "localhost" => Some(vec![v4, v6]),
        "127.0.0.1" => Some(vec![v4]),
        "[::1]" => Some(vec![v6]),
        _ => None,
    }
}

pub(super) fn open(
    origin: &str,
    observed: Option<&str>,
    launch: impl FnOnce(&str) -> Result<(), String>,
) -> Result<(), String> {
    open_if_live(
        origin,
        observed,
        |addr| TcpStream::connect_timeout(addr, Duration::from_millis(300)).is_ok(),
        launch,
    )
}

fn open_if_live(
    origin: &str,
    observed: Option<&str>,
    responds: impl FnMut(&SocketAddr) -> bool,
    launch: impl FnOnce(&str) -> Result<(), String>,
) -> Result<(), String> {
    let targets = addresses(origin)
        .filter(|_| observed == Some(origin))
        .ok_or("This terminal no longer advertises that local server.")?;
    if !targets.iter().any(responds) {
        return Err(
            "The local server is not responding. Check its output or wait for it to start.".into(),
        );
    }
    launch(origin)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn loopback_urls_require_complete_lines() {
        let mut server = Detector::default();
        assert_eq!(server.feed(b"\x1b[?25lLocal: \x1b[32mhttp://local"), None);
        assert_eq!(server.feed(b"host:\x1b[1m5173\x1b[22m/\x1b[0m\r"), None);
        assert_eq!(server.feed(b"\n").unwrap(), "http://localhost:5173");
        assert_eq!(
            server.feed(b"Listening on https://[::1]:8000\n").unwrap(),
            "https://[::1]:8000"
        );
        assert_eq!(
            server
                .feed(b"Local: http://127.0.0.1:8123/    \r\n")
                .unwrap(),
            "http://127.0.0.1:8123"
        );
        assert_eq!(server.feed(b"http://localhost:3000"), None);
        assert_eq!(server.feed(b"?token=hidden\n"), None);
    }
    #[test]
    fn multi_server_output_and_restarts() {
        let mut detector = Detector::default();
        detector.feed(
            b"\x1b[3;2HLocal: http://localhost:5173/\x1b[11X\nAPI (http://127.0.0.1:3100).\n",
        );
        detector.feed(b"Ready at http://localhost:5173.\n");
        assert_eq!(
            detector.origins,
            ["http://localhost:5173", "http://127.0.0.1:3100"]
        );
        for port in 4000..4010 {
            detector.feed(format!("Local: http://localhost:{port}\n").as_bytes());
        }
        assert_eq!(detector.origins.len(), 8);
        assert_eq!(detector.origins[0], "http://localhost:4002");
    }

    #[test]
    fn ipv6_only_localhost() {
        let Ok(socket) = std::net::TcpListener::bind("[::1]:0") else {
            return;
        };
        let url = format!("http://localhost:{}", socket.local_addr().unwrap().port());
        open(&url, Some(&url), |target| {
            assert_eq!(target, url);
            Ok(())
        })
        .unwrap();
    }

    #[test]
    fn never_expose_private_or_external_links() {
        let mut server = Detector::default();
        for url in [
            "http://localhost:80",
            "http://localhost:65536",
            "http://localhost:03000",
            "http://localhost:3001/?token=x",
            "(http://localhost:3001?token=x).",
            "http://127.0.0.1:5173/#debug",
            "http://user:pass@localhost:3001",
            "http://[::1]:3000@public.invalid",
            "http://127.1:3000",
            "http://0.0.0.0:3000",
            "http://127.0.0.2:3000",
            "https://localhost.invalid:4000",
            "https://public.invalid:3000",
            "ftp://localhost:4567",
            "http://2130706433:3000",
            "http://localhost:4000/oauth",
            "http://localhost:4000\\test",
            "http://localhost:3000%00",
            "example=http://localhost:3000",
            "http://localhost:3000;rm",
            "http://localhost:3000 https://localhost:3001",
        ] {
            assert_eq!(
                server.feed(format!("Local: {url}\r\n").as_bytes()),
                None,
                "{url}"
            );
            assert!(addresses(url).is_none());
        }
        assert!(server
            .feed(b"\x1b]8;;\nhttp://localhost:3100\n\x07\n")
            .is_none());
        assert!(server.feed(&vec![b'x'; 5000]).is_none());
        assert!(server.feed(b" http://localhost:3100\n").is_none());
    }
    #[test]
    fn open_observed_live_server_only() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        assert!(open(&url, None, |_| panic!()).is_err());
        assert!(open("http://localhost:3000", Some(&url), |_| panic!()).is_err());
        let mut launched = false;
        open(&url, Some(&url), |target| {
            assert_eq!(target, url);
            launched = true;
            Ok(())
        })
        .unwrap();
        assert!(launched);
        let mut probes = 0;
        let error = open_if_live(
            &url,
            Some(&url),
            |target| {
                assert_eq!(*target, listener.local_addr().unwrap());
                probes += 1;
                false
            },
            |_| panic!(),
        )
        .unwrap_err();
        assert_eq!(probes, 1);
        assert!(error.contains("not responding"));
    }
}
