# Approach

Build an npm-workspaces monorepo with four packages: `packages/worker` (Cloudflare Worker + D1, written in TypeScript), `packages/api` (a typed client that both apps share), and two Expo apps, `packages/user-app` and `packages/admin-app`.

**Auth**
- Login uses email + code + device id. It returns an HMAC-SHA256 token that holds the user id, device id, role and expiry.
- The stream and list endpoints only check that token. They never read D1.
- Admin endpoints check the token and then the user's role in D1.

**Video**
- The Worker signs a Google service-account JWT with WebCrypto to get an access token. It caches that token.
- It proxies Drive `alt=media` requests and forwards the Range header.
- The video list is cached in KV.
- A Workers rate-limiting binding caps stream requests per user.

**Apps**
- The user app turns on FLAG_SECURE and has no download path.
- An EAS/Gradle profile builds the user APK.

**Placeholders**
Every value the owner must supply is a placeholder in an example file:
- Drive folder ID
- service-account JSON
- Worker URL
- HMAC secret
- code pepper
- admin email
- D1 database id
- KV id

# Steps

1. **Monorepo skeleton** (Monorepo structure)
   - Root `package.json` with `"workspaces": ["packages/*"]`, plus `tsconfig.base.json`, `.gitignore` (ignore `.dev.vars`, `.env`, `*.keystore`, `node_modules`) and a `README.md`.
   - Create `packages/worker`, `packages/api` (name `@app/api`), `packages/user-app` and `packages/admin-app`.
   - Make sure both apps use one copy of `react` and `react-native`. Use a single version through the root and Expo's default monorepo Metro support. Add `metro.config.js` in each app using `getDefaultConfig` from `expo/metro-config`, with `watchFolders` set to the repo root.

2. **Placeholder config** (Monorepo structure, metric 3)
   - `packages/worker/wrangler.toml` contains:
     - a D1 binding `DB` with `database_id = "REPLACE_WITH_D1_DATABASE_ID"`
     - a KV binding `CACHE` with `id = "REPLACE_WITH_KV_ID"`
     - `[vars] DRIVE_FOLDER_ID = "REPLACE_WITH_DRIVE_FOLDER_ID"`
     - a `[[ratelimits]]` binding `STREAM_LIMITER` (for example 120 requests per 60 s; see step 9)
   - `packages/worker/.dev.vars.example` contains:
     - `HMAC_SECRET=REPLACE_WITH_LONG_RANDOM_SECRET`
     - `CODE_PEPPER=REPLACE_WITH_RANDOM_PEPPER`
     - `GOOGLE_SERVICE_ACCOUNT_JSON={"client_email":"REPLACE@PROJECT.iam.gserviceaccount.com","private_key":"REPLACE_WITH_PRIVATE_KEY"}`
     - `ADMIN_EMAIL=admin@example.com`
   - In production these are set with `wrangler secret put`.
   - `packages/user-app/.env.example` and `packages/admin-app/.env.example` contain `EXPO_PUBLIC_WORKER_URL=https://REPLACE-WITH-WORKER.workers.dev`. Each `app.config.ts` exposes it, and the shared api client reads it.

3. **D1 schema** (D1 database schema)
   Add `packages/worker/migrations/0001_init.sql` with these tables:
   - `users`: `id` TEXT PK, `email` TEXT UNIQUE NOT NULL (stored lowercase), `role` TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user','admin')), `disabled` INTEGER NOT NULL DEFAULT 0, `created_at`.
   - `login_codes`: `id` PK, `user_id` FK → users, `code_hash` TEXT NOT NULL, `active` INTEGER DEFAULT 1, `created_at`. There is **no plaintext code column**.
   - `devices`: `user_id` PK/FK (this enforces one device per account), `device_id` TEXT NOT NULL, `bound_at`.
   - `videos`: `id` TEXT PK, `title`, `drive_file_id` UNIQUE, `mime_type`, `size`, `created_at`.

   Add indexes on `users.email` and `login_codes.user_id`. Add the scripts `db:migrate:local` (`wrangler d1 migrations apply DB --local`) and `db:migrate:remote`.

4. **Worker crypto helpers** (Login, Stream endpoint, Admin)
   Create `packages/worker/src/crypto.ts` with:
   - `generateCode()`: 8 characters from an unambiguous alphabet, using `crypto.getRandomValues`.
   - `hashCode(code)`: HMAC-SHA256 with `CODE_PEPPER`, hex output.
   - `signToken({sub, dev, role, exp})` and `verifyToken()`: base64url payload plus an HMAC-SHA256 signature with `HMAC_SECRET`. Compare in constant time and check `exp`.
   - A timing-safe compare helper.

   Tokens last about 12 h.

5. **Auth routes** (Login with email, code and device binding)
   Put a small router in `packages/worker/src/index.ts` (plain or Hono) and the auth routes in `src/routes/auth.ts`.

   `POST /auth/login {email, code, deviceId}`:
   - Find the user by lowercase email. An unknown email returns 401 and a disabled user returns 403.
   - Hash the code and compare it with the active `login_codes` row. A mismatch returns 401.
   - If there is no `devices` row, insert one with this `deviceId`. If the row has a different device, return 403 `device_mismatch`.
   - On success, return `{token, user:{id,email,role}}`. No token is issued on any failure.

   `POST /auth/refresh` (bearer token + `X-Device-Id`):
   - Re-checks D1: the user is not disabled and the device still matches.
   - Issues a new token, so disable and reset take effect within one token lifetime.
   - The apps call it at startup.

6. **Admin routes** (Admin endpoints protected by role)
   Create `src/routes/admin.ts` with a `requireAdmin` middleware:
   - A missing or invalid token returns 401.
   - It then loads the user from D1. If `role !== 'admin'`, the user is disabled, or the device does not match the token, it returns 403.

   Endpoints:
   - `POST /admin/users {email}`: creates the user, generates a code, stores only `hashCode(code)`, and returns `{user, code}` once.
   - `GET /admin/users`: lists users with role, disabled flag and bound device.
   - `POST /admin/users/:id/reset-device`: deletes the `devices` row.
   - `POST /admin/users/:id/disable`
   - `POST /admin/users/:id/code`: marks old codes inactive, inserts a new hash, and returns the plaintext once.
   - `POST /admin/videos {title, driveFileId}`: checks the file with Drive `files.get?fields=id,name,mimeType,size,parents` and requires `parents` to include `DRIVE_FOLDER_ID`. It then inserts the row and deletes the KV video-list key.

   **Admin bootstrap:** add `packages/worker/scripts/bootstrap-admin.mjs`.
   - It reads `ADMIN_EMAIL` and `CODE_PEPPER` from env.
   - It generates a code and prints it once.
   - It runs `wrangler d1 execute` to insert the admin user with `role='admin'` and the hashed code.

   The admin then logs in from their phone, which binds that phone.

7. **Google access token** (Video proxy, Caching)
   Create `src/google.ts` with `getAccessToken(env)`:
   1. Return the module-scope cached token if it is still valid (with a 60 s margin).
   2. Otherwise check the Cache API or KV key `google_token` (it holds the expiry).
   3. Otherwise build an RS256 JWT: import the PKCS8 key from `GOOGLE_SERVICE_ACCOUNT_JSON`, use scope `https://www.googleapis.com/auth/drive.readonly`, and POST to `https://oauth2.googleapis.com/token`.
   4. Store the result with a TTL of `expires_in - 60`.

   Let the Drive API base URL be overridden through an env var, only so tests can mock it.

8. **Video list** (User app list, Caching)
   `GET /videos` checks the token and `X-Device-Id` with HMAC only.
   - It reads the list from KV key `videos:list`.
   - On a miss, it loads the list from D1 once and writes it back to KV with a TTL of a few hours. `POST /admin/videos` also invalidates this key.
   - It returns `[{id,title,mimeType,size}]` and never returns Drive URLs or file ids.

9. **Stream endpoint** (Video proxy, Stream endpoint, Caching)
   `GET /stream/:videoId`:
   1. Read the token from `Authorization: Bearer` and the device from `X-Device-Id`. A missing, bad-signature or expired token returns 401. If the token's `dev` differs from the header, return 403. **No D1 query here.**
   2. Call `env.STREAM_LIMITER.limit({key: sub})`. If it fails, return 429.
   3. Get `drive_file_id` from the cached KV list (the same cache as step 8). An unknown id returns 404.
   4. Fetch `https://www.googleapis.com/drive/v3/files/{id}?alt=media` with the cached bearer token and the client's `Range` header.
   5. Stream `resp.body` through without buffering. Copy the status (206 or 200), `Content-Range`, `Content-Length`, `Content-Type` and `Accept-Ranges: bytes`. Add `Cache-Control: private, no-store` and `Content-Disposition: inline`.

   Set the limit high enough for seeking, and note the value in the README.

10. **Worker tests** (verifies Login, Admin, Stream and Caching metrics)
    Use `vitest` with `@cloudflare/vitest-pool-workers` and local D1 migrations in `packages/worker/test/`. Mock the Google endpoints with `fetchMock`. Cover:
    - Login binds the device and returns a token.
    - A second device is rejected.
    - A wrong code, unknown email or disabled user gets no token.
    - Every admin endpoint returns 401 with no token and 403 with a user-role token.
    - Create user and new code return the code, and the D1 row holds only the hash, which is not equal to the code.
    - After reset-device, a new device can log in.
    - Stream with a missing, tampered, expired or wrong-device token returns 401/403.
    - A spy on the D1 binding records zero queries during stream and repeat list calls.
    - The Range header reaches the mocked Drive, and a 206 with `Content-Range` passes back.
    - Two streams cause only one token fetch to Google.
    - Repeat `/videos` calls cause no D1 query.
    - Going over the limit returns 429 (mock the limiter binding).

11. **Shared api package** (Monorepo structure, both apps)
    `packages/api/src/index.ts` exports `createApi(baseUrl)` with:
    - `login`, `refresh`, `listVideos`
    - `streamSource(videoId, token, deviceId)`, which returns `{uri, headers}`
    - `admin.createUser`, `admin.listUsers`, `admin.resetDevice`, `admin.disableUser`, `admin.newCode`, `admin.addVideo`
    - shared types and an `ApiError` that carries the status

    It also exports `getDeviceId()`, which uses `expo-application` `getAndroidId()` and falls back to a UUID stored in `expo-secure-store`. Both apps depend on `@app/api` and make no `fetch` calls of their own.

12. **Admin app** (Admin app works without hardcoded secrets)
    In `packages/admin-app`:
    - A login screen (email + code + device id through `@app/api`). Store the token in SecureStore.
    - Screens:
      - Users list, with reset device, disable and new code actions that show the code in a copyable dialog.
      - Create user, which shows the generated code once.
      - Add video (title + Drive file id).
    - After login, read the role and show "not an admin" when the role is not admin.
    - The only config is `EXPO_PUBLIC_WORKER_URL`. There are no keys or passwords.

13. **User app** (User app lists and plays videos, Content protection)
    In `packages/user-app`:
    - A login screen, then a video list from `listVideos`, then a player screen using `expo-video` with `source = api.streamSource(...)`. The URL is the Worker `/stream/:id` with auth headers.
    - Call `refresh` on startup. On 401, send the user back to login.
    - Call `ScreenCapture.preventScreenCaptureAsync()` from `expo-screen-capture` at the root layout and never allow it again. This sets FLAG_SECURE on Android. If that is unreliable on the target SDK, add a small config plugin in `packages/user-app/plugins/withFlagSecure.js` that sets `FLAG_SECURE` in `MainActivity.onCreate`.
    - Leave out `expo-file-system`, `expo-media-library` and sharing modules. Add no download or share buttons, and keep picture-in-picture and casting off.

14. **APK build** (Installable user APK)
    In `packages/user-app/app.config.ts`, set `android.package = "com.example.videos"` (a placeholder), the name and the icon.

    Add `packages/user-app/eas.json` with a `preview` profile using `android.buildType = "apk"` and env `EXPO_PUBLIC_WORKER_URL`.

    Document both build routes in the README:
    - `eas build -p android --profile preview`
    - `npx expo prebuild -p android` then `cd android && ./gradlew assembleRelease`, with a placeholder keystore config

    Document the setup steps too:
    - create D1 and KV
    - apply migrations
    - set secrets
    - share the Drive folder only with the service-account email, with link sharing off
    - deploy
    - run bootstrap-admin
    - set the app `.env`

# Verification

**Monorepo structure**
- `packages/` holds exactly user-app, admin-app, api and worker.
- `grep -r "@app/api"` finds imports in both apps, and neither app contains its own `fetch(`.
- Example files hold only `REPLACE_…` / `example.com` values. No real `.dev.vars` or `.env` is committed.

**D1 schema**
- `npm run db:migrate:local -w packages/worker` exits 0.
- `wrangler d1 execute DB --local --command "PRAGMA table_info(login_codes)"` shows `code_hash` and no plaintext code column. Tables `users` (email, role, disabled), `login_codes`, `devices` and `videos` exist.

**Login, admin endpoints, stream endpoint, caching and rate limiting**
- `npm test -w packages/worker` passes all the cases in step 10.
- Spot-check with `wrangler dev` and curl:
  - login → 200 + token
  - second device → 403
  - bad code → 401
  - admin routes with no token → 401, with a user token → 403
  - `curl -H "Range: bytes=0-99"` on `/stream/:id` → 206 with `Content-Range`
  - the limit exceeded → 429

**Video proxy**
- `grep -ri "private_key\|BEGIN PRIVATE\|client_email" packages/user-app packages/admin-app packages/api` finds nothing.
- An unauthenticated `curl https://www.googleapis.com/drive/v3/files/<id>?alt=media` and the Drive share link both return 401/403/404. Only the Worker serves the bytes.
- The list response contains no Drive ids or URLs.

**Admin app**
- The app runs on a device with the bootstrapped admin and logs in through the shared flow.
- Every screen works against `wrangler dev` or the deployed Worker, and created-user codes are shown.
- `grep -riE "password|api[_-]?key|secret|private_key" packages/admin-app/src` finds no credential values.

**User app**
- After login, the list matches `/videos`.
- Network logs or `wrangler tail` show playback hitting `/stream/:id` with 206 responses, and seeking issues new Range requests that succeed.

**Content protection**
- On an Android device, a screenshot or screen recording during playback is blocked or black.
- A search for download/share/file-system modules in `packages/user-app` finds nothing, and the UI has no download control.

**Installable APK**
- The preview build produces an `.apk`, and `adb install` succeeds.
- With `EXPO_PUBLIC_WORKER_URL` pointing to the deployed Worker and the owner's real values filled in, login and playback work on the device. Until then, use a test Worker URL.
