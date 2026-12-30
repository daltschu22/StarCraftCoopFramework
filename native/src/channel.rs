//! The desktop sends local commands over pipes. A peer can only supply
//! room messages. It cannot invoke a local operation or select a program.
use anyhow::{Context, Result, bail, ensure};
use coop_desktop::{
    network::{Credentials, Link},
    preflight::{Guest, Host, Phase},
    room,
};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    io::{self, BufRead},
    net::Ipv4Addr,
    path::Path,
    time::Duration,
};
use tokio::sync::mpsc;
use uuid::Uuid;

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "camelCase", deny_unknown_fields)]
enum Command {
    Host { ip: Ipv4Addr },
    Join { invite: String },
    Check { start: bool },
    Send { message: Value },
    Release { check: Uuid },
    Close { code: String },
}

fn error_code(error: &anyhow::Error) -> &'static str {
    let text = error.to_string();
    [
        "INVITE",
        "OLD_INVITE",
        "ROOM_UNREACHABLE",
        "ROOM_CERT",
        "ROOM_REJECTED",
        "HOST_RELAY",
        "ROOM_RELAY",
        "NETWORK_TIMEOUT",
        "RELAY_STOPPED",
        "ROOM_TIMEOUT",
        "VERSION",
        "PROFILE",
        "PLAYER_PAIR",
        "ROOM_UNAVAILABLE",
    ]
    .into_iter()
    .find(|code| *code == text)
    .unwrap_or("ROOM_CLOSED")
}

pub fn failure(error: &anyhow::Error) {
    println!("{}", json!({"event":"failure","code":error_code(error)}));
}

async fn connect(first: Command) -> Result<(Link, Ipv4Addr, bool)> {
    match first {
        Command::Host { ip } => {
            let server = room::Host::bind(ip).await.context("ROOM_UNAVAILABLE")?;
            println!(
                "{}",
                json!({"event":"hosting","invite":server.invite.encode()})
            );
            Ok((Link::new(server.accept().await?), ip, true))
        }
        Command::Join { invite } => {
            let invitation = room::Invitation::parse(&invite)?;
            let wire = room::join(&invitation).await?;
            Ok((Link::new(wire), *invitation.addr.ip(), false))
        }
        _ => bail!("Missing room mode"),
    }
}

fn phase(start: bool) -> Phase {
    if start { Phase::Launch } else { Phase::Entry }
}

enum Input {
    Local(Command),
    Peer(Value),
}

fn next_sequence(sequence: u32) -> Result<u32> {
    sequence.checked_add(1).context("Invalid round")
}

async fn pump(
    link: &mut Link,
    ip: Ipv4Addr,
    hosting: bool,
    program: &Path,
    input: &mut mpsc::Receiver<Command>,
) -> Result<()> {
    let mut host = Host::default();
    let mut sequence = 0;
    let mut active = None;
    let mut target: Option<Guest> = None;
    let mut peer = None;
    let mut monitor = tokio::time::interval(Duration::from_secs(1));
    println!("{}", json!({"event": "connected"}));
    loop {
        let event = tokio::select! {
            _ = monitor.tick(), if hosting => {
                host.check_process()?;
                continue;
            }
            // The stdin reader sends the close reason, then drops its sender.
            // Leave shutdown to the outer select so EOF can't win the race
            // and replace a specific rejection with an empty close frame.
            Some(command) = input.recv() => Input::Local(command),
            incoming = link.receive() => Input::Peer(incoming?),
        };
        match event {
            Input::Local(Command::Check { start }) if hosting => {
                sequence = next_sequence(sequence)?;
                link.send(json!({"type": "networkCheck", "sequence": sequence, "start": start}))
                    .await?;
                let ok = host
                    .check(link, program, ip, sequence, phase(start))
                    .await?;
                active = Some(ok.check);
                peer = start.then(|| (ok.check, ok.relay.pair[1].clone()));
                println!(
                    "{}",
                    json!({
                        "event": "verified", "start": start, "check": ok.check, "room": ok.via_room,
                        "slot": start.then_some(&ok.relay.pair[0])
                    })
                );
            }
            Input::Local(Command::Send { mut message }) => {
                if message["type"] == "start" {
                    let (check, slot) = peer.take().context("Missing relay check")?;
                    ensure!(
                        hosting && message["check"] == check.to_string(),
                        "Wrong relay check"
                    );
                    message["slot"] = json!(slot);
                }
                link.send(message).await?;
            }
            Input::Local(Command::Release { check }) => {
                // A guest may already have accepted the next network check
                // while its desktop was finishing the previous result.
                if active == Some(check) {
                    link.reset().await?;
                    host.release();
                    active = None;
                    target = None;
                    peer = None;
                }
            }
            Input::Local(_) => bail!("Unexpected room command"),
            Input::Peer(mut message) => {
                match message["type"].as_str() {
                    Some("networkCheck") if !hosting => {
                        let start = message["start"].as_bool().context("Missing phase")?;
                        sequence = next_sequence(sequence)?;
                        ensure!(message["sequence"] == sequence, "Unexpected check sequence");
                        println!("{}", json!({"event": "network", "start": start}));
                        let ok = Guest::check(link, program, ip, sequence, phase(start)).await?;
                        active = Some(ok.check);
                        println!(
                            "{}",
                            json!({
                                "event": "verified", "start": start, "check": ok.check, "room": ok.local_port.is_some()
                            })
                        );
                        target = start.then_some(ok);
                        continue;
                    }
                    Some("start") if !hosting => {
                        let ok = target.take().context("Missing relay check")?;
                        let mut slot: Credentials = serde_json::from_value(message["slot"].take())?;
                        slot.verify(ip)?;
                        ensure!(
                            message["check"] == ok.check.to_string()
                                && ok.endpoint == slot.home_relay,
                            "The relay changed after verification"
                        );
                        if let Some(port) = ok.local_port {
                            link.release_probe().await?;
                            slot.home_relay.addrs =
                                [std::net::SocketAddrV4::new(Ipv4Addr::LOCALHOST, port)];
                        }
                        message["slot"] = json!(slot);
                    }
                    Some("peerClose") => {
                        println!(
                            "{}",
                            json!({"event": "failure", "peer": true, "code": message["code"]})
                        );
                        return Ok(());
                    }
                    Some("probe" | "probed" | "networkCheck" | "start") | None => {
                        bail!("Unexpected network message")
                    }
                    _ => (),
                }
                println!("{}", json!({"event": "message", "message": message}));
            }
        }
    }
}

#[tokio::main(flavor = "current_thread")]
pub async fn run() -> Result<()> {
    let program = std::env::current_exe()?.with_file_name("coop-loopback.exe");
    let (tx, mut input) = mpsc::channel(32);
    let (stop, mut closed) = tokio::sync::oneshot::channel();
    // A blocked read on a Tokio stdin worker would keep the runtime alive
    // after the remote peer disconnected. This reader can exit with us.
    std::thread::spawn(move || {
        for line in io::stdin().lock().lines().map_while(Result::ok) {
            match serde_json::from_str::<Command>(&line) {
                Ok(Command::Close { code }) => {
                    let _ = stop.send(code);
                    return;
                }
                Ok(command) => {
                    if tx.blocking_send(command).is_err() {
                        return;
                    }
                }
                Err(_) => break,
            }
        }
        let _ = stop.send(String::new());
    });
    let Some(first) = input.recv().await else {
        return Ok(());
    };
    let (mut link, ip, hosting) = tokio::select! {
        result = connect(first) => result?,
        _ = &mut closed => return Ok(()),
    };
    let outcome = tokio::select! {
        result = pump(&mut link, ip, hosting, &program, &mut input) => result.map(|_| String::new()),
        code = closed => Ok(code.unwrap_or_default()),
    };
    let reason = match &outcome {
        Ok(code) => code.as_str(),
        Err(e) => error_code(e),
    };
    link.close(reason).await;
    outcome.map(|_| ())
}
