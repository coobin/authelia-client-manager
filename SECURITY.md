# Security

## Trust boundaries

The agent has Docker daemon access. This is effectively host-administrator authority, even though its HTTP interface exposes only fixed configuration operations. Protect the agent image, deployment configuration, runtime directory and Unix socket accordingly. The web container has no Docker socket, provider mount or agent state mount.

All provider YAML, old client credentials and full configuration backups stay on the agent side. API validation errors omit supplied values and native validator output is not relayed to browsers because it can contain secrets.

The first administrator is created through a same-origin, transaction-guarded setup form only when no account exists, or after a host administrator explicitly prepares a single-account recovery. Restrict access to the intended operator until setup is complete. Setup cannot be reopened through the web API. TOTP is opt-in and requires confirmation before activation; changing enrollment revokes other sessions.

New secrets use PBKDF2-SHA512 for provider storage and AES-GCM for temporary delivery. The independent master key is stored in the web data directory, never in the database, image or source. Back up that key securely with the data. Logical deletion of a delivered secret does not guarantee physical erasure from SQLite, WAL, backups or storage media.

Employee OIDC identities use a separate applicant role bound to issuer and
subject. They cannot read the administrator inventory, drafts, audit or
publication APIs. Online application secrets are bound to their applicant and
are unavailable through the older anonymous delivery links or administrator
claim API. Before delivery the private agent verifies the exact job receipt,
live approved configuration and live credential hash. The browser receives
neither hashes nor temporary delivery IDs for these applications.

Use trusted HTTPS for exposed access. The explicit loopback HTTP profile is intended only for local demonstration or an SSH tunnel. Do not trust arbitrary forwarded identity headers. Proxy and application logs must not record cookies, credentials, authorization codes, tokens or request bodies.

Publishing is a privileged operation that restarts the provider. Version conflicts block publication. Automatic recovery stops if a third party changed the configuration. Separate directory/Redis outages may require manual recovery; never advertise all failures as automatically recoverable.

## Reporting

Do not disclose credentials or production details in public issues. Use the repository owner's private vulnerability reporting mechanism when available. Until configured, request a private contact without posting exploit details or sensitive files.

## Release checklist

Review source and full history, run privacy and secret scans, inspect image layers and build context, and use fictional screenshots. Public CI never receives production SSH keys or deployment access. Review dependency locks and provider compatibility before updating either.

## Optional API access bridge

The Web service is the approval authority for new portal-managed API grants.
An authenticated, dedicated Unix socket connects it to the gateway. Anyone with
both the service secret and socket access could act as the portal. Isolate both
from the provider agent, employee devices and unrelated services. Never proxy
this socket to HTTP. The Web service has no gateway operator-socket, database
or upstream-vault mount. It records approved commands and receipts but never
the issued API secret. Pending encrypted deliveries are stored in the gateway.
The authenticated applicant can claim once, with a deadline of at most 24 hours.
A management decision must never be inferred from a client name or an email
match alone. Handover changes the gateway binding, and requires a new approval.
See [the API access guide](docs/API_ACCESS.md) for operations and recovery.

Previously issued service grants require an explicit, offline two-party import.
Both tools check immutable IDs and the gateway binding. The portal records a
reserved non-login principal per grant. A custody profile is never a user, an
SSO assignment, or a credential delivery. Only the designated reviewer can
manage these grants. Rotation requires a separate approved employee handover.
The live application credential is preserved and cannot be redisplayed.

The optional gateway administration feature extends the private worker's trust
boundary to the Web service. Enable it only for the designated reviewer and
restrict the direct peer network on both sides. Management actions are fixed
routes. Writes require the same origin, session CSRF token, a recent identity
check and an idempotency key. Gateway controls still enforce custody, version
checks and audit. Only the explicit issue and reveal flows for independent
applications can return a secret to the administrator. Keep response bodies out
of logs. Upstream credentials and operator-only actions remain on the local
operator channel. Review and pin all four public UI assets before release.

When ACM serves the business API, mount the dedicated business socket directory
read-only. Never share this directory with the operator or management sockets.
Only GET requests under `/api/v1/` use this channel. The Web process forwards
the bearer credential and optional user assertion, ignores browser cookies and
sets the peer address from its direct TCP connection. Keep proxy header parsing
and access logging disabled. Gateway authorization, quota and audit remain in
force. Do not put an untrusted proxy between the client and the Web process.
