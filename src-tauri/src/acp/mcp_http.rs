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
use std::time::Duration;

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
            loop {
                let Some(trailer) = read_bounded_line(reader, MAX_HTTP_LINE_BYTES)
                    .map_err(|_| "400 Bad Request")?
                else {
                    return Err("413 Payload Too Large");
                };
                if trailer.is_empty() || trailer == "\r\n" || trailer == "\n" {
                    break;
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
    stream.flush()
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

    if first_line.contains(" HTTP/") {
        if first_line.len() > MAX_HTTP_LINE_BYTES {
            return write_http_response(
                &mut stream,
                "414 URI Too Long",
                "application/json",
                br#"{"error":"request line too long"}"#,
                &[],
            );
        }
        return handle_http_request(stream, reader, &first_line, authorize, handle_http_rpc);
    }

    // Protocollo interno raw JSON-line usato dagli shim stdio.
    let response = handle_raw_line(&first_line);
    let encoded = serde_json::to_string(&response).unwrap_or_else(|_| {
        r#"{"ok":false,"error":"errore di serializzazione risposta bridge"}"#.to_string()
    });
    stream.write_all(encoded.as_bytes())?;
    stream.write_all(b"\n")?;
    stream.flush()
}

fn handle_http_request<Ctx, A, H>(
    mut stream: TcpStream,
    mut reader: BufReader<TcpStream>,
    request_line: &str,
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
            headers.insert(k.trim().to_ascii_lowercase(), v.trim().to_string());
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
