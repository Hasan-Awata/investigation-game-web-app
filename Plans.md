# Remove the Procedural Request Tray

## Approved scope

- Remove player and admin procedure screens, submission and authoring endpoints, procedure rewards and trust penalties, level gates, room history, and procedure contracts. Remove the physical schema used exclusively by the feature.
- Existing cases, bundles, walkthroughs, local database contents, and room progress need no conversion or playability work. Future cases use the surviving inspection and choice rules. Synthetic fixtures in automated tests can change to cover those rules.
- Keep discovery through initial content and choice outcomes. Keep linked areas, point-to-point unlocks, evidence prerequisites on points, evidence and level rewards from choices, character reveals, and duplicate-inspection handling. A discovered location uses those same checks when the procedure gate is gone.
- Keep evidence and character cards draggable, their overlay previews, and character transfers between Guilty and Unassigned. Keep the existing map, cards, room sidebar, admin layouts, keyboard interactions, and English and Arabic styling. Remove the tray drop destination and the sidebar drag-to-open behavior.
- Keep verdicts, including the 25-point trust penalty, trust depletion and terminal results, attempt replay, XP, and realtime updates. Removing procedure submissions removes their 5-point penalty. Keep shared evidence templates, including financial records and phone records. The older `room_played_wiretaps` cleanup is outside this removal.

## Cold-session and Git protocol

1. Read `PLANS.md` and `AGENTS.md` first. From the repository root run `git status --short`, `git rev-parse --short HEAD`, and `git diff --stat`. Check the Sprint Status table and latest Session Log entry. Inspect `graphify-out/graph.json` before tracing code and compare `built_at_commit` with HEAD. Verify the named definitions and callers in source if the graph is stale. Use `SECURITY.md` for backend and contract work, `DESIGN.md` for UI work, and `docs/design/asset-engineering.md` for bundles and media.
2. Start the first incomplete sprint only after the user explicitly approves that sprint. Approval of this plan authorizes the document. At each sprint handoff, leave the sprint diff and updated `PLANS.md` uncommitted for the user to review and commit. Once the user has committed it, require separate explicit approval before starting the next sprint. Treat 3A and 3B as separate approval and commit boundaries. If resuming the same sprint, reconcile its existing uncommitted diff before editing.
3. Keep the checkout's existing databases, queues, media and unrelated changes outside verification. Use a disposable copy with both apps at sibling paths so Laravel can read the frontend fixtures. Use a scratch placeholder `.env` and a generated test-only `APP_KEY`. Set `APP_ENV=testing`, `DB_CONNECTION=sqlite`, `DB_DATABASE=:memory:`, `DB_URL=` (empty), `CACHE_STORE=array`, `SESSION_DRIVER=array`, `QUEUE_CONNECTION=sync`, `BROADCAST_CONNECTION=null`, and `MAIL_MAILER=array`. Use a scratch storage root and fake external integrations in tests. Clear inherited `CASE_PLAYABILITY_BUNDLE`, `CASE_PLAYABILITY_WALKTHROUGH`, `PAYMENT_RACE_DATABASE_URL`, and `CHARACTER_AUTHORING_BACKFILL` from the default suite process. The schema sprint uses two disposable SQLite connections. The Windows audit needed a normal temp directory without a `#` in the path for Vitest module resolution.
4. Stop the affected work and ask the user if an unexpected dependency or gameplay rule change appears, if a named environment would be affected, or if an edit would expand the shared UI scope. Record the exact file, symbol, and behavior in the Session Log. Continue any independently authorized work in that sprint. Keep existing failure modes and security behavior for surviving actions. Ask before widening scope to repair a pre-existing failure.
5. Run the common automated gate plus the named sprint checks. A sprint stays incomplete for failing required checks or a known broken workflow within scope. Record exact counts, failures, skips, and environment limitations. Record the next exact file or command, update Sprint Status, append the Session Log, and hand the uncommitted changes back to the user.

## Baseline

Audit at `f9521d1031f667e8b52f6272129cae4ded99841f` on Windows with PHP 8.2.12, SQLite 3.39.2, Node 24.15.0, and Vitest 5.0.4.

| Check | Result |
| --- | --- |
| Backend `php artisan test --no-ansi` | 479 passed, 2 skipped, 4,219 assertions, 27.44 s. Skips were Windows symlink permission and the optional payment MySQL race test. |
| Frontend `npm test` | 62 files, 439 tests passed, 35.32 s. jsdom emitted a `scrollTo` diagnostic. |
| Backend `php artisan test --no-ansi --filter=test_an_imported_case_can_be_solved_through_its_walkthrough` with the tracked `full.zip` and a scratch walkthrough | 1 passed, 48 assertions, 1.37 s. The fixture used one request and three inspections. |
| Backend route inventory | 10 room routes, including `POST /api/rooms/{room}/investigate`, and 4 admin investigation-request routes. |
| Backend `php scripts/benchmark-backend.php` | Fresh room 21 queries and 7,376 bytes, warm median 8.71 ms and p95 10.15 ms. Deep room with 8 players and 30 linked inspections 21 queries and 178,910 bytes, warm median 102.92 ms and p95 114.49 ms. Room creation 36 queries and 236 bytes. Inspection 19 queries and 213 bytes. The benchmark measures shared location scenarios. |
| Lint and build | Frontend lint and build were outside the read-only audit commands. Capture their baseline before edits. The superseded plan reported existing repository-wide Pint violations. Capture the current Pint result before edits to distinguish pre-existing findings. |

## Common automated gate for every sprint

Use the checkout's installed dependencies in the disposable copy. If they are absent, run `composer install --no-interaction` from `investigation-game-backend` and `npm ci` from `investigation-game-frontend` in that copy, using their checked-in lockfiles. If dependency setup is blocked, record the command and error before handoff.

Run the following from the named directory after the sprint's focused checks. Run the same frontend lint and build and the backend Pint command on the unchanged baseline before Sprint 1 edits.

| Directory | Commands and exit evidence |
| --- | --- |
| `investigation-game-backend` | `php artisan test --no-ansi`. Run `php vendor/laravel/pint/builds/pint --test --format=json` and capture the reported paths and violations. Require no new violations and clean new PHP files. Compare existing findings to the unchanged baseline before treating a nonzero Pint exit as pre-existing. Record the exact baseline and sprint exit codes. If Pint reports a new violation in an edited block, fix the block and rerun. Keep unrelated formatting out of the diff. Laravel has no application build script in this app. |
| `investigation-game-frontend` | `npm test`, `npm run lint`, `npm run build`. Require exit 0 for each. |
| Repository root | `git diff --check` and `git status --short`. Review the complete sprint diff and record untracked sprint files explicitly. |

Keep synthetic coverage for authenticated room access, case-scoped inspection, released-only media and payloads, host-only verdicts, idempotency, and after-commit realtime. Preserve case-before-room lock order in inspections and authoring, room locks in verdict attempts, and existing archive validation, limits, atomicity, and media cleanup. Confirm SQLite tests are described as SQLite results. Report target database or live Reverb behavior only if exercised.

## Sprint 1 · Remove procedure fields from bundles

Keep the player and admin procedure runtime available through this checkpoint. Remove bundle authoring of procedures and move the synthetic bundle tests onto the existing location rules.

- `investigation-game-backend/app/Support/Case/CaseManifestValidator.php` — in `rules()` reject the presence of top-level `investigation_requests` and `zones.*.levels.*.required_request_ref` using `missing`, including empty arrays and null. Delete the old request rules, enum import, request registry in `buildRefRegistries()`, and procedure ref checks in `validateCrossReferences()`. Keep bundle formats 2, 3 and 4 and their existing character and media restrictions. Keep `next_question_index`, `unlock_evidence_refs`, `unlock_levels_refs`, `unlock_location_point_refs`, `character_updates`, and `required_evidence_refs`.
- `investigation-game-backend/app/Services/Case/CaseImportService.php` — in `persist()` remove the `request` map, `$levelRequiredRefs`, `required_request_id` write, request creation and pivot sync, and level gate patch pass. Remove the `InvestigationRequest` import and correct the pass comments. Keep `$levelNodes`, reference resolution and `mapOutcomes()` with the surviving inspection fields. In `convertPaperBundle()` keep existing version conversion, archive writing, and validation behavior.
- `investigation-game-backend/app/Services/Case/CaseExportService.php` — remove `investigationRequests.requiredEvidences` and `investigationRequests.requiredCharacters` from `export()`, the procedure array and loop from `buildManifest()`, the gate ref from `buildLevel()`, and `requestRef()`. Keep `formatVersion()`, `buildChoice()`, and media mapping.
- Edit only the root `case.json` entry in `investigation-game-backend/tests/Fixtures/case-bundles/{full.zip,minimal.zip,legacy-node-audio.zip}`. Remove `investigation_requests` and all `required_request_ref` keys. Preserve media entries byte-for-byte, all other manifest values, the full fixture's choice-linked alcove, cabinet and vault outcomes, and the negative fixture's node audio key. Remove the empty `investigation_requests` field from `investigation-game-backend/database/seeders/data/phase1_block_documents_test_case.json`.
- `investigation-game-backend/tests/Support/CaseBundleFactory.php` — omit the procedure key from `minimalManifest()`. In `roomCharacterDiscoveryBundle()`, omit the two requests and both vault level gates. Keep both reveal points, the vault unlock from `40,40|Locate the vault`, and the portrait. Remove the synthetic `Vault Call` reward, which served the second procedure.
- `investigation-game-backend/tests/Feature/RoomCharacterDiscoveryTest.php` — in `test_both_discovery_orders_release_the_dossier_and_protect_its_media()`, use `40,40|Locate the vault` as the vault unlock in both paths. Run it after the culprit reveal in the choice-first path and before the reveal in the zone-first path. Remove the procedure setup and three filings. Replace the empty-questions gate check with the released Desk questions and compare the vault unlock event against both Desk and Door IDs without relying on event array order. Rename the `discoveryOrder()` data labels. Preserve assertions for hidden dossiers and denied media, event filtering and deduplication, guest verdict denial, host verdict replay, participant removal, final XP, and query bounds.
- `investigation-game-backend/tests/Feature/CasePlayabilityTest.php` — in `fixtureManifest()`, grant the vital `proof` via the existing `locker` point's `unlock_evidence_refs` alongside its suspect reveal. Remove the request fixture and `investigate` action in `play()` and in `test_an_imported_case_can_be_solved_through_its_walkthrough()`. Keep the external walkthrough interface for `inspect` steps, linked area opening, point prerequisites, and the synthetic perfect verdict assertion. Use the existing synthetic default for the full suite.
- `investigation-game-backend/tests/Feature/Admin/CaseBundleRoundTripTest.php` — remove the procedure count, eager loads and request projection, and gate mapping from the normalized comparison. Assert exported root and level objects omit the retired keys in `test_full_bundle_import_export_reimport_round_trips()`. Keep the paper conversion, media, character and navigation fidelity checks.
- `investigation-game-backend/tests/Feature/Admin/CaseImportValidationTest.php` — remove procedure fields from `malformedFields()` and the successful manifest in `test_resolved_refs_import_successfully()`. In `test_all_errors_across_entities_report_together_in_a_single_422()` retain aggregate errors across surviving entities. Replace `test_unresolved_request_unlock_reference_returns_422()` and `test_unresolved_level_gate_returns_422()` with cases for nonempty and empty procedure lists and string and null gate refs. Assert the exact error path, 422, and zero case persistence. Retain the unrelated deprecated-field and legacy-node-audio rejection cases.
- Update the active bundle, playability, and install instructions in `investigation-game-backend/README.md`. Describe an inspection-only walkthrough and the current import fields. Keep the synthetic verification separate from publisher releases. Keep the approved-hash installation workflow in `investigation-game-backend/app/Console/Commands/InstallGlasshouse.php` and `investigation-game-backend/scripts/release-content/build-glasshouse-release.php`. Leave `cases/` and private release content as historical source material.

**Focused automated check — backend.**

```powershell
php artisan test --no-ansi --filter 'CasePlayabilityTest|CaseBundleRoundTripTest|CaseImportValidationTest|CaseExportTest|RoomCharacterDiscoveryTest|GlasshouseInstallationTest'
```

## Sprint 2 · Remove admin procedure authoring

Keep the player tray and player wire contract through this checkpoint. Change the admin UI and its HTTP boundary together.

- `investigation-game-backend/routes/api.php` — remove `GET /api/admin/cases/{case}/investigation-requests`, `POST /api/admin/investigation-requests`, and the `PUT` and `DELETE` routes at `/api/admin/investigation-requests/{investigationRequest}`. Remove the `AdminInvestigationRequestController` import. Keep admin auth, grant middleware, and all neighboring routes.
- Delete `investigation-game-backend/app/Http/Controllers/Admin/AdminInvestigationRequestController.php`, `investigation-game-backend/app/Http/Requests/Admin/{InvestigationRequestRequestTrait,StoreInvestigationRequestRequest,UpdateInvestigationRequestRequest}.php`, and `investigation-game-backend/tests/Feature/Admin/AdminInvestigationRequestValidationTest.php`.
- `investigation-game-backend/app/Http/Controllers/Admin/AdminCatalogController.php` — remove `investigationRequests()` and the model import. `investigation-game-backend/app/Http/Controllers/Admin/AdminLevelController.php` — remove the `required_request_id` write in `store()` and `update()`. `investigation-game-backend/app/Http/Requests/Admin/LevelRequestTrait.php` — replace the old existence validation with `missing` for that key. Keep level creation, update, case ownership, and admin grant checks.
- Add `investigation-game-backend/tests/Feature/Admin/AdminLevelProcedureRemovalTest.php` with `test_removed_gate_is_rejected_on_level_store_and_update()`. Use `tests/Feature/Admin/Concerns/ActsAsAdmin.php` for the grant and a valid location payload. Exercise `POST /api/admin/levels` and `PUT /api/admin/levels/{level}` with the retired key as a populated ID or nullable/empty input. Assert 422 on `required_request_id` and no create or update. Assert equivalent writes without that key succeed. The rejection rule prevents stale inputs from silently creating an ungated level.
- In `investigation-game-frontend/src/pages/Admin/AdminDashboard.tsx` remove the `requests` member from `AdminTab`, button and form render. Delete `investigation-game-frontend/src/pages/Admin/forms/InvestigationRequestForm.tsx`. In `investigation-game-frontend/src/pages/Admin/forms/Shared/AdminForms.module.css` remove `.admin-multiselect-group`, `.admin-multiselect-label`, `.admin-multiselect-hint`, `.admin-multiselect-box` and `.admin-reward-container`.
- In `investigation-game-frontend/src/pages/Admin/context/AdminContext.tsx` remove `fetchAdminRequests`, the `requests` query, its loading conditions and the `investigation_requests` projection. In `investigation-game-frontend/src/pages/Admin/hooks/useAdminMutations.ts` remove the `request` entity entry and `requests` invalidations. Keep the remaining invalidation keys and tab query conditions. In `investigation-game-frontend/src/pages/Admin/utils/validators.ts` remove `validateInvestigationRequestForm`.
- In `investigation-game-frontend/src/pages/Admin/forms/LevelForm.tsx` remove `required_request_id` from `initialFormState` and the edit payload, along with `availableRequests`, `requestOptions`, the gate select, and the label helper import. In `investigation-game-frontend/src/services/adminApi.ts` remove `fetchAdminRequests`, `createAdminInvestigationRequest`, `updateAdminInvestigationRequest`, and `deleteAdminInvestigationRequest`. In `investigation-game-frontend/src/services/adminContract.ts` remove `adminInvestigationRow`, `AdminInvestigationRequest`, and `AdminCase.investigation_requests`. Keep `levelFields` until the player cutover where its producer and consumers change together.
- In `investigation-game-frontend/src/locales/{en,ar}/translationAdmin.ts` remove `adminDashboard.requestsTab`, `forms.investigationRequestForm`, and `forms.levelForm.gatekeeperLabel` and `noRequirementOption`. In `investigation-game-frontend/src/pages/Admin/forms/QuestionForm/AdminLocationForm.test.tsx` remove the `investigation_requests` empty array from the `AdminCase` fixture. Remove `getInvestigationRequestLabel` from `investigation-game-frontend/src/types/index.ts` once the two admin forms no longer call it. Retain the procedure discriminator used by the player until 3B.

**Focused automated checks — backend.**

```powershell
php artisan test --no-ansi --filter 'AdminLevelProcedureRemovalTest|CatalogPaginationTest|AdminQuestionUpdateTest|CaseImportValidationTest'
php artisan route:list --path=investigation-requests --no-ansi
php artisan route:list --path=api/rooms --no-ansi
```

The admin route listing has zero procedure routes. The room listing still has the player procedure route through this checkpoint.

**Focused automated check — frontend.**

```powershell
npm test -- src/pages/Admin/forms/QuestionForm/AdminLocationForm.test.tsx src/pages/Admin/forms/CharacterForm.test.tsx src/pages/Admin/components/CaseBundleDropzone.integration.test.tsx src/services/roomContract.test.ts
```

## Sprint 3A · Prepare shared player verification for the cutover

Keep production code and the deployed wire shape intact in this sprint. Move shared coverage from request success to the surviving inspection flow. Dedicated procedure tests still verify the existing tray until 3B.

- `investigation-game-backend/tests/Feature/PlayerContractTest.php` — in `test_player_http_and_event_payloads_match_the_frontend_fixture()`, remove the `RequestFiled` event fake, request creation and pivot attachment, and the `/investigate` call. Make the already-hidden `Check the cabinet` choice grant `$proof` using `outcomes.unlock_evidence`. After inspecting `Open the alcove`, inspect the now-released cabinet through `/inspect`. Use the final `ItemsUnlocked` broadcast as `$unlock` and assert the proof is present with its conviction flag removed. Keep `$pointUnlock` from the first inspection. Keep outsider denial, withheld evidence, no authoring outcomes or character flags, terminal result, and verdict-derived trust checks. Drop the `approval` and `requestEvent` top-level fixture entries. Existing snapshot keys remain present with empty arrays until 3B.
- Regenerate `investigation-game-frontend/src/services/fixtures/player-contract.json` from the exact `$json` emitted by that Laravel test. Use a disposable copy of the test with its equality assertion temporarily replaced by a write to the copied fixture, run the focused command, and copy back only the generated JSON. Keep the equality assertion in the checkout. The fixture's source of truth is the HTTP and event output. The regenerated fixture includes the second inspection in terminal history and the evidence unlock through `ItemsUnlocked`.
- `investigation-game-frontend/src/services/roomContract.test.ts` — change `agrees on inspections, unlocks, and requests across HTTP and realtime` to validate `fixture.inspection`, `fixture.inspectionEvent`, `fixture.pointUnlock`, and `fixture.unlock`, including the proof ID and omission of its vital flag. In `normalizes Laravel-accepted nullable evidence on every shared read boundary` feed those test evidence rows into the `ItemsUnlocked` decoder and assert its normalized evidence. Continue exercising malformed response handling through the surviving verdict helper `submitSuspectVerdict`, using its input contract in `investigation-game-frontend/src/services/api.ts`. Preserve the existing case discovery, malformed snapshot, auth, and authoring tests. Leave the dedicated submission test in `investigation-game-frontend/src/services/api.investigation.test.ts`.
- `investigation-game-frontend/src/pages/GameRoom/GameRoom.recovery.test.tsx` — replace `merges request approvals idempotently and refreshes request availability when a level is discovered` with coverage of duplicate `LocationInspected` events for the same `choice_id` and a new level in `ItemsUnlocked`. Assert one inspection in local state, released level IDs, and a snapshot refresh for the level unlock. Keep the unknown-character and connection/listener cleanup cases.

**Focused automated checks.**

From `investigation-game-backend`:

```powershell
php artisan test --no-ansi --filter=test_player_http_and_event_payloads_match_the_frontend_fixture
```

From `investigation-game-frontend`:

```powershell
npm test -- src/services/roomContract.test.ts src/pages/GameRoom/GameRoom.recovery.test.tsx
```

## Sprint 3B · Remove player procedure runtime, UI and wire fields together

Ship the snapshot producer and decoder changes in one sprint. This cutover consumes the fixture and test preparation from 3A. It adds no compatibility endpoint, decoder shim, or substitute gate.

### Backend runtime

- In `investigation-game-backend/routes/api.php` remove `POST /api/rooms/{room}/investigate` and the controller import. Keep `EnsureRoomParticipant` and the other room routes.
- In `investigation-game-backend/app/Http/Controllers/GameRoomController.php` remove the `InvestigationRequestService` dependency, `completedRequests` and `filedRequests` eager loads, and `procedural_requests` projection from `show()`. In `projectPlayerLevels()` load questions for discovered levels, remove the completed-request map and gated branch, and remove `required_request_id` from the undiscovered-level hiding list. Keep the batched load, scoped room discovery, hidden questions and media, and `available_location_point_ids` rules.
- In `investigation-game-backend/app/Services/LocationInspectionService.php` remove only the `required_request_id` and `completedRequests()` guard in `inspect()`. Keep lock order, active status, participant checks, cross-case denial, discovered level and area checks, point prerequisites, hidden-point checks, and after-commit outcomes. Keep `ItemsUnlocked`, `LocationInspected`, and all their surviving payload fields.
- Remove `filedRequests()` and `completedRequests()` from `investigation-game-backend/app/Models/GameRoom.php` and `investigationRequests()` from `investigation-game-backend/app/Models/GameCase.php`. In `investigation-game-backend/app/Models/Level.php` remove `requiredRequest()` and the fillable field. Add `required_request_id` to Eloquent's hidden attributes for this checkpoint so hydrated admin and player level rows omit the column while it still exists physically. Sprint 4 removes the column and this hidden attribute together.
- Delete `investigation-game-backend/app/Http/Controllers/InvestigationRequestController.php`, `investigation-game-backend/app/Services/InvestigationRequestService.php`, `investigation-game-backend/app/Enums/InvestigationRequestType.php`, `investigation-game-backend/app/Events/RequestFiled.php`, `investigation-game-backend/app/Models/{InvestigationRequest,RoomFiledRequest}.php`, and `investigation-game-backend/tests/Feature/InvestigationRequestSubmissionTest.php`. Keep the verdict caller of `RoomSubmissionAttempts::run()`, the remaining Management Trust logic in `AssessmentService`, and private-room recipient filtering.
- In `investigation-game-backend/tests/Feature/ConcludedRoomIntegrityTest.php`, remove `RequestFiled` from `EVENTS`, remove `InvestigationRequestService` and its call, and rename `test_requests_and_verdicts_cannot_advance_terminal_rooms()` for verdicts only. Remove `room_investigation_requests` and `room_filed_requests` from the state snapshot list. Use `verdict` for the direct trust-depletion setup in `test_terminal_inspections_preserve_results_history_and_authentication()`. Preserve the terminal-state and active inspection assertions.
- In `investigation-game-backend/tests/Feature/PlayerContractTest.php`, replace request prerequisite privacy checks with absent-field checks for `room.procedural_requests`, `room.completed_requests`, `room.filed_requests` and `room.game_case.zones.0.levels.0.required_request_id`. Remove those keys from `active` and `terminal` in `investigation-game-frontend/src/services/fixtures/player-contract.json`; validate by fixture equality. Keep the rest of the 3A fixture data.

### Frontend delivery

- In `investigation-game-frontend/src/services/roomContract.ts` remove `requestType`, `filedRequestFields`, `filedRequest`, the three retired room arrays, `levelFields.required_request_id`, `RequestFiled`, and `investigationResponse`. Decode `ManagementTrustChanged.reason` as `verdict`. Keep the player and admin uses of the surviving `levelFields`. In `investigation-game-frontend/src/services/api.ts` remove `InvestigationRequestResponse` and `submitInvestigationRequest`. Keep `submitRoomAttempt` and the verdict helper.
- In `investigation-game-frontend/src/types/index.ts` remove `FiledRequest`, `ProceduralRequest`, `InvestigationRequestType` and its value map, the retired room array properties, and `Level.required_request_id`. In `investigation-game-frontend/src/pages/GameRoom/hooks/useRoomRealtime.ts` remove the `RequestFiled` listener and its teardown. Keep `ItemsUnlocked` patching and reconciliation, inspection deduplication, membership loss, host changes, and verdict trust updates. In `investigation-game-frontend/src/hooks/useGameMutation.ts` update the comments that name the removed hook and procedural modal. Keep the hook helpers and the verdict caller.
- Delete `investigation-game-frontend/src/hooks/{useInvestigationRequest.ts,useInvestigationRequest.test.tsx}`, `investigation-game-frontend/src/services/api.investigation.test.ts`, and `investigation-game-frontend/src/pages/GameRoom/components/ProceduralRequestTray/{ProceduralRequestTray.tsx,ProceduralRequestTray.module.css,ProceduralRequestTray.test.tsx}`. Delete `investigation-game-frontend/src/pages/GameRoom/components/RoomSidebar/icons/ProceduralScalesIcon.tsx` and `investigation-game-frontend/src/pages/GameRoom/tabs/Campaign/SquareLock01Icon.tsx`.
- In `investigation-game-frontend/src/pages/GameRoom/GameRoomLayout.tsx` remove `useInvestigationRequest`, `requestDisclosure`, `setRequestListExpanded`, its feedback dialog, request tray props and the campaign deep link, `collapsedDragEdgeRef`, `data-sidebar-drop-available`, and `onPointerDownCapture={drag.trackPendingPointer}`. Keep the common feedback dialog, exit flow, sidebar collapse, evidence tab motion, `DndContext` and `RoomDragOverlay`. In `investigation-game-frontend/src/pages/GameRoom/GameRoomLayout.module.css` remove `.sidebarDragEdge` and the `data-sidebar-drop-available` selectors only.
- In `investigation-game-frontend/src/pages/GameRoom/components/RoomSidebar/RoomSidebar.tsx` remove the `procedural` member of `SidebarTab`, its nav button, tray prop and branch. In `investigation-game-frontend/src/pages/GameRoom/components/RoomWorkspace/RoomWorkspace.tsx` remove `onOpenRequiredRequest` from its props and `CampaignTab` call.
- In `investigation-game-frontend/src/pages/GameRoom/hooks/useRoomDragAndDrop.ts` remove the sidebar ref and tray options, `trackPendingPointer`, sidebar and pending pointer watches, measurement override and tray-drop branches. Keep PointerSensor, TouchSensor and KeyboardSensor, active evidence and character lookup, drag-state cleanup, and character drops on `guilty-zone` and `unassigned-zone` with the existing visibility and board-ID guards. Keep `EvidenceCard.tsx`, `CharacterCard.tsx` and `RoomDragOverlay.tsx` draggability and artwork.
- In `investigation-game-frontend/src/pages/GameRoom/tabs/Campaign/CampaignTab.tsx` remove `onOpenRequiredRequest`, `requiredRequestLabelId`, request completion lookups, gate preview and CTA and the gated status. Keep map navigation and `is_initial` or `unlocked_levels` discovery, completion, released dossiers, and the existing details and content views. In `investigation-game-frontend/src/pages/GameRoom/tabs/Campaign/CampaignTab.module.css` remove `.gated-image` and the `.request-lock-area`, `.request-lock`, and `.request-lock-label` selectors, including the lock shackle animation. In `investigation-game-frontend/src/pages/GameRoom/tabs/Campaign/LevelCard.tsx` remove `gated` from the status type and keep `undiscovered`, `actionable` and `completed`.
- In `investigation-game-frontend/src/components/notificationIcons.tsx` remove `proceduralApproved` and `warrantExecuted` from drawings and tone mappings. In `investigation-game-frontend/src/locales/{en,ar}/translation.json` remove `gameRoom.trustLoss.request`, `gameRoom.requestExtras`, `gameRoom.requestMismatch`, `pages.gameRoom.hooks.request`, and `pages.gameRoom.campaign.{openRequiredRequest,needsRequest,gatedDesc}`. Under `pages.gameRoom.evidence.board` remove `proceduralTrayTitle`, `dragAndDrop`, `unknownFile`, `removeItem`, `trayItemType`, `apply`, `filing`, `availableRequests`, `noAvailableRequests`, `pendingStatus`, `approvedStatus`, `requestDenied`, `acknowledge`, and `requestTypes` when their tray callers are gone. Remove the orphaned Arabic `pages.gameRoom.campaign.map.warrantRequired` key. Keep shared evidence and verdict messages and `pages.gameRoom.layout.acknowledge`.

### Frontend test edits

| Exact file | Change |
| --- | --- |
| `investigation-game-frontend/src/pages/GameRoom/GameRoomLayout.test.tsx` | Remove the `useInvestigationRequest` mock, its procedure fixture fields, procedure-only disclosure, map-to-tray, hover-to-tray, touch-to-tray and activation-edge tests. Keep the Settings assertions from `opens Settings inline and remembers the request disclosure when switching back`. In `opens the procedural tray during a drag and sends evidence and characters to their drop destinations`, keep the character pool move and overlay assertions and remove tray branches. Keep leave focus, session code, trust ring, member removal, unread badges, board persistence, and visited tab coverage. |
| `investigation-game-frontend/src/pages/GameRoom/tabs/Campaign/CampaignTab.test.tsx` | Remove the `onOpenRequiredRequest` stub and the three tests titled `keeps gated previews sharp without exposing content`, `uses authoritative completed request IDs to open an approved procedural gate`, and `does not infer request completion from a similarly filed combination`. Keep the discovered preview, blur, swap, completion, and return tests. |
| `investigation-game-frontend/src/pages/GameRoom/tabs/Campaign/LevelCard.test.tsx` and `investigation-game-frontend/src/pages/GameRoom/tabs/Campaign/ZoneCard.test.tsx` | Remove `keeps gated leads selectable without a warrant badge` and remove the `required_request_id` field on the hidden-zone-card lead fixture. Keep undiscovered, actionable and completed card cases. |
| `investigation-game-frontend/src/pages/GameRoom/tabs/Campaign/Levels/Location/LocationPhase.test.tsx` | Replace `Required procedure is incomplete.` in the rejection data with `This coordinate is still hidden.` from the surviving backend check. Keep terminal, prerequisite, hidden point, and retry cases. |
| `investigation-game-frontend/src/pages/GameRoom/tabs/EvidenceBoard/EvidenceCard.test.tsx` | Remove the synthetic `ProceduralTray` droppable and tray options from `PlayableBoardDragContext`. Replace the tray-drop assertion with pointer drag past the existing room threshold, active evidence ID and overlay/state assertions, and cleanup when released over no target. Verify that dragging does not mark evidence viewed or open the viewer. Keep the ordinary evidence viewer activation tests. |
| `investigation-game-frontend/src/components/notificationIcons.test.tsx` | Use `evidenceRecovered` and `phaseUnlocked` in queue order assertions. Use `success` for the success tone assertion. Keep the unrelated admin and casualty assertions. |
| `investigation-game-frontend/src/services/roomContract.test.ts` | On the 3A payload, assert `roomSnapshot(fixture.active)` decodes without the three request collections or any gate field, retaining inspection IDs, evidence, and released characters. Keep the `ManagementTrustChanged` test against the verdict reason. |

**Focused automated checks — backend.**

```powershell
php artisan test --no-ansi --filter 'PlayerContractTest|ConcludedRoomIntegrityTest|GameplaySecurityTest|RoomAccessSecurityTest|RoomCharacterDiscoveryTest|CasePlayabilityTest|VerdictReplayTest|PrivateChannelAuthorizationTest'
php artisan route:list --path=api/rooms --no-ansi
php artisan route:list --path=investigation-requests --no-ansi
```

Expect nine room routes. Inspection and suspect submission remain available. Neither route listing can contain a retired endpoint.

**Focused automated check — frontend.**

```powershell
npm test -- src/pages/GameRoom/GameRoomLayout.test.tsx src/pages/GameRoom/GameRoom.recovery.test.tsx src/pages/GameRoom/tabs/Campaign/CampaignTab.test.tsx src/pages/GameRoom/tabs/Campaign/LevelCard.test.tsx src/pages/GameRoom/tabs/Campaign/ZoneCard.test.tsx src/pages/GameRoom/tabs/Campaign/Levels/Location/LocationPhase.test.tsx src/pages/GameRoom/tabs/EvidenceBoard/EvidenceCard.test.tsx src/pages/GameRoom/tabs/Characters/CharacterCard.test.tsx src/pages/GameRoom/tabs/Characters/CharacterPool.test.tsx src/components/notificationIcons.test.tsx src/services/roomContract.test.ts
```

## Sprint 4 · Drop the physical schema and verify removal

- Add `investigation-game-backend/database/migrations/2026_12_03_000003_drop_procedural_requests.php` after the existing `2026_12_03_000002_drop_retired_room_tables.php`. Drop the FK and column `levels.required_request_id` before dropping `investigation_requests`. Drop `room_investigation_requests`, `investigation_request_items`, and `investigation_request_characters` before their parent table. Drop `room_filed_requests` and `investigation_requests`. Delete attempt rows with `action = 'request'` from `room_submission_attempts`. Keep the shared attempt table, verdict rows and indexes, `room_inspections`, `room_unlocked_levels`, `room_unlocked_location_points`, `room_evidences`, `room_characters`, and their existing keys. Use the destructive forward migration convention in `2026_12_03_000002_drop_retired_room_tables.php` for `down()`.
- Keep the historical migration chain, including `2026_08_06_063400_create_investigation_requests_table.php`, `2026_08_08_193441_refactor_investigation_requests_and_levels.php`, `2026_08_09_180614_update_levels_required_request_id.php`, `2026_10_08_100001_create_investigation_request_characters_table.php`, `2026_10_08_100002_update_room_filed_requests_add_character_ids.php`, and `2026_10_08_100003_refactor_investigation_request_types_and_requireds.php`. The mixed `2026_08_28_104024_create_room_state_tracking_tables.php` still creates the shared inspection table. The mixed `2026_10_15_000001_add_integrity_constraints_and_indexes.php` still carries shared constraints. The historical `required_request_type` was removed earlier in the chain. In `investigation-game-backend/app/Models/Level.php` remove the temporary hidden attribute from 3B once the physical gate column is gone.
- Add `investigation-game-backend/tests/Feature/ProceduralRequestRetirementMigrationTest.php` with `test_fresh_schema_has_no_procedural_request_tables_or_gate_column()` and `test_upgrade_removes_procedures_and_retains_inspection_and_verdict_state()`. Follow the named disposable SQLite connection pattern in `investigation-game-backend/tests/Feature/ManagementTrustMigrationTest.php`. For the fresh test run `Artisan::call('migrate')` with FK enforcement. For the upgrade test call `Artisan::call('migrate', ['--path' => $paths])` where `$paths` is the sorted list of migration files relative to the backend root, excluding the new migration. Seed the old procedure tables and a gated level through the query builder, plus a room, an inspection, evidence and level unlock rows, and one attempt per `request` and `verdict` action. Apply pending migrations with `Artisan::call('migrate')`. On both paths assert all five tables and both gate-column names are absent, shared tables survive, and SQLite `PRAGMA foreign_key_check` returns no rows. On upgrade assert the inspection and unlock rows survive and only the verdict attempt remains. Restore and purge the named connection in cleanup.
- Where the ignored local `story-building-guides/` directory is present, delete `story-building-guides/INVESTIGATIONREQUESTS.md`. Remove procedure field lists, walkthrough instructions and links from `story-building-guides/{CASE.md,CHARACTERS.md,GUIDE.md}`, `story-building-guides/LEVELS/{LOCATION.md,SHARED.md}`, and `story-building-guides/EVIDENCES/{SHARED.md,BUGS.md}`. Keep choice unlock instructions and shared content. Record those local changes separately in the Session Log because they do not appear in the Git diff. Review `investigation-game-backend/README.md` against Sprint 1's changes. Historical case archives, private publisher sources, and the offline audit under `cases/the-glasshouse-files/` are archival content and outside the removal diff.

### Automated schema and performance checks

From `investigation-game-backend`:

```powershell
php artisan test --no-ansi --filter 'ProceduralRequestRetirementMigrationTest|CharacterAuthoringMigrationTest|ManagementTrustMigrationTest|BackgroundCheckMigrationTest'
php artisan route:list --path=api/rooms --no-ansi
php artisan route:list --path=investigation-requests --no-ansi
php scripts/benchmark-backend.php
```

Compare the fresh and deep room rows and the inspect action against the baseline. Record the exact queries, bytes, warm median and p95 with equivalent fixture sizes and note any regressions. Confirm query count does not grow per discovered level or point. Run the common automated gate after the schema checks.

### Final retired-symbol scan

Read `graphify-out/graph.json` before tracing findings. From the repository root run this targeted audit over executable sources, tests, and current guides. This scan verifies removal after the edits.

```powershell
$symbols = 'ProceduralRequestTray|ProceduralScalesIcon|SquareLock01Icon|useInvestigationRequest|InvestigationRequest(Type|Service|Controller|Form|Response|RequestTrait)?|RoomFiledRequest|RequestFiled|submitInvestigationRequest|fetchAdminRequests|adminInvestigationRow|investigationResponse|procedural-tray|procedural_requests|completed_requests|filed_requests|required_request_id|required_request_ref|required_request_type|investigation_requests|investigation_request_items|investigation_request_characters|room_investigation_requests|room_filed_requests|/investigate\b|onOpenRequiredRequest|warrantExecuted|proceduralApproved|warrantRequired|gatekeeperLabel|requestsTab|request-lock|sidebarDragEdge|sidebar-drop-available'
rg -n --hidden --no-ignore -S $symbols investigation-game-backend/app investigation-game-backend/routes investigation-game-backend/database/migrations investigation-game-backend/database/seeders investigation-game-backend/tests investigation-game-backend/scripts investigation-game-backend/README.md investigation-game-frontend/src
$guides = @('story-building-guides/CASE.md', 'story-building-guides/CHARACTERS.md', 'story-building-guides/GUIDE.md', 'story-building-guides/LEVELS/LOCATION.md', 'story-building-guides/LEVELS/SHARED.md', 'story-building-guides/EVIDENCES/SHARED.md', 'story-building-guides/EVIDENCES/BUGS.md') | Where-Object { Test-Path -LiteralPath $_ }
if ($guides) { rg -n --no-ignore -S $symbols $guides }
rg -n -S 'search_warrant|dna_test|request_type|requestExtras|requestMismatch|trustLoss\.request|approvedStatus|pendingStatus|noAvailableRequests|needsRequest|gatedDesc|required_evidence_ids|required_character_ids|unlocks_(evidence|level)_ref\b' investigation-game-backend/app investigation-game-backend/routes investigation-game-frontend/src
git diff --check
```

- Review every matching live-source line. Expected executable matches are the removed-key `missing` validators, tests asserting rejection or absence, and migration history or cleanup DDL. Keep the existing payment and generic HTTP request terminology, and surviving evidence templates. Live route, UI, runtime relation, mutation, and realtime registrations for the procedure feature must be absent.
- Inspect the three ZIP manifests separately. From the repository root run the following read-only check. It uses .NET ZIP support and throws for an unreadable archive or a retired key.

```powershell
Add-Type -AssemblyName System.IO.Compression.FileSystem
foreach ($name in @('full.zip', 'minimal.zip', 'legacy-node-audio.zip')) {
    $path = (Resolve-Path -LiteralPath "investigation-game-backend/tests/Fixtures/case-bundles/$name").Path
    $zip = [System.IO.Compression.ZipFile]::OpenRead($path)
    try {
        $reader = [System.IO.StreamReader]::new($zip.GetEntry('case.json').Open())
        try { $json = $reader.ReadToEnd() } finally { $reader.Dispose() }
        if ($json -match '"(investigation_requests|required_request_ref)"\s*:') { throw "Procedure fields found in $name" }
        Write-Output "$name contains no procedure manifest fields"
    } finally { $zip.Dispose() }
}
```

- From the repository root run `graphify update . --force` to refresh the generated graph. Check that the generated graph no longer resolves live implementations of the removed classes and view. Historical migration nodes and archival case prose can still mention the feature. Record the scan output and any explicitly classified match.

## Manual UI and browser verification · User

The automated sprint gates are above. The user verifies the rendered behavior below using synthetic future-flow cases on a disposable environment. Keep these results separately recorded as pending or confirmed. No legacy case reauthoring or publisher playthrough is required.

- After Sprint 2, verify the admin tab list has no Requests tab and the Level form has no gate field. Create and edit a location and use the existing location builder to author a lead or evidence unlock. Confirm existing admin layout and form behaviors.
- After Sprint 3B or Sprint 4, verify that the sidebar keeps Agents, Ledger, Settings, exit, and collapse. Check that there is no tray button, drop glow, hover-to-open interaction or gate CTA. Drag evidence and a character using pointer, touch, and keyboard. Verify the card previews and the character transfer between Guilty and Unassigned.
- Verify that a new room displays the initial location, keeps an undiscovered lead hidden, opens a linked area from inspection, and reveals an evidence-gated point only when the relevant evidence is possessed. Check choice-driven evidence, level and character release. Reload and verify discovery and verdict state. If using two clients, verify inspection unlocks and verdict trust updates on both.
- Review English and Arabic, narrow and wide layouts, longer titles, keyboard focus order, and reduced motion. Check the surviving sidebar, map and admin screens against their existing visual treatment.

## Sprint Status

| Sprint | Status | Handoff |
| --- | --- | --- |
| 1 · Bundle fields and fixtures | Complete and committed | User committed Sprint 1 in `308ad4e`. |
| 2 · Admin authoring | Complete and committed | User committed Sprint 2 in `9ea9c75`. User browser checkpoint pending. |
| 3A · Player verification preparation | Complete and committed | User committed Sprint 3A in `974f809`. |
| 3B · Player cutover | Complete and committed | User committed Sprint 3B in `bd8db8c`. User end-to-end browser checkpoint pending. |
| 4 · Schema and final verification | Complete, awaiting review and commit | Schema checks and common gate passed on disposable SQLite with the existing Pint baseline. User browser checkpoint pending. |

## Session Log

### 2026-12-03 · Audit and plan

- Base and graph commit `f9521d1031f667e8b52f6272129cae4ded99841f`. The preceding audit used a clean checkout and disposable fixtures and did not modify the local database. Audit results and limitations are in Baseline.
- User confirmed new cases will be authored for the surviving flow. Legacy data, compatibility, and legacy playability are outside scope. Use the existing choice-based progression rules.
- Only `PLANS.md` changed in this session. Implementation and manual UI checks are pending. Next action after Sprint 1 approval is to capture the common baseline checks and read `investigation-game-backend/app/Support/Case/CaseManifestValidator.php`.

### 2026-12-03 · Sprint 1 · Bundle fields and fixtures

- The user explicitly approved Sprint 1 on `codex/procedural-requests-removal`. HEAD and graph matched `f9521d1031f667e8b52f6272129cae4ded99841f`. At start, `git status --short` showed only the supplied `Plans.md` edits.
- Bundle formats 2, 3 and 4 reject the presence of the retired root and level keys. Imports no longer write procedure rows or gate IDs, and exports omit both fields. The synthetic vault and playability tests now use location inspections, including both dossier discovery orders and the locker evidence reward. The approved-hash installation workflow and the player and admin procedure runtime remain available through this checkpoint.
- Changed paths in addition to `Plans.md`, all under `investigation-game-backend/`:
  - `app/Support/Case/CaseManifestValidator.php`, `app/Services/Case/CaseImportService.php`, `app/Services/Case/CaseExportService.php`
  - `tests/Support/CaseBundleFactory.php`, `tests/Feature/RoomCharacterDiscoveryTest.php`, `tests/Feature/CasePlayabilityTest.php`, `tests/Feature/Admin/CaseBundleRoundTripTest.php`, `tests/Feature/Admin/CaseImportValidationTest.php`
  - `tests/Fixtures/case-bundles/full.zip`, `tests/Fixtures/case-bundles/minimal.zip`, `tests/Fixtures/case-bundles/legacy-node-audio.zip`
  - `database/seeders/data/phase1_block_documents_test_case.json`, `README.md`
- Ran verification from a disposable sibling-app copy using installed dependencies, a scratch environment and generated application key, in-memory SQLite 3.39.2, PHP 8.2.12, Node 24.15.0, and Vitest 5.0.4. The workspace databases, queues and case media were outside the check. The initial focused invocation stopped before tests because the Windows sandbox reported the scratch bootstrap cache directory as unwritable. The disposable copy passed on rerun with filesystem access. The initial Pint invocation reported an unwritable temp directory despite exit 0. Pint produced valid JSON with the host's default PHP temp directory.
- Checked the three ZIPs against the originals. The root manifest diff removed only the retired keys. All other manifest values, including the full fixture's alcove, cabinet and vault outcomes and the negative fixture's node audio key, were preserved. Archive integrity passed and all 12 media entries retained identical compressed and extracted bytes.

| Check | Exact result |
| --- | --- |
| Baseline frontend `npm run lint` | Exit 0. |
| Baseline frontend `npm run build` | Exit 0. Vite build 10.44 s. |
| Baseline backend `php vendor/laravel/pint/builds/pint --test --format=json` | Exit 1. 115 reported files, 322 path-and-fixer pairs. |
| Focused backend `php artisan test --no-ansi --filter 'CasePlayabilityTest\|CaseBundleRoundTripTest\|CaseImportValidationTest\|CaseExportTest\|RoomCharacterDiscoveryTest\|GlasshouseInstallationTest'` | Exit 0. 238 passed, 1,688 assertions, 0 skipped, 28.86 s. |
| Full backend `php artisan test --no-ansi` | Exit 0. 474 passed, 4,173 assertions, 2 skipped, 63.52 s. The skips match the audit baseline and cover Windows symlink permission and the optional MySQL payment race test. |
| Sprint backend `php vendor/laravel/pint/builds/pint --test --format=json` | Exit 1. Same 115 files and same 322 path-and-fixer pairs as the baseline, with zero additions or removals. |
| Frontend `npm test` | Exit 0. 62 files, 439 tests passed, 0 skipped, 61.54 s. Existing jsdom `Window.scrollTo` diagnostic. |
| Frontend `npm run lint` | Exit 0. |
| Frontend `npm run build` | Exit 0. Vite build 21.77 s. |
| Repository `git diff --check` and `git status --short` | Both exit 0. Reviewed the full Sprint 1 diff. 14 modified tracked paths including this plan, no new or untracked sprint files. |

- Manual UI checks remain pending at the checkpoints listed above. Backend results are SQLite results. The install tests used synthetic fixtures.
- The sprint is uncommitted for user review. Next command is `git diff -- Plans.md investigation-game-backend`. After the user commits Sprint 1 and explicitly approves Sprint 2, its first target is `investigation-game-backend/routes/api.php`.

### 2026-12-03 · Sprint 2 · Admin authoring

- The user explicitly approved Sprint 2 on `codex/procedural-requests-removal`. HEAD and graph matched `308ad4ef5825997854051a1edafae264d4f8b330`. Initial `git status --short` and `git diff --stat` had no output.
- Removed the four admin procedure routes, dedicated controller and form requests, the admin Requests tab and authoring flow, and the Level form's gate selector. Removed the private catalog projection callback after deleting its only caller. The admin Level write boundary rejects `required_request_id` as a populated ID, null, or an empty string. The new test verifies rejected writes leave rows alone, valid writes succeed, and updating a pre-existing gated level preserves its gate. The player tray, route, and wire contract remain available.
- Changed paths under `investigation-game-backend/`:
  - Modified `routes/api.php`, `app/Http/Controllers/Admin/AdminCatalogController.php`, `app/Http/Controllers/Admin/AdminLevelController.php`, `app/Http/Requests/Admin/LevelRequestTrait.php`.
  - Deleted `app/Http/Controllers/Admin/AdminInvestigationRequestController.php`, `app/Http/Requests/Admin/InvestigationRequestRequestTrait.php`, `app/Http/Requests/Admin/StoreInvestigationRequestRequest.php`, `app/Http/Requests/Admin/UpdateInvestigationRequestRequest.php`, `tests/Feature/Admin/AdminInvestigationRequestValidationTest.php`.
  - Added `tests/Feature/Admin/AdminLevelProcedureRemovalTest.php`. This is the one untracked sprint file.
- Changed paths under `investigation-game-frontend/src/`:
  - Modified `pages/Admin/AdminDashboard.tsx`, `pages/Admin/context/AdminContext.tsx`, `pages/Admin/forms/LevelForm.tsx`, `pages/Admin/forms/QuestionForm/AdminLocationForm.test.tsx`, `pages/Admin/forms/Shared/AdminForms.module.css`, `pages/Admin/hooks/useAdminMutations.ts`, `pages/Admin/utils/validators.ts`.
  - Modified `services/adminApi.ts`, `services/adminContract.ts`, `locales/en/translationAdmin.ts`, `locales/ar/translationAdmin.ts`, `types/index.ts`. Deleted `pages/Admin/forms/InvestigationRequestForm.tsx`.
- Ran verification from a disposable sibling-app copy using installed dependencies, scratch storage, a generated test application key, in-memory SQLite 3.39.2, PHP 8.2.12, Node 24.15.0, and Vitest 5.0.4. The first room-route listing exited 1 when Laravel could not rename the scratch package cache during concurrent bootstrap. The rerun exited 0 after bootstrap completed. The first frontend build exited 2 with three TypeScript errors covering the retired mutation union member and three fixture arrays removed on the same line as the retired field. Corrected both and reran the frontend checks.

| Check | Exact result |
| --- | --- |
| Focused backend `php artisan test --no-ansi --filter 'AdminLevelProcedureRemovalTest\|CatalogPaginationTest\|AdminQuestionUpdateTest\|CaseImportValidationTest'` | Exit 0. 194 passed, 1,271 assertions, 0 skipped, 26.81 s. |
| Backend `php artisan route:list --path=investigation-requests --no-ansi` | Exit 0. 0 matching routes. Laravel printed its no-match diagnostic. |
| Backend `php artisan route:list --path=api/rooms --no-ansi` | Exit 0. 10 routes, including `POST api/rooms/{room}/investigate`. |
| Focused frontend `npm test -- src/pages/Admin/forms/QuestionForm/AdminLocationForm.test.tsx src/pages/Admin/forms/CharacterForm.test.tsx src/pages/Admin/components/CaseBundleDropzone.integration.test.tsx src/services/roomContract.test.ts` | Exit 0. 4 files, 39 tests passed, 0 skipped, 3.32 s on final run. |
| Full backend `php artisan test --no-ansi` | Exit 0. 472 passed, 4,194 assertions, 2 skipped, 61.14 s. The skips cover Windows symlink permission and the optional MySQL payment race test. |
| Backend `php vendor/laravel/pint/builds/pint --test --format=json` | Baseline exit 1 with 115 files and 322 path-and-fixer pairs. Sprint exit 1 with 114 files and 320 pairs. The two removed findings were `concat_space` and `not_operator_with_successor_space` in the deleted request trait. Zero new findings. Running the command against the new PHP test alone exited 0. |
| Frontend `npm test` | Exit 0. 62 files, 439 tests passed, 0 skipped, 50.97 s. Existing jsdom `Window.scrollTo` diagnostic. |
| Frontend `npm run lint` | Exit 0. |
| Frontend `npm run build` | Exit 0. Vite build 20.51 s. |
| Repository `git diff --check` and `git status --short` | Both exit 0. Reviewed 23 changed tracked paths including this plan, plus the one untracked PHP test listed above. |

- Rendered the admin surface with a synthetic browser fixture. At 1280 × 900 in English and 430 × 860 in Arabic, checked the surviving tabs, Level form fields, keyboard activation, and long titles. Created and edited a level through the mocked API and opened the Location Sweeps point editor with its lead and evidence outcome controls. The user's separate end-to-end browser checkpoint remains pending.
- Sprint 2 is uncommitted for user review. Next commands are `git diff -- Plans.md investigation-game-backend investigation-game-frontend` and `git status --short` to see the new test. After the user commits Sprint 2 and explicitly approves Sprint 3A, its first target is `investigation-game-backend/tests/Feature/PlayerContractTest.php`.

### 2026-12-03 · Sprint 3A · Player verification preparation

- The user explicitly approved Sprint 3A on `codex/procedural-requests-removal`. HEAD and graph matched `9ea9c7516ecd491ca7859a2fb2dce95c801a75ab`. Initial `git status --short` and `git diff --stat` had no output.
- The Laravel contract test now opens the alcove and inspects the released cabinet. The cabinet grants proof via `ItemsUnlocked`, and the player payload omits its conviction flag. The Laravel-generated fixture includes both inspections in terminal history and empty `procedural_requests`, `completed_requests`, and `filed_requests` arrays in both snapshots. The checkout retains the fixture equality assertion. The frontend tests decode the inspection and unlock payloads, exercise malformed verdict responses without replay, and verify inspection deduplication by choice and snapshot refresh after a level unlock. The existing procedure implementation and its dedicated tests remain in place.
- Modified `investigation-game-backend/tests/Feature/PlayerContractTest.php`, `investigation-game-frontend/src/services/fixtures/player-contract.json`, `investigation-game-frontend/src/services/roomContract.test.ts`, and `investigation-game-frontend/src/pages/GameRoom/GameRoom.recovery.test.tsx`, plus this plan. No new or untracked sprint files.
- Used a disposable sibling-app copy with installed dependencies, scratch storage, a generated test application key, in-memory SQLite 3.39.2, PHP 8.2.12, Node 24.15.0, and Vitest 5.0.4. The workspace databases, queues and media were outside the checks. The Windows sandbox blocked the first fixture-generation run because Laravel reported its scratch bootstrap cache directory as unwritable. The run with scratch filesystem access exited 0 with 1 test and 46 assertions. The copied fixture's SHA-256 matched the generated file, `72dc7ff3145194d90099ecdeaa108da5188a70a9e3ae2a2bdba101a05ede82ac`.
- The first focused frontend run exited 1 with 35 passed and 1 failed. The recovery assertion expected raw event timestamps that the decoder drops. The corrected assertion checks the single stored inspection and its choice and inspection IDs. The first full backend run exited 2 with 470 passed, 2 failed, 2 skipped, and 4,167 assertions. PowerShell left empty variables in the process environment, which bypassed the default synthetic playability fixture and masked the scratch application key. Removed those environment entries, verified PHP saw them as absent, and reran the Laravel checks.

| Check | Exact result |
| --- | --- |
| Focused backend `php artisan test --no-ansi --filter=test_player_http_and_event_payloads_match_the_frontend_fixture` | Exit 0. 1 passed, 50 assertions, 0 skipped, 1.34 s on the final run with the fixture equality assertion restored. |
| Focused frontend `npm test -- src/services/roomContract.test.ts src/pages/GameRoom/GameRoom.recovery.test.tsx` | Exit 0. 2 files, 36 tests passed, 0 skipped, 2.84 s on the final run. |
| Full backend `php artisan test --no-ansi` | Exit 0 on SQLite 3.39.2. 472 passed, 4,194 assertions, 2 skipped, 27.59 s. The skips cover Windows symlink permission and the optional MySQL payment race test. |
| Backend `php vendor/laravel/pint/builds/pint --test --format=json` | Baseline and sprint both exited 1. Both reported the same 112 files and 313 path-and-fixer pairs, with zero additions or removals. |
| Frontend `npm test` | Exit 0. 62 files, 439 tests passed, 0 skipped, 52.16 s. Existing jsdom `Window.scrollTo` diagnostic. |
| Frontend `npm run lint` | Exit 0. |
| Frontend `npm run build` | Exit 0. Vite build 8.14 s. |
| Repository `git diff --check` and `git status --short` | Both exit 0. Reviewed five modified tracked paths including this plan, with no staged or untracked sprint files. Git reported the working-tree line-ending conversion warning for the generated fixture. |

- No rendered UI changed in Sprint 3A. Manual UI checkpoints remain pending as listed in the plan.
- The sprint is uncommitted for user review. Next command is `git diff -- Plans.md investigation-game-backend/tests/Feature/PlayerContractTest.php investigation-game-frontend/src`. Sprint 3B requires the user's commit and explicit approval.

### 2026-12-03 · Sprint 3B · Player cutover

- The user explicitly approved Sprint 3B on `codex/procedural-requests-removal`. HEAD and graph matched `974f809c7676d4e4640b1962e830b804a99b9639`. Initial `git status --short` and `git diff --stat` had no output.
- Removed the player submission route, procedure runtime, snapshot and realtime fields, tray, map gate action, and sidebar drag-to-open behavior. Inspections retain discovery, prerequisites, and case and room authorization. Character pools and card previews remain available. Verdicts retain the 25-point trust penalty, replay, and terminal results. Hid the physical gate column from Eloquent JSON for this checkpoint. The fixture comparison confirmed that only the four retired keys were removed from the Sprint 3A payload, and Laravel fixture equality passed.
- The user approved two direct dependency edits found during tracing. `ZoneCard.tsx` used `Level.required_request_id` to show a warrant badge. Removed that branch and its badge-only styles, and retained available and restricted lead states. `AdminLevelProcedureRemovalTest.php` used `GameCase::investigationRequests()` and Level mass assignment to seed a legacy gate. Seeded through the query builder, preserved the existing validation and persistence assertions, and confirmed the update response hides the legacy column.
- Backend modified, under `investigation-game-backend/`:
  - `app/Http/Controllers/GameRoomController.php`, `app/Models/GameCase.php`, `app/Models/GameRoom.php`, `app/Models/Level.php`, `app/Services/LocationInspectionService.php`, `routes/api.php`.
  - `tests/Feature/Admin/AdminLevelProcedureRemovalTest.php`, `tests/Feature/ConcludedRoomIntegrityTest.php`, `tests/Feature/PlayerContractTest.php`.
- Backend deleted, under `investigation-game-backend/`:
  - `app/Enums/InvestigationRequestType.php`, `app/Events/RequestFiled.php`, `app/Http/Controllers/InvestigationRequestController.php`, `app/Models/InvestigationRequest.php`, `app/Models/RoomFiledRequest.php`, `app/Services/InvestigationRequestService.php`, `tests/Feature/InvestigationRequestSubmissionTest.php`.
- Frontend modified, under `investigation-game-frontend/src/`:
  - `components/notificationIcons.tsx`, `components/notificationIcons.test.tsx`, `hooks/useGameMutation.ts`, `locales/en/translation.json`, `locales/ar/translation.json`, `services/api.ts`, `services/fixtures/player-contract.json`, `services/roomContract.ts`, `services/roomContract.test.ts`, `types/index.ts`.
  - Under `pages/GameRoom/`, `GameRoomLayout.module.css`, `GameRoomLayout.test.tsx`, `GameRoomLayout.tsx`, `components/RoomSidebar/RoomSidebar.tsx`, `components/RoomWorkspace/RoomWorkspace.tsx`, `hooks/useRoomDragAndDrop.ts`, `hooks/useRoomRealtime.ts`, `tabs/Campaign/CampaignTab.module.css`, `tabs/Campaign/CampaignTab.test.tsx`, `tabs/Campaign/CampaignTab.tsx`, `tabs/Campaign/LevelCard.test.tsx`, `tabs/Campaign/LevelCard.tsx`, `tabs/Campaign/Levels/Location/LocationPhase.test.tsx`, `tabs/Campaign/ZoneCard.module.css`, `tabs/Campaign/ZoneCard.test.tsx`, `tabs/Campaign/ZoneCard.tsx`, `tabs/EvidenceBoard/EvidenceCard.test.tsx`.
- Frontend deleted, under `investigation-game-frontend/src/`:
  - `hooks/useInvestigationRequest.ts`, `hooks/useInvestigationRequest.test.tsx`, `services/api.investigation.test.ts`.
  - Under `pages/GameRoom/`, `components/ProceduralRequestTray/ProceduralRequestTray.tsx`, `components/ProceduralRequestTray/ProceduralRequestTray.module.css`, `components/ProceduralRequestTray/ProceduralRequestTray.test.tsx`, `components/RoomSidebar/icons/ProceduralScalesIcon.tsx`, `tabs/Campaign/SquareLock01Icon.tsx`.
- Verified in a disposable sibling-app copy using installed dependencies, scratch storage, a generated test application key, in-memory SQLite 3.39.2, PHP 8.2.12, Node 24.15.0, and Vitest 5.0.4. The workspace databases, queues and case media were outside the checks.
- The first focused frontend run exited 1 with 112 passed and 1 failed. The map test still expected the retired warrant badge on a discovered lead. Replaced that expectation with the available lead state and retained the assertion that undiscovered titles stay hidden. The first sprint Pint run exited 1 with 109 files and 304 path-and-fixer pairs. It flagged line endings in the edited `GameCase.php`. Normalized the file to the tracked LF convention and reran Pint.
- The first full frontend run exited 1 with 58 files passed, 1 file failed, 413 tests passed, and 2 failed in 52.99 s. In `investigation-game-frontend/src/pages/GameRoom/GameRoom.results.test.tsx`, the shared `applies %s trust updates without raising the cached value` test emitted `ManagementTrustChanged` with the retired `request` reason and a 5-point penalty. The verdict-only decoder rejected the fixture, leaving the cached value at 90 in the zero and lower-value cases. The user approved changing the fixture to `verdict` and 25 points. All cache-ordering assertions were preserved.

| Check | Exact result |
| --- | --- |
| Focused backend test command above | Exit 0. 47 passed, 704 assertions, 0 skipped, 7.66 s on the final run. |
| Backend `php artisan route:list --path=api/rooms --no-ansi` | Exit 0. 9 routes, including `POST api/rooms/{room}/inspect` and `POST api/rooms/{room}/suspects/submit`. No `/investigate` route. |
| Backend `php artisan route:list --path=investigation-requests --no-ansi` | Exit 0. 0 matching routes. Laravel printed its no-match diagnostic. |
| Focused frontend test command above | Exit 0. 11 files, 113 tests passed, 0 skipped, 23.33 s on the final run. |
| Frontend `npm test -- src/pages/GameRoom/GameRoom.results.test.tsx` | Exit 0. 1 file, 13 tests passed, 0 skipped, 3.98 s. |
| Full backend `php artisan test --no-ansi` | Exit 0. 448 passed, 4,044 assertions, 2 skipped, 63.11 s. The skips cover Windows symlink permission and the optional MySQL payment race test. |
| Backend `php vendor/laravel/pint/builds/pint --test --format=json` | Baseline exit 1 with 112 files and 313 path-and-fixer pairs. Sprint exit 1 with 109 files and 303 pairs. Zero new findings and 10 removals. |
| Full frontend `npm test` | Exit 0 on the final run. 59 files, 415 tests passed, 0 skipped, 46.71 s. Existing jsdom `Window.scrollTo` diagnostic. |
| Frontend `npm run lint` | Exit 0. |
| Frontend `npm run build` | Exit 0. Vite build 8.17 s on the final run. |
| Impeccable detector | Exit 0 with zero findings on the six changed UI components. |
| Repository `git diff --check` and `git status --short` | Both exit 0. 53 changed tracked paths including this plan, 0 staged, 0 untracked. Git reported the line-ending conversion warning for the fixture. |

- In a synthetic browser room, checked the surviving sidebar controls, keyboard collapse and focus, map travel, a hidden lead, and the released location workspace at 1280 × 900 in English. At 430 × 860 in Arabic, checked RTL navigation and long district and location labels, added a released character from the map, dragged it both ways between the verdict pools, and verified keyboard pickup and cancellation. The evidence viewer opened by keyboard and returned focus on Escape. Automated tests exercised evidence pointer drag, its overlay, and clearing the drag when released over no target. Native touch, browser reduced-motion emulation, live Reverb and the user's end-to-end checkpoint remain pending. The synthetic preview used no case media.
- All edits are uncommitted. Next command for review is `git diff -- Plans.md investigation-game-backend investigation-game-frontend`. Sprint 4 requires the user's commit and explicit approval.

### 2026-12-03 · Sprint 4 · Schema and final verification

- The user explicitly approved Sprint 4 on `codex/procedural-requests-removal`. HEAD and the initial graph matched `bd8db8c48592b507dfc881183df2e00482d28ded`. The initial `git status --short` and `git diff --stat` returned no output.
- Added `investigation-game-backend/database/migrations/2026_12_03_000003_drop_procedural_requests.php` and `investigation-game-backend/tests/Feature/ProceduralRequestRetirementMigrationTest.php`. The migration drops the level FK and gate column before the five procedure tables, deletes request attempts, and preserves verdict attempts and shared room state. Its `down()` requires a pre-migration backup. Both SQLite paths enforce foreign keys and pass `PRAGMA foreign_key_check`. The upgrade verifies retained inspection, level, point, evidence and character rows, verdict attempt payload, room trust, and shared indexes and foreign keys.
- Modified `investigation-game-backend/app/Models/Level.php` to remove the temporary hidden field. With explicit user approval, modified `investigation-game-backend/tests/Feature/Admin/AdminLevelProcedureRemovalTest.php` to replace the retired SQL fixture with a representative numeric field value. The test still checks rejection of numeric, null and empty values, unchanged state on rejected updates, and field absence on successful responses. Updated `Plans.md`. Reviewed `investigation-game-backend/README.md` and confirmed its existing import rejection, choice outcome, and inspection-only walkthrough instructions match Sprint 1.
- Ignored local guide changes, outside the Git diff: deleted `story-building-guides/INVESTIGATIONREQUESTS.md` and removed retired field lists, walkthrough instructions and links from `story-building-guides/CASE.md`, `story-building-guides/CHARACTERS.md`, `story-building-guides/GUIDE.md`, `story-building-guides/LEVELS/LOCATION.md`, `story-building-guides/LEVELS/SHARED.md`, `story-building-guides/EVIDENCES/SHARED.md`, and `story-building-guides/EVIDENCES/BUGS.md`.
- Used disposable sibling apps, a generated test application key, scratch storage, PHP 8.2.12 and in-memory SQLite 3.39.2, and Node 24.15.0. The checkout databases, queues and case media were outside verification. Scratch bootstrap permissions required running PHP with scratch filesystem access. The initial copy filters also omitted `Events.php` from a backend vendor package and dependency `dist` folders from the frontend. Recopying the installed dependencies restored those files. The first three focused schema attempts each exited 2 with 7 passed, 1 failed, and 46 assertions. Added the required character `zone_id` and `statement` and level `details` to the upgrade fixture. The fresh schema test passed on all runs.

| Check | Exact result |
| --- | --- |
| Focused `php artisan test --no-ansi --filter 'ProceduralRequestRetirementMigrationTest\|CharacterAuthoringMigrationTest\|ManagementTrustMigrationTest\|BackgroundCheckMigrationTest'` | Exit 0. 8 passed, 88 assertions, 0 skipped, 1.99 s. |
| `php artisan route:list --path=api/rooms --no-ansi` | Exit 0. Nine routes. Inspection and suspect submission remain registered. |
| `php artisan route:list --path=investigation-requests --no-ansi` | Exit 0. Zero matching routes. Laravel printed its no-match diagnostic. |
| `php artisan test --no-ansi` | Exit 0. 450 passed, 4,103 assertions, 2 skipped, 40.37 s. The skips cover Windows symlink permission and the optional MySQL payment race test. |
| `php vendor/laravel/pint/builds/pint --test --format=json` | Baseline and final Sprint 4 exit 1. Both report the identical 111 paths and 309 path-and-fixer pairs. Checking both new PHP files alone exited 0. The first sprint Pint run also linted the disposable benchmark probe, which was moved outside the app before the final comparison. |
| `npm test` | Exit 0. Vitest 5.0.4, 59 files, 415 tests passed, 0 skipped, 34.37 s. Existing jsdom `Window.scrollTo` diagnostic. |
| `npm run lint` | Exit 0. One unused ESLint directive warning at `src/pages/Admin/hooks/useObjectUrl.ts:16`, a source file unchanged by Sprint 4. |
| `npm run build` | Exit 0. Vite build 3.35 s. |
| Retired-symbol scan | Primary `rg` exit 0 with 96 matching lines: 60 historical and cleanup migration lines, 32 rejection, absence or upgrade test lines, 3 `missing` validator rules, and 1 README line documenting rejection. The seven current guides had zero matches (`rg` exit 1). The secondary `rg` exited 0 with four lines in `serializeFormData.test.ts` that exercise generic array serialization using `required_evidence_ids`. No live procedure route, relation, mutation, realtime registration or UI matched. |
| ZIP manifests | Exit 0. `full.zip`, `minimal.zip`, and `legacy-node-audio.zip` each had no retired manifest fields. |
| `graphify update . --force` | Exit 0. Rebuilt 3,607 nodes and 9,400 edges across 224 communities. Zero nodes resolved the removed implementations or tray view. Graphify reported retaining 45 cached nodes outside its current scan corpus. |
| `git diff --check` and `git status --short` | Both exit 0. Three modified tracked files including this plan, two untracked PHP files listed above, and zero staged files. |

`php scripts/benchmark-backend.php` exited 0 before and after the migration, including on the paired repeat below. Snapshot timing is warm median/p95 in milliseconds. The inspect timing is a single action sample.

| Fixture | Original plan baseline queries / bytes / ms | Sprint 4 base repeat queries / bytes / ms | Sprint 4 repeat queries / bytes / ms |
| --- | --- | --- | --- |
| Fresh location room | 21 / 7,376 / 8.71 / 10.15 | 18 / 7,253 / 7.23 / 11.46 | 18 / 7,253 / 6.39 / 8.92 |
| Deep room, eight players and 30 linked inspections | 21 / 178,910 / 102.92 / 114.49 | 18 / 178,247 / 98.82 / 123.51 | 18 / 178,247 / 95.08 / 126.44 |
| Inspect | 19 / 213 / timing unrecorded | 19 / 213 / 14.7384 | 19 / 213 / 11.1962 |

- The first comparison measured fresh median/p95 of 8.74/10.97 ms at the Sprint 4 base and 6.70/8.47 ms after the migration. Deep median/p95 was 102.87/112.66 ms at base and 101.09/137.72 ms after. Inspect measured 223.8901 ms at base and 11.3915 ms after. Counts and bytes matched the paired repeat. Deep p95 was higher in both Sprint 4 runs, by 25.06 ms and 2.93 ms, while deep medians fell. The original plan's 36-query, 236-byte room creation result also matched both sides.
- A separate disposable query probe explicitly marked 20 extra levels undiscovered in the benchmark fixture. The snapshot executed 18 queries with two discovered levels and 30 linked inspections (18,963 bytes), 18 after discovering all 22 levels (162,087 bytes), and 18 after releasing 80 more points (177,267 bytes). The probe exited 0.
- The user browser checkpoint remains pending. Sprint 4 changed no rendered UI. The intended database engine and live Reverb remain unverified. Next review command is `git diff -- Plans.md investigation-game-backend`, with the two new files listed by `git status --short`. The changes are uncommitted for user review.

### Entry format for each implementation session

Record the date, sprint, base commit and prior user approval. List exact touched paths and new files, the implemented behavior, the precise commands and outcomes with counts, any pre-existing or new failures, manual check status, and the next file or command. Note that the diff is uncommitted and awaiting the user's review and commit.
