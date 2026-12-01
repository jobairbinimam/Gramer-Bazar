# Security Specification & Threat Model

## 1. Data Invariants
1. **Product Integrity**: Every product in `/products/{productId}` must have a valid category from the 6 storefront categories, positive numeric price (`0 < price <= 1000000`), valid `https://` or `/src/assets/images/` image URL, and can only be created, updated, or deleted by a verified admin (`jbinimam@gmail.com` with `email_verified == true` or listed in `/admins/{uid}`).
2. **Order PII Isolation**: Orders in `/orders/{orderId}` contain customer PII (`customerName`, `customerPhone`, `customerEmail`, `deliveryAddress`). Guest checkout creation is permitted only with `status == "pending"`, bounded `items` array (`1 <= size <= 50`), valid server timestamp (`createdAt == request.time`), and strict allowlisted keys. Reading, listing, updating status, or deleting orders is strictly restricted to verified admins.
3. **Settings Protection**: `/settings/store` and `/settings/pixel` are readable by ID (`get`) so the storefront displays contact Gmail/phone and loads the active Meta Pixel ID, while listing and all writes are restricted to verified admins.
4. **Admin Escalation Prevention**: `/admins/{adminId}` cannot be created, updated, or deleted from any client SDK, and admin email checks mandate `request.auth.token.email_verified == true`.

## 2. Adversarial Payloads Blocked
1. **Shadow Field Injection on Order**: `{"customerName": "Rahim", ..., "isAdmin": true}` -> Rejected by `keys().hasOnly(...)`.
2. **Pre-Confirmed Order Spoofing**: Creating an order with `"status": "delivered"` -> Rejected by `incoming().status == 'pending'`.
3. **Non-Admin Product Price Tampering**: Updating `/products/p1` price to `1` as guest/non-admin -> Rejected by `isAdmin()`.
4. **Unverified Admin Email Spoof**: Auth token with `email == "jbinimam@gmail.com"` and `email_verified == false` -> Rejected by `email_verified == true`.
5. **Order PII Scraping**: Unauthenticated or non-admin `list` or `get` on `/orders` -> Rejected by `isAdmin()`.
6. **Oversized Order Line Items**: Submitting `items` array with 100 elements -> Rejected by `items.size() <= 50`.
7. **XSS Image URL Injection**: Creating product with `"imageUrl": "javascript:alert(1)"` -> Rejected by URL prefix regex.
8. **Forged Order Timestamp**: Creating order with backdated `createdAt` -> Rejected by `createdAt == request.time`.
9. **Path ID Poisoning**: Creating `/orders/invalid$id` or >128 char ID -> Rejected by `isValidId()`.
10. **Non-Admin Pixel Hijack**: Updating `/settings/pixel` as non-admin -> Rejected by `isAdmin()`.
11. **Self-Admin Promotion**: Writing `/admins/{myUid}` -> Rejected by `allow create: if false;`.
12. **Order Field Mutation Beyond Status**: Admin or user attempting to alter `createdAt` on order update -> Rejected by `affectedKeys().hasOnly(['status', 'updatedAt'])`.
