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
use rally_point_transport::{noq, quic};
use ring::rand::{SecureRandom, SystemRandom};
use ring::signature::{Ed25519KeyPair, KeyPair};
use serde_json::json;
use std::io::{IsTerminal, Write};
use std::net::Ipv4Addr;
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};
use tokio::io::AsyncReadExt;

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
    let private_overlay = u32::from(bind) >> 22 == u32::from(Ipv4Addr::new(100, 64, 0, 0)) >> 22;
    if command.as_deref() != Some("--pair")
        || args.next().is_some()
        || !(bind == Ipv4Addr::LOCALHOST || bind.is_private() || private_overlay)
    {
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
    // Closing the parent's stdin pipe ends the match and releases the UDP socket.
    let mut signal = [0_u8; 1];
    let _ = tokio::io::stdin().read(&mut signal).await;
    relay.abort();
}
