# Licensing (optional)

CreditLedger runs complete and free without a licence. A licence only lifts the free tier limits
and puts the customer's name on the product.

| Plan | Customers | Staff users |
|------|-----------|-------------|
| free (no key) | 25 | 5 |
| solo | unlimited | 1 |
| business | unlimited | 10 |

## How it works

A key is `CL1.<base64url payload>.<base64url signature>`, signed with an Ed25519 private key that
the seller keeps offline. The app carries only the public key (`src/license-public.pem`) and checks
the signature locally. Nothing phones home, and the app works offline.

```bash
node scripts/license.js keygen                      # once: writes license-private.pem + src/license-public.pem
node scripts/license.js issue --plan business --customer "Ahmed Stores" --days 365
node scripts/license.js verify <key>                # check a key before sending it
```

Put the key in the customer's `.env`:

```
LICENSE_KEY=CL1...
```

`license-private.pem` is in `.gitignore`. Back it up somewhere safe: losing it means you cannot
issue keys that the shipped public key accepts; leaking it means anyone can.

The limits are enforced in `POST /api/customers` and `POST /api/users` and reported by
`GET /api/license`.
