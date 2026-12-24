//! Minecraft Java Edition status request with a bounded response.

use serde_json::{Value, json};
use std::{
    io::{self, Read, Write},
    net::{TcpStream, ToSocketAddrs},
    time::{Duration, Instant},
};

const MAX_PACKET: usize = 1024 * 1024;

fn write_varint(out: &mut Vec<u8>, mut number: usize) {
    loop {
        let low = (number & 127) as u8;
        number >>= 7;
        out.push(if number == 0 { low } else { low | 128 });
        if number == 0 {
            return;
        }
    }
}

fn read_varint(input: &mut impl Read) -> io::Result<usize> {
    let mut value = 0;
    for shift in (0..35).step_by(7) {
        let mut byte = [0];
        input.read_exact(&mut byte)?;
        value |= usize::from(byte[0] & 127) << shift;
        if byte[0] & 128 == 0 {
            return Ok(value);
        }
    }
    Err(io::Error::other("Invalid Minecraft status response"))
}

fn component(value: &Value, out: &mut String) {
    if let Some(text) = value.as_str() {
        out.push_str(text);
    } else {
        if let Some(text) = value["text"].as_str() {
            out.push_str(text);
        }
        if let Some(children) = value["extra"].as_array() {
            for child in children {
                component(child, out);
            }
        }
    }
}

fn plain(value: &Value) -> String {
    let mut content = String::new();
    component(value, &mut content);
    let mut chars = content.chars();
    let mut result = String::new();
    while let Some(c) = chars.next() {
        if c == '§' {
            chars.next();
        } else {
            result.push(c);
        }
    }
    result.trim().to_owned()
}

fn decode(payload: &[u8], latency: u128) -> Result<Value, Box<dyn std::error::Error>> {
    let mut body = payload;
    if read_varint(&mut body)? != 0 {
        return Err(io::Error::other("Unexpected status packet ID").into());
    }
    let length = read_varint(&mut body)?;
    if body.len() != length {
        return Err(io::Error::other("Invalid status payload length").into());
    }
    let data: Value = serde_json::from_slice(body)?;
    let players: Vec<_> = data["players"]["sample"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|p| plain(&p["name"]))
        .filter(|name| {
            (2..=16).contains(&name.len())
                && name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
        })
        .collect();
    Ok(json!({
        "online": data["players"]["online"].as_i64().unwrap_or_default(),
        "max": data["players"]["max"].as_i64().unwrap_or_default(),
        "players": players,
        "motd": plain(&data["description"]),
        "version": data["version"]["name"].as_str().unwrap_or_default(),
        "latency": latency
    }))
}

/// Request the status of an endpoint resolved by the desktop client.
pub fn run(host: &str, port: u16) -> Result<Value, Box<dyn std::error::Error>> {
    let started = Instant::now();
    let timeout = Duration::from_secs(4);
    let mut socket = None;
    for address in (host, port).to_socket_addrs()? {
        let remaining = timeout.saturating_sub(started.elapsed());
        if remaining.is_zero() {
            break;
        }
        if let Ok(connected) = TcpStream::connect_timeout(&address, remaining) {
            socket = Some(connected);
            break;
        }
    }
    let mut socket = socket.ok_or_else(|| io::Error::other("Minecraft server is unavailable"))?;
    socket.set_read_timeout(Some(timeout))?;
    socket.set_write_timeout(Some(timeout))?;
    let name = host.as_bytes();
    let mut hello = vec![0, 0];
    write_varint(&mut hello, name.len());
    hello.extend(name);
    hello.extend(port.to_be_bytes());
    hello.push(1);
    let mut request = Vec::new();
    write_varint(&mut request, hello.len());
    request.extend(hello);
    request.extend([1, 0]);
    socket.write_all(&request)?;
    let length = read_varint(&mut socket)?;
    if length > MAX_PACKET {
        return Err(io::Error::other("Minecraft status packet is too large").into());
    }
    let mut packet = vec![0; length];
    socket.read_exact(&mut packet)?;
    decode(&packet, started.elapsed().as_millis())
}
