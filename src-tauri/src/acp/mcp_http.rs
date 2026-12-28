//! Helper condivisi per i bridge MCP HTTP loopback (`127.0.0.1:0`) di `roomie`.
//!
//! Centralizza:
//! - limite connessioni concorrenti (`MAX_CONCURRENT_CONNS`, risposta `503`),
//! - letture HTTP bounded (request line, header, body `Content-Length` e `chunked`),
//! - verifica percorso `/mcp`, rifiuto header `Origin`, whitelist metodi,
//! - parsing `Authorization: Bearer <token>` case-insensitive e confronto constant-time,
//! - fallback raw JSON-line per gli shim MCP stdio interni.

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::Arc;
use std::thread;
use std::time::{Duration, Instant};

use serde_json::Value;

use crate::error::{AppError, AppResult};

pub const MAX_HTTP_BODY_BYTES: usize = 2 * 1024 * 1024;
pub const MAX_HTTP_LINE_BYTES: usize = 8 * 1024;
pub const MAX_HTTP_HEADERS: usize = 64;
pub const MAX_CONCURRENT_CONNS: usize = 32;

/// Guardia RAII per il contatore delle connessioni HTTP concorrenti.
pub struct ConnGuard(Arc<AtomicUsize>);

impl Drop for ConnGuard {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::AcqRel);
    }
}

/// Acquisisce uno slot di connessione se non è stato raggiunto `MAX_CONCURRENT_CONNS`.
pub fn try_acquire_conn(active: &Arc<AtomicUsize>) -> Option<ConnGuard> {
    let prev = active.fetch_add(1, Ordering::AcqRel);
    if prev >= MAX_CONCURRENT_CONNS {
        active.fetch_sub(1, Ordering::AcqRel);
        return None;
    }
    Some(ConnGuard(Arc::clone(active)))
}

/// Confronto in tempo costante tra due slice di byte di pari lunghezza.
pub fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

/// Estrae il token dall'header `Authorization: Bearer <token>` (schema case-insensitive).
pub fn extract_bearer_token(headers: &HashMap<String, String>) -> &str {
    let auth_header = headers.get("authorization").map(String::as_str).unwrap_or("");
    auth_header
        .split_once(' ')
        .filter(|(scheme, _)| scheme.eq_ignore_ascii_case("bearer"))
        .map(|(_, tok)| tok.trim())
        .unwrap_or("")
}

fn is_valid_loopback_host(host: &str) -> bool {
    let trimmed = host.trim().to_ascii_lowercase();
    if trimmed.is_empty() {
        return false;
    }
    if let Some(rest) = trimmed.strip_prefix('[') {
        let Some((addr, after)) = rest.split_once(']') else {
            return false;
        };
        if addr != "::1" {
            return false;
        }
        return after.is_empty()
            || after
                .strip_prefix(':')
                .is_some_and(|p| !p.is_empty() && p.parse::<u16>().is_ok());
    }
    let name = match trimmed.split_once(':') {
        Some((h, port)) => {
            if port.is_empty() || port.parse::<u16>().is_err() {
                return false;
            }
            h
        }
        None => trimmed.as_str(),
    };
    matches!(name, "127.0.0.1" | "localhost")
}

fn is_http_request_line(line: &str) -> bool {
    let mut parts = line.split_whitespace();
    let (Some(method), Some(_target), Some(proto), None) =
        (parts.next(), parts.next(), parts.next(), parts.next())
    else {
        return false;
    };
    method
        .bytes()
        .all(|b| b.is_ascii_uppercase())
        && proto.starts_with("HTTP/1.")
}

fn update_read_timeout_deadline(stream: &TcpStream, deadline: Instant) -> bool {
    let remaining = deadline.saturating_duration_since(Instant::now());
    if remaining.is_zero() {
        return false;
    }
    let _ = stream.set_read_timeout(Some(remaining));
    true
}

/// Legge una riga terminata da `\n` limitando la memoria massima a `max_bytes`.
/// Restituisce `Ok(None)` se la riga supera `max_bytes`.
pub fn read_bounded_line(
    reader: &mut BufReader<TcpStream>,
    max_bytes: usize,
) -> std::io::Result<Option<String>> {
    let mut buf = Vec::new();
    let mut limited = reader.take((max_bytes + 1) as u64);
    let n = limited.read_until(b'\n', &mut buf)?;
    if n == 0 {
        return Ok(Some(String::new()));
    }
    if buf.len() > max_bytes {
        return Ok(None);
    }
    String::from_utf8(buf)
        .map(Some)
        .map_err(|_| std::io::Error::new(std::io::ErrorKind::InvalidData, "invalid UTF-8"))
}

/// Decodifica un body HTTP con `Transfer-Encoding: chunked` rispettando `max_bytes`.
pub fn read_chunked_body(
    reader: &mut BufReader<TcpStream>,
    max_bytes: usize,
) -> Result<Vec<u8>, &'static str> {
    let mut body = Vec::new();
    loop {
        let Some(size_line) =
            read_bounded_line(reader, MAX_HTTP_LINE_BYTES).map_err(|_| "400 Bad Request")?
        else {
            return Err("413 Payload Too Large");
        };
        let size_str = size_line.trim().split(';').next().unwrap_or("").trim();
        let chunk_size = usize::from_str_radix(size_str, 16).map_err(|_| "400 Bad Request")?;
        if chunk_size == 0 {
            let mut trailer_count = 0usize;
            loop {
                let Some(trailer) = read_bounded_line(reader, MAX_HTTP_LINE_BYTES)
                    .map_err(|_| "400 Bad Request")?
                else {
                    return Err("413 Payload Too Large");
                };
                if trailer.is_empty() || trailer == "\r\n" || trailer == "\n" {
                    break;
                }
                trailer_count += 1;
                if trailer_count > MAX_HTTP_HEADERS {
                    return Err("431 Request Header Fields Too Large");
                }
            }
            break;
        }
        if body.len().saturating_add(chunk_size) > max_bytes {
            return Err("413 Payload Too Large");
        }
        let start = body.len();
        body.resize(start + chunk_size, 0);
        reader
            .read_exact(&mut body[start..])
            .map_err(|_| "400 Bad Request")?;
        let mut crlf = [0u8; 2];
        reader.read_exact(&mut crlf).map_err(|_| "400 Bad Request")?;
        if crlf != *b"\r\n" {
            return Err("400 Bad Request");
        }
    }
    Ok(body)
}

/// Scrive una risposta HTTP/1.1 completa con `Connection: close`.
pub fn write_http_response(
    stream: &mut TcpStream,
    status: &str,
    content_type: &str,
    body: &[u8],
    extra_headers: &[(&str, &str)],
) -> std::io::Result<()> {
    let mut head = format!(
        "HTTP/1.1 {status}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nConnection: close\r\n",
        body.len()
    );
    for (k, v) in extra_headers {
        head.push_str(&format!("{k}: {v}\r\n"));
    }
    head.push_str("\r\n");
    stream.write_all(head.as_bytes())?;
    if !body.is_empty() {
        stream.write_all(body)?;
    }
    stream.flush()?;
    let _ = stream.shutdown(std::net::Shutdown::Write);
    Ok(())
}

/// Avvia un listener TCP su `127.0.0.1:0` con limite connessioni e flag di shutdown atomico.
pub fn spawn_loopback_listener<F>(
    bind_err_context: &str,
    on_connection: F,
) -> AppResult<(SocketAddr, Arc<AtomicBool>)>
where
    F: Fn(TcpStream) + Send + Sync + 'static,
{
    let listener = TcpListener::bind("127.0.0.1:0")
        .map_err(|e| AppError::Platform(format!("{bind_err_context}: {e}")))?;
    let addr = listener
        .local_addr()
        .map_err(|e| AppError::Platform(format!("lettura porta bridge MCP fallita: {e}")))?;
    let shutdown = Arc::new(AtomicBool::new(false));
    let active_conns = Arc::new(AtomicUsize::new(0));
    let thread_shutdown = Arc::clone(&shutdown);
    let handler = Arc::new(on_connection);

    thread::spawn(move || {
        for incoming in listener.incoming() {
            if thread_shutdown.load(Ordering::Acquire) {
                break;
            }
            let Ok(mut stream) = incoming else {
                continue;
            };
            if thread_shutdown.load(Ordering::Acquire) {
                break;
            }
            let Some(guard) = try_acquire_conn(&active_conns) else {
                let _ = write_http_response(
                    &mut stream,
                    "503 Service Unavailable",
                    "application/json",
                    br#"{"error":"too many concurrent connections"}"#,
                    &[],
                );
                continue;
            };
            let conn_handler = Arc::clone(&handler);
            thread::spawn(move || {
                let _guard = guard;
                conn_handler(stream);
            });
        }
    });

    Ok((addr, shutdown))
}

/// Gestisce una singola connessione al bridge MCP loopback (HTTP `/mcp` oppure raw JSON-line stdio).
pub fn serve_bridge_connection<Ctx, A, H, R>(
    mut stream: TcpStream,
    read_timeout: Duration,
    write_timeout: Duration,
    authorize: A,
    handle_http_rpc: H,
    handle_raw_line: R,
) -> std::io::Result<()>
where
    A: FnOnce(&HashMap<String, String>) -> Option<Ctx>,
    H: FnOnce(Ctx, &HashMap<String, String>, &Value) -> Option<Value>,
    R: FnOnce(&str) -> Value,
{
    let deadline = Instant::now() + read_timeout;
    let _ = stream.set_read_timeout(Some(read_timeout));
    let _ = stream.set_write_timeout(Some(write_timeout));

    let mut reader = BufReader::new(stream.try_clone()?);
    let Some(first_line) = read_bounded_line(&mut reader, MAX_HTTP_BODY_BYTES)? else {
        return write_http_response(
            &mut stream,
            "413 Payload Too Large",
            "application/json",
            br#"{"error":"payload too large"}"#,
            &[],
        );
    };
    if first_line.is_empty() {
        return Ok(());
    }

    // Protocollo interno raw JSON-line usato dagli shim stdio (evita falsi positivi se il payload contiene " HTTP/").
    if first_line.trim_start().starts_with('{') {
        let response = handle_raw_line(&first_line);
        let encoded = serde_json::to_string(&response).unwrap_or_else(|_| {
            r#"{"ok":false,"error":"errore di serializzazione risposta bridge"}"#.to_string()
        });
        stream.write_all(encoded.as_bytes())?;
        stream.write_all(b"\n")?;
        stream.flush()?;
        let _ = stream.shutdown(std::net::Shutdown::Write);
        return Ok(());
    }

    if is_http_request_line(&first_line) {
        if first_line.len() > MAX_HTTP_LINE_BYTES {
            return write_http_response(
                &mut stream,
                "414 URI Too Long",
                "application/json",
                br#"{"error":"request line too long"}"#,
                &[],
            );
        }
        return handle_http_request(
            stream,
            reader,
            &first_line,
            deadline,
            authorize,
            handle_http_rpc,
        );
    }

    write_http_response(
        &mut stream,
        "400 Bad Request",
        "application/json",
        br#"{"error":"invalid request"}"#,
        &[],
    )
}

fn handle_http_request<Ctx, A, H>(
    mut stream: TcpStream,
    mut reader: BufReader<TcpStream>,
    request_line: &str,
    deadline: Instant,
    authorize: A,
    handle_http_rpc: H,
) -> std::io::Result<()>
where
    A: FnOnce(&HashMap<String, String>) -> Option<Ctx>,
    H: FnOnce(Ctx, &HashMap<String, String>, &Value) -> Option<Value>,
{
    let mut parts = request_line.split_whitespace();
    let method = parts.next().unwrap_or("");
    let target = parts.next().unwrap_or("");
    let path_only = target.split('?').next().unwrap_or("");

    let mut headers: HashMap<String, String> = HashMap::new();
    let mut header_count = 0usize;

    loop {
        if !update_read_timeout_deadline(&stream, deadline) {
            return write_http_response(
                &mut stream,
                "408 Request Timeout",
                "application/json",
                br#"{"error":"request timeout"}"#,
                &[],
            );
        }
        let Some(line) = read_bounded_line(&mut reader, MAX_HTTP_LINE_BYTES)? else {
            return write_http_response(
                &mut stream,
                "431 Request Header Fields Too Large",
                "application/json",
                br#"{"error":"header line too large"}"#,
                &[],
            );
        };
        if line.is_empty() || line == "\r\n" || line == "\n" {
            break;
        }
        header_count += 1;
        if header_count > MAX_HTTP_HEADERS {
            return write_http_response(
                &mut stream,
                "431 Request Header Fields Too Large",
                "application/json",
                br#"{"error":"too many headers"}"#,
                &[],
            );
        }
        if let Some((k, v)) = line.split_once(':') {
            let key = k.trim().to_ascii_lowercase();
            let val = v.trim().to_string();
            if matches!(
                key.as_str(),
                "host" | "origin" | "authorization" | "content-length" | "transfer-encoding"
            ) && headers.contains_key(&key)
            {
                return write_http_response(
                    &mut stream,
                    "400 Bad Request",
                    "application/json",
                    br#"{"error":"duplicate header"}"#,
                    &[],
                );
            }
            headers.insert(key, val);
        }
    }

    if path_only != "/mcp" {
        return write_http_response(
            &mut stream,
            "404 Not Found",
            "application/json",
            br#"{"error":"not found"}"#,
            &[],
        );
    }

    if let Some(host) = headers.get("host") {
        if !is_valid_loopback_host(host) {
            return write_http_response(
                &mut stream,
                "403 Forbidden",
                "application/json",
                br#"{"error":"invalid host"}"#,
                &[],
            );
        }
    } else {
        return write_http_response(
            &mut stream,
            "400 Bad Request",
            "application/json",
            br#"{"error":"missing host"}"#,
            &[],
        );
    }

    if headers
        .get("origin")
        .is_some_and(|v| !v.trim().is_empty())
    {
        return write_http_response(
            &mut stream,
            "403 Forbidden",
            "application/json",
            br#"{"error":"origin not allowed"}"#,
            &[],
        );
    }

    if method == "OPTIONS" {
        return write_http_response(&mut stream, "204 No Content", "text/plain", b"", &[]);
    }

    if !matches!(method, "POST" | "GET" | "DELETE") {
        return write_http_response(
            &mut stream,
            "405 Method Not Allowed",
            "application/json",
            br#"{"error":"method not allowed"}"#,
            &[],
        );
    }

    let Some(auth_ctx) = authorize(&headers) else {
        return write_http_response(
            &mut stream,
            "401 Unauthorized",
            "application/json",
            br#"{"error":"unauthorized"}"#,
            &[],
        );
    };

    if method == "DELETE" {
        return write_http_response(&mut stream, "204 No Content", "text/plain", b"", &[]);
    }

    if method == "GET" {
        return write_http_response(
            &mut stream,
            "405 Method Not Allowed",
            "application/json",
            br#"{"error":"use POST for MCP JSON-RPC"}"#,
            &[],
        );
    }

    if !update_read_timeout_deadline(&stream, deadline) {
        return write_http_response(
            &mut stream,
            "408 Request Timeout",
            "application/json",
            br#"{"error":"request timeout"}"#,
            &[],
        );
    }

    let is_chunked = headers
        .get("transfer-encoding")
        .is_some_and(|v| v.to_ascii_lowercase().contains("chunked"));
    let body_buf = if is_chunked {
        match read_chunked_body(&mut reader, MAX_HTTP_BODY_BYTES) {
            Ok(b) => b,
            Err(status) => {
                return write_http_response(
                    &mut stream,
                    status,
                    "application/json",
                    br#"{"error":"invalid chunked body"}"#,
                    &[],
                );
            }
        }
    } else {
        let content_length: usize = match headers.get("content-length") {
            None => 0,
            Some(raw) => match raw.trim().parse::<usize>() {
                Ok(n) => n,
                Err(_) => {
                    return write_http_response(
                        &mut stream,
                        "400 Bad Request",
                        "application/json",
                        br#"{"error":"invalid content-length"}"#,
                        &[],
                    );
                }
            },
        };
        if content_length > MAX_HTTP_BODY_BYTES {
            return write_http_response(
                &mut stream,
                "413 Payload Too Large",
                "application/json",
                br#"{"error":"payload too large"}"#,
                &[],
            );
        }
        let mut buf = vec![0u8; content_length];
        if content_length > 0 {
            reader.read_exact(&mut buf)?;
        }
        buf
    };

    let Ok(msg) = serde_json::from_slice::<Value>(&body_buf) else {
        return write_http_response(
            &mut stream,
            "400 Bad Request",
            "application/json",
            br#"{"jsonrpc":"2.0","error":{"code":-32700,"message":"invalid JSON"}}"#,
            &[],
        );
    };

    match handle_http_rpc(auth_ctx, &headers, &msg) {
        Some(val) => {
            let encoded = serde_json::to_vec(&val).unwrap_or_default();
            write_http_response(&mut stream, "200 OK", "application/json", &encoded, &[])
        }
        None => write_http_response(&mut stream, "202 Accepted", "text/plain", b"", &[]),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn send_and_read(raw: &str) -> String {
        let (addr, shutdown) = spawn_loopback_listener("test bind", |stream| {
            let _ = serve_bridge_connection(
                stream,
                Duration::from_secs(2),
                Duration::from_secs(2),
                |_| Some(()),
                |_, _, _| Some(serde_json::json!({ "ok": true })),
                |line| serde_json::json!({ "raw": line.trim() }),
            );
        })
        .expect("listener");

        let mut client = TcpStream::connect(addr).expect("connect");
        client.write_all(raw.as_bytes()).expect("write");
        let _ = client.shutdown(std::net::Shutdown::Write);
        let mut resp = String::new();
        client.read_to_string(&mut resp).expect("read");
        shutdown.store(true, Ordering::Release);
        let _ = TcpStream::connect(addr);
        resp
    }

    #[test]
    fn raw_json_line_containing_http_marker_is_routed_as_json() {
        let payload = "{\"content\":\"GET /api HTTP/1.1\"}\n";
        let resp = send_and_read(payload);
        assert!(resp.contains(r#""raw":"#), "unexpected response: {resp}");
        assert!(resp.contains("HTTP/1.1"));
    }

    #[test]
    fn http_rejects_invalid_host_and_duplicate_origin() {
        let bad_host = send_and_read(
            "POST /mcp HTTP/1.1\r\nHost: evil.example\r\nContent-Length: 2\r\n\r\n{}",
        );
        assert!(bad_host.starts_with("HTTP/1.1 403 Forbidden"));

        let dup_origin = send_and_read(
            "POST /mcp HTTP/1.1\r\nHost: 127.0.0.1:8080\r\nOrigin: https://evil\r\nOrigin: \r\nContent-Length: 2\r\n\r\n{}",
        );
        assert!(dup_origin.starts_with("HTTP/1.1 400 Bad Request"));
    }

    #[test]
    fn chunked_body_rejects_too_many_trailers() {
        let mut req =
            String::from("POST /mcp HTTP/1.1\r\nHost: 127.0.0.1\r\nTransfer-Encoding: chunked\r\n\r\n0\r\n");
        for i in 0..(MAX_HTTP_HEADERS + 2) {
            req.push_str(&format!("X-T{i}: v\r\n"));
        }
        req.push_str("\r\n");
        let resp = send_and_read(&req);
        assert!(resp.starts_with("HTTP/1.1 431"));
    }
}
