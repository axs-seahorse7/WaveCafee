# WaveCafee Cloud and data boundary

WaveCafee is local-first. Café operations and the SQLite database stay on the café's computer.
The desktop application must not upload orders, bills, payment details, customers, sales totals,
or sales reports to WaveCafee Cloud.

## WaveCafee Cloud

The desktop currently uses WaveCafee Cloud only for signed-license activation and status
verification through `POST /api/v1/licenses/verify`.

The verifier sends only the random `licenseId`. It does not send a business name, contact
details, orders, bills, customer records, payment details, sales totals, or reports. The
response can update the signed license token and remote license status. The token is verified
locally using the bundled Ed25519 public key and its state is stored in local SQLite.

The license service checks on startup and every six hours. A locally valid signed license
continues to work offline until its signed expiry; offline time does not extend that expiry.
A revocation or suspension already received from Cloud remains enforced offline.

## Local data

The following information stays in the local SQLite database and is not sent to WaveCafee Cloud:

- Orders, order items, bills, payments, and sales history.
- Sales, dashboard, hourly, item, and payment reports.
- Customers, staff, products, inventory, tables, and printer configuration.
- Café settings and operational audit history.

Order admission checks the signed license locally. Reading historical orders and reports,
and settling existing orders, remain local operations.

## Legacy FloAdmin integration

The legacy FloAdmin service is disabled in non-test WaveCafee builds. Startup disables its
registration, heartbeat, command polling, report requests, support-ticket transmission, and
diagnostic outbox transmission. It also clears legacy cloud credentials and queued outbound
payloads so they cannot be replayed by a later launch.

The first-run setup no longer asks for a FloAdmin server URL or enables cloud synchronization.
Fresh installs persist legacy cloud services as disabled. Product analytics and automatic
diagnostic transmission are off by default for WaveCafee.

The legacy FloAdmin client is retained only for isolated unit tests while its old contracts are
being retired; production and development builds cannot use it to make network requests.

## Software updates

Electron auto-updates use releases published in the WaveCafee desktop repository
(`axs-seahorse7/WaveCafee`), not the original FloCafe repository. Release files are hosted
by GitHub Releases. This is a separate update-distribution channel; the Vercel API does not
currently proxy installer binaries.

## Other explicitly configured integrations

Some integrations are separate from WaveCafee Cloud and can send data to providers selected
or configured by the café. Examples include Google Drive backups, WhatsApp messages and
third-party online-ordering/payment providers. Those integrations are not part of license
verification and must remain separately configured and consented to by the café owner.

Any future WaveCafee support service must be user-initiated and must not attach orders, bills,
payments, customer data, or sales reports unless a separate, explicit product decision and
consent flow is added.
