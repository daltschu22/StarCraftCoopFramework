//! One guest, authenticated TLS 1.3 over a user-selected private network.
use anyhow::{Context, Result, bail, ensure};
use base64::{Engine, prelude::BASE64_URL_SAFE_NO_PAD as B64};
use futures_util::{SinkExt, StreamExt};
use ring::{
    digest,
    rand::{SecureRandom, SystemRandom},
};
use serde_json::{Value, json};
use std::{
    net::{Ipv4Addr, SocketAddrV4},
    sync::Arc,
    time::Duration,
};
use subtle::ConstantTimeEq;
use tokio::{
    net::{TcpListener, TcpStream},
    time::timeout,
};
use tokio_rustls::{
    TlsAcceptor, TlsConnector, TlsStream,
    rustls::{
        self,
        client::{
            WebPkiServerVerifier,
            danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier},
        },
        pki_types::{CertificateDer, PrivatePkcs8KeyDer, ServerName, UnixTime},
    },
};
use tokio_tungstenite::{
    WebSocketStream, accept_hdr_async_with_config, client_async_with_config,
    tungstenite::{
        client::IntoClientRequest,
        handshake::server::{ErrorResponse, Request, Response},
        protocol::{Message, WebSocketConfig},
    },
};

const NAME: &str = "room.coop.invalid";
const TIMEOUT: Duration = Duration::from_secs(9);
pub type Wire = WebSocketStream<TlsStream<TcpStream>>;

pub fn private(ip: Ipv4Addr) -> bool {
    let [a, b, _, _] = ip.octets();
    ip == Ipv4Addr::LOCALHOST || ip.is_private() || (a == 100 && (64..=127).contains(&b))
}
pub fn interfaces() -> Vec<Value> {
    if_addrs::get_if_addrs()
        .unwrap_or_default()
        .into_iter()
        .filter_map(|i| {
            let std::net::IpAddr::V4(ip) = i.ip() else {
                return None;
            };
            if !private(ip) || ip.is_loopback() {
                return None;
            }
            Some(json!({"name":i.name,"ip":ip}))
        })
        .collect()
}
fn config() -> WebSocketConfig {
    WebSocketConfig::default()
        .max_message_size(Some(16384))
        .max_frame_size(Some(16384))
}
fn pin(cert: &[u8]) -> [u8; 32] {
    digest::digest(&digest::SHA256, cert)
        .as_ref()
        .try_into()
        .unwrap()
}

pub struct Invitation {
    pub addr: SocketAddrV4,
    ticket: [u8; 32],
    pin: [u8; 32],
}
impl Invitation {
    pub fn encode(&self) -> String {
        let mut buf = [0; 70];
        buf[..4].copy_from_slice(&self.addr.ip().octets());
        buf[4..6].copy_from_slice(&self.addr.port().to_be_bytes());
        buf[6..38].copy_from_slice(&self.ticket);
        buf[38..].copy_from_slice(&self.pin);
        format!("SC2-{}", B64.encode(buf))
    }
    pub fn parse(s: &str) -> Result<Self> {
        let s = s.trim();
        if s.starts_with("SC1C1~") {
            bail!("OLD_INVITE")
        }
        ensure!(s.len() == 98 && s.starts_with("SC2-"), "INVITE");
        let b: [u8; 70] = B64
            .decode(&s[4..])
            .context("INVITE")?
            .try_into()
            .ok()
            .context("INVITE")?;
        let ip = Ipv4Addr::new(b[0], b[1], b[2], b[3]);
        let port = u16::from_be_bytes([b[4], b[5]]);
        ensure!(private(ip) && port >= 1024, "INVITE");
        Ok(Self {
            addr: SocketAddrV4::new(ip, port),
            ticket: b[6..38].try_into()?,
            pin: b[38..].try_into()?,
        })
    }
}
// Let rustls verify the server's name, validity and handshake signature. The
// exact certificate in the invitation is this connection's only trust root.
#[derive(Debug)]
struct Pinned([u8; 32]);
impl ServerCertVerifier for Pinned {
    fn verify_server_cert(
        &self,
        cert: &CertificateDer<'_>,
        chain: &[CertificateDer<'_>],
        name: &ServerName<'_>,
        ocsp: &[u8],
        now: UnixTime,
    ) -> Result<ServerCertVerified, rustls::Error> {
        if !chain.is_empty() || pin(cert.as_ref()) != self.0 {
            return Err(rustls::Error::InvalidCertificate(
                rustls::CertificateError::UnknownIssuer,
            ));
        }
        let mut roots = rustls::RootCertStore::empty();
        roots.add(cert.clone().into_owned())?;
        let verifier = WebPkiServerVerifier::builder_with_provider(roots.into(), provider())
            .build()
            .map_err(|_| rustls::Error::General("Untrusted private room".into()))?;
        verifier.verify_server_cert(cert, chain, name, ocsp, now)
    }
    fn verify_tls12_signature(
        &self,
        _: &[u8],
        _: &CertificateDer<'_>,
        _: &rustls::DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, rustls::Error> {
        Err(rustls::Error::General("TLS 1.3 is required".into()))
    }
    fn verify_tls13_signature(
        &self,
        m: &[u8],
        cert: &CertificateDer<'_>,
        s: &rustls::DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, rustls::Error> {
        rustls::crypto::verify_tls13_signature(
            m,
            cert,
            s,
            &provider().signature_verification_algorithms,
        )
    }
    fn supported_verify_schemes(&self) -> Vec<rustls::SignatureScheme> {
        provider()
            .signature_verification_algorithms
            .supported_schemes()
    }
}
fn provider() -> Arc<rustls::crypto::CryptoProvider> {
    Arc::new(rustls::crypto::ring::default_provider())
}

pub struct Host {
    pub invite: Invitation,
    listener: TcpListener,
    tls: TlsAcceptor,
}
impl Host {
    pub async fn bind(ip: Ipv4Addr) -> Result<Self> {
        ensure!(private(ip), "Choose a private network on this PC");
        let listener = TcpListener::bind((ip, 0)).await?;
        let addr = SocketAddrV4::new(ip, listener.local_addr()?.port());
        let id = rcgen::generate_simple_self_signed(vec![NAME.into()])?;
        let cert = id.cert.der().clone();
        let mut ticket = [0; 32];
        SystemRandom::new()
            .fill(&mut ticket)
            .map_err(|_| anyhow::anyhow!("Could not create room"))?;
        let invite = Invitation {
            addr,
            ticket,
            pin: pin(cert.as_ref()),
        };
        let key = PrivatePkcs8KeyDer::from(id.signing_key.serialize_der());
        let config = rustls::ServerConfig::builder_with_provider(provider())
            .with_protocol_versions(&[&rustls::version::TLS13])?
            .with_no_client_auth()
            .with_single_cert(vec![cert], key.into())?;
        Ok(Self {
            listener,
            invite,
            tls: TlsAcceptor::from(Arc::new(config)),
        })
    }
    pub async fn accept(self) -> Result<Wire> {
        let mut tasks = tokio::task::JoinSet::new();
        loop {
            tokio::select! {
                attempt=tasks.join_next(),if !tasks.is_empty()=>{
                    if let Some(Ok(Ok(Ok(ws))))=attempt{return Ok(ws)}
                }
                stream=self.listener.accept(),if tasks.len()<6=>{
                    let (tcp,addr)=stream?;
                    if !matches!(addr.ip(),std::net::IpAddr::V4(ip) if private(ip)){continue}
                    let tls=self.tls.clone();
                    let ticket=self.invite.ticket;
                    tasks.spawn(timeout(TIMEOUT,async move{
                        tcp.set_nodelay(true)?;
                        let stream=TlsStream::Server(tls.accept(tcp).await?);
                        let callback=move |req:&Request,res:Response|->Result<Response,ErrorResponse>{
                            let expected=B64.encode(ticket);
                            if req.uri().path_and_query().is_some_and(|v|v.as_str()=="/campaign")
                                && !req.headers().contains_key("origin")
                                && req.headers().get_all("x-room-ticket").iter().count()==1
                                && req.headers().get("x-room-ticket").is_some_and(|v|bool::from(expected.as_bytes().ct_eq(v.as_bytes()))) {
                                Ok(res)
                            }else{Err(Response::builder().status(403).body(None).unwrap())}
                        };
                        let ws=accept_hdr_async_with_config(stream,callback,Some(config())).await?;
                        Ok::<_,anyhow::Error>(ws)
                    }));
                }
            }
        }
    }
}
pub async fn join(inv: &Invitation) -> Result<Wire> {
    timeout(TIMEOUT, async {
        let tcp = TcpStream::connect(inv.addr)
            .await
            .context("ROOM_UNREACHABLE")?;
        tcp.set_nodelay(true)?;
        let cfg = rustls::ClientConfig::builder_with_provider(provider())
            .with_protocol_versions(&[&rustls::version::TLS13])?
            .dangerous()
            .with_custom_certificate_verifier(Arc::new(Pinned(inv.pin)))
            .with_no_client_auth();
        let tls = TlsConnector::from(Arc::new(cfg))
            .connect(NAME.try_into()?, tcp)
            .await
            .context("ROOM_CERT")?;
        let mut request = format!("wss://{}/campaign", inv.addr).into_client_request()?;
        let mut header =
            tokio_tungstenite::tungstenite::http::HeaderValue::from_str(&B64.encode(inv.ticket))?;
        header.set_sensitive(true);
        request.headers_mut().insert("x-room-ticket", header);
        let (ws, _) = client_async_with_config(request, TlsStream::Client(tls), Some(config()))
            .await
            .context("ROOM_REJECTED")?;
        Ok(ws)
    })
    .await
    .context("ROOM_UNREACHABLE")?
}
pub(crate) async fn write(
    operation: impl Future<Output = tokio_tungstenite::tungstenite::Result<()>>,
) -> Result<()> {
    timeout(TIMEOUT, operation)
        .await
        .context("ROOM_TIMEOUT")??;
    Ok(())
}
pub async fn send(ws: &mut Wire, v: &Value) -> Result<()> {
    let text = serde_json::to_string(v)?;
    ensure!(text.len() <= 16384, "Oversized room message");
    write(ws.send(Message::Text(text.into()))).await
}
pub async fn receive(ws: &mut Wire) -> Result<Value> {
    loop {
        match ws.next().await.context("ROOM_CLOSED")?? {
            Message::Text(t) => return Ok(serde_json::from_str(&t)?),
            Message::Ping(_) => write(ws.flush()).await?,
            Message::Pong(_) => (),
            _ => bail!("ROOM_CLOSED"),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn pin_ticket_and_private_addresses() -> Result<()> {
        let host = Host::bind(Ipv4Addr::LOCALHOST).await?;
        let code = host.invite.encode();
        assert_eq!(code.len(), 98);
        let mut invite = Invitation::parse(&code)?;
        let wait = tokio::spawn(host.accept());
        invite.pin[0] ^= 1;
        assert_eq!(join(&invite).await.err().unwrap().to_string(), "ROOM_CERT");
        invite.pin[0] ^= 1;
        invite.ticket[0] ^= 1;
        assert_eq!(
            join(&invite).await.err().unwrap().to_string(),
            "ROOM_REJECTED"
        );
        invite.ticket[0] ^= 1;
        let mut guest = join(&invite).await?;
        let mut host = wait.await??;
        send(&mut guest, &json!({"type":"hello"})).await?;
        assert_eq!(receive(&mut host).await?["type"], "hello");
        assert!(join(&invite).await.is_err());
        invite.addr.set_ip(Ipv4Addr::new(8, 8, 8, 8));
        assert!(Invitation::parse(&invite.encode()).is_err());
        assert!(Invitation::parse("SC1C1~old").is_err());
        Ok(())
    }
}
