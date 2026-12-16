use std::io::{Read, Write, BufWriter};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::thread;
use std::time::Duration;

fn main() {
    println!("============================================================");
    println!("   에비뉴엘 시설팀 업무지원 및 열화상 리포트 (Rust 고성능 엔진) ");
    println!("============================================================");
    println!();

    let exe_dir = std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|p| p.to_path_buf()))
        .unwrap_or_else(|| PathBuf::from("."));

    let possible_roots = [
        PathBuf::from("C:/avenuel/avenuel-fm-apps"),
        exe_dir.join(".."),
        exe_dir.join("../.."),
        exe_dir.clone(),
        PathBuf::from("."),
    ];

    let mut root_dir = PathBuf::from("C:/avenuel/avenuel-fm-apps");
    // 단독팩: exe 와 같은 폴더에 index.html + master_template.atr 이 있으면 그 폴더를 그대로 서비스
    let standalone = exe_dir.join("index.html").exists() && exe_dir.join("master_template.atr").exists();
    if standalone { root_dir = exe_dir.clone(); }
    for r in possible_roots.iter().filter(|_| !standalone) {
        if r.join("fm/thermal/index.html").exists() {
            root_dir = r.clone();
            break;
        }
    }

    println!("[1/2] 웹앱 루트 경로: {}", root_dir.display());

    let port: u16 = std::env::var("THERMAL_PORT")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(8080);
    let listener = match TcpListener::bind(format!("127.0.0.1:{}", port)) {
        Ok(l) => l,
        Err(e) => {
            eprintln!("[안내] 포트 {}에서 이미 서버가 실행 중입니다 (또는 바인딩 오류: {}).", port, e);
            if !standalone {
                println!("브라우저를 엽니다: http://localhost:{}/fm/thermal/index.html", port);
                open_browser(&format!("http://localhost:{}/fm/thermal/index.html", port));
            }
            return;
        }
    };

    println!("[2/2] Rust 고성능 서버 시작됨: http://localhost:{}", port);
    println!("  * 열화상 리포트 작성기: http://localhost:{}/fm/thermal/index.html", port);
    println!("  * 업무지원 웹앱:       http://localhost:{}/fm/ws/app.html", port);
    println!();
    println!("브라우저를 자동으로 엽니다...");

    let thermal_url = format!("http://localhost:{}/fm/thermal/index.html", port);
    if !standalone && std::env::var("THERMAL_NO_BROWSER").is_err() { open_browser(&thermal_url); } // 단독팩은 bat 이 인증 주소로 직접 연다

    println!("서버 실행 중... 종료하려면 창을 닫거나 Ctrl+C를 누르세요.");

    for stream in listener.incoming() {
        match stream {
            Ok(s) => {
                let r_clone = root_dir.clone();
                thread::spawn(move || {
                    handle_connection(s, &r_clone, standalone);
                });
            }
            Err(e) => {
                eprintln!("연결 수신 에러: {}", e);
            }
        }
    }
}

fn handle_connection(mut stream: TcpStream, root_dir: &Path, standalone: bool) {
    let _ = stream.set_nodelay(true);
    let _ = stream.set_read_timeout(Some(Duration::from_secs(10)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(60)));

    // 1. HTTP 요청 헤더 완전 수신 (\r\n\r\n 도달 시까지 루프)
    let mut request_bytes = Vec::with_capacity(2048);
    let mut chunk = [0u8; 1024];
    loop {
        match stream.read(&mut chunk) {
            Ok(0) => break,
            Ok(n) => {
                request_bytes.extend_from_slice(&chunk[..n]);
                if request_bytes.windows(4).any(|w| w == b"\r\n\r\n") 
                    || request_bytes.windows(2).any(|w| w == b"\n\n") 
                    || request_bytes.len() >= 8192 {
                    break;
                }
            }
            Err(_) => break,
        }
    }

    if request_bytes.is_empty() {
        return;
    }

    let req_str = String::from_utf8_lossy(&request_bytes);
    let first_line = req_str.lines().next().unwrap_or("");
    let mut parts = first_line.split_whitespace();

    let method = parts.next().unwrap_or("");
    let mut path = parts.next().unwrap_or("/");

    if method != "GET" && method != "HEAD" {
        let resp = "HTTP/1.1 405 Method Not Allowed\r\nConnection: close\r\nContent-Length: 0\r\n\r\n";
        let _ = stream.write_all(resp.as_bytes());
        let _ = stream.flush();
        drain_and_close(&mut stream);
        return;
    }

    // 쿼리 파라미터 분리
    let mut query = "";
    if let Some(idx) = path.find('?') {
        query = &path[idx + 1..];
        path = &path[..idx];
    }

    let decoded_path = url_decode(path);

    // 경로 탈출(../, \, 드라이브 문자, 널 바이트 등) 즉시 차단 (403 Forbidden)
    if !is_safe_request_path(path, &decoded_path) {
        let msg = "<h1>403 Forbidden</h1><p>허용되지 않은 경로입니다.</p>";
        let resp = format!(
            "HTTP/1.1 403 Forbidden\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
            msg.len(),
            msg
        );
        let _ = stream.write_all(resp.as_bytes());
        let _ = stream.flush();
        drain_and_close(&mut stream);
        return;
    }

    // 루트 경로 리다이렉트
    if !standalone && (decoded_path == "/" || decoded_path == "/index.html") {
        let target = if query.contains("app=ws") {
            "/fm/ws/app.html"
        } else {
            "/fm/thermal/index.html"
        };
        let resp = format!(
            "HTTP/1.1 302 Found\r\nLocation: {}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n",
            target
        );
        let _ = stream.write_all(resp.as_bytes());
        let _ = stream.flush();
        drain_and_close(&mut stream);
        return;
    }

    // 헬스체크 API
    if decoded_path == "/health" || decoded_path == "/api/status" {
        let json = "{\"status\":\"ok\",\"engine\":\"rust-avenuel-native\",\"version\":\"1.0.0\"}";
        let resp = format!(
            "HTTP/1.1 200 OK\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\nAccess-Control-Allow-Origin: *\r\n\r\n{}",
            json.len(),
            json
        );
        let _ = stream.write_all(resp.as_bytes());
        let _ = stream.flush();
        drain_and_close(&mut stream);
        return;
    }

    // 정적 파일 탐색 (반드시 root_dir 내부에 있는 파일만 허용)
    let clean_path = if standalone && decoded_path == "/" { "index.html".to_string() } else { decoded_path.trim_start_matches('/').replace('/', "\\") };
    let found_file = resolve_safe_file(root_dir, &clean_path);

    if let Some(target_file) = found_file {
        if let Ok(mut file) = std::fs::File::open(&target_file) {
            let file_size = file.metadata().map(|m| m.len()).unwrap_or(0);
            let mime = get_mime_type(&target_file);
            // 화면·코드 파일은 매번 새로 받게 (고친 판이 바로 보이게), 큰 양식(.atr) 등만 1시간 저장
            let cache = if mime.starts_with("text/") || mime.starts_with("application/javascript") || mime.starts_with("application/json") { "no-store" } else { "public, max-age=3600" };

            let header = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: {}\r\nContent-Length: {}\r\nConnection: close\r\nAccess-Control-Allow-Origin: *\r\nCache-Control: {}\r\n\r\n",
                mime, file_size, cache
            );

            let mut writer = BufWriter::with_capacity(131072, stream);
            if writer.write_all(header.as_bytes()).is_ok() && method == "GET" {
                let mut buf = [0u8; 65536];
                loop {
                    match file.read(&mut buf) {
                        Ok(0) => break,
                        Ok(n) => {
                            if writer.write_all(&buf[..n]).is_err() {
                                break;
                            }
                        }
                        Err(_) => break,
                    }
                }
            }
            let _ = writer.flush();
            if let Ok(mut s) = writer.into_inner() {
                drain_and_close(&mut s);
            }
            return;
        }
    }

    // 404 Not Found
    let msg = "<h1>404 Not Found</h1><p>에비뉴엘 시설팀 - 파일을 찾을 수 없습니다.</p>";
    let resp = format!(
        "HTTP/1.1 404 Not Found\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
        msg.len(),
        msg
    );
    let _ = stream.write_all(resp.as_bytes());
    let _ = stream.flush();
    drain_and_close(&mut stream);
}

/// Windows 소켓에서 unread 데이터로 인한 TCP RST 방지 및 클라이언트 버퍼 수신 보장
fn drain_and_close(stream: &mut TcpStream) {
    let _ = stream.flush();
    // 브라우저가 다 받고 먼저 닫을 때까지 기다린 뒤 닫음 (서버가 먼저 끊으면 가끔 파일이 중간에 끊김)
    let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
    let mut buf = [0u8; 4096];
    while let Ok(n) = stream.read(&mut buf) {
        if n == 0 { break; }
    }
}

fn get_mime_type(p: &Path) -> &'static str {
    match p.extension().and_then(|e| e.to_str()).unwrap_or("") {
        "html" | "htm" => "text/html; charset=utf-8",
        "js" => "application/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" => "application/json; charset=utf-8",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "svg" => "image/svg+xml",
        "ico" => "image/x-icon",
        "atr" => "application/octet-stream",
        "bin" => "application/octet-stream",
        "pdf" => "application/pdf",
        "txt" => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

fn url_decode(s: &str) -> String {
    let mut res = Vec::new();
    let bytes = s.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(val) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                res.push(val);
                i += 3;
                continue;
            }
        } else if bytes[i] == b'+' {
            res.push(b' ');
            i += 1;
            continue;
        }
        res.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&res).to_string()
}

fn open_browser(url: &str) {
    #[cfg(target_os = "windows")]
    {
        let _ = std::process::Command::new("cmd")
            .args(["/C", "start", "", url])
            .spawn();
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = std::process::Command::new("xdg-open")
            .arg(url)
            .spawn();
    }
}

/// 요청 경로에 상위 폴더 이동(..), 역슬래시(\), 드라이브 문자(:), 널 바이트가 있는지 검사
fn is_safe_request_path(raw_path: &str, decoded_path: &str) -> bool {
    if raw_path.contains('\0') || decoded_path.contains('\0') {
        return false;
    }
    if raw_path.contains('\\') || decoded_path.contains('\\') {
        return false;
    }
    if raw_path.contains(':') || decoded_path.contains(':') {
        return false;
    }
    if raw_path.contains("..") || decoded_path.contains("..") {
        return false;
    }
    for seg in decoded_path.split('/') {
        if seg == ".." {
            return false;
        }
    }
    true
}

/// root_dir 내부의 실제 파일만 반환 (심볼릭 링크·상위 경로 탈출 차단)
fn resolve_safe_file(root_dir: &Path, clean_path: &str) -> Option<PathBuf> {
    if clean_path.is_empty() {
        return None;
    }
    let rel = Path::new(clean_path);
    for comp in rel.components() {
        match comp {
            std::path::Component::Normal(_) | std::path::Component::CurDir => {}
            _ => return None,
        }
    }
    let canon_root = std::fs::canonicalize(root_dir).ok()?;
    let candidates = [
        root_dir.join(rel),
        root_dir.join("fm").join("thermal").join(rel),
        root_dir.join("fm").join("ws").join(rel),
    ];
    for c in &candidates {
        if c.is_file() {
            if let Ok(canon_file) = std::fs::canonicalize(c) {
                if canon_file.starts_with(&canon_root) {
                    return Some(canon_file);
                }
            }
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blocks_path_traversal() {
        assert!(!is_safe_request_path("/../Windows/win.ini", "/../Windows/win.ini"));
        assert!(!is_safe_request_path("/%2e%2e/Windows/win.ini", &url_decode("/%2e%2e/Windows/win.ini")));
        assert!(!is_safe_request_path("/..\\Windows\\win.ini", "/..\\Windows\\win.ini"));
        assert!(!is_safe_request_path("/C:/Windows/win.ini", "/C:/Windows/win.ini"));
        assert!(!is_safe_request_path("/foo/bar/../../secret.txt", "/foo/bar/../../secret.txt"));
        assert!(is_safe_request_path("/index.html", "/index.html"));
        assert!(is_safe_request_path("/vendor/jszip.min.js", "/vendor/jszip.min.js"));
    }
}
