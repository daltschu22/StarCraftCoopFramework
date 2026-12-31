//! One private two-player session. Loopback unless a private interface is selected.
#![forbid(unsafe_code)]

use base64::prelude::{BASE64_STANDARD, Engine as _};
use rally_point_proto::control::{BufferBounds, TenantId};
use rally_point_proto::ids::{SessionId, SlotId};
use rally_point_proto::token::{
    ClientPublicKey, ExpiresAt, KeyId, SIGNATURE_LEN, Signature, SignedToken, TokenClaims,
};
use rally_point_relay::auth::Registry;
use rally_point_relay::config::self_signed_cert;
use rally_point_relay::consensus::{Authority, MakerSync};
use rally_point_relay::key::SessionKey;
use rally_point_relay::mesh::MeshState;
use rally_point_relay::server;
use rally_point_transport::{noq, quic, rustls};
use ring::rand::{SecureRandom, SystemRandom};
use ring::signature::{Ed25519KeyPair, KeyPair};
use serde_json::json;
use std::io::{IsTerminal, Write};
use std::net::{Ipv4Addr, SocketAddrV4};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tokio::io::{AsyncRead, AsyncReadExt};
use tokio::task::JoinHandle;

fn private(ip: Ipv4Addr) -> bool {
    let overlay = u32::from(ip) >> 22 == u32::from(Ipv4Addr::new(100, 64, 0, 0)) >> 22;
    ip == Ipv4Addr::LOCALHOST || ip.is_private() || overlay
}

// Use the game's QUIC stack, ALPN and pinned relay CA on the live match
// port. Stop before player authentication so neither game slot is taken.
async fn check_connection() -> Result<(), ()> {
    let mut input = Vec::new();
    tokio::io::stdin()
        .take(6144)
        .read_to_end(&mut input)
        .await
        .map_err(|_| ())?;
    let (addr, cert): (SocketAddrV4, String) = serde_json::from_slice(&input).map_err(|_| ())?;
    if !private(*addr.ip()) || addr.port() < 1024 || cert.len() > 4096 {
        return Err(());
    }
    let mut roots = rustls::RootCertStore::empty();
    let ca = BASE64_STANDARD.decode(cert).map_err(|_| ())?;
    roots.add(ca.into()).map_err(|_| ())?;
    let config = quic::client_config(roots).map_err(|_| ())?;
    let endpoint = noq::Endpoint::client((Ipv4Addr::UNSPECIFIED, 0).into()).map_err(|_| ())?;
    let connection = endpoint
        .connect_with(config, addr.into(), "localhost")
        .map_err(|_| ())?
        .await
        .map_err(|_| ())?;
    quic::verify_datagram_budget(&connection).map_err(|_| ())?;
    connection.close(0u32.into(), b"preflight");
    Ok(())
}

// The desktop monitors the process. A finished server, including a panicked
// task, must be visible to it even while the parent pipe is still open.
async fn wait_for_parent(mut input: impl AsyncRead + Unpin, mut relay: JoinHandle<()>) -> bool {
    let mut signal = [0_u8; 1];
    tokio::select! {
        _ = &mut relay => false,
        _ = input.read(&mut signal) => {
            relay.abort();
            let _ = relay.await;
            true
        }
    }
}

// Only the parent process receives this one-shot setup over its private pipe.
// No persistent signing key, saved client credentials, or external coordinator.
#[tokio::main(worker_threads = 2)]
async fn main() {
    if std::io::stdout().is_terminal() || std::io::stdin().is_terminal() {
        eprintln!("Start this relay through the co-op launcher.");
        std::process::exit(2);
    }
    let mut args = std::env::args().skip(1);
    let command = args.next();
    if command.as_deref() == Some("--check") {
        if args.next().is_some()
            || !matches!(
                tokio::time::timeout(Duration::from_secs(4), check_connection()).await,
                Ok(Ok(()))
            )
        {
            std::process::exit(1);
        }
        println!("connected");
        return;
    }
    if command.as_deref() == Some("--identity") {
        let identity = rcgen::generate_simple_self_signed(vec!["room.coop.invalid".to_string()])
            .expect("room certificate");
        let config = json!({
            "cert": identity.cert.pem(),
            "key": identity.signing_key.serialize_pem(),
        });
        println!("{config}");
        return;
    }
    let bind: Ipv4Addr = args
        .next()
        .unwrap_or_else(|| "127.0.0.1".into())
        .parse()
        .expect("expected an IPv4 interface");
    if command.as_deref() != Some("--pair") || args.next().is_some() || !private(bind) {
        eprintln!("Expected loopback or a private IPv4 address.");
        std::process::exit(2);
    }
    let rng = SystemRandom::new();
    let mut id = [0; 8];
    rng.fill(&mut id).unwrap();
    let session = SessionId(u64::from_le_bytes(id));
    let tenant = TenantId("coop-local".into());
    let kid = KeyId("local".into());
    let signing = Ed25519KeyPair::generate_pkcs8(&rng).unwrap();
    let signing = Ed25519KeyPair::from_pkcs8(signing.as_ref()).unwrap();
    let mut registry = Registry::new();
    registry.insert(
        kid.clone(),
        tenant.clone(),
        signing.public_key().as_ref().try_into().unwrap(),
    );
    let cert = self_signed_cert().unwrap();
    let config = quic::server_config(cert.chain, cert.key).unwrap();
    let endpoint = noq::Endpoint::server(config, (bind, 0).into()).unwrap();
    let addr = endpoint.local_addr().unwrap();
    let mesh = MeshState::default();
    let key = SessionKey {
        tenant: tenant.clone(),
        session,
    };
    let _ = mesh.session.decision_makers.sync_maker(
        &key,
        MakerSync {
            expected_slots: [SlotId(0), SlotId(1)].into_iter().collect(),
            homed_slots: [SlotId(0), SlotId(1)].into_iter().collect(),
            ..MakerSync::new(BufferBounds::new(2, 6).unwrap(), Authority::SelfRelay)
        },
    );
    let relay = tokio::spawn(server::serve(
        endpoint,
        Arc::new(registry),
        Arc::default(),
        mesh,
        None,
    ));
    let until = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_secs()
        + 600;
    let pair = [0, 1].map(|slot| {
        let private = Ed25519KeyPair::generate_pkcs8(&rng).unwrap();
        let player = Ed25519KeyPair::from_pkcs8(private.as_ref()).unwrap();
        let claims = TokenClaims::new(
            tenant.clone(),
            session,
            SlotId(slot),
            ExpiresAt(until),
            ClientPublicKey(player.public_key().as_ref().try_into().unwrap()),
        );
        let mut token = SignedToken::from_parts(kid.clone(), claims, Signature([0; SIGNATURE_LEN]));
        let mut message = Vec::new();
        token.signed_message(&mut message).unwrap();
        token.signature = Signature(signing.sign(&message).as_ref().try_into().unwrap());
        json!({
            "token": BASE64_STANDARD.encode(token.encode().unwrap()),
            "clientPrivateKey": BASE64_STANDARD.encode(private.as_ref()),
            "homeRelay": {
                "relayId": 1, "addrs": [addr.to_string()], "serverName": "localhost",
                "cert": BASE64_STANDARD.encode(cert.ca.as_ref())
            },
            "roster": [
                {"slot": 0, "userId": 1001, "homeRelayId": 1},
                {"slot": 1, "userId": 1002, "homeRelayId": 1}
            ],
            "initialBufferTurns": 2, "rollback": false
        })
    });
    println!("{}", serde_json::to_string(&pair).unwrap());
    std::io::stdout().flush().unwrap();
    if !wait_for_parent(tokio::io::stdin(), relay).await {
        // A pending Tokio stdin read can otherwise block runtime shutdown.
        std::process::exit(1);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn server_exit_or_panic_ends_the_wait_with_the_parent_still_connected() {
        for panic in [false, true] {
            let (_parent, input) = tokio::io::duplex(1);
            let task = tokio::spawn(async move {
                assert!(!panic, "simulated relay failure");
            });
            let closed = tokio::time::timeout(Duration::from_secs(2), wait_for_parent(input, task))
                .await
                .unwrap();
            assert!(!closed);
        }
    }

    #[tokio::test]
    async fn closing_the_parent_pipe_stops_the_server_normally() {
        let task = tokio::spawn(std::future::pending());
        let handle = task.abort_handle();
        assert!(wait_for_parent(tokio::io::empty(), task).await);
        assert!(handle.is_finished());
    }
}
