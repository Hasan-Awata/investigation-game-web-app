<p align="center"><a href="https://laravel.com" target="_blank"><img src="https://raw.githubusercontent.com/laravel/art/master/logo-lockup/5%20SVG/2%20CMYK/1%20Full%20Color/laravel-logolockup-cmyk-red.svg" width="400" alt="Laravel Logo"></a></p>

<p align="center">
<a href="https://github.com/laravel/framework/actions"><img src="https://github.com/laravel/framework/workflows/tests/badge.svg" alt="Build Status"></a>
<a href="https://packagist.org/packages/laravel/framework"><img src="https://img.shields.io/packagist/dt/laravel/framework" alt="Total Downloads"></a>
<a href="https://packagist.org/packages/laravel/framework"><img src="https://img.shields.io/packagist/v/laravel/framework" alt="Latest Stable Version"></a>
<a href="https://packagist.org/packages/laravel/framework"><img src="https://img.shields.io/packagist/l/laravel/framework" alt="License"></a>
</p>

## Case bundle setup

Run `php artisan migrate` on an empty database. The setup creates the schema without adding demo accounts or cases. The [manifest validator](app/Support/Case/CaseManifestValidator.php) defines the V1 bundle fields, and the [evidence catalog](config/evidence-template-catalog.json) defines the supported paper templates.

Import and export use the V1 bundle schema. Admin uploads and imports accept the optional boolean `store_locally` flag. Both values use the configured private case storage. Files are served through authenticated case-media endpoints. An export with a missing or unsupported media reference reports the affected manifest field. Use Admin to publish imported drafts or configure a sale price.

### Verify case playability

The backend suite verifies a synthetic case through import, linked location inspections, evidence and character discovery, and a perfect verdict. Leave `CASE_PLAYABILITY_BUNDLE` and `CASE_PLAYABILITY_WALKTHROUGH` unset to run this synthetic check.

To verify a publisher release separately, supply the release ZIP and its private inspection walkthrough. Both checks use an isolated in-memory SQLite database and temporary media storage.

```powershell
$env:CASE_PLAYABILITY_BUNDLE = 'PATH_TO_PRIVATE_CASE.zip'
$env:CASE_PLAYABILITY_WALKTHROUGH = 'PATH_TO_PRIVATE_WALKTHROUGH.json'
php vendor/phpunit/phpunit/phpunit --bootstrap vendor/autoload.php --do-not-cache-result --filter CasePlayabilityTest
Remove-Item Env:CASE_PLAYABILITY_BUNDLE, Env:CASE_PLAYABILITY_WALKTHROUGH
```

The walkthrough is a JSON list such as `[{"action":"inspect","index":1},{"action":"inspect","index":2}]`. Count choices from 1 across the bundle's zones, levels, nodes, and choices in manifest order. Order the inspections to release linked areas and points and acquire any required evidence before visiting them. The test submits all authored guilty suspects and vital evidence at the end. The gameplay API must accept each inspection and record a perfect solve. Update the walkthrough when the bundle's order changes.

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

Require exit code zero for each command, actual assertions in the focused test, and no skipped essential behavior. Stop and investigate any failure or skip; do not substitute hard links or mocked filesystem checks. Tests use the PHPUnit SQLite configuration and temporary media fixtures, not the player database or installed case media. Keep configuration caches absent or explicitly redirected to an unused test-owned path so application configuration cannot override test isolation. The operational suite owns its temporary database/media tree and worker processes. Record revision, runtime, privilege context, commands and assertion counts with the release verification results. Run frontend `npm test`, `npm run lint` and `npm run build` from the sibling frontend directory without elevation.

### Operations and recovery (TASK-08)

The user selected an existing VPS for later manual hosting; it has not been qualified. The historical PHP/Apache Dockerfile mentions Render and does not establish current deployment settings. Do not infer production settings from `.env.example` or the local environment. Never paste `.env`, cached configuration, tokens, queue payloads, failed exception bodies, or player records into verification reports.

| Evidence level | Current scope |
| --- | --- |
| Required | Persistent database and case media, asynchronous queue, supervised processes, scheduler, secure API/realtime, protected diagnostics and backups |
| Configured locally | MySQL, database queue/cache, Reverb; installed launch assets verified locally, including an isolated MySQL/media restore |
| Isolated demonstration | The `tests/Operations` suite uses synthetic file-backed SQLite, a private queue, separate PHP workers, and restored media |
| Intended host | Existing VPS deferred; supervision, network delivery, deployment persistence, provider restore, and host backup procedures remain unverified |

Runtime: PHP >=8.2 with Composer lockfile platform requirements (including ZIP, database PDO driver and mbstring); CLI workers on Unix also need pcntl for effective job timeouts. Run `composer check-platform-reqs --lock`. Build frontend with its lockfile and a supported Node version (`npm ci`, `npm run build`); Vite variables are baked into that build. Set `APP_ENV=production`, `APP_DEBUG=false`, stable protected `APP_KEY`, HTTPS `APP_URL`, correct database credentials, and explicit asynchronous `QUEUE_CONNECTION=database`. Use persistent shared `CACHE_STORE=database` (or an already adopted shared Redis store), consistent cache prefix/key across replicas, and installed cache/jobs/failed-jobs tables. Do not use array/null cache or memory fallback for authentication budgets. Do not clear shared cache during deployment: this resets abuse counters and can erase queue restart signals.

Set `BROADCAST_CONNECTION` to the actual provider. Reverb needs matching public app key and backend app credentials, reachable backend publish endpoint, and frontend `VITE_REVERB_HOST/PORT/SCHEME`; distinguish the internal listening address from the public TLS endpoint. A nonempty `VITE_PUSHER_APP_KEY` selects Pusher instead. Serve API, channel authorization, and WebSockets securely; verify CORS and WebSocket upgrade forwarding for the exact frontend origin. Trust only identified proxies that sanitize forwarding headers. Never put provider secrets in Vite variables.

Preserve the database and `storage/app/private/case-media` across releases. Preserve any configured local payment assets and `storage/app/public` if your deployment uses it. Keep application keys and provider credentials outside images in the host's protected secret mechanism. Keep logs private with rotation and finite retention; use `LOG_CHANNEL=daily` or the existing host's protected log collection. Production exception reports intentionally omit raw messages/bindings/arguments; diagnose using class, source file/line, revision and safe operation identifiers. Failed-job records still contain Laravel exception details and payloads: restrict database access and never publish them. Keep private case media outside the web root and verify storage permissions on the actual host. Bind mounts override image ownership. A persistent disk/mount is required for mutable files on ephemeral hosts; the image alone does not preserve uploads.

#### Process lifecycle and failure detection

Use the selected host's existing process manager, with automatic restart and private captured logs. Web, queue worker, Reverb (when selected), and scheduler are separate responsibilities. The current Docker default starts only Apache and runs migrations; it does not start workers or scheduling. Do not treat it as a complete service definition. Arrange migrations once per release before workers accept new-code jobs; coordinate replicas using the host's existing release mechanism. Preserve data/media mounts, install locked dependencies, build frontend, rebuild config/route/view caches, then restart supervised workers and Reverb. Keep `APP_KEY` stable. Avoid `composer setup` on production because it generates keys.

Run `php artisan queue:work database --queue=default --sleep=1 --tries=3 --backoff=5 --timeout=60` with the configured queue. Keep the timeout below `retry_after` (90 seconds by default). Use `php artisan queue:restart` and, for Reverb, `php artisan reverb:restart`. Confirm old PIDs exit and the process manager starts new code. Shared persistent cache carries restart signals.

Run `php artisan schedule:run` every minute through the host's existing scheduler, or supervise `php artisan schedule:work`. Verify `php artisan schedule:list`, timezone, captured exit failures and actual executions. Daily maintenance prunes rooms and expired Sanctum tokens (`--hours=24`). **Active rooms now survive indefinitely**, regardless of room `updated_at`; solved/failed rooms older than seven days remain eligible. Reads do not touch activity timestamps. This explicitly supersedes ISSUE-01's earlier fourteen-day active-room expiry. Monitor storage growth; indefinite retention is not a backup policy. Account/case deletion cascades remain unchanged.

Run `php scripts/operations-status.php` from the backend directory. The read-only script reports queued, reserved, and failed job counts and up to 20 failed job UUIDs for the configured database queue. Exit 0 means it found no failed jobs, 1 means it found failed jobs, and 2 means the check could not run. Monitor process status separately and use the host's notification mechanism to test delivery to the assigned operator. Diagnose configuration, connectivity, and worker logs before using `php artisan queue:retry <id>` for an identified failed job. Avoid clearing shared queues or editing gameplay progress during recovery.

#### Consistent backup and isolated restore

1. Assign a backup/restore owner, frequency, retention, recovery-point and recovery-time targets before launch. Record protected storage location, last successful backup, checksum manifest and restore drill result. Do not introduce a new backup product implicitly.
2. Coordinate a consistent database/media capture: quiesce writes through the selected host's approved maintenance procedure, including workers, uploads and pruning, or use its existing coordinated snapshot facility. Maintenance mode alone does not stop workers. For MySQL use a protected defaults file/login profile and a transaction-consistent dump (including required routines/triggers); do not place passwords on command lines. For SQLite stop all writers and use the SQLite backup API or a consistent closed-database copy, accounting for WAL files. Include all player/progress tables, required local media, application revision and migration level. Case-bundle export is not a player-data backup.
3. Back up media with the same capture point and record relative paths and SHA-256 checksums. Keep the original assets referenced by Cloudinary URLs as well: document the account's actual backup/version recovery mechanism and resource types (audio uses video). Credentials or URLs alone are not an external-media backup. Required external assets without a demonstrated recovery path block sign-off. Store backups encrypted with restricted access; protect keys separately.
4. Restore into a new empty database and fresh media root, never over an existing database. Use the matching revision and protected key, isolated cache namespace/database, private queue, disabled mail/webhooks and disabled external writes. Rebuild configuration for the isolated targets before starting any worker. Validate checksums, permissions, schema and references; do not import provider assets into the live account during a drill.
5. With synthetic data where practical, authenticate through the normal interface, find the saved investigation, view required evidence/media, resume its saved question and complete further progression. Restart only drill-owned processes and repeat reads. Confirm normal release replacement preserves the selected persistent storage. Record elapsed recovery time and compare it to the agreed target. A dump that imports successfully is insufficient evidence.

Repeatable local checks: `php vendor/phpunit/phpunit/phpunit tests/Operations --display-skipped` and `php vendor/phpunit/phpunit/phpunit tests/Feature/OperationalSafetyTest.php`. The operational suite creates and removes only its own random temporary tree and stops only its own worker. It uses no live provider, player data, shared worker or MySQL instance. Synthetic SQLite file copying is not evidence for MySQL backup tooling, deployment-volume persistence, or Cloudinary recovery.

#### Intended-host acceptance record

Before checking TASK-08 complete, record host/revision, safe effective configuration, owner, commands, timestamps and outcomes. In a disposable host-matched staging instance, demonstrate real delayed delivery; process-manager restart; stopped-worker/failed-job notification; participant private-channel auth and event receipt; nonparticipant/unauthenticated rejection; browser convergence with sockets blocked but HTTP working; scheduled maintenance; persistent/shared authentication limits across restarts/replicas; generic production errors; deployment/media persistence; and a playable database plus local/external-media restore. Interruption, deployment, settings changes and restores on shared services need explicit authorization. No intended-host result is claimed here.

#### Room revision recovery

Apply the room changes migration before serving the new API and frontend. The journal starts with the first room update after rollout. Existing revisions are not backfilled, and a gap that predates the journal returns `409 snapshot_required`.

In disposable staging rooms, record request counts and response body bytes for `/sync`, `/changes`, `?state_only=1`, content, and media. Compare a single missed update, a gap of more than 50 retained updates, and a cursor more than 512 revisions behind. Retained gaps should converge through replay with zero snapshots. An expired cursor should trigger one state-only snapshot and no downloads for cached records or media whose references still match.

### Run the local app

From `investigation-game-backend`, run `composer run dev` to start the API, database queue listener, Reverb, the sibling frontend, and the Laravel scheduler together. Stop separately started copies, including any standalone `php artisan schedule:work`, before launching. The scheduler runs room WebSocket renewals and payment notification recovery each minute.

### Restarting an unfinished investigation (TASK-01)

Apply the normal release migrations before serving the frontend. The menu's Restart Case action asks for confirmation, then calls authenticated `POST /api/rooms/restart` with `case_id` and the server-discovered previous `invite_code`. Departure, replacement initialization, and retry tracking share one transaction. Retrying the same source room as the same player returns the same replacement while the player belongs to it, including after an interrupted HTTP response.

Restart abandons a solo attempt without adding a case verdict or XP penalty. Its empty old room receives the terminal `failed` status and remains subject to seven-day retention. In shared rooms, the requester leaves and the remaining players continue with normal host migration. Existing verdict history and replay reward reductions carry forward. Reloads resume the existing room through the separate resumption path.

### Payment Telegram delivery

Apply the payment migrations before starting the API, worker, and scheduler on the release. Set `PAYMENTS_TELEGRAM_BOT_TOKEN` as a runtime secret, `PAYMENTS_TELEGRAM_CHAT_ID` to the operator's positive numeric user ID in the bot's private chat, and `PAYMENTS_TELEGRAM_FRONTEND_ORIGIN` to the HTTPS frontend origin. Start the chat with the dedicated bot and verify the destination with synthetic data. Keep these settings separate from the sales flag and configure them consistently on the API and worker.

Use an asynchronous queue and a shared cache with atomic locks across API and worker instances. Run the Laravel worker and run `php artisan schedule:run` every minute. Keep queue visibility or `retry_after` above the notification job's 25-second timeout. The scheduler scans for undelivered revisions, including interrupted attempts and orders with proof that predate the migration. Exclude bot HTTP URLs and bodies from request tracing, monitoring, and proxy logs.

In `APP_ENV=local`, an HTTPS review origin using `localhost` or `127.0.0.1` sends text-only notifications for local delivery tests. Use the local payment queue to review them. Configure a trusted HTTPS frontend reachable from the operator's device to test the action buttons.

Use **Telegram delivery** in the admin payment queue. A failure can be retried after the cause is fixed. For an uncertain initial send, search the configured private chat by order reference. If the message exists, verify the reference and link its numeric message ID. With a dedicated bot that has no other update consumer, an operator can reply to the message and obtain the original ID from the reply's `reply_to_message.message_id` in Telegram's update tooling. Keep that tooling and its credentials private. Confirm absence only after checking the configured chat. The worker will use the saved message ID for edits. Financial review and refund recording remain available through admin during delivery outages.

### Public authentication abuse protection

POST `/api/login` allows 30 requests per minute per client IP and 5 per minute per normalized email/IP pair. POST `/api/register` allows 5 per minute and 20 per hour per IP. These are Laravel fixed decay windows starting with the first counted request. Successful, invalid-credential, and validation requests count before controller execution; successful login does not reset counters. Rejections do not extend the exhausted window or execute account/token mutations. Each endpoint has separate buckets.

The broader IP allowance accommodates small groups sharing a connection while preventing email rotation from bypassing protection. Pair limits expire after a minute and do not lock an account on other IPs. Registration has a longer budget because each accepted registration creates persistent account and token data. Large shared networks may encounter limits; distributed clients can evade per-IP protection. These controls are a small-launch baseline, not a distributed attack defense.

Identifiers use trimmed lowercase email only for throttling, without changing authentication lookup or stored data. HMAC-SHA256 identifiers use the application key; raw email/IP, passwords, and tokens are not placed in limiter keys or new logs. HTTP 429 returns generic `error`/`message`, integer `retry_after` seconds, and Laravel's `Retry-After` and rate-limit headers. The frontend reads JSON retry information across origins, retains valid tokens and form values, and permits manual submission after its per-mode cooldown without automatic retries.

The inspected local configuration is Laravel 12.64 with `CACHE_STORE=database`; the existing cache/cache-lock migrations supply its tables. All API instances must share persistent database or Redis cache storage, application key, cache prefix, and configuration. Array/null cache or failover to process memory does not provide production enforcement. Cache clearing, key rotation, or changing prefixes resets counters. Preserve cache availability and rebuild cached configuration when deploying configuration changes.

Proxy trust is unchanged. The normal direct-host configuration uses the connecting address, ignoring arbitrary forwarded IP headers. Before deploying behind a proxy, identify its actual addresses and header-sanitization behavior, then configure only those trusted proxies. Do not trust all forwarded headers or all proxies blindly. Laravel hosting-specific defaults also need review on the intended host.

Host verification remains pending. On an isolated staging instance with disposable accounts: confirm effective cached cache/proxy settings; observe login request 6 for one pair, request 31 with rotating emails, registration request 6 in a minute and request 21 within an hour; inspect 429 JSON/headers and unchanged account/token counts; verify recovery after each window. Repeat across separate requests, application restarts and each replica, confirming shared counters and distinct genuine client IPs. Check forged forwarding headers cannot reset budgets. Verify normal login, existing-token replacement, registration and logout. Never perform abusive tests against player traffic or clear shared production cache for testing. Local SQLite/database-cache tests do not verify deployed MySQL, proxies, replicas or restart behavior.

### Case media and administrator access

Enable PHP's ZIP extension for both CLI and web requests before running `composer install`. Run `composer check-platform-reqs --lock` to verify the installed extensions.

New case media lives in `storage/app/private/case-media`. Back it up with the database. Laravel checks publication, room membership and revealed media on download. PHP also uses private storage for temporary bundle extraction. Allow disk space for the upload, up to 200 MiB of extraction and another copy during import.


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
