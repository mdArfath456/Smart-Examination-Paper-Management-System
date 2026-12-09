# Exam Paper Desk (MERN)

Answer-booklet tracking: barcode generation, scanning at collection and receipt, batch assignment to examiners, correction and marks workflow, controller approval, reports and audit trail. Design and requirements are in `docs/SRS_and_Design_v1.md`.

**Stack:** React (Vite) · Express · MongoDB (Mongoose) · JWT in httpOnly cookies · QR labels via `qrcode` + `pdfkit`.

## Run locally

Needs Node 18+ and a MongoDB (local install or MongoDB Atlas).

```bash
# 1. API
cd server
cp .env.example .env           # set MONGO_URI, JWT secrets, and SEED_PASSWORD
npm install
npm run seed:demo             # users for every role + 30 students x 3 subjects
npm run dev                   # http://localhost:5000

# 2. UI (second terminal)
cd client
npm install
npm run dev                   # http://localhost:5173 (proxies /api to :5000)
```

Demo accounts use the password configured as `SEED_PASSWORD` in `server/.env`: `superadmin@exam.local`, `admin@exam.local`, `operator@exam.local`, `examiner1@exam.local`, `examiner2@exam.local`, `controller@exam.local`, and `auditor@exam.local`.

**Production:** `cd client && npm run build`, then `cd server && NODE_ENV=production npm start`. Express serves the built UI and the API from one origin. `MONGO_URI`, `JWT_ACCESS_SECRET`, and `JWT_REFRESH_SECRET` are required in every environment.

## Try the whole workflow (about 5 minutes)

1. **admin**: Barcodes → generate labels (PDF opens; print it).
2. **operator**: Scan → "Collect papers" → scan or type a code. Scan again to see the duplicate handling.
3. **admin**: Assignments → give examiner1 a batch.
4. **examiner1**: My papers → Confirm receipt → Start → Mark corrected → Enter marks → Submit.
5. **controller**: Approvals → approve, or return with a comment (the examiner then redoes it as version 2).
6. **auditor**: Audit log and Papers → export CSV.

## Tests

```bash
cd server && npm test      # needs MongoDB on 127.0.0.1:27017 (uses database exam_test, which it wipes)
```
11 integration tests cover authentication, role permissions, administration, barcode generation and lifecycle, scans, assignments, correction and marks, approvals, reports, audit logs, and CSV import. Set `MONGO_URI_TEST` to use a separate test database.

## Key rules (all enforced on the server)

- A scan records an event; it changes status only when the transition is allowed. Correction, marks and approval are separate states.
- Roles: examiners see only their own papers, operators never see marks, only controllers approve, and the person who submitted marks cannot approve them (`SEPARATION_OF_DUTIES`).
- Barcodes are random 20-character codes with no personal data. Reprint replaces the old code, which then scans as invalid.
- Audit logs are append-only: there is no update or delete route.

## Not in v1 (by decision)

OCR/AI marking, storing paper images, offline mode, multiple centres, external integrations, and reopening an already approved paper.
