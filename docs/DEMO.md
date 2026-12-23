# The public demo

A shareable link where anyone can see the system itself, without the source and without any real data.

## What it is

- The same app, run with `DEMO_MODE=1`.
- On first boot (and after every restart) it seeds a complete sample book: 4 products, 3 customers,
  4 credit sales with instalments, a payment, a return, a supplier with a payable, expenses, and a
  customer login for the portal.
- A banner on every page says it is a demo. A **Reset data** button puts the sample book back and
  signs everyone out. Reset is owner-only and throttled to once a minute.
- Signup is closed, so the shared book cannot fill with junk.
- Nothing real is ever stored: the demo uses its own database, its own directory and its own
  credentials.

## Demo logins

| Who | Login | Password |
|-----|-------|----------|
| Owner | demo@creditledger.local | demo12345 |
| Cashier | cashier@creditledger.local | demo12345 |
| Customer (portal) | 01012345678 | demo12345 |

## Run it locally

```bash
DEMO_MODE=1 DATA_DIR=/tmp/cl-demo npm start
```

## Deploy the demo free

`render.yaml` is a Render blueprint: Docker runtime, free plan, `DEMO_MODE=1`, data in `/tmp`.

1. Create a Render account (GitHub sign-in is enough; the free web service needs no card).
2. New → Blueprint → point it at this repository. Render reads `render.yaml`.
3. You get a URL like `https://creditledger-demo.onrender.com`.

Free-tier facts worth knowing before you share the link:

- The service **sleeps after ~15 minutes idle**; the first visit after that takes ~30-60 seconds.
- The disk is **ephemeral**: a restart or deploy reseeds the sample book. That is intended here.
- Free plan limits (hours, bandwidth) are generous for a demo but not for real use. The real install
  is the private repo plus `deploy/install.sh` on the trader's own machine.
