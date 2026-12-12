# Kaaram Podi Restaurant OS

A full-stack, dependency-free Node.js restaurant operating system built as a Kaaram Podi-specific POS rather than a generic dashboard.

## Included

- Staff login + roles: admin, manager, waiter, kitchen, billing
- Command dashboard
- Real table map with 12 seeded tables, live states and unique QR tokens
- Waiter POS with categories, heat filter and rolling multi-round sessions
- KOT generation with ticket numbers and round numbers
- Kitchen display with New → Cooking → Ready → Served flow
- Customer QR ordering tied to a specific table token
- Waiter confirmation queue for QR requests before kitchen firing
- Billing, tax calculation, multiple payment methods and automatic table closing
- Menu manager with live updates to waiter + QR ordering
- Staff manager
- Daily sales/top-item report
- Realtime Server-Sent Events across the operational screens
- Persistent JSON data store with audit log
- Defensive API responses and safe empty states

## Run on Termux / desktop

```bash
cd kaaram-podi-pos
node server.js
```

Open `http://localhost:3000`.

Demo logins:

- admin / admin123
- manager / manager123
- waiter / waiter123
- kitchen / kitchen123
- billing / billing123

## Customer QR

A customer URL is:

`/customer?table=T01&token=<table qr token>`

The table manager can use the table's `qrToken` from `data/db.json`. For production, replace the simple QR presentation with a printable QR label or generator integrated into the admin screen.

## Notes

This build is intentionally dependency-free so it can run directly in Node 18+ and can be pushed to Render without an npm install step.

For a production deployment, move the JSON store to a real database, hash passwords, add CSRF protection, use HTTPS-only cookies and add a proper QR generator/print pipeline.
