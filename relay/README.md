# Private two-player relay

The free co-op fork uses the same pinned Rally Point 2 protocol as its game clients. This helper is launched by [the room controller](../runtime/room.mjs). It has no account service, public discovery or persistent signing key.

- The host selects a private IPv4 interface. Local verification uses only 127.0.0.1.
- The invitation contains a host address, a temporary TCP port, a random room ticket and the public certificate for this room. Send the whole invitation privately to the second player. Never post it in a log, issue or stream.
- The two launchers use TLS 1.3 for the control channel. The guest verifies the room certificate. The host checks the ticket and admits one guest.
- Each match has a fresh UDP port and two different QUIC credentials. The guest receives only the second credential. The relay shuts down when its parent's input pipe closes.
- Players need a private network that carries TCP and UDP between them. There is no public matchmaking or automatic router, firewall or system configuration.

For local development, build the relay with `cargo build --locked --release --manifest-path relay/Cargo.toml`. From the relay directory, generate its bundled notices with `cargo about generate --locked --fail -o ../local/RELAY-NOTICES.txt about.hbs`. Use the launcher to start it. The two-client diagnostic runner uses a separate debug build bound to loopback.
