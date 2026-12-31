//! Run the existing game relay and preflight its actual endpoint.
//! The guest can only talk to the IP in the authenticated invitation.
use crate::room::{self, Wire};
use anyhow::{Context, Result, bail, ensure};
use base64::{Engine, prelude::BASE64_STANDARD};
use futures_util::{SinkExt, StreamExt};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    net::{Ipv4Addr, SocketAddrV4},
    path::Path,
    process::Stdio,
    sync::{Arc, OnceLock},
    time::Duration,
};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    net::UdpSocket,
    process::{Child, Command},
    sync::mpsc,
    task::JoinHandle,
    time::{Instant, timeout},
};
use tokio_tungstenite::tungstenite::{
    Message,
    protocol::{CloseFrame, frame::coding::CloseCode},
};
use uuid::Uuid;

const LOCAL: Ipv4Addr = Ipv4Addr::LOCALHOST;
const WAIT: Duration = Duration::from_secs(12);
#[derive(Serialize, Deserialize, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Endpoint {
    pub relay_id: u32,
    pub server_name: String,
    pub cert: String,
    pub addrs: [SocketAddrV4; 1],
}
fn encoded(s: &str) -> bool {
    !s.is_empty() && s.len() <= 4096 && BASE64_STANDARD.decode(s).is_ok()
}
impl Endpoint {
    pub fn check(&self, host: Ipv4Addr) -> Result<()> {
        ensure!(
            room::private(host)
                && self.addrs[0].ip() == &host
                && self.addrs[0].port() >= 1024
                && self.server_name == "localhost"
                && self.relay_id == 1
                && encoded(&self.cert),
            "Unexpected private relay address"
        );
        Ok(())
    }
    pub async fn probe(&self, program: &Path, ip: Ipv4Addr, local: Option<u16>) -> Result<bool> {
        self.check(ip)?;
        let target = local
            .map(|p| SocketAddrV4::new(LOCAL, p))
            .unwrap_or(self.addrs[0]);
        let mut child = helper(program).arg("--check").spawn()?;
        let mut input = child.stdin.take().context("RELAY_STOPPED")?;
        input
            .write_all(&serde_json::to_vec(&(target, &self.cert))?)
            .await?;
        drop(input);
        let out = timeout(WAIT, child.wait_with_output()).await??;
        Ok(out.status.success() && out.stdout.starts_with(b"connected"))
    }
}
fn helper(path: &Path) -> Command {
    let mut cmd = Command::new(path);
    #[cfg(windows)]
    cmd.creation_flags(0x08000000);
    cmd.stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true);
    cmd
}
#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Credentials {
    token: String,
    client_private_key: String,
    roster: Value,
    pub home_relay: Endpoint,
    rollback: bool,
    initial_buffer_turns: u8,
}
impl Credentials {
    pub fn verify(&mut self, ip: Ipv4Addr) -> Result<()> {
        self.home_relay.check(ip)?;
        ensure!(
            !self.rollback
                && encoded(&self.token)
                && encoded(&self.client_private_key)
                && self.roster
                    == json!([{"slot":0,"userId":1001,"homeRelayId":1},{"slot":1,"userId":1002,"homeRelayId":1}]),
            "Invalid private match"
        );
        self.initial_buffer_turns = if ip == LOCAL { 2 } else { 4 };
        Ok(())
    }
}
pub struct Relay {
    child: Child,
    created: Instant,
    pub pair: [Credentials; 2],
}
impl Relay {
    pub async fn start(program: &Path, ip: Ipv4Addr) -> Result<Self> {
        ensure!(room::private(ip), "Choose a private network on this PC");
        let mut child = helper(program).arg("--pair").arg(ip.to_string()).spawn()?;
        let mut s = String::new();
        let mut lines = BufReader::new(child.stdout.take().context("RELAY_STOPPED")?);
        timeout(WAIT, lines.read_line(&mut s)).await??;
        let mut pair: [Credentials; 2] = serde_json::from_str(&s).context("RELAY_STOPPED")?;
        for item in &mut pair {
            item.verify(ip)?;
        }
        ensure!(
            pair[0].home_relay == pair[1].home_relay,
            "Inconsistent relay"
        );
        Ok(Self {
            child,
            created: Instant::now(),
            pair,
        })
    }
    pub fn expired(&mut self) -> Result<bool> {
        ensure!(self.child.try_wait()?.is_none(), "RELAY_STOPPED");
        Ok(self.created.elapsed() > Duration::from_secs(420))
    }
}
struct Route {
    socket: UdpSocket,
    tag: Uuid,
    host: bool,
    client: Option<u16>,
}
impl Route {
    async fn new(id: Uuid, target: Option<&Relay>) -> Result<Self> {
        let host = target.is_some();
        let socket = UdpSocket::bind((if host { Ipv4Addr::UNSPECIFIED } else { LOCAL }, 0)).await?;
        if let Some(own) = target {
            socket.connect(own.pair[0].home_relay.addrs[0]).await?;
        }
        Ok(Self {
            socket,
            tag: id,
            host,
            client: None,
        })
    }
    async fn deliver(&self, bytes: &[u8]) -> Result<()> {
        if !(17..=8208).contains(&bytes.len()) || !bytes.starts_with(self.tag.as_bytes()) {
            return Ok(());
        }
        if self.host {
            self.socket.send(&bytes[16..]).await?;
        } else if let Some(port) = self.client {
            if let Err(error) = self.socket.send_to(&bytes[16..], (LOCAL, port)).await
                && !Self::expired_probe(&error)
            {
                return Err(error.into());
            }
        }
        Ok(())
    }
    async fn read(&mut self, buf: &mut [u8]) -> Result<Option<Message>> {
        let (n, addr) = match self.socket.recv_from(&mut buf[16..]).await {
            Ok(pair) => pair,
            Err(error) if !self.host && Self::expired_probe(&error) => return Ok(None),
            Err(error) => return Err(error.into()),
        };
        if !(1..=8192).contains(&n) {
            return Ok(None);
        }
        if !self.host {
            if addr.ip() != LOCAL || addr.port() < 1024 {
                return Ok(None);
            }
            if self.client.is_none() && n >= 1200 && buf[16] & 0xc0 == 0xc0 {
                self.client = Some(addr.port())
            }
            if self.client != Some(addr.port()) {
                return Ok(None);
            }
        }
        buf[..16].copy_from_slice(self.tag.as_bytes());
        Ok(Some(Message::Binary(buf[..16 + n].to_vec().into())))
    }
    // Windows reports the ICMP reply to a final datagram on the *next*
    // UDP operation after the one-shot loopback probe has exited. Do not
    // tear down the control channel or reassign the guest's game port.
    fn expired_probe(error: &std::io::Error) -> bool {
        matches!(
            error.kind(),
            std::io::ErrorKind::ConnectionReset | std::io::ErrorKind::ConnectionRefused
        )
    }
}
enum Out {
    Text(Value),
    Route(Option<Route>),
    Release,
    Close(String),
}
/// Bounded control queues keep UDP preflight alive even while the desktop
/// waits on a helper. Each probe replaces the previous datagram route.
pub struct Link {
    tx: mpsc::Sender<Out>,
    rx: mpsc::Receiver<Value>,
    task: JoinHandle<()>,
    failure: Arc<OnceLock<String>>,
}
impl Link {
    pub fn new(ws: Wire) -> Self {
        let (tx, mut commands) = mpsc::channel(32);
        let (events, rx) = mpsc::channel(64);
        let failure = Arc::new(OnceLock::new());
        let cause = failure.clone();
        let task = tokio::spawn(async move {
            // Publish the cause before dropping either channel. A local
            // command can notice the shutdown before receive() does.
            if let Err(error) = pump(ws, &mut commands, &events).await {
                let _ = cause.set(error.to_string());
            }
        });
        Self {
            tx,
            rx,
            task,
            failure,
        }
    }
    fn closed(&self) -> anyhow::Error {
        anyhow::anyhow!(
            "{}",
            self.failure.get().map_or("ROOM_CLOSED", String::as_str)
        )
    }
    async fn post(&self, item: Out) -> Result<()> {
        timeout(WAIT, self.tx.send(item))
            .await
            .context("ROOM_TIMEOUT")?
            .map_err(|_| self.closed())
    }
    pub async fn send(&self, v: Value) -> Result<()> {
        self.post(Out::Text(v)).await
    }
    pub async fn receive(&mut self) -> Result<Value> {
        self.rx.recv().await.ok_or_else(|| self.closed())
    }
    pub async fn route(&self, id: Uuid, relay: Option<&Relay>) -> Result<u16> {
        let route = Route::new(id, relay).await?;
        let port = route.socket.local_addr()?.port();
        self.post(Out::Route(Some(route))).await?;
        Ok(port)
    }
    pub async fn reset(&self) -> Result<()> {
        self.post(Out::Route(None)).await
    }
    pub async fn release_probe(&self) -> Result<()> {
        self.post(Out::Release).await
    }
    pub async fn close(mut self, code: &str) {
        let _ = timeout(Duration::from_secs(1), async {
            let _ = self.tx.send(Out::Close(code.to_owned())).await;
            let _ = (&mut self.task).await;
        })
        .await;
    }
}
impl Drop for Link {
    fn drop(&mut self) {
        self.task.abort()
    }
}
async fn pump(
    mut ws: Wire,
    commands: &mut mpsc::Receiver<Out>,
    events: &mpsc::Sender<Value>,
) -> Result<()> {
    let mut route: Option<Route> = None;
    let mut alive = true;
    let mut heartbeat = tokio::time::interval(Duration::from_secs(15));
    heartbeat.tick().await;
    let mut buf = vec![0; 65552];
    loop {
        tokio::select! {
            cmd=commands.recv()=>match cmd {
                Some(Out::Text(v))=>room::send(&mut ws,&v).await?,
                Some(Out::Route(r))=>route=r,
                Some(Out::Release)=>if let Some(r)=&mut route{r.client=None},
                Some(Out::Close(code))=>{
                    let frame=(!code.is_empty()).then(||CloseFrame{code:CloseCode::Library(4000),reason:code.into()});
                    room::write(ws.close(frame)).await?;
                    return Ok(())
                }
                None=>return Ok(())
            },
            item=ws.next()=>match item.context("ROOM_CLOSED")?? {
                Message::Text(s)=>{
                    let v:Value=serde_json::from_str(&s)?;
                    ensure!(v["type"]!="peerClose","Invalid control message");
                    timeout(WAIT, events.send(v)).await.context("ROOM_TIMEOUT")??;
                }
                Message::Binary(bytes)=>if let Some(r)=&route{
                    timeout(WAIT, r.deliver(&bytes)).await.context("ROOM_TIMEOUT")??;
                },
                Message::Ping(_)=>room::write(ws.flush()).await?,
                Message::Pong(_)=>alive=true,
                Message::Close(Some(c)) if u16::from(c.code)==4000=>{
                    let reason = json!({"type":"peerClose","code":c.reason.as_str()});
                    timeout(WAIT, events.send(reason)).await.context("ROOM_TIMEOUT")??;
                    return Ok(());
                }
                _=>bail!("ROOM_CLOSED"),
            },
            datagram=async {match &mut route{Some(r)=>r.read(&mut buf).await,None=>std::future::pending().await}}=>{
                if let Some(data)=datagram?{room::write(ws.send(data)).await?;}
            },
            _=heartbeat.tick()=>{
                ensure!(alive,"ROOM_TIMEOUT");alive=false;
                room::write(ws.send(Message::Ping(Default::default()))).await?;
            }
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;

    async fn pair() -> Result<(Wire, Wire)> {
        let host = room::Host::bind(LOCAL).await?;
        let invite = room::Invitation::parse(&host.invite.encode())?;
        tokio::try_join!(host.accept(), room::join(&invite))
    }

    #[tokio::test]
    async fn silent_peer_preserves_timeout_for_reads_and_writes() -> Result<()> {
        let (ws, _silent) = pair().await?;
        tokio::time::pause();
        let mut link = Link::new(ws);
        let error = timeout(Duration::from_secs(35), link.receive())
            .await?
            .unwrap_err();
        assert_eq!(error.to_string(), "ROOM_TIMEOUT");
        assert_eq!(link.reset().await.unwrap_err().to_string(), "ROOM_TIMEOUT");
        link.close("").await;
        Ok(())
    }

    #[tokio::test(start_paused = true)]
    async fn stalled_socket_write_has_a_deadline() {
        let error = room::write(std::future::pending()).await.unwrap_err();
        assert_eq!(error.to_string(), "ROOM_TIMEOUT");
    }

    #[tokio::test]
    async fn delayed_reader_gets_queued_messages_and_the_peer_close_reason() -> Result<()> {
        let (a, b) = pair().await?;
        let (a, mut b) = (Link::new(a), Link::new(b));
        for i in 0..80 {
            a.send(json!({"sequence":i})).await?;
        }
        a.close("ROOM_TIMEOUT").await;
        for i in 0..80 {
            assert_eq!(b.receive().await?["sequence"], i);
        }
        assert_eq!(
            b.receive().await?,
            json!({"type":"peerClose","code":"ROOM_TIMEOUT"})
        );
        assert_eq!(b.receive().await.unwrap_err().to_string(), "ROOM_CLOSED");
        Ok(())
    }

    #[tokio::test]
    #[ignore = "requires compiled local relay"]
    async fn quic_before_and_after_room_route_change() -> Result<()> {
        let path = Path::new("../relay/target/x86_64-pc-windows-msvc/release/coop-loopback.exe")
            .canonicalize()?;
        let room = room::Host::bind(LOCAL).await?;
        let code = room::Invitation::parse(&room.invite.encode())?;
        let (a, b) = tokio::try_join!(room.accept(), room::join(&code))?;
        let (a, mut b) = (Link::new(a), Link::new(b));
        let relay = Relay::start(&path, LOCAL).await?;
        let endpoint = &relay.pair[0].home_relay;
        assert!(endpoint.probe(&path, LOCAL, None).await?);
        assert!(endpoint.check(Ipv4Addr::new(10, 0, 0, 9)).is_err());
        for i in 0..2 {
            let id = Uuid::new_v4();
            a.route(id, Some(&relay)).await?;
            let port = b.route(id, None).await?;
            assert!(endpoint.probe(&path, LOCAL, Some(port)).await?);
            b.release_probe()
                .await
                .context("releasing the guest probe")?;
            a.send(json!({"test":i})).await?;
            assert_eq!(timeout(WAIT, b.receive()).await??["test"], i);
        }
        a.close("VERSION").await;
        assert_eq!(
            b.receive().await.context("reading version close reason")?["code"],
            "VERSION"
        );
        Ok(())
    }
}
