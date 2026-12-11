# WaveCafee cloud integrations

WaveCafee is a local-first restaurant POS. Orders, bills, payments, customer records, inventory,
and sales reports stay in the café's local SQLite database. The WaveCafee Cloud contract is limited
to signed-license activation and status verification, plus separately designed software-update
distribution. It must never receive operational sales or customer data.

This document inventories optional external integrations as well as the WaveCafee Cloud boundary.
Google Drive, Dropbox, WhatsApp, payment providers, and ordering gateways are separate integrations;
they are not WaveCafee Cloud license services and must remain independently configured.

## Offline mode

The owner can switch optional provider connections off with the `offline_mode` setting
(`PUT /api/settings/offline-mode`, permission `offline-mode.manage`, Settings → Privacy). It is off
by default and is restore-protected across database restore and import. `main/services/offline-mode.ts`
exposes `isOfflineMode()` and an abort signal for in-flight requests.

While Offline mode is on:

- Google Drive and Dropbox backup operations are refused or cancelled; local backups remain local.
- WhatsApp closes its connection without unpairing and does not reconnect until Offline mode is off.
- Update checks/downloads and tax-pack catalog/artifact downloads are refused or aborted.
- The ordering gateway connection closes and gateway calls are refused.
- Webhooks keep queueing locally but send nothing; in-flight delivery is cancelled.
- The Express API, KDS and Server App remain available on the local network.

**WaveCafee Cloud licensing.** The app continues to evaluate its signed license locally. A valid
stored token remains usable only until its signed expiry. A failed online check does not extend that
expiry, and a previously received remote suspension/revocation remains enforced.

**Always disabled in WaveCafee builds.** Legacy FloAdmin cloud sync and its heartbeat, commands,
reports, diagnostic uploads and support-ticket uploads are disabled regardless of Offline mode.
Usage telemetry and PostHog are also network-disabled; turning Offline mode off does not enable them.

**Demo mode.** Always on, and it cannot be turned off.

## Google Drive backup

Backs up the local database to a folder in the merchant's own Google Drive, and restores from it.

**Enabled by** an OAuth flow the merchant completes. The redirect is served from an ephemeral
loopback listener bound to `127.0.0.1` on a kernel-assigned port, and the authorization request uses
PKCE with `code_challenge_method: 'S256'`.

**Scope rule.** `DRIVE_FILE_SCOPE` is `https://www.googleapis.com/auth/drive.file`, requesting access
only to files the app creates, alongside `openid` and `email` for identity. The scope must not be
widened: `drive.file` is what keeps a compromised token from being able to enumerate the merchant's
whole Drive. Authorization URLs are additionally checked by `isSafeGoogleAuthorizationUrl()` before
the browser is opened.

**Credential storage.** Tokens are encrypted with Electron's `safeStorage` before being written, and
decrypted on read. Backup directories, including the staging area, are created with mode `0o700`.

**Warning gate.** Before a backup runs, the merchant must acknowledge a warning, recorded under the
`google_drive_warning_acknowledged` setting. A backup attempt without that acknowledgement fails
with `warning_acknowledgement_required`.

**Revoke on disconnect.** Disconnecting revokes the grant at Google rather than only deleting the
local token.

**Two-step backup and retention pruning.** Each backup separates snapshot upload from retention
cleanup: the upload step writes the database snapshot to Google Drive and immediately stamps
`last_backup_status` as `'success'` (`last_backup_at` and `last_success_at`), while the retention
step (`applyRetention`) moves older automatic backups beyond `retention_count` to Google Drive
Trash. If a transient error interrupts retention pruning, the completed snapshot upload remains
valid (`last_backup_status` stays `'success'`) and the service records `retention_pending`
(`retention_status = 'pending'`) so automatic background retries finish pruning older backups
without invalidating the backup.

**Offline behaviour.** Every operation fails with a `driveError` code rather than hanging. The last
error code is persisted so the settings screen can explain the failure after a restart.

**Demo mode.** The service is not started. Connecting, backing up, restoring and disconnecting are refused.

## Unified backups and Dropbox

Settings → Backup & Data begins with one Backups card showing local, Google Drive and Dropbox status.
`GET /api/settings/cloud-backup` returns that combined status and the shared schedule. Local safety
copies used for upload staging, migrations and restore recovery stay on the POS computer.

Dropbox is optional and off by default. It uses OAuth 2.0 PKCE with a fixed-port loopback redirect,
requests only the account and file scopes needed by an **App Folder** application, and stores refresh
tokens in a separate `safeStorage`-encrypted file under `userData/dropbox/`. The build supplies only
`DROPBOX_APP_KEY`; provisioning is documented in [Dropbox setup](../dropbox-setup.md).

Each upload is paired with a manifest containing its byte count, SHA-256 digest, schema version and
FloCafe version. Restore downloads both files and validates all four before using the ordinary
database replacement path. Uploads larger than 8 MiB use Dropbox upload sessions. Retention removes
only older automatic backups; manual backups are retained until explicitly deleted. A failed upload
removes its database file when Dropbox is reachable, and neither a cancelled run nor a retention
error counts as a failed backup. Disconnect stops any running connect flow or job first and clears the local tokens
even when Dropbox is unreachable or remote revocation fails. Remote revocation is best-effort and its failure is logged
rather than reported to the caller, so the remote Dropbox authorization may remain active until revoked in Dropbox
account settings. `dropbox_*` settings are not readable through the settings API.

The shared schedule supports an hourly interval, a store-local daily time, or a chosen weekday. It
drives Dropbox only; Google Drive keeps its own frequency. Automatic triggers can run after day
close, a fixed delay after the first unsaved domain change, and during graceful quit. Google Drive joins a trigger only
when the owner has saved that trigger as on. Changing the shared schedule requires `database.manage`. The minimum interval counts failed attempts too, so a
failing provider is not retried continuously. The schedule is set through the API; the settings card
shows status, connect, back up now and disconnect. Both providers may be connected together. Three consecutive failures raise the backup banner, and a failed run emits the
`backup.failed` domain event and sound alert.

Offline mode cancels in-flight provider work. Demo mode starts neither provider and refuses network
operations. Database restore (local, Google Drive, or Dropbox) prepares, completes, and releases
both providers through the unified restore hooks and Google Drive's restore-participant hook, so
transient credentials cannot survive replacement. If post-restore Dropbox credential cleanup fails,
a `userData/dropbox/restore-cleanup-pending` marker keeps Dropbox blocked until cleanup succeeds on
retry.

## Google Drive QR menu

Settings → QR Menu publishes a customer-facing PDF from the catalog or replaces it with a merchant
PDF up to 15 MB. It uses the existing `drive.file` grant. The generated menu defaults to the
phone-oriented Mobile-First Cafe template; Classic Bistro and Standard layouts are also available.

The menu lives in a dedicated `<store>_flocafe_menu` folder marked with
`flo_destination_kind=flocafe_menu`. The folder remains private. Only the PDF marked
`flo_file_kind=public_menu_pdf` receives an `anyone`/`reader` permission. Backup discovery excludes
the menu folder, and every overwrite or permission change revalidates the PDF marker, MIME type,
installation marker, trash state, and parents before touching the stored file ID.

The first publish creates a six-character menu ID and one Drive file. Later generated or uploaded
publishes update that same file ID, including after a store-name change, so the public URL and
printed QR codes remain stable. Pausing sharing removes the public permission without deleting the
file; resuming restores it on the same file. Disconnect and database-restore cleanup remove the
Drive-bound menu IDs while preserving the local generator preferences and short ID.

Publishing and sharing require `catalog.manage` or `google-drive.manage`; connecting and
disconnecting the account still require `google-drive.manage`. Offline mode fails these operations
with `offline` and serializes them with backup and restore work.

**Demo mode.** Generating, uploading and sharing are refused.

## Anonymous telemetry

The legacy Flo collector at `https://telemetry.flopos.com/collect` is disabled in all WaveCafee
development and packaged application builds. The application does not transmit usage events,
device identifiers, country/currency metadata, or anonymous diagnostic reports to that collector.

The old collector code remains only for isolated legacy tests. A test-only environment gate is
required; a telemetry preference, environment override, or packaged release cannot enable it in
WaveCafee.

## PostHog

The legacy Flo PostHog integration is network-disabled in WaveCafee. Runtime configuration always
returns a suppressed environment and no PostHog connect origin, even when old project tokens or
analytics settings exist in a migrated database. WaveCafee does not send usage events, exception
events, identity aliases, daily pings, or source maps to the legacy Flo project. Release workflows
no longer receive PostHog credentials; the former source-map step only removes local `.js.map`
files from build output and performs no upload.

## Store-attributed diagnostics

Legacy store-attributed diagnostic transmission is disabled in WaveCafee. Startup clears the
legacy diagnostics outbox and forces diagnostics/telemetry settings off. The app does not upload
diagnostic facts, exception reports, business metadata, or log tails to FloAdmin or the legacy
telemetry collector.

## WhatsApp receipt delivery

Sends receipts, owner reports, and automated customer follow-ups over WhatsApp ([`main/services/whatsapp.ts`](../../main/services/whatsapp.ts),
[`shared/whatsapp-automation.ts`](../../shared/whatsapp-automation.ts)).

**Enabled by** the merchant through the WhatsApp settings route, which calls `enable()`. The module
starts with `state.enabled` false, so nothing is connected until a merchant turns it on.

Receipt outcome is summarised on the order as `whatsapp_receipt_status`, which `GET /api/orders`
returns per order.

**Templates and automated rules.** `whatsapp_automation_config` in `settings` stores customizable
templates (`receipt`, `feedback`, `loyalty_milestone`, `visit_milestone`, `winback`), six trigger
rules, and safety settings. `renderWhatsAppTemplate()` performs single-pass `{...}` placeholder
substitution across customer, order, loyalty, and store fields (formatting monetary amounts and
rounding loyalty points to the tenant currency's `currencyFractionDigits`) so substituted values are
never re-parsed as tokens. All six automated rules ship disabled (`enabled: false`):

- When a bill transitions to `paid` (through `POST /api/bills/:id/payment`,
  `POST /api/bills/:id/payments`, or committed exact-balance auto-settlement via
  `completeExactBalanceSettlement()`), `triggerBillPaidAutomation()` runs asynchronously in the
  background to evaluate `after_payment`, `points_threshold`, and `nth_visit` (`nth_visit` is
  deduplicated per order and customer across concurrent and sequential split-bill settlements).
- While WhatsApp is enabled and connected, a 5-minute background timer (`runScheduledAutomationSweep()`,
  also callable on demand via `POST /api/whatsapp/automation/run-sweep`) evaluates `feedback_delay`
  (bills settled at least `delayHours` ago and within 7 days of becoming due) and `winback` (active
  customers whose last paid visit was at least `inactiveDays` ago).
- When a store-level day close commits (`POST /api/cash-closures` with `scope = 'day'`; never on a
  per-staff shift close), `claimDayCloseZReportAttempt()` claims the `queued` row inside a SQLite
  savepoint in the close transaction and `triggerDayCloseZReport()` dispatches it after commit,
  formatting the stored day-close Z-report snapshot via `formatStoredZReportWhatsAppMessage()` (using
  the store `language`, regional formatting, and `timezone`, bounded to 4096 characters while preserving
  financial and drawer-reconciliation totals) rather than rendering a customer template. Configuring
  `z_report_day_close` requires role `owner` with `reports.view` and an explicit E.164 `recipientPhone`
  (never inferred from `business_phone`). Each day close claims at most one row in `whatsapp_messages`
  keyed by `cash_closure_id` (`idx_whatsapp_messages_auto_z_closure`) so repeated close requests or
  restarts cannot send duplicates, and claim/send errors are isolated so closing never rolls back. When
  WhatsApp is disabled or explicit Offline mode is on, automatic day-close dispatch is suppressed
  without queuing a row or triggering a delayed send on reconnection. When WhatsApp is disconnected or
  delivery fails, the single row is recorded as `failed` without automatic retry or opening a manual
  share window, leaving manual retry available through `POST /api/whatsapp/messages/:messageId/retry`.
- `POST /api/whatsapp/automation/broadcast` sends a selected template to up to 50 active customers
  matching visit, inactivity, and loyalty-point filters.
- Automated sends record `created_by_user_id` as `rule:<trigger>` (or `rule:broadcast`), which
  `GET /api/whatsapp/messages` exposes as `trigger_rule`. Report message kinds require
  `reports.view` for `z_report` and both `reports.view` and `reports.daily-sales.export` for
  `daily_sales_report` across history visibility, sending, and retry.

**Safety and anti-ban controls.** Inbound non-group DMs matching opt-out keywords (`STOP`,
`UNSUBSCRIBE`, `OPT OUT`, `OPTOUT`) automatically add the sender to `whatsapp_blocklist` when
`autoOptOutEnabled` is on. Customer-campaign automated sends check store-timezone quiet hours
(`quietHoursEnabled`, `quietHoursStart` to `quietHoursEnd`) and a per-customer 7-day automated message
cap (`maxPerCustomerPerWeek`), returning `quiet_hours` or `weekly_cap` when blocked; owner report sends
(`z_report` and `daily_sales_report`, manual or `z_report_day_close`) bypass quiet hours and weekly
customer caps and do not consume customer caps. Outbound sends to the
same recipient are serialized through `sendLocks` (`sendMessageWithLock()`), keeping the lock tail
chained onto the active send even when a waiting request cancels or aborts. All outbound sends enforce
disabled WhatsApp (`whatsapp_enabled`), Offline mode, `MAX_BODY_CHARS` (4096 characters on report
kinds `z_report` and `daily_sales_report`), transport
cooldown (`isInCooldown()`), the blocklist, a per-recipient hourly cap (`RATE_LIMIT_MAX_PER_HOUR`,
plus `RATE_LIMIT_MIN_GAP_MS` spacing on manual and report sends), a 10-minute duplicate-body filter,
simulated typing delay, and a content filter that rejects non-HTTPS URLs and URL shorteners.

**ACK timeout, late ACKs, and retry.** Outbound messages remain in `typing` (refreshing `typing_at` when
`socket.sendMessage` completes) until a Baileys `messages.update` server ACK (`status = 2/3/4`) arrives,
and every submitted attempt's external ID is persisted in `whatsapp_message_attempts`
(`recordMessageAttemptExternalId()`). `sweepAckTimeouts()` runs every 60 seconds
(`ACK_SWEEP_INTERVAL_MS`) while connected, on socket open, during scheduled automation sweeps, and on
startup (`initFromDb()`) to mark non-in-flight outbound rows still in `queued`, `seen`, or `typing` past
`ACK_TIMEOUT_MS` (5 minutes, or any unfinished pre-restart or unsubmitted rows on startup) as `failed`
with `error = 'ack_timeout'`. If a late ACK arrives after a row was marked `failed`, `advanceStatus()`
resolves the row by `external_message_id` or `whatsapp_message_attempts` (across retries and service
restarts), promotes it to `sent`, `delivered`, or `read`, clears `error` and `failed_at`, backfills
earlier timestamps via `COALESCE`, and ignores out-of-order lower-rank updates.
`POST /api/whatsapp/messages/:messageId/retry` (`retryMessage()`) coalesces concurrent retry requests and
atomically re-queues a `failed` row in place without creating duplicate rows, enforcing Offline mode
(`offline_mode`), `RATE_LIMIT_MIN_GAP_MS`, and all safety controls while excluding the retried row from
self-blocking in the 1-hour message count (`RATE_LIMIT_MAX_PER_HOUR`), weekly-cap, and duplicate-body
checks.

**Offline behaviour.** No work is started when the module is disabled, when Offline mode is on, when
it is in a terminal shutdown state, or when the request signal is aborted. Work already in flight is
cancelled when Offline mode turns on or during shutdown rather than left to fail late.

**Credential handling and session lifecycle.** Session files live under
`path.join(app.getPath('userData'), 'whatsapp-auth')`, created with mode `0o700`. On macOS DMG and ZIP
builds this resolves to `~/Library/Application Support/Flo Cafe/whatsapp-auth`; on Mac App Store
sandbox builds (`com.flo.desktop`) it resolves inside the app container at
`~/Library/Containers/com.flo.desktop/Data/Library/Application Support/Flo Cafe/whatsapp-auth`. The
session credential is not encrypted at rest, which is a consequence of the protocol library FloCafe
uses and a reason the containing filesystem matters:

- **Pairing and restart sequence (`515`).** Credential writes queued from an active socket's
  `creds.update` are serialized through `credentialWriteTail` (surviving a same-tick `515` socket
  replacement or shutdown unless disabled or invalidated by an auth wipe), and `startSocket()` awaits
  both `authCleanupPromise` and `credentialWriteTail` before calling `useMultiFileAuthState()`. When
  WhatsApp completes pairing with status `515` (`restartRequired`), the service reconnects immediately
  without surfacing a disconnect error banner.
- **Unpaired timeout (`408`), pairing-code fallback, and non-destructive cancel.** If an unpaired QR
  or pairing-code attempt closes with `408` (`timedOut`), the service returns to `disconnected` so
  the merchant can request a fresh code on demand. `connectWithPairingCode()` validates socket
  identity and cancellation before publishing a pairing code and restores QR mode if code generation
  fails while the socket remains open. Cancelling an in-progress pairing attempt via
  `cancelPairing()` (`POST /api/whatsapp/cancel-pairing`) closes the pairing socket without calling
  `logout()` or wiping `whatsapp-auth/`.
- **Transient disconnect and sleep/wake recovery.** When a paired session drops for a non-`401`
  reason, the service enters `connecting` with `lastErrorReason: 'reconnecting'` and retries after
  `RECONNECT_DELAY_MS`. On system resume (`powerMonitor.on('resume')` -> `handleSystemResume()`), the
  service reconnects immediately if the socket is absent or stale, and runs a bounded presence probe
  on an open socket to replace half-open connections left behind by macOS sleep.
- **Remote device unlink (`401`).** When WhatsApp closes the session with `401` (`loggedOut`), the
  service clears timers, sets `state: 'disconnected'` and `lastErrorReason: 'logged_out'`, clears
  `whatsapp_connected_phone`, and wipes `whatsapp-auth/` via `scheduleAuthWipe()` so the next
  connection attempt starts a clean pairing flow.

**Demo mode.** Connecting, sending and the share link are refused.

## WaveCafee Cloud license verification

The desktop application contacts `https://wavecafee-cloud.vercel.app/api/v1/licenses/verify`
for license activation and periodic status checks. The verification request contains only the
random `licenseId`; it does not include café name, café address, staff, customers, orders, bills,
payment records, sales totals, or reports.

License tokens are signed with Ed25519. The desktop verifies signatures and validity dates locally
using its bundled public key, and stores the token, license ID, last known remote status, and
verification timestamp in local SQLite. Verification runs at startup and every six hours, with a
bounded request timeout.

First-time activation requires an online verification. When a later status check is unavailable,
the app continues to use the locally verified token only until its signed expiry. Offline time does
not extend the expiry. A remote blocked status already received by the app remains enforced while
offline. Renewal is performed by issuing a new signed token; a renewal workflow must not require
operational sales data.

## Legacy FloAdmin cloud sync

The original FloAdmin registration, heartbeat, command polling, order/report synchronization,
account preferences, deletion controls, diagnostics and support-ticket delivery are not part of
WaveCafee. They are disabled in every non-test WaveCafee build. Startup clears their queued payloads
and stored credentials; legacy cloud settings/API requests return HTTP 410. The old client is
retained only for isolated migration tests and cannot make external requests in a normal build.

The setup wizard no longer asks for a FloAdmin server URL or enables legacy cloud synchronization.
No WaveCafee Cloud feature may reuse the old FloAdmin registration profile or upload operational
POS data.

## FloConnect

FloConnect is the optional link between the POS and the RevFlo phone app. The owner enables it in
Settings → Mobile Access, and it is off until then. The wire contract, pairing flows, limits and
settings API are in the [FloConnect protocol](../reference/connect-protocol.md); the code is
`main/services/connect/`.

The POS dials out to a relay server and holds one WebSocket, so nothing listens for the phone. A
phone is paired with a QR scan or a typed code, and the owner approves a typed code after comparing
a six-digit number. Reports are encrypted with a per-phone key that only the POS and that phone
hold, so the server relays them without reading them.

**Offline and degraded states.** Without internet the connector retries with a growing delay and
the settings page shows `disconnected` and the next attempt time. Offline mode and demo mode do not
start it. When the operating system's secure storage is unavailable it does not start either, and
the page says so. A server that requires a newer protocol stops the connector for an hour and the
page asks for an update. Orders, billing, KDS and printing do not depend on it.

**Backup and restore.** The credential and phone keys are in secure storage, not the database.
A restore deletes every `connect_*` setting, so the restored store starts disabled and unenrolled
and the phones are paired again.

**Live reports.** `CloudSyncService.runCommand()` in
[`main/services/cloud-sync.ts`](../../main/services/cloud-sync.ts) serves five live report commands
for FloAdmin commands and, through the same builders, FloConnect (`report.dashboard`, `report.hourly`, `report.sales`, `report.items`, `report.payments`),
emitting `meta.report_contract_version: 1` payloads on `meta.basis: 'daily-sales-export'`. Store
`currency`, optional `currency_symbol`, `fraction_digits`, and `timezone` come from
`resolveRegionalSnapshot()` (see [regional settings](regional-settings.md)), and day bounds use
`business_day_start_time` (see [business time](business-time.md)). Single-day views (`dashboard`,
`hourly`) accept `date` or `range` (`today` or `yesterday`); range views (`sales`, `items`,
`payments`) accept `range` (`today`, `yesterday`, `last7` default, `last30`) or paired `from`/`to`
dates up to 370 inclusive days (`MAX_COMMAND_RANGE_DAYS`), plus `group_by` (`day`, `week`, `month`)
on `sales` and `sort_by` (`revenue`, `qty`) and `limit` (`1` to `100`, default `50`) on `items`.
`dashboard`, `sales`, `items`, and `payments` share `buildDailySalesExportDataset()` (see
[daily sales export](../reference/daily-sales-export.md)), while `hourly` aggregates paid `bills`
and `refunds` across the day's `[start, end)` UTC window bucketed by store-local hour.

## Integration API

Outside systems read the menu, send orders and keep records in step through
`/api/integrations/v1`. Routes and shapes are in the [API reference](../reference/api.md#integration-api);
the code is `main/services/integrations/` and [`shared/integrations.ts`](../../shared/integrations.ts).

**Enabled by** the owner in Settings → Integrations (`integrations.manage`). It is off by default.
The API listens where the rest of the POS does: this computer, the local network and Tailscale. A
server on the public internet cannot reach a POS behind a router, and browsers on other sites are
refused by CORS.

**Keys.** A key is `flo_ik_<id>_<secret>`. Only its HMAC-SHA256 verifier is stored and it is compared in constant
time. It is not a staff token and reaches no staff route. Each key names one external system, which
marks its orders and mappings. A key acts with the authority of the active staff member accountable
for it: a scope that person no longer holds is dropped, and deactivating that staff account revokes
the key rather than escalating it to an owner.

**Writes** run the same handlers as the POS, so prices, tax, stock and the prepayment rules have one
implementation. The audit log and domain events name the key as actor. Where a record must name a
user, such as stock movements and order history, it names the accountable staff member and the entry
also carries the key id. Orders created with a key have no owning staff member.

**Orders.** A paid order must be `takeaway` or `dine_in` and needs multi-counter ordering to be on. It
follows the [prepayment rules](order-lifecycle.md): it reaches the kitchen once the payment is
recorded, without completing. Only `card` and configured payment methods are accepted, never drawer
cash or a customer wallet, and the amount must equal the total the POS calculates. If recording fails
the order waits unreleased, and the payment can be sent again. A cancel request succeeds only for an
order the same system created and only where staff would not need a manager's approval.

**Menu sync.** The POS is authoritative. The owner allows website writes per field group: prices,
availability, names and descriptions, images. All are off by default.

- A write must carry `updated_at`, the time of the change on the website. It is refused as stale when
  the POS changed that field group later. Triggers record those times in `menu_field_changes`, so a
  sale that moves stock does not count as a change.
- A write that matches the current values changes nothing and raises no event.
- A new product needs prices and descriptions allowed, and starts unavailable unless availability is
  also allowed.
- `integration_mappings` links POS records to external ids. Deleting or archiving a record clears its
  mappings.

**Events.** `GET /events` reads `integration_events`, which keeps at most 20,000 rows and 14 days. A
reader behind `oldest_available_seq` has to read the records again. Names of people and free text are
removed from events.

**Demo mode.** The API answers `403`, and keys cannot be managed.

## Webhooks

Signed notices to a server the owner names, sent when selected domain events happen. The code is
[`main/services/integrations/webhooks.ts`](../../main/services/integrations/webhooks.ts) and
[`main/security/outbound-url.ts`](../../main/security/outbound-url.ts).

**Enabled by** adding a webhook in Settings → Integrations. None exist by default. A webhook starts
at the newest event, and events that happen while it is switched off are not sent later.

**Request.** An HTTPS `POST` with the event as JSON and these headers:

| Header             | Value                                                                    |
| ------------------ | ------------------------------------------------------------------------ |
| `X-Flo-Webhook-Id` | The event id. A retry or replay keeps it, so a receiver can ignore repeats |
| `X-Flo-Timestamp`  | Unix seconds at sending time                                             |
| `X-Flo-Signature`  | `v1=` and the hex HMAC-SHA256 of `<timestamp>.<body>` with the secret    |

A receiver verifies the signature and rejects timestamps more than five minutes old. The secret
(`whsec_...`) is shown once and stored encrypted with Electron `safeStorage`; where that is
unavailable, webhooks cannot be added. Naming a source API key stops that key's own changes from being
sent back.

**Delivery.** Events are copied into `webhook_deliveries` after the business transaction commits, so
no sale waits on a receiver. Any `2xx` answer is success. Otherwise the delivery is retried after
10 s, 1 min, 5 min, 30 min, 2 h, 6 h, 12 h and 24 h, then marked failed. Deliveries can be sent again
from the log. Delivered rows are kept for 7 days, failed rows for 30, and each webhook holds at most
5,000 waiting events.

**Address rules.** HTTPS only (a development build may also use `http://localhost`), no credentials in
the address, and only public addresses, checked again on the resolved address at connect time.
Redirects are not followed, a request times out after 10 s, and at most 64 KB of the answer is read.

**Offline behaviour.** Delivery pauses in Offline mode and resumes afterwards.

**Demo mode.** Nothing is queued or sent.

## Ordering gateway

Customers reach the menu and order at a domain the owner chooses, through a gateway that the POS dials
out to. The POS never accepts a connection from the internet. The wire contract is the
[gateway protocol](../reference/gateway-protocol.md); the code is `main/services/gateway/` and the
reference gateway in [`gateway/`](../../gateway/README.md).

**Enabled by** the owner in Settings → Online ordering (`settings.manage`). The gateway address is
`https://blue.flopos.com` unless the owner enters another; it must be a public HTTPS origin with no
credentials, path, query, or fragment (loopback HTTP is accepted only in unpackaged builds), resolved
addresses are checked as public at connect time, and redirects are not followed. The domain may be
left empty to get a free name from the gateway, and the setup code is needed only if the gateway's
operator gave one. A
store without a setup code is on the gateway's free plan, whose limits the card shows. Nothing connects before that, and
nothing about the feature runs in a store that never does it. Disconnecting revokes the credential at
the gateway when it can be reached and always clears this computer.

**Credential.** The gateway issues `flo_gw_<store>_<secret>`, shown once. It is stored in Electron
`safeStorage` in its own file in `userData`, never in the database, so a backup or export cannot carry
it. Where secure storage is unavailable, enrolling is refused. The settings that name the store sit in
the `settings` table under `gateway_*`; the credential file is ignored, and deleted, when they are
missing or name another store. `invalidateIntegrationCredentials` clears them on every restore and
import, so the owner connects again, and resets online payment configuration (see
[Online payments](online-payments.md#trust-boundaries)). The log sanitizer redacts credentials and
setup codes.

**What the POS sends.** The public menu (no costs, stock counts, SKUs or staff), whether it is taking
orders, and the status of each order that came through the gateway. It sends no customer details.
Telemetry and diagnostics carry no domain, address, key or order content from this feature.

**What the POS answers.** Order submissions go to the [order inbox](order-lifecycle.md#channel-orders)
as channel orders and wait for staff unless the owner chose automatic acceptance. Quotes use the
till's pricing. Requests for the [integration API](#integration-api) are forwarded over loopback only
when the owner has also allowed API access through the gateway, which is off by default, and only to
paths under `/api/integrations/v1/` with an API key. Nothing reaches a staff route.

**Domain.** The gateway checks that the domain points at it and that the owner published a
verification record, then that a certificate is served. The settings screen shows the records to
create, a Verify button and the gateway's own report. The POS does not look up DNS itself.

### Customer ordering page

The gateway serves a small page on the store's domain, with no POS code and no staff call, at
`/t/<code>` for a table, `/o/<order>` to follow an order and `/` for the menu alone. It is plain
script and styles in [`gateway/site/`](../../gateway/site), in the 32 languages of the app, right to
left where the language is, using the browser's language and the owner's as the fallback. It shows
categories, search, photos, variants and add-on groups with their rules, a cart, special instructions,
and tracking. The totals come from `order.quote`, which prices with the till's tax and charge rules.
The owner's Settings → Online ordering → Customer ordering page choose between **Browse and order**
and **Browse the menu only**, the note about paying, the Call waiter and Request bill buttons, a
counter or takeaway code that asks for a name, and whether a name or phone is asked at a table.
Payment is at the counter or to the server unless the owner enabled online payment: then the page
offers Pay now, which hands the customer to the provider's hosted checkout (the page has no card
fields), and any Manual-confirm methods the owner configured, which only record a reference for staff
to verify. See [online payments](online-payments.md).

**Table codes.** Each active table has a code with a 128-bit token, and so does the counter. The POS
keeps the token so it can print it again, and tells the gateway only its SHA-256, so the gateway
cannot print or guess a code. A code can be switched off, replaced (the printed one then stops
working), or replaced for every table at once; archiving a table revokes its code, so bringing the
table back never revives it. Unknown codes are counted against the client address and refused. **Printed
codes are physical, so they come back with a backup or a JSON import**; restore disconnects the gateway
but does not touch them, and a code made or replaced after the backup is not in it. Settings →
Online ordering → Table QR codes lists them with copy, on, replace and select; designs the card
(text above and below with `{table_name}`, `{store_name}` and `{url}`, a logo, an accent colour or
black and white, size, error correction, a Wi-Fi line, language and direction); and outputs a receipt
slip at 58 or 80 mm through the printer, an A6 card or A4 or Letter sheets to print, or PDF, PNG and
SVG files. Printing needs a connected domain. A logo on the code forces error correction level H, and
an accent too light to scan is kept off the code itself. See
[printing](printing.md#table-qr-slips).

**Asking for help.** Call waiter and Request bill reach the POS as one open request per table and
kind. Staff hear the `table_assist` alert, see the request on the order inbox and clear it; an
unanswered request closes itself after a day.

**Photos.** The menu carries only whether a product has a photo and its version. The gateway fetches
each photo from the POS when a customer first needs it, keeps it by version, and never sends a photo
the product no longer has.

**Offline behaviour.** The connection closes and the public site shows the last menu with ordering
off. Queuing orders while the POS is away is not offered. Provider webhooks that arrive meanwhile are queued
on the gateway and delivered in order on reconnect; the POS also asks the provider about every open
checkout when it reconnects.

**Demo mode.** Nothing connects, and enrolling is refused.

**Alerts.** A customer asking for the waiter or the bill raises `table.assist_requested` and the
`table_assist` alert for staff who can take orders. A connection that drops without the owner asking raises the `gateway.disconnected`
event and the `gateway_disconnected` sound alert for staff who manage settings, at most once every
five minutes.

## Legacy support-ticket outbox

The original FloAdmin support-ticket path is disabled in non-test WaveCafee builds and returns
HTTP 410. It cannot queue or transmit customer/staff contact details, café metadata, system
diagnostics, operation-failure details, or log tails to FloAdmin. A future WaveCafee support flow
must be separately designed, user-initiated, and explicitly consented to; it must exclude orders,
bills, payments, customer data, and sales reports by default.

## Error taxonomy and correlation

[`main/errors.ts`](../../main/errors.ts) gives every network operation a `FloErrorCode` and a
`correlationId`.

- `FloErrorCode` is a template-literal union namespaced by subsystem: `print.`, `tax.`,
  `migration.`, `backup.`, `cloud.`, and `update.`. A new subsystem adds a namespace rather than a
  new ad hoc string.
- `correlationId()` returns a `randomUUID()`.
- `correlatedError(code, message, cause?)` builds an error named `FloOperationError` carrying the
  code, the correlation id, and optionally the cause.
- `errorDetails(error, fallbackCode)` reads a code and correlation id off any thrown value, falling
  back to a supplied code and a fresh correlation id, and always returns a `message`.

For support-ticket correlation, see
[Linking a ticket to a known operation failure](#linking-a-ticket-to-a-known-operation-failure).

## Verification

```sh
npm run test:offline-mode
npm run test:google-drive
npm run test:dropbox-backup
npm run test:telemetry
npm run test:support-ticket
npm run test:cloud-account-status
npm run test:cloud-live-orders-batching
npm run test:cloud-live-reports
npm run test:integrations
npm run test:recovery-cloud   # includes tests/cloud-deletion-recovery.test.ts
npm run test:gateway
```
