# Licensing

The packaged desktop application uses a signed license to decide whether an installation may create new orders. The Electron main process owns verification and persistence; the renderer never receives the signing key.

## License token

A token has the form `payloadBase64.signature`. The payload is the exact UTF-8 JSON byte sequence encoded with base64url, and the signature is Ed25519. `main/services/licensing.ts` verifies those original bytes with the public key bundled in the application. It does not parse and re-serialize the payload before verification.

The private signing key stays in WaveCafee Cloud. Only the public key ships with the consumer. The signed payload includes the cafe identity, plan, feature list, validity dates, license ID, and key ID. This build trusts one bundled public key; changing or rotating the signing key requires a consumer update that includes the new public key.

## Local state and activation

Migration v141 creates the `license_state` table in the existing SQLite database. The signed token, license ID, most recent Cloud status, and last successful verification time are stored there. The token is public signed data, not a private signing credential.

The License screen at `/license` calls the Electron preload bridge. Activation reaches the main process through the trusted main-window IPC handler, which verifies the signature and validity dates before saving the token. The renderer cannot write directly to the license table.

## Cloud verification and offline behaviour

After the database opens, the main process checks the stored license against `POST /api/v1/licenses/verify`. It repeats that check every six hours. The check sends only the random license ID. An active response can supply the latest signed token; revoked, expired, suspended, and unknown licenses update the locally stored Cloud status. Software update metadata and installer assets are delivered separately by electron-updater from the `axs-seahorse7/WaveCafee` GitHub releases; the licensing API is not used as an update CDN.

When Cloud is unreachable, the consumer relies on the signed token and the most recently stored Cloud status. A token that is locally valid remains usable until its signed expiry. Offline operation does not extend that expiry. A revocation or suspension already received from Cloud remains enforced while offline, but a new remote revocation cannot be learned until connectivity returns.

## Order admission

In packaged, non-demo builds, the local API refuses these operations unless the license is active:

- Creating an order.
- Adding items to an existing order.
- Creating a held order.
- Submitting external integration orders, simulating a channel order, or accepting an incoming channel order.

The gate does not block reading order history or reports, or settling payments on orders that already exist. The database and operational data remain local. License verification does not upload orders, sales totals, customer records, or payment details.

## Security boundary

The signature prevents a modified token from being accepted as an issuer-signed license. It does not make a customer-controlled computer tamper-proof: a local administrator can modify SQLite data or patch a locally installed executable. The license is not device-bound in this version, so a valid token can be copied to another installation. Those are explicit limits of the current client-side enforcement model.
