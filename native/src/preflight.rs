//! Two-player connection checks. The caller owns game mode, content and save policy.
//! Check on entry and again immediately before play. Drop the session on error.
use crate::network::{Endpoint, Link, Relay};
use anyhow::{Context, Result, bail, ensure};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{net::Ipv4Addr, path::Path, time::Duration};
use tokio::time::timeout;
use uuid::Uuid;

const LIMIT: Duration = Duration::from_secs(30);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Phase {
    Entry,
    Launch,
}

#[derive(Deserialize)]
#[serde(tag = "type", deny_unknown_fields)]
enum Message {
    #[serde(rename = "probe")]
    Probe {
        check: Uuid,
        round: u32,
        start: bool,
        room: bool,
        relay: Endpoint,
    },
    #[serde(rename = "probed")]
    Probed { check: Uuid, round: u32, ok: bool },
    #[serde(rename = "peerClose")]
    Close { code: String },
}

async fn next(link: &mut Link) -> Result<Message> {
    let data: Value = link.receive().await?;
    match serde_json::from_value(data).context("Unexpected connection check")? {
        Message::Close { code } => bail!(match code.as_str() {
            "VERSION" => "VERSION",
            "PROFILE" => "PROFILE",
            "PLAYER_PAIR" => "PLAYER_PAIR",
            "ROOM_RELAY" => "ROOM_RELAY",
            "HOST_RELAY" => "HOST_RELAY",
            "RELAY_STOPPED" => "RELAY_STOPPED",
            "NETWORK_TIMEOUT" => "NETWORK_TIMEOUT",
            "ROOM_TIMEOUT" => "ROOM_TIMEOUT",
            _ => "ROOM_CLOSED",
        }),
        msg => Ok(msg),
    }
}

#[derive(Default)]
pub struct Host {
    relay: Option<Relay>,
    via_room: bool,
}

pub struct Verified<'a> {
    pub check: Uuid,
    pub via_room: bool,
    pub relay: &'a Relay,
}

impl Host {
    pub fn release(&mut self) {
        self.relay = None;
    }

    pub fn check_process(&mut self) -> Result<()> {
        if let Some(relay) = &mut self.relay {
            relay.expired()?;
        }
        Ok(())
    }

    pub async fn check(
        &mut self,
        link: &mut Link,
        program: &Path,
        ip: Ipv4Addr,
        round: u32,
        phase: Phase,
    ) -> Result<Verified<'_>> {
        let start = phase == Phase::Launch;
        let renew = match &mut self.relay {
            Some(relay) => relay.expired()? || relay.pair[0].home_relay.addrs[0].ip() != &ip,
            None => true,
        };
        if renew {
            self.relay = Some(Relay::start(program, ip).await.context("HOST_RELAY")?);
        }
        let relay = self.relay.as_ref().context("HOST_RELAY")?;
        let endpoint = &relay.pair[0].home_relay;
        loop {
            let room = self.via_room;
            let check = Uuid::new_v4();
            let ok = timeout(LIMIT, async {
                if room {
                    link.route(check, Some(relay)).await?;
                } else {
                    link.reset().await?;
                }
                link.send(json!({"type":"probe","round":round,"check":check,"start":start,"room":room,"relay":endpoint})).await?;
                ensure!(endpoint.probe(program, ip, None).await.context("HOST_RELAY")?, "HOST_RELAY");
                match next(link).await? {
                    Message::Probed { check: nonce, round: n, ok } if nonce == check && n == round => Ok(ok),
                    _ => bail!("Unexpected relay reply"),
                }
            }).await.context("NETWORK_TIMEOUT")??;
            if ok {
                return Ok(Verified {
                    check,
                    via_room: room,
                    relay,
                });
            }
            ensure!(!room, "ROOM_RELAY");
            self.via_room = true;
        }
    }
}

pub struct Guest {
    pub check: Uuid,
    pub endpoint: Endpoint,
    pub local_port: Option<u16>,
}

impl Guest {
    pub async fn check(
        link: &mut Link,
        program: &Path,
        ip: Ipv4Addr,
        round: u32,
        phase: Phase,
    ) -> Result<Self> {
        Self::run(link, program, ip, round, phase, |_, _| false).await
    }

    async fn run(
        link: &mut Link,
        program: &Path,
        ip: Ipv4Addr,
        round: u32,
        phase: Phase,
        unavailable: impl Fn(&Endpoint, Option<u16>) -> bool,
    ) -> Result<Self> {
        let mut retry = None;
        loop {
            let Message::Probe {
                check,
                round: n,
                start,
                room,
                relay,
            } = timeout(LIMIT, next(link))
                .await
                .context("NETWORK_TIMEOUT")??
            else {
                bail!("Expected a relay check")
            };
            ensure!(
                n == round && start == (phase == Phase::Launch) && check.get_version_num() == 4,
                "Unexpected relay check"
            );
            if let Some((last, endpoint)) = retry {
                ensure!(
                    room && last != check && endpoint == relay,
                    "Unexpected relay retry"
                );
            }
            relay.check(ip)?;
            let local_port = if room {
                Some(link.route(check, None).await?)
            } else {
                link.reset().await?;
                None
            };
            let ok =
                !unavailable(&relay, local_port) && relay.probe(program, ip, local_port).await?;
            link.send(json!({"type":"probed","round":round,"check":check,"ok":ok}))
                .await?;
            if ok {
                return Ok(Self {
                    check,
                    endpoint: relay,
                    local_port,
                });
            }
            ensure!(!room, "ROOM_RELAY");
            retry = Some((check, relay));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::room;
    const IP: Ipv4Addr = Ipv4Addr::LOCALHOST;

    async fn pair() -> Result<(Link, Link)> {
        let host = room::Host::bind(IP).await?;
        let invite = room::Invitation::parse(&host.invite.encode())?;
        let (a, b) = tokio::try_join!(host.accept(), room::join(&invite))?;
        Ok((Link::new(a), Link::new(b)))
    }

    #[tokio::test]
    async fn peer_timeout_survives_preflight() -> Result<()> {
        let (a, mut b) = pair().await?;
        a.close("ROOM_TIMEOUT").await;
        let error = Guest::check(&mut b, Path::new("no-helper"), IP, 1, Phase::Entry)
            .await
            .err()
            .unwrap();
        assert_eq!(error.to_string(), "ROOM_TIMEOUT");
        Ok(())
    }

    #[tokio::test]
    async fn guest_rejects_stale_round_and_reports_version() -> Result<()> {
        let (a, mut b) = pair().await?;
        let path = Path::new("no-helper");
        a.send(json!({"type":"probe","check":Uuid::new_v4(),"round":0,"start":false,"room":false,
            "relay":{"relayId":1,"serverName":"localhost","cert":"YQ==","addrs":["127.0.0.1:5555"]}})).await?;
        assert_eq!(
            Guest::check(&mut b, path, IP, 1, Phase::Entry)
                .await
                .err()
                .unwrap()
                .to_string(),
            "Unexpected relay check"
        );
        a.close("VERSION").await;
        assert_eq!(
            Guest::check(&mut b, path, IP, 0, Phase::Entry)
                .await
                .err()
                .unwrap()
                .to_string(),
            "VERSION"
        );
        Ok(())
    }

    #[tokio::test]
    #[ignore = "requires compiled local relay"]
    async fn entry_launch_and_retry_preserve_verified_route() -> Result<()> {
        let path = Path::new("../relay/target/x86_64-pc-windows-msvc/release/coop-loopback.exe")
            .canonicalize()?;
        for blocked in [false, true] {
            let (mut a, mut b) = pair().await?;
            let mut host = Host::default();
            let mut previous = None;
            for (round, phase) in [
                (0, Phase::Entry),
                (0, Phase::Launch),
                (1, Phase::Entry),
                (1, Phase::Launch),
            ] {
                let (h, g) = tokio::try_join!(
                    host.check(&mut a, &path, IP, round, phase),
                    Guest::run(&mut b, &path, IP, round, phase, |_, port| {
                        if previous.is_some() && blocked {
                            assert!(port.is_some());
                        }
                        blocked && port.is_none()
                    })
                )?;
                assert_ne!(previous, Some(h.check));
                previous = Some(h.check);
                assert_eq!(h.check, g.check);
                assert!(h.relay.pair[1].home_relay == g.endpoint);
                assert_eq!(h.via_room, blocked);
                assert_eq!(g.local_port.is_some(), blocked);
                if blocked {
                    b.release_probe().await?;
                }
            }
        }
        Ok(())
    }
}
