# Private two-player relay

The free co-op fork uses the same pinned Rally Point 2 protocol as its game clients. This helper is launched by [the room controller](../runtime/room.mjs). It has no account service, public discovery or persistent signing key.

- The host selects a private IPv4 interface. Local verification uses only 127.0.0.1.
- The 98-character invitation contains a host address, a temporary TCP port, a random room ticket and a SHA-256 fingerprint of this room’s certificate. The guest checks the fingerprint before connecting with the ticket. Send the invitation privately. Never post it in a log, issue or stream.
- The two launchers use TLS 1.3 for the control channel. The guest verifies the room certificate. The host checks the ticket and admits one guest.
- Each match has a fresh UDP port and two different QUIC credentials. The guest receives only the second credential. The relay shuts down when its parent's input pipe closes.
- Both PCs test the live relay before mission setup and again after both ready votes. The helper verifies its pinned certificate and QUIC datagram capacity before leaving without claiming a player slot. Long briefings get new credentials and another port check.
- If the guest cannot reach the host over UDP, the launchers try the same QUIC check through the encrypted TCP room. The guest game connects locally. Only the host’s own relay receives the forwarded packets. If neither path works, the launchers stop before starting StarCraft or spending an attempt.
- Players need a shared private network that carries the room connection. There is no public matchmaking or automatic router, firewall or system configuration.

For local development, use `.\windows\build-helpers.ps1`. From the relay directory, generate its bundled notices with `cargo about generate --locked --fail -o ../local/RELAY-NOTICES.txt about.hbs`. Use the launcher to start it. The two-client diagnostic runner uses a separate debug build bound to loopback.
