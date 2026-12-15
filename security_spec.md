# Freshy Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. Every `products`, `notifications`, `userPreferences`, `pushSubscriptions`, and `userRecipeProfiles` document belongs to a single verified user (`userId == request.auth.uid` and `request.auth.token.email_verified == true`).
2. `userId` and `createdAt` are immutable once created (`incoming().userId == existing().userId` and `incoming().createdAt == existing().createdAt`).
3. Server timestamps (`request.time`) are strictly enforced on `createdAt` (create) and `updatedAt` / `sentAt` (create/update).
4. All document IDs match `^[a-zA-Z0-9_\-]+$` and are bounded to 128 characters.
5. `products.imageUrl` is strictly bounded (`<= 300000` characters), and `userRecipeProfiles` lists are bounded (`allergies <= 15`, `pantryStaples <= 20`, `favorites <= 30`) to prevent document exhaustion.
6. Every `allow list` query rule enforces `resource.data.userId == request.auth.uid` so unauthorized scraping fails even if client filters are bypassed.

## 2. Adversarial Payloads ("Dirty Dozen")
1. Unauthenticated read of `/products/prod_1` -> `PERMISSION_DENIED`.
2. Unverified email (`email_verified == false`) write to `/products/prod_1` -> `PERMISSION_DENIED`.
3. Cross-user read: User B reading User A's product `/products/prod_a` -> `PERMISSION_DENIED`.
4. Cross-user list query without owner constraint -> `PERMISSION_DENIED`.
5. Identity spoofing on create: User A creating product with `userId: "user_b"` -> `PERMISSION_DENIED`.
6. Shadow field injection on create: Adding `isAdmin: true` to `/products/prod_1` -> `PERMISSION_DENIED`.
7. Shadow field injection on update: Updating `userId` or `createdAt` on `/products/prod_1` -> `PERMISSION_DENIED`.
8. Invalid category enum (`categoryId: "invalid"`) -> `PERMISSION_DENIED`.
9. Invalid expiration date format (`expirationDate: "tomorrow"`) -> `PERMISSION_DENIED`.
10. Oversized ID path poisoning (`id` > 128 chars or containing invalid symbols) -> `PERMISSION_DENIED`.
11. Negative or zero quantity (`quantity: 0` or `-5`) -> `PERMISSION_DENIED`.
12. Cross-user notification mark-as-read or arbitrary notification field mutation -> `PERMISSION_DENIED`.
