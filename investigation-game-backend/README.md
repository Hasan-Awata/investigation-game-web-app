<p align="center"><a href="https://laravel.com" target="_blank"><img src="https://raw.githubusercontent.com/laravel/art/master/logo-lockup/5%20SVG/2%20CMYK/1%20Full%20Color/laravel-logolockup-cmyk-red.svg" width="400" alt="Laravel Logo"></a></p>

<p align="center">
<a href="https://github.com/laravel/framework/actions"><img src="https://github.com/laravel/framework/workflows/tests/badge.svg" alt="Build Status"></a>
<a href="https://packagist.org/packages/laravel/framework"><img src="https://img.shields.io/packagist/dt/laravel/framework" alt="Total Downloads"></a>
<a href="https://packagist.org/packages/laravel/framework"><img src="https://img.shields.io/packagist/v/laravel/framework" alt="Latest Stable Version"></a>
<a href="https://packagist.org/packages/laravel/framework"><img src="https://img.shields.io/packagist/l/laravel/framework" alt="License"></a>
</p>

## Case bundle setup

### Upgrading to the current schema and bundle format

Fresh databases can run `php artisan migrate` directly. For an existing database that predates Management Trust, back up the database and media, pause application writes and workers, and run `php artisan migrate --force` on the previous Management Trust release (`cc464c2`). Verify that its migration ran using `php artisan migrate:status` before deploying this release and running migrations again. Existing trust balances and investigation progress carry over.

Character bundles require format v4 and the current character schema. An empty `characters` table needs no backfill. For an existing catalog, back up the database, pause application writes and workers, and set `CHARACTER_AUTHORING_BACKFILL` to an absolute path to a private JSON file before running `php artisan migrate`. Supply a JSON array with one object per existing character. Each object contains the integer `character_id`, `case_id`, and `zone_id` from that database and a nonblank authored `statement`. The migration validates all entries against the existing cases and zones before updating characters in place. Keep the mapping with the private backup.

Character-free bundles use v2 for standard evidence and v3 for template evidence. V4 supports the same template validation as v3. Character-bearing v2 and v3 manifests return a `format_version` validation error.

### V4 character manifest

Put each zone's unique `ref_id` in the same manifest as the characters. Each character has its own `ref_id`, a `zone_ref` that names one declared zone, and a required nonblank plain-text `statement`. Import trims outer whitespace and preserves paragraphs. `background` is separate and optional. A portrait path names an image packaged inside the ZIP.

```json
{
  "format_version": 4,
  "case": {
    "title": "After Hours",
    "story": "A package disappears during the night shift.",
    "XP_on_solve": 100
  },
  "characters": [
    {
      "ref_id": "clerk",
      "zone_ref": "depot",
      "name": "Night Clerk",
      "background": "Works at the dispatch desk.",
      "statement": "I signed in at ten.\n\nThe freight lift was already running.",
      "default_status": "available",
      "img": "media/characters/clerk.png"
    }
  ],
  "zones": [
    {
      "ref_id": "depot",
      "title": "Depot",
      "order_index": 1,
      "levels": [
        {
          "ref_id": "dispatch",
          "title": "Dispatch Desk",
          "details": "Inspect the dispatch desk.",
          "order_index": 1,
          "is_initial": true,
          "presentation_type": "location"
        }
      ]
    }
  ]
}
```

In choice outcomes, `"character_updates": [{"ref_id":"clerk","is_unlocked":true}]` delays the clerk's first appearance until a reveal resolves and the zone is discovered. A status-only update such as `{"ref_id":"clerk","status":"deceased"}` leaves discovery unchanged. Procedural requests use the same character reference in `required_character_refs`. The order of the top-level `characters` list becomes creation order on import.

### Verify case playability

The backend suite plays a synthetic case through import, inspection, interrogation, a procedural request, and a perfect verdict. Run the same check against any publisher bundle by supplying the case ZIP and a private walkthrough JSON file. The check uses an isolated in-memory database and temporary media storage.

```powershell
$env:CASE_PLAYABILITY_BUNDLE = 'PATH_TO_PRIVATE_CASE.zip'
$env:CASE_PLAYABILITY_WALKTHROUGH = 'PATH_TO_PRIVATE_WALKTHROUGH.json'
php vendor/phpunit/phpunit/phpunit --bootstrap vendor/autoload.php --do-not-cache-result --filter CasePlayabilityTest
Remove-Item Env:CASE_PLAYABILITY_BUNDLE, Env:CASE_PLAYABILITY_WALKTHROUGH
```

The walkthrough is a JSON list such as `[{"action":"inspect","index":1},{"action":"vote","index":2},{"action":"investigate","index":1}]`. For `inspect` and `vote`, count choices from 1 across the bundle's zones, levels, nodes, and choices in manifest order. For `investigate`, count from 1 within `investigation_requests`. The test starts the relevant interrogation on its first vote, files each request with its authored prerequisites, and submits all authored guilty suspects and vital evidence at the end. The gameplay API must accept each step and record a perfect solve. Update the walkthrough if the bundle's order changes. This verifies the supplied route through the case.

### Verified local Glasshouse installation

The local milestone uses MySQL, database queue/cache, Reverb and desktop Chromium. Glasshouse is published. VPS deployment remains a separate qualification.

Publishers can build a new bundle from the separately supplied private release sources:

```powershell
$env:GLASSHOUSE_PRIVATE_RELEASE_SOURCE = 'PATH_TO_PRIVATE_RELEASE_SOURCES'
php scripts/release-content/build-glasshouse-release.php PRIVATE_ORIGINAL.zip PRIVATE_RELEASE.zip --authoring
```

The adjacent provenance JSON records hashes. The exact reviewed-export input remains supported without `--authoring`. Unknown sources or differing media bytes are rejected.

Create a dedicated empty local MySQL database, set its name in local `.env`, keep `APP_ENV=local`, `QUEUE_CONNECTION=database`, `CACHE_STORE=database` and `BROADCAST_CONNECTION=reverb`, and ensure stale configuration caches cannot override these settings. Never print credentials. The installed local target is `investigation_game_local_release`; previous databases and source archives are retained.

```powershell
php artisan migrate --force
php artisan case:install-glasshouse PRIVATE_RELEASE.zip --approved-sha256=INDEPENDENTLY_APPROVED_DIGEST --confirm-database=investigation_game_local_release
composer run dev
```

Installation verifies the approved manifest/media and rejects a nonempty catalog. It never resets a database. Open `http://localhost:5173/` and register a fresh account. API uses port 8000; Reverb uses 8080. Keep the development command running for delayed answers; stop its owned services together after play. Browser observations and remaining qualification limits are recorded in `Plans.md`. To inspect the production frontend separately, stop the development frontend, run `npm run build`, then `npm run preview -- --host 127.0.0.1 --port 5173 --strictPort` from the frontend directory. Keep API, queue and Reverb running and verify the preview origin is allowed by local API configuration. Explicit IPv4 binding avoids a localhost IPv6-only listener during local browser checks.

For a local recovery drill, pause application writes, workers and maintenance first; capture MySQL with a protected credentials file and a transaction-consistent dump, plus required media and a checksum manifest. Restore into a separate empty database and media root, isolate queue/cache and provider writes, then resume saved progress through the UI. Do not overwrite the installed database or claim a dump import alone proves recovery. The 2026-11-03/04 local drill compared every restored table and 71 media checksums, then completed the saved game through the production frontend against the separate restored database/media root. The automated operational suite separately demonstrates isolated SQLite restoration.

Use `mysqldump --defaults-extra-file=PRIVATE.cnf --single-transaction --routines --triggers --hex-blob --result-file=database.sql DATABASE` while writers remain paused. Copy `public/assets` at the same capture point, record relative-path SHA-256 values, create a new empty restore database and import with `mysql --defaults-extra-file=PRIVATE.cnf RESTORE_DATABASE` using the dump as standard input. Delete the temporary credentials file after the operation. Set the restore process's `DB_DATABASE` and a distinct `CACHE_PREFIX`; serve its copied public media root and start its own queue listener with the same database selection. Preserve the original `.env`, database and media. Validate table contents and checksums before opening the saved room. Do not run either game's workers against the other's queue. These are local manual recovery instructions; production scheduling and intended-VPS qualification remain deferred.

### Windows filesystem-security qualification (TASK-07)

Run the following from the backend directory in a UAC-elevated terminal with the same PHP installation used by the application. Sandbox approval alone does not grant Windows administrator privileges. Use `whoami /priv` to record the token's privileges; successful execution of the real-symlink test below establishes filesystem capability. No permanent Developer Mode or security-policy change is required.

```powershell
php --version
whoami /priv
php vendor/phpunit/phpunit/phpunit --filter test_symlink_escape_cannot_authorize_reads_or_deletes tests/Feature/Admin/MediaOwnershipTest.php --display-skipped --fail-on-skipped --do-not-cache-result
php vendor/phpunit/phpunit/phpunit tests/Feature/Admin/MediaOwnershipTest.php --display-skipped --fail-on-skipped --do-not-cache-result
php vendor/phpunit/phpunit/phpunit --display-skipped --fail-on-skipped --do-not-cache-result
php vendor/phpunit/phpunit/phpunit tests/Operations --display-skipped --fail-on-skipped --do-not-cache-result
```

Require exit code zero for each command, actual assertions in the focused test, and no skipped essential behavior. Stop and investigate any failure or skip; do not substitute hard links or mocked filesystem checks. Tests use the PHPUnit SQLite configuration and temporary media fixtures, not the player database or installed case media. Keep configuration caches absent or explicitly redirected to an unused test-owned path so application configuration cannot override test isolation. The operational suite owns its temporary database/media tree and worker processes. Record revision, runtime, privilege context, commands and assertion counts in `PLANS.md`. Run frontend `npm test`, `npm run lint` and `npm run build` from the sibling frontend directory without elevation.

### Operations and recovery (TASK-08)

The user selected an existing VPS for later manual hosting; it has not been qualified. The historical PHP/Apache Dockerfile mentions Render and does not establish current deployment settings. Do not infer production settings from `.env.example` or the local environment. Never paste `.env`, cached configuration, tokens, queue payloads, failed exception bodies, or player records into verification reports.

| Evidence level | Current scope |
| --- | --- |
| Required | Persistent database and case media, asynchronous queue, supervised processes, scheduler, secure API/realtime, protected diagnostics and backups |
| Configured locally | MySQL, database queue/cache, Reverb; installed launch assets verified locally, including an isolated MySQL/media restore |
| Isolated demonstration | Explicit `tests/Operations` suite uses synthetic file-backed SQLite, private queue, separate PHP workers and restored media; see Plans.md for observed run results |
| Intended host | Existing VPS deferred; supervision, network delivery, deployment persistence, provider restore, and host backup procedures remain unverified |

Runtime: PHP >=8.2 with Composer lockfile platform requirements (including ZIP, database PDO driver and mbstring); CLI workers on Unix also need pcntl for effective job timeouts. Run `composer check-platform-reqs --lock`. Build frontend with its lockfile and a supported Node version (`npm ci`, `npm run build`); Vite variables are baked into that build. Set `APP_ENV=production`, `APP_DEBUG=false`, stable protected `APP_KEY`, HTTPS `APP_URL`, correct database credentials, and explicit asynchronous `QUEUE_CONNECTION=database`. Use persistent shared `CACHE_STORE=database` (or an already adopted shared Redis store), consistent cache prefix/key across replicas, and installed cache/jobs/failed-jobs tables. Do not use array/null cache or memory fallback for authentication budgets. Do not clear shared cache during deployment: this resets abuse counters and can erase queue restart signals.

Set `BROADCAST_CONNECTION` to the actual provider. Reverb needs matching public app key and backend app credentials, reachable backend publish endpoint, and frontend `VITE_REVERB_HOST/PORT/SCHEME`; distinguish the internal listening address from the public TLS endpoint. A nonempty `VITE_PUSHER_APP_KEY` selects Pusher instead. Serve API, channel authorization, and WebSockets securely; verify CORS and WebSocket upgrade forwarding for the exact frontend origin. Trust only identified proxies that sanitize forwarding headers. Never put provider secrets in Vite variables.

Preserve the database, `public/assets/cases`, any mutable signatures/other referenced local media, and `storage/app/public` if used across releases. Keep application keys and provider credentials outside images in the host's protected secret mechanism. Keep logs private with rotation and finite retention; use `LOG_CHANNEL=daily` or the existing host's protected log collection. Production exception reports intentionally omit raw messages/bindings/arguments; diagnose using class, source file/line, revision and safe operation identifiers. Failed-job records still contain Laravel exception details and payloads: restrict database access and never publish them. Apache case-media rules in the existing image forbid script execution; validate equivalent restrictions and permissions for mounted storage on the actual host. Bind mounts override image ownership. A persistent disk/mount is required for mutable files on ephemeral hosts; the image alone does not preserve uploads.

#### Process lifecycle and failure detection

Use the selected host's existing process manager, with automatic restart and private captured logs. Web, queue worker, Reverb (when selected), and scheduler are separate responsibilities. The current Docker default starts only Apache and runs migrations; it does not start workers or scheduling. Do not treat it as a complete service definition. Arrange migrations once per release before workers accept new-code jobs; coordinate replicas using the host's existing release mechanism. Preserve data/media mounts, install locked dependencies, build frontend, rebuild config/route/view caches, then restart supervised workers and Reverb. Keep `APP_KEY` stable. Avoid `composer setup` on production because it generates keys.

Worker command: `php artisan queue:work database --queue=default --sleep=1 --tries=3 --backoff=5 --timeout=60` (substitute the configured queue). Timeout must remain below `retry_after` (90 seconds by default). Use `php artisan queue:restart` and, for Reverb, `php artisan reverb:restart`; confirm old PIDs exit and the process manager starts new code. Shared persistent cache carries restart signals. A restart command returning successfully is not proof of a replacement worker. After upgrading, use the existing encounter repair step below only with deployment authorization.

Run `php artisan schedule:run` every minute through the host's existing scheduler, or supervise `php artisan schedule:work`. Verify `php artisan schedule:list`, timezone, captured exit failures and actual executions. Daily maintenance prunes rooms and expired Sanctum tokens (`--hours=24`). **Active rooms now survive indefinitely**, regardless of room `updated_at`; solved/failed rooms older than seven days remain eligible. Reads do not touch activity timestamps. This explicitly supersedes ISSUE-01's earlier fourteen-day active-room expiry. Monitor storage growth; indefinite retention is not a backup policy. Account/case deletion cascades remain unchanged.

Run `php scripts/operations-status.php` from the backend directory; optionally pass `--overdue-seconds=30`. JSON includes counts and at most twenty safe overdue/failed identifiers. Exit 0 means no observed failed jobs/overdue encounters, 1 requires investigation, and 2 means invalid settings or a dependency/unsupported-driver error. This read-only script supports database queues and database-UUID failed jobs. It is not an HTTP endpoint, process supervisor, alert transport, or proof of idle worker availability. Couple it with actual process status and the host's existing notification mechanism; assign an operator and prove a controlled alert reaches them. Diagnose config, connectivity, process logs and failed IDs before retrying only identified jobs. Never clear all queues, edit progress rows, or retry unrelated player jobs. `/up` only establishes application boot, not queue/realtime/backup health.

#### Consistent backup and isolated restore

1. Assign a backup/restore owner, frequency, retention, recovery-point and recovery-time targets before launch. Record protected storage location, last successful backup, checksum manifest and restore drill result. Do not introduce a new backup product implicitly.
2. Coordinate a consistent database/media capture: quiesce writes through the selected host's approved maintenance procedure, including workers, uploads and pruning, or use its existing coordinated snapshot facility. Maintenance mode alone does not stop workers. For MySQL use a protected defaults file/login profile and a transaction-consistent dump (including required routines/triggers); do not place passwords on command lines. For SQLite stop all writers and use the SQLite backup API or a consistent closed-database copy, accounting for WAL files. Include all player/progress tables, required local media, application revision and migration level. Case-bundle export is not a player-data backup.
3. Back up media with the same capture point and record relative paths and SHA-256 checksums. Keep the original assets referenced by Cloudinary URLs as well: document the account's actual backup/version recovery mechanism and resource types (audio uses video). Credentials or URLs alone are not an external-media backup. Required external assets without a demonstrated recovery path block sign-off. Store backups encrypted with restricted access; protect keys separately.
4. Restore into a new empty database and fresh media root, never over an existing database. Use the matching revision and protected key, isolated cache namespace/database, private queue, disabled mail/webhooks and disabled external writes. Rebuild configuration for the isolated targets before starting any worker. Validate checksums, permissions, schema and references; do not import provider assets into the live account during a drill.
5. With synthetic data where practical, authenticate through the normal interface, find the saved investigation, view required evidence/media, resume its saved question and complete further progression. Restart only drill-owned processes and repeat reads. Confirm normal release replacement preserves the selected persistent storage. Record elapsed recovery time and compare it to the agreed target. A dump that imports successfully is insufficient evidence.

Repeatable local checks: `php vendor/phpunit/phpunit/phpunit tests/Operations --display-skipped` and `php vendor/phpunit/phpunit/phpunit tests/Feature/OperationalSafetyTest.php`. The operational suite creates and removes only its own random temporary tree and stops only its own worker. It uses no live provider, player data, shared worker or MySQL instance. Synthetic SQLite file copying is not evidence for MySQL backup tooling, deployment-volume persistence, or Cloudinary recovery.

#### Intended-host acceptance record

Before checking TASK-08 complete, record host/revision, safe effective configuration, owner, commands, timestamps and outcomes. In a disposable host-matched staging instance, demonstrate real delayed delivery; process-manager restart; stopped-worker/failed-job notification; participant private-channel auth and event receipt; nonparticipant/unauthenticated rejection; browser convergence with sockets blocked but HTTP working; scheduled maintenance; persistent/shared authentication limits across restarts/replicas; generic production errors; deployment/media persistence; and a playable database plus local/external-media restore. Interruption, deployment, settings changes and restores on shared services need explicit authorization. No intended-host result is claimed here.

### Run the local app

From `investigation-game-backend`, run `composer run dev` to start the API, database queue listener, Reverb, and the sibling frontend together. Stop separately started copies first to avoid port conflicts. Interrogation countdowns require the queue listener: running only `php artisan serve` and Reverb will save votes without processing their delayed answers. Keep the development command running while playing. To add only the missing worker to an already running app, use `php artisan queue:work --sleep=1 --tries=3 --timeout=60` in a separate terminal.

### Restarting an unfinished investigation (TASK-01)

Apply `2026_11_01_000001_create_room_restarts_table` with the normal release migrations before serving the updated frontend. The menu's Restart Case action asks for confirmation, then calls authenticated `POST /api/rooms/restart` with `case_id` and the server-discovered previous `invite_code`; no tab storage is needed. Departure, encounter release, replacement initialization and retry tracking share one transaction. Retrying the same source room as the same player returns the same replacement, including after an interrupted HTTP response. Conflicts require refreshing discovery or leaving an unrelated active encounter; they do not discard that encounter automatically.

Restart abandons a solo attempt without adding a case verdict or XP penalty. Its empty old room receives the existing terminal `failed` storage status and remains subject to seven-day terminal retention. In shared rooms, only the requester leaves; host migration and remaining players' progression continue normally. Existing verdict history and replay reward reductions are preserved. Old queue deliveries remain scoped to their original group/room and are checked against current status and deadlines. Routine refresh/pagehide still uses the separate resumption behavior. No database reset or content import is required for this fix.

### Payment Telegram delivery

Apply the payment migrations before starting the API, worker, and scheduler on the release. Set `PAYMENTS_TELEGRAM_BOT_TOKEN` as a runtime secret, `PAYMENTS_TELEGRAM_CHAT_ID` to the operator's positive numeric user ID in the bot's private chat, and `PAYMENTS_TELEGRAM_FRONTEND_ORIGIN` to the HTTPS frontend origin. Start the chat with the dedicated bot and verify the destination with synthetic data. Keep these settings separate from the sales flag and configure them consistently on the API and worker.

Use an asynchronous queue and a shared cache with atomic locks across API and worker instances. Run the Laravel worker and run `php artisan schedule:run` every minute. Keep queue visibility or `retry_after` above the notification job's 25-second timeout. The scheduler scans for undelivered revisions, including interrupted attempts and orders with proof that predate the migration. Exclude bot HTTP URLs and bodies from request tracing, monitoring, and proxy logs.

In `APP_ENV=local`, an HTTPS review origin using `localhost` or `127.0.0.1` sends text-only notifications for local delivery tests. Use the local payment queue to review them. Configure a trusted HTTPS frontend reachable from the operator's device to test the action buttons.

Use **Telegram delivery** in the admin payment queue. A failure can be retried after the cause is fixed. For an uncertain initial send, search the configured private chat by order reference. If the message exists, verify the reference and link its numeric message ID. With a dedicated bot that has no other update consumer, an operator can reply to the message and obtain the original ID from the reply's `reply_to_message.message_id` in Telegram's update tooling. Keep that tooling and its credentials private. Confirm absence only after checking the configured chat. The worker will use the saved message ID for edits. Financial review and refund recording remain available through admin during delivery outages.

### Delayed interrogation recovery and worker operation

Use an asynchronous queue for interrogations. The inspected local configuration uses MySQL, `QUEUE_CONNECTION=database`, and `BROADCAST_CONNECTION=reverb`; production settings have not been verified. A synchronous or null queue cannot provide the five-second delayed progression contract. HTTP room reads never process answers.

Run `php artisan queue:work database --queue=default --sleep=1 --tries=3 --backoff=5 --timeout=60` under the deployment host's service supervisor with automatic restart and captured logs. Replace the connection/queue names if the effective configuration uses different values. Keep the worker timeout below the reservation retry interval (the database configuration defaults to 90 seconds). Keep Reverb supervised separately when using Reverb. After deploying backend changes, rebuild configuration as appropriate and run `php artisan queue:restart`; verify that the supervisor starts a worker using the new code.

The frontend keeps cached progress on temporary HTTP failures, checks active visible rooms every five seconds, refreshes on socket/network reconnection and visibility return, and requests a snapshot when a displayed deadline expires. Room reads time out after 15 seconds. Expired countdowns explain that submitted votes are saved and confirmation is pending; after 15 further seconds they explain the delay. Recovery does not require resubmitting an accepted vote. Hidden tabs resume synchronization when visible.

If confirmation remains delayed, check the effective queue connection and queue name, worker supervisor status/logs, overdue active encounter deadlines, and `php artisan queue:failed`. Restart a stopped worker to drain pending jobs. Diagnose failed jobs before retrying only their identified IDs with `php artisan queue:retry <id>`; do not edit gameplay rows or retry unrelated player jobs. Monitor failed jobs and overdue progression in the deployment's operational monitoring, including alerts for worker outages. Repeated delivery is protected by the existing deadline, room/group status, and resolution guards.

Deployment checklist (still pending): verify effective cached configuration and frontend realtime endpoints, private-channel authorization, supervised worker/Reverb restart, delayed progression, HTTP-only recovery, and an isolated worker interruption/restart. Local SQLite tests do not establish MySQL locking/concurrency or deployed delivery. Never stop shared services or consume player queues for interruption testing.

### Public authentication abuse protection

POST `/api/login` allows 30 requests per minute per client IP and 5 per minute per normalized email/IP pair. POST `/api/register` allows 5 per minute and 20 per hour per IP. These are Laravel fixed decay windows starting with the first counted request. Successful, invalid-credential, and validation requests count before controller execution; successful login does not reset counters. Rejections do not extend the exhausted window or execute account/token mutations. Each endpoint has separate buckets.

The broader IP allowance accommodates small groups sharing a connection while preventing email rotation from bypassing protection. Pair limits expire after a minute and do not lock an account on other IPs. Registration has a longer budget because each accepted registration creates persistent account and token data. Large shared networks may encounter limits; distributed clients can evade per-IP protection. These controls are a small-launch baseline, not a distributed attack defense.

Identifiers use trimmed lowercase email only for throttling, without changing authentication lookup or stored data. HMAC-SHA256 identifiers use the application key; raw email/IP, passwords, and tokens are not placed in limiter keys or new logs. HTTP 429 returns generic `error`/`message`, integer `retry_after` seconds, and Laravel's `Retry-After` and rate-limit headers. The frontend reads JSON retry information across origins, retains valid tokens and form values, and permits manual submission after its per-mode cooldown without automatic retries.

The inspected local configuration is Laravel 12.64 with `CACHE_STORE=database`; the existing cache/cache-lock migrations supply its tables. All API instances must share persistent database or Redis cache storage, application key, cache prefix, and configuration. Array/null cache or failover to process memory does not provide production enforcement. Cache clearing, key rotation, or changing prefixes resets counters. Preserve cache availability and rebuild cached configuration when deploying configuration changes.

Proxy trust is unchanged. The normal direct-host configuration uses the connecting address, ignoring arbitrary forwarded IP headers. Before deploying behind a proxy, identify its actual addresses and header-sanitization behavior, then configure only those trusted proxies. Do not trust all forwarded headers or all proxies blindly. Laravel hosting-specific defaults also need review on the intended host.

Host verification remains pending. On an isolated staging instance with disposable accounts: confirm effective cached cache/proxy settings; observe login request 6 for one pair, request 31 with rotating emails, registration request 6 in a minute and request 21 within an hour; inspect 429 JSON/headers and unchanged account/token counts; verify recovery after each window. Repeat across separate requests, application restarts and each replica, confirming shared counters and distinct genuine client IPs. Check forged forwarding headers cannot reset budgets. Verify normal login, existing-token replacement, registration and logout. Never perform abusive tests against player traffic or clear shared production cache for testing. Local SQLite/database-cache tests do not verify deployed MySQL, proxies, replicas or restart behavior.

### Repair encounters after upgrading

After deploying the backend and restarting queue workers, run `php artisan encounters:release-concluded` from the backend directory. It closes stale active encounter groups in solved/failed rooms in batches of 100 rooms, preserving votes, membership history, results, and XP. Each room is repaired transactionally; active investigations are untouched. The command reports the number of groups closed, can be safely rerun, and exits unsuccessfully if a repair fails. This is a deployment step for existing stale locks; newly concluded investigations release encounters automatically.

Enable PHP's ZIP extension for both CLI and web requests before running `composer install`. Run `composer check-platform-reqs --lock` to verify the installed extensions.

New case media lives in `storage/app/private/case-media`. Back it up with the database. Laravel checks publication, room membership and revealed media on download. PHP also uses private storage for temporary bundle extraction. Allow disk space for the upload, up to 200 MiB of extraction and another copy during import.

Run `php artisan case:privatize-media CASE_ID` to verify legacy references. Use `--inventory=PRIVATE_FILE` to write a private retirement inventory that contains old URLs and file hashes. Use `--source-root=PRIVATE_PUBLIC_ROOT` for a relocated legacy file tree and `--fetch-cloudinary` for owned Cloudinary assets. The operator must specify `--apply --confirm-database=DATABASE` to copy, verify and switch references. The command preserves originals. Retire old URLs in a separately authorized cutover after checking playback and backups.

Enroll existing admin accounts with `php artisan admin:enroll USER_ID` from a trusted interactive terminal. Store the one-use codes privately. Use `--recover` for an approved owner recovery and add `--reset-password` only when a new password is required. Recovery invalidates the selected account's sessions. Authoring requires a password and authenticator or recovery code with each 15-minute grant.

If Windows cannot run Symfony's hidden-input helper, rerun enrollment with `--show-code-input` in a private terminal. The six-digit code is visible while typed. Add the newly displayed setup key to the authenticator and keep the setup key and recovery codes private.

### Synchronous request budget

Import and export run in the HTTP request. Default import limits are a 50 MiB ZIP, 1,000 entries, 100 MiB per expanded file, 200 MiB total expansion and a 2 MiB manifest. Referenced images also have a 4 MiB/4096-pixel limit and audio a 10 MiB limit. Configure the web PHP SAPI's `upload_max_filesize=50M` and `post_max_size=52M` (multipart overhead), plus the server's body-size limit, to admit the supported upload size.

For local imports, start with finite host settings of `memory_limit=128M` and `max_execution_time=60`. On PHP-FPM, also set a finite wall-clock budget such as `request_terminate_timeout=90s`; align the proxy/web-server request timeout, for example Nginx `fastcgi_read_timeout 120s` or Apache `Timeout 120`. Apply equivalent finite limits on other hosts. The application does not override PHP limits. Memory, execution time, disk capacity and server timeouts are separate budgets.

Measured on 2026-10-30 with Windows/XAMPP PHP 8.2.12, SQLite in memory and the Laravel HTTP import route: a 51,965,595-byte ZIP (49.56 MiB), exactly 200 MiB expanded, a 2 MiB manifest and 20 distinct valid WAV files imported locally in 1.583 seconds with 62 MiB peak PHP allocation under 128M/60-second limits. Fixture generation was excluded; temporary media and the database were isolated. This measures the local request path, not production upload transfer or Cloudinary latency.

Before increasing bundle limits, repeat a representative largest supported import on the deployment host through its web server, including Cloudinary uploads if used, and record elapsed time and peak memory. Remote export downloads are sequential with a 20-second timeout per asset, so provider-heavy bundles need their own finite host request budget. A 512M memory setting is optional only when measurements and available RAM justify it; it does not solve a timeout or disk exhaustion.

## About Laravel

Laravel is a web application framework with expressive, elegant syntax. We believe development must be an enjoyable and creative experience to be truly fulfilling. Laravel takes the pain out of development by easing common tasks used in many web projects, such as:

- [Simple, fast routing engine](https://laravel.com/docs/routing).
- [Powerful dependency injection container](https://laravel.com/docs/container).
- Multiple back-ends for [session](https://laravel.com/docs/session) and [cache](https://laravel.com/docs/cache) storage.
- Expressive, intuitive [database ORM](https://laravel.com/docs/eloquent).
- Database agnostic [schema migrations](https://laravel.com/docs/migrations).
- [Robust background job processing](https://laravel.com/docs/queues).
- [Real-time event broadcasting](https://laravel.com/docs/broadcasting).

Laravel is accessible, powerful, and provides tools required for large, robust applications.

## Learning Laravel

Laravel has the most extensive and thorough [documentation](https://laravel.com/docs) and video tutorial library of all modern web application frameworks, making it a breeze to get started with the framework. You can also check out [Laravel Learn](https://laravel.com/learn), where you will be guided through building a modern Laravel application.

If you don't feel like reading, [Laracasts](https://laracasts.com) can help. Laracasts contains thousands of video tutorials on a range of topics including Laravel, modern PHP, unit testing, and JavaScript. Boost your skills by digging into our comprehensive video library.

## Laravel Sponsors

We would like to extend our thanks to the following sponsors for funding Laravel development. If you are interested in becoming a sponsor, please visit the [Laravel Partners program](https://partners.laravel.com).

### Premium Partners

- **[Vehikl](https://vehikl.com)**
- **[Tighten Co.](https://tighten.co)**
- **[Kirschbaum Development Group](https://kirschbaumdevelopment.com)**
- **[64 Robots](https://64robots.com)**
- **[Curotec](https://www.curotec.com/services/technologies/laravel)**
- **[DevSquad](https://devsquad.com/hire-laravel-developers)**
- **[Redberry](https://redberry.international/laravel-development)**
- **[Active Logic](https://activelogic.com)**

## Contributing

Thank you for considering contributing to the Laravel framework! The contribution guide can be found in the [Laravel documentation](https://laravel.com/docs/contributions).

## Code of Conduct

In order to ensure that the Laravel community is welcoming to all, please review and abide by the [Code of Conduct](https://laravel.com/docs/contributions#code-of-conduct).

## Security Vulnerabilities

If you discover a security vulnerability within Laravel, please send an e-mail to Taylor Otwell via [taylor@laravel.com](mailto:taylor@laravel.com). All security vulnerabilities will be promptly addressed.

## License

The Laravel framework is open-sourced software licensed under the [MIT license](https://opensource.org/licenses/MIT).
