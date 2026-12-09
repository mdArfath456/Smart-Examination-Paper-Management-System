# Smart Examination Paper Management System: SRS + Design (v1 MVP)

Stack (revised: MERN): React + Vite · Node.js/Express (modular monolith) · MongoDB + Mongoose · `qrcode` + `pdfkit` · JWT in httpOnly cookie + refresh

MongoDB notes: no multi-document transactions are needed. Every state change is a single-document atomic `findOneAndUpdate` whose filter holds the allowed 'from' states, so duplicate or concurrent requests can only succeed once. Uniqueness (one paper per registration, one ACTIVE barcode per paper, idempotency keys) is enforced by unique/partial indexes. `collection` is a reserved Mongoose key, so that dimension is stored as `collectionStatus`.

## 1. Confirmed decisions

| Topic | Decision |
|---|---|
| Barcode | QR code, opaque random ID (no personal data) |
| Paper identity | One paper + one barcode per student-exam-subject registration |
| Centres | Single centre in v1 (schema keeps `centre_id` so multi-centre is a later change) |
| Scanning | USB HID scanner (keyboard wedge) + camera, with manual-entry fallback |
| Student data | CSV import with validation |
| Examiner allocation | Batch-wise |
| Marks | DRAFT → SUBMITTED → (REOPENED → RESUBMITTED); versioned; reopen needs reason |
| Approval | Controller approves / rejects / returns |
| Out of v1 | OCR, image storage, offline mode, external integrations, AI |
| Network | Always online; safe retry via idempotency keys |

## 2. Roles and permission matrix

| Action | SuperAdmin | ExamAdmin | Operator | Examiner | Controller | Auditor |
|---|---|---|---|---|---|---|
| Manage users/roles | ✔ | | | | | |
| Exams, subjects, students, registrations | ✔ | ✔ | | | | read |
| Generate / print / reprint barcodes | ✔ | ✔ | | | | |
| Scan and record collection | | ✔ | ✔ | | ✔ (verify only) | |
| Assign papers to examiner | | ✔ | | | | |
| Confirm receipt, start / complete correction | | | | ✔ (own) | | |
| Enter / submit marks | | | | ✔ (own) | | |
| Reopen correction / marks | | ✔ | | request | ✔ | |
| Final approve / reject / return | | | | | ✔ | |
| Reports | ✔ | ✔ | own shift | own | ✔ | ✔ |
| Audit logs | ✔ | | | | ✔ | ✔ |

Rules: enforced in the backend (`@PreAuthorize` + object-level checks). An examiner can only see assigned papers. A user who submitted marks cannot approve the same paper (configurable separation of duties).

## 3. Functional requirements (acceptance-tagged)

- FR1 Configure exam, subjects, centre; import students from CSV (row-level error report). *AC1*
- FR2 Create registrations; auto-create one paper per registration (unique student+exam+subject). *AC2*
- FR3 Generate barcode batch, QR image, printable label PDF; log print and reprint (reason required, old barcode REPLACED). *AC3*
- FR4 Scan screen: choose exam + stage, scan, show result and next action. *AC4*
- FR5 Verification checks (barcode exists/active → paper → registration → exam/subject match → stage rules → permission). *AC5*
- FR6 Every scan stored in `scan_records`; state change only when allowed; duplicates return DUPLICATE_EVENT/ALREADY_PROCESSED without a second transition. *AC6*
- FR7 Batch assignment, examiner receipt, reassignment with reason. *AC7*
- FR8 Correction start/complete; marks draft/submit with version; separate states. *AC8*
- FR9 Controller scan/search shows full status; approve/reject/return. *AC9*
- FR10 Audit log + status history for every important action. *AC10*
- FR11 Dashboards per role + CSV exports that match counts across stages. *AC11*
- FR12 Security: BCrypt, rate limiting on login/scan, validation, no frontend trust. *AC12*

## 4. Non-functional requirements (targets to confirm)

- Scan API p95 < 500 ms at 20 concurrent scans, up to ~10,000 papers per exam.
- Concurrent duplicate requests → exactly one state transition (DB unique constraints + `SELECT … FOR UPDATE` / optimistic version).
- All timestamps UTC, shown in IST.
- Daily encrypted backups; restore tested.
- WCAG-friendly UI, keyboard-first scan screen.

## 5. State machines (backend-enforced)

| Dimension | Values | Allowed transitions |
|---|---|---|
| Collection | NOT_COLLECTED, COLLECTED, COLLECTION_EXCEPTION | NOT_COLLECTED→COLLECTED / COLLECTION_EXCEPTION; EXCEPTION→COLLECTED (controller) |
| Assignment | UNASSIGNED, ASSIGNED, RECEIVED, REASSIGNMENT_PENDING | UNASSIGNED→ASSIGNED→RECEIVED; ASSIGNED/RECEIVED→REASSIGNMENT_PENDING→ASSIGNED. Requires COLLECTED |
| Correction | NOT_STARTED, IN_PROGRESS, COMPLETED, REOPENED | NOT_STARTED→IN_PROGRESS→COMPLETED; COMPLETED→REOPENED→IN_PROGRESS. Requires RECEIVED |
| Marks | NOT_ENTERED, DRAFT, SUBMITTED, REOPENED, RESUBMITTED | NOT_ENTERED→DRAFT→SUBMITTED; SUBMITTED→REOPENED→RESUBMITTED. Requires correction COMPLETED |
| Approval | PENDING, APPROVED, REJECTED, RETURNED_FOR_REVIEW | PENDING→APPROVED/REJECTED/RETURNED. Requires marks SUBMITTED/RESUBMITTED. RETURNED→(marks reopened)→PENDING |
| Barcode | ACTIVE, REVOKED, REPLACED | ACTIVE→REVOKED/REPLACED |

Scan results: VALID, INVALID, MISMATCH, DUPLICATE_EVENT, ALREADY_PROCESSED, PENDING, REVIEW_REQUIRED (separate from lifecycle status).

## 6. Database (PostgreSQL)

Tables: users, roles, user_roles, students, examinations, subjects, centres, exam_registrations (UNIQUE student_id, exam_id, subject_id), exam_papers (UNIQUE registration_id; one column per state dimension + `version`), barcodes (UNIQUE public_id; status; paper_id), barcode_print_batches, examiners, assignment_batches, paper_assignments, scan_records (idempotency_key UNIQUE), collection_records, correction_records, marks_records (UNIQUE paper_id, version), paper_status_history, final_approvals, audit_logs (append-only).

Indexes: barcodes.public_id, exam_papers(exam_id, subject_id, status columns), paper_assignments(examiner_id), scan_records(paper_id, created_at).

## 7. API (v1, `/api/v1`)

auth/login · auth/refresh · auth/logout · users · students (+/import) · examinations · subjects · registrations · papers/{id} · papers/search · barcodes/generate · barcodes/{id}/reprint · scans · verification/check · collections · assignment-batches · assignments/{id}/receipt · corrections/{paperId}/start|complete · marks/{paperId}/draft|submit|reopen · approvals/{paperId} · reports/* · audit-logs

Standard error body: `{ code, message, details[], correlationId }`. Pagination: `page`, `size`, `sort`. Scan and submit calls accept `Idempotency-Key`.

## 8. Screens (React)

Login · role dashboards · Students (import) · Exams/Subjects · Barcode batches/print · **Scan & Verify** · Collection reconciliation · Assignments · Examiner dashboard · Correction + Marks · Final approval · Reports · Audit log.

## 9. Build plan (one module at a time, Postman-tested)

| Step | Scope |
|---|---|
| 3 | Project scaffold, Flyway V1, auth + RBAC, user admin |
| 4 | Master data, CSV import, registrations, papers, barcode generation + label PDF |
| 5 | Scanning, verification, collection, scan history |
| 6 | Assignment, correction workflow |
| 7 | Marks, approval, audit, reports |
| 8 | React UI per role, tests, Docker/deploy |

Tests: unit tests for every state transition, integration tests for duplicate/concurrent scans, auth tests per role.

## 10. Open items (non-blocking)

Marks scale (assumed 0–100, decimals allowed?), retention period, label size/printer, reminder/overdue SLA.
