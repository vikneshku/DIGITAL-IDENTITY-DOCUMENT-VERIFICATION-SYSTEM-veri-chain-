# VeriChain ID — Blockchain-Based Digital Identity & Document Verification System

A complete, working full-stack application: self-sovereign identity (DIDs), verifiable credentials, tamper-proof document
verification, selective disclosure with zero-knowledge key-ownership proofs, biometric binding, OCR ingestion, a permissioned
blockchain ledger with an integrity audit, 2D/3D visual analytics and exports. **There is no demo or fake data**: the app starts
empty and every number on screen comes from the ledger and database.

## Run it (VS Code, 3 steps)

Requirements: **Python 3.10+** and a modern Chromium-based browser (Chrome / Edge). No Node.js, no database server, no internet needed after install.

```bash
cd verichain
python -m venv .venv
# Windows: .venv\Scripts\activate      macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
python run.py
```

The browser opens at **http://localhost:8000**. (Use `localhost`: camera, WebAuthn and WebCrypto need a secure context.)

**Platform administrator** (created on first start): `admin@verichain.local` / `Admin@12345`.
Change it before real use: `VERICHAIN_ADMIN_EMAIL`, `VERICHAIN_ADMIN_PASSWORD` (see `.env.example`).

### 5-minute walkthrough
1. **Create wallet → Institution**: browser generates an Ed25519 key pair, signs a DID registration, the ledger seals it in a block. Download the wallet backup.
2. **Create wallet → Individual** (use a second browser/profile): this is the credential holder.
3. **Sign in as admin → Administration → Approve** the institution (writes `SET_ISSUER` to the ledger).
4. **Institution → Issuer Console**: enter the holder's email, fill the fields (or *Fill from scanned document* for OCR), *Hash, sign & seal*. A certificate PDF with a QR is generated, hashed (SHA-256), signed in your browser and sealed in a block.
5. **Anyone → Document Verify** (no account): drop the PDF → *matches the issuer's blockchain record*. Change one byte → *does not match*. Revoke it as issuer → *revoked*.
6. **Holder → Zero-Knowledge Proofs**: reveal only `age_over_18`; share the link. The verifier sees the proof checks, never the date of birth.
7. **Audit Ledger**: 3D chain, per-block validator signatures verified in your browser, *Run integrity audit*, CSV / PDF exports.

Optional: with the server running, `python scripts/seed_demo.py` creates a demo institution, student and two credentials through the real API and writes wallet backups to `data/demo/` (import via *Digital ID → Import wallet*, password `Demo@12345`).

## Architecture (what changed vs. the Hardhat/React plan, and why)

| Layer | Implementation |
|---|---|
| Frontend | Vanilla JS single-page app, Three.js (3D globe + 3D block chain), custom SVG/canvas charts, offline-vendored libs. No build step. |
| Browser wallet | Ed25519 keys generated and used **only in the browser** (`@noble/curves`), encrypted at rest with PBKDF2 + AES-GCM. The server never sees private keys. |
| Backend | Python FastAPI, SQLite. Passwords: scrypt. Sessions: HMAC-signed tokens. Uploaded documents: AES-256-GCM encrypted off-chain storage, content addressed by SHA-256. |
| Ledger | Built-in **permissioned proof-of-authority chain**: hash-linked blocks, Merkle-rooted signed transactions, a 5-validator committee with 2/3 quorum signatures. Contract rules (issuer registry, issue, revoke, DID registry, biometric anchors) are enforced on every transaction. State is derived **only** from blocks, so editing the database is detected by the audit and halts the ledger. |
| Smart contract | `contracts/CredentialRegistry.sol` is a compile-checked Solidity version of the same rules for deployment on Hardhat/Besu/Polygon. The app itself runs on the built-in ledger (no node or wallet extension needed). |
| Privacy | Only SHA-256 hashes, Merkle roots, DIDs and biometric commitments are on-ledger. Claims are salted-hash leaves of a Merkle tree (selective disclosure). |
| ZK | Holder-binding uses a real non-interactive **Schnorr zero-knowledge proof of key knowledge** (Fiat-Shamir over Ed25519), verified server-side. Predicates (`age_over_18/21`) are issuer-attested claims disclosed on their own. zk-SNARK range proofs are **not** implemented. |
| Biometrics | Browser-side face detection/landmarks/embedding (face-api, models bundled), randomized liveness challenge (blink + head turn), local matching; only a salted commitment is anchored. Device fingerprint / Face ID / Windows Hello through WebAuthn. |
| OCR | Tesseract.js (bundled, offline) for images; `pypdf` text extraction for PDFs. Parsed fields pre-fill the issuance form for human review. |

### Honest limitations
* The 5 validators run inside one server process (one operator). It demonstrates signing/quorum/tamper detection, but is not decentralized until the validator keys are distributed to independent nodes.
* A hash proves a file is the one the issuer sealed, not that its contents are true. Issuer onboarding therefore includes an administrator review.
* Face matching is on-device and probabilistic; it is not a regulated eKYC service. Do not use it as sole authentication.
* For production: run behind HTTPS (set `VERICHAIN_BASE_URL`), change the admin password, back up `data/` (database, encrypted files, node keys), and replace the built-in rate limiter with your gateway's.

## Tests
```bash
pytest backend/tests -q
```
Covers issuer approval, issue, verify, modified-file detection, hash-only lookup, selective disclosure + ZK proof (and forged-proof rejection), unauthorized revoke, revoke, exports, biometric anchoring, and ledger tamper detection.

## Project layout
```
run.py  requirements.txt  .env.example
backend/app/   main.py (API)  ledger.py (chain+rules)  cryptoutil.py  docs.py (PDF/QR)  report.py  auth.py  db.py  config.py
backend/tests/ test_flow.py
frontend/      index.html  css/style.css  js/{core,scenes,app,views-*}.js  vendor/ (three, crypto, face-api, tesseract, fonts)
contracts/     CredentialRegistry.sol
scripts/       seed_demo.py
data/          created on first run (SQLite, encrypted files, node keys). Never commit.
```
