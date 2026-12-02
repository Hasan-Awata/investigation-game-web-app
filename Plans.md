# Zone characters and personal suspect boards

## Replace the existing Characters workflow

This plan replaces the old Characters workflow in every playable case. Ship a single path onto a personal board: the player selects a released character in their zone preview and presses **Add to Suspects**. Remove the path that automatically puts every room-discovered character into the Characters tab, including any fallback that fills an empty board from `accumulated_characters`. An empty personal board is a valid saved state.

Retire the character `is_initial` authoring and seeding path, the Innocent heading, the Intel control and reader on board cards, and the session-only board placement store. Update tests that assert those retired behaviors. Do not retain the old workflow behind a switch, a legacy case branch, or a second set of controls. Keep the existing room discovery data needed for zones, procedural requests and verdict evaluation, along with board dragging and the Guilty section.

## Engineering practices every sprint must preserve

The replacement changes character discovery and personal board membership. The existing room, media, authoring, verdict and workspace implementations remain the integration points. Apply the following checks in the sprint that touches each boundary. Use [SECURITY.md](SECURITY.md), [DESIGN.md](DESIGN.md) and [asset engineering](docs/design/asset-engineering.md) as the authoritative references.

| Area and owning sprints | Practice to preserve | How to verify it |
| --- | --- | --- |
| Architecture and contracts · 1, 3, 4 | Give effective discovery one case-scoped query behind the existing room model/service boundary. Controllers project its results. The frontend decodes the player payload in `roomContract.ts` and joins released characters to local board IDs. Components render those results. Keep admin authoring data, player data and browser storage separately typed. | Exercise one released character through the room API, decoder, zone preview, board and verdict. Test malformed payloads at the decoder and malformed saved IDs at the storage boundary. An empty personal board must still yield a populated zone preview. |
| Authoring and media security · 1–3 | Preserve the token-bound admin grant on character edits, bundle operations and admin media. Validate same-case references before writing. Apply the existing active-room authoring protections to edits that could move a discovered character behind a closed zone or strand a required culprit. Keep bundle validation, atomic writes and media cleanup. Treat authored statements as plain text and portraits as private case media. | Exercise wrong-case references, expired grants, a failed bundle import and an affected active room. Verify that markup in a statement displays as text. Test portrait access by a current member before and after release and after removal, including the private cache and MIME protection headers on an allowed response. |
| Multiplayer integrity · 3, 4 | Preserve current membership and host checks inside the locked submission transaction, including retries. Keep broadcast delivery after commit on channels bound to room, membership and token. Project only released fields. On reconnect, reconcile from the room snapshot. Local board data is untrusted input and grants no room or media access. | Repeat a verdict attempt and verify one Trust/XP outcome. Exercise host transfer and member removal. Check that a hidden character's ID, portrait and statement stay absent from player responses and events. Tampered personal board IDs must never bypass server eligibility. |
| Query and rendering cost · 2–5 | Keep admin lists paginated and room reads case-scoped. Select needed fields, batch reveal-target discovery and group released characters once per roster change. Preserve visited-tab mounting and existing lazy loading in `RoomWorkspace`. Use `useCaseMedia` and its bounded room/token cache for portraits. The map summary needs names only. Switching readers or adding a suspect is local UI work. | Compare room query counts with one character and with many across several zones. Inspect network activity while opening the map summary, switching Intel/Statement and pressing Add. Check for per-row requests and redundant snapshot or portrait fetches. Exercise rapid selection and room switches with pending media; keep cache eviction, request cancellation, object-URL revocation and subscription cleanup intact. |
| Design and accessibility · 4, 5 | Reuse the level card and preview shell, Intel glyph, portrait/deceased treatment, dialog focus handling and existing control states. Use the shared typography, spacing and semantic colors. Preserve natural portrait colors. Keep hover, selection and Added distinguishable by text or accessible state. Keep keyboard focus stable when a live update arrives. | Compare a level preview and a character preview in the same zone. Exercise the map dialog, both readers, Add and return navigation by keyboard. Check narrow widths, text zoom, long Arabic and English content, RTL action order, missing portraits and reduced motion. |

Keep regression coverage for verdicts, requests, access, media, level navigation and active encounters when adapting old tests. If an assertion changes, record the specific retired character behavior it covered. Each sprint handoff should name the affected preservation checks and their results.

## Delivery contract

A player learns who is available from the campaign map, travels to that person's zone, reads their dossier if they wish, and decides whether to add them to their own Suspects section. The case author controls which people the room can discover. Each investigator controls their own board.

| Decision | Accepted behavior |
| --- | --- |
| Zone ownership | Each character belongs to exactly one zone in the same case. A zone appears under the existing discovered-level rule. A character can never open a zone. A zone containing only characters is consequently unreachable. |
| Discovery | An ordinary character appears to everyone when their zone opens. A character targeted by an authored reveal choice appears when the zone is open **and** any such choice has resolved for the room, in either order. Before then, omit the character entirely. |
| Gates and status | Use existing interrogation choices and location inspections for reveals. Direct character warrants, request gates and anonymous character placeholders are outside this workflow. A reveal is permanent for the room. A status change, including death, can occur independently and never conceals or erases a dossier. |
| Map and zone | The existing map-pin summary lists levels first and available character names second. After travel, keep levels in their existing order, then list characters in creation order, then Back to Map. Reuse the level card and preview presentation for characters. |
| Preview | Show the existing character portrait, name and applicable deceased stamp. Put Intel (existing folder icon), Add to Suspects and Statement beside one another in the preview action area. Intel shows the existing background. Statement shows a separate, required, author-written plain-text field. Either can be read before or after adding, including after death. |
| Personal board | Each player's board starts empty. Any room member can add an available character to their own Suspects section. Add is one-way for this investigation and becomes Added in place. The person stays in their zone. Moving between Suspects and Guilty remains reversible. An addition or move by one player has no effect on another player's board. |
| Persistence | Save the added roster, section and ordering locally for the signed-in account and room. Restore on ordinary refresh, hard refresh, browser restart or authorized re-entry into the same investigation on the same browser profile. A new room starts empty. Room membership and the existing rules for ending or abandoning rooms still apply. |
| Verdicts and requests | Only the host files the final verdict. The UI submits the host's personal Guilty selection. Laravel evaluates room discovery, authored guilt, evidence, Trust and XP. Reading Intel or Statement, or adding everyone, is never a finishing requirement. Characters remain usable as supporting items in existing procedural requests. |
| Content scope | Target fresh authored data and test fixtures. Existing dummy rows, active-room conversion, old board conversion, and upgrading old case ZIP contents are outside scope. Implement the necessary schema change on an empty development/test dataset. Supply no fabricated zones, statements or automatic data resets. |

**Names in the implementation.** The player tab currently uses “Persons of Interest,” the two English section labels are “Innocent” and “Guilty,” and the portrait field is `img_url`. Rename only the first section to “Suspects” (Arabic “المشتبه بهم”). Keep the current tab and Guilty labels, internal accusation identifiers, and portrait media pipeline. Preserve background as a separate optional field. Admins must be able to author a nonblank statement for every character.

## State model and interfaces

| Zone has a discovered level | Character's story condition | Player added them | Result |
| --- | --- | --- | --- |
| No | Any, including a reveal already earned | — | No character identity, text or portrait available to players. Remember any earned reveal for when the zone opens. |
| Yes | Targeted by reveal choices, none resolved | — | Absent from the map summary, sidebar, room roster and selectable inputs. |
| Yes | No reveal choice targets them, or any target choice resolved | No | Named in summary and sidebar. Preview and both readers work. Absent from that player's board. Counts as discovered by the room. |
| Yes | Same | Yes | Same preview, with Added state. Exactly one personal board card in that player's chosen section. |
| Yes | Same, now deceased | Either | Same availability and eligibility. Use the existing deceased treatment. The statement remains readable. |

**Server contract.** Keep the room-character pivot. At fresh room creation, collect IDs targeted by an explicit positive reveal from this case's authored choices in one bounded/batched pass. Seed `room_characters.is_unlocked` true for ordinary characters and false for those targets, with the authored default status. This pivot bit now records satisfaction of the story condition. **Effective room discovery** also requires a discovered level in the character's own zone. Implement this intersection as one reusable, case-scoped database query. Use it for room payloads, ID eligibility checks, and realtime filtering. A status-only update does not designate a reveal target. Multiple reveal choices are alternatives. Snapshot this classification at room creation, consistent with current seeding. An early reveal or death in a closed zone can be stored without releasing the character.

**Player payload.** Keep one flat `accumulated_characters` collection of effectively discovered characters, with `id`, `case_id`, `zone_id`, `name`, `img_url`, `background`, `statement`, and the existing player-safe status fields. For a released entry, the existing `is_unlocked` response value is true. Keep `is_guilty` and `charge` exclusively in authoring and assessment. Group the released list by `zone_id` on the client for the map and preview. Intersect that list with personal board IDs for the Characters tab. A board record stores IDs and ordering only. Opening a map pin, reading a statement and adding to the board each have distinct effects.

**Verdict regression contract.** Apply these outcomes in the existing evaluation order. The personal board limits what the UI can submit. Local storage is never server authorization.

| Condition | Existing result to preserve |
| --- | --- |
| Submitted ID outside the room's effective discovery set | Reject the input before scoring. Preserve membership, host and active-room checks and duplicate-attempt handling. |
| Team lacks vital evidence | Immediate final failure. When the optional presented-evidence list is supplied, continue validating possession and inclusion of all vital evidence. |
| All culprits accused with no innocents | Perfect solve. With zero culprits, an empty accusation can win. |
| All culprits accused plus innocents | Existing partial solve and XP calculation for a case with culprits. In a zero-culprit case, accusing an innocent follows the existing Trust rejection. |
| Any missed culprit still undiscovered by the room | Immediate final failure, including when a reveal has fired but their zone is still closed. |
| All missed culprits discoverable by the room | Existing rejection costing up to 25 Trust, ending at zero. This includes a culprit whose zone was open but whose card the host never added. |
| Player has unread statements or an empty personal board | No additional readiness gate. Preserve the client check for completion of initial interrogations. This check currently lives in the UI. |

## Sprint execution

Use each sprint as a session-sized unit on the feature branch. Start with the first unchecked sprint, inspect the current graph and named entry points, and run its acceptance checks. At the end, record the commit or diff, checks run, and any remaining failure under **Handoff**. Individual intermediate commits can depend on the coordinated frontend/backend release. Complete the integration checks before release.

### [x] Sprint 1 — Character data and authoring

**Entry points:** Backend `app/Models/{Character,Zone}.php`, `app/Http/Controllers/Admin/{AdminCharacterController,AdminZoneController,AdminCatalogController}.php`, `app/Http/Requests/Admin/CharacterRequestTrait.php`, `app/Services/QuestionAuthoring.php`, character migrations. Frontend `src/pages/Admin/forms/CharacterForm.tsx`, its validator and admin translations, `src/pages/Admin/forms/Shared/ChoiceEditorCard.tsx`, `src/types/index.ts`, and the author decoder in `src/services/roomContract.ts`.

1. Add required, indexed character-to-zone ownership and required statement text. Remove character `is_initial` from the schema, model, form, validation, serializers, and fixtures as their callers are updated. Retain the case relationship and enforce case/zone consistency on writes, including updates to either owner. Prevent deleting a populated zone or moving it across cases in a way that strands characters. Reassignment within the same case is an explicit author edit.
2. Require the selected case's zone in admin create/edit. With no available zones, explain that the author must create one first. Preserve existing portrait upload/replacement, background, default status, guilt and charge behavior. Validate trimmed, nonblank plain text on the server and client. Preserve paragraphs and authored language. Use existing paginated admin catalog patterns for zone choices, including cases with more than one page.
3. Keep the existing choice editor's reveal and mark-deceased actions independent. Reject an explicit `is_unlocked: false` outcome at authoring boundaries. Accept status-only, reveal-only and combined outcomes. Normalize accepted boolean representations before classifying targets. Explain in the authoring UI that adding a reveal target delays that person's first appearance until a qualifying choice fires and their zone opens.
4. Update typed author responses, form state and EN/AR labels. Keep level/evidence `is_initial` intact. Use independent author/player contracts where a shared field change would break the player wire shape.

**Acceptance:** Create, edit and read a character with a real same-case zone, multiline statement and existing portrait. Reject blank statements, wrong-case or missing zones, unsafe ownership changes, and explicit hide outcomes. A deceased-only choice remains valid. Use focused admin API and form tests; verify the schema on an isolated fresh database.

**Handoff**

- The working-tree diff is on `codex/character-authoring-sprint-1`. The migration requires an empty `characters` table and adds required `zone_id` and `statement`. The indexed foreign key pairs `zone_id` with `case_id`. `CharacterRequestTrait` trims the statement, checks same-case zone membership and accepts the existing portrait upload. `UpdateCharacterRequest` and `UpdateZoneRequest` keep ownership in the original case. `CharacterAuthoring` checks active rooms before moves and changes to required culprits. The zone delete action requires authors to reassign characters first.
- The admin character catalog and decoder expose `zone_id` and `statement`. The form uses the existing paginated zones query. `QuestionAuthoring` rejects explicit hide outcomes at `choices.*.outcomes.character_updates.*.is_unlocked`. The question writer normalizes `true`, `1` and `"1"` to `true`. A status-only update omits that field.
- Sprint 2 should build v4 around bundle-local `zone_ref` and plain-text `statement`. Character-bearing legacy bundles return a `format_version` validation error before persistence and exports of cases with characters require v4. Character-free bundles retain their existing formats. The bundle round-trip, export, cleanup, resolved-reference import and playable walkthrough fixtures still need v4.
- The schema removal also required changing room seeding. `RoomCharacterOutcomes::revealTargetIds()` reads positive choices in case-scoped batches. `GameRoom::unlockedCharacters()` intersects the story pivot with room-discovered levels in the character's zone. Room snapshots, eligibility and realtime filtering already use that relation. Sprint 3 still needs the coordinated player wire shape for `zone_id` and `statement`, along with the full discovery-order and reconciliation matrix.
- Author, player, encounter, verdict and request fixtures now use zones and statements. The player contract test retired the assertion that a choice can hide a released character. Encounter and inspection fixtures use an alternate reveal to keep a witness delayed where the tested choice does not reveal them. The incomplete verdict fixture puts the missed culprit in a closed zone.
- Backend checks used `php vendor/phpunit/phpunit/phpunit --bootstrap vendor/autoload.php --do-not-cache-result` on in-memory SQLite with the full migration chain. The full run had 471 tests, with 8 legacy character-bundle failures and 2 skips. Author CRUD, unsafe ownership changes, active-room moves, expired grants, portrait retention and access, positive reveals, deceased-only updates, encounters, verdicts and requests passed. Targeted Pint checks passed.
- The frontend passed `npm test` (447 tests), `npm run lint` and `npm run build`. The isolated browser preview covered desktop keyboard navigation, edit hydration, 390-pixel Arabic RTL, long paragraphs and no-zone guidance. The Impeccable detector reported no findings.

### [x] Sprint 2 — Case bundles and fresh fixtures

**Depends on:** Sprint 1. **Entry points:** `app/Services/Case/{CaseExportService,CaseImportService}.php`, `app/Support/Case/CaseManifestValidator.php`, `tests/Support/CaseBundleFactory.php`, admin bundle round-trip and validation tests. Check evidence-template version checks and bundle documentation at the same boundaries.

1. For bundles carrying the new character contract, introduce format version 4. Give each zone a unique stable bundle-local `ref_id`. Each top-level character carries a required `zone_ref`, required `statement`, existing background/portrait/status fields and its existing character reference. Keep references independent of destination DB IDs. Omit character `is_initial`. Preserve the existing evidence/template validation guarantees when accepting v4. Keep established character-free v2/v3 behavior where applicable.
2. Validate references, required fields and positive-only reveal outcomes before persistence. Reject character-bearing bundles lacking the new contract with a field/version error. Handle zones before inserting characters, or resolve zones in a separate first pass so required foreign keys are valid at insert time. Preserve references from choices and procedural request requirements, media checks, atomic import and failed-import cleanup.
3. Update the minimal fixtures and purpose-built test cases. Include two zones, an ordinary person, a choice-revealed person, a status-only change, and independent background/statement text. Keep fresh test fixtures small; no legacy repair workflow is part of this sprint.

**Acceptance:** Export → import into a fresh case → export preserves zone identity, statement paragraphs, portrait references and choice relationships even when database IDs change. Reject duplicate zone refs, dangling refs, blank statements and hide operations. Exercise v4 with template evidence as well as a simple case. Run the existing case import/export, round-trip and cleanup tests.

**Handoff**

- The working-tree diff on `codex/character-authoring-sprint-1` adds v4 import and export. Zone refs are assigned in creation order on export and mapped to fresh IDs before characters are inserted. Character list order, dossier text, portrait bytes, choice outcomes and procedural requirements survive a round trip. Character-free v2/v3 bundles retain their existing formats. V4 supports the v3 template rules and stays v4 during reviewed paper conversion.
- The [backend bundle documentation](investigation-game-backend/README.md#v4-character-manifest) includes an accepted manifest example. Use `Tests\Support\CaseBundleFactory::characterManifest()` for a small v4 case. `full.zip` exercises both character types across two zones, a status-only change, shared media and template evidence. The synthetic `CasePlayabilityTest` walkthrough exercises an ordinary culprit and a choice-revealed culprit, a procedural request and a perfect verdict.
- The full backend run on migrated in-memory SQLite completed with 490 tests, 4,403 assertions and two environment-dependent skips for Windows symlinks and MySQL payment races. Bundle checks covered expired grants, rejected legacy characters, duplicate and dangling refs, blank statements and hide operations, failed import rollback and private portrait cleanup. The node-audio rejection fixture now has no characters so it still exercises the explicit audio error. `git diff --check` passed. `php artisan test` hit a bootstrap-path error on this Windows host. The equivalent direct command passed: `php vendor/phpunit/phpunit/phpunit --bootstrap vendor/autoload.php --do-not-cache-result --display-skipped`. Targeted Pint reported existing findings also present at HEAD.

### [x] Sprint 3 — Room discovery, access and verdict eligibility

**Depends on:** Sprint 1 and fresh fixtures from Sprint 2. **Entry points:** `app/Services/{GameRoomService,RoomCharacterOutcomes,LocationInspectionService,EncounterGroupService,InvestigationRequestService,AssessmentService}.php`, `app/Models/GameRoom.php`, `app/Events/ItemsUnlocked.php`, `app/Http/Controllers/{GameRoomController,CaseMediaController,SuspectVerdictController}.php`. Frontend wire contracts in `src/services/roomContract.ts`, `src/types/index.ts`, and `src/pages/GameRoom/hooks/useRoomRealtime.ts`.

1. Seed ordinary and delayed characters using the state model above. Filter by case and zone against actual room-unlocked levels with an existence predicate so multiple levels cannot duplicate rows. Route both `getUnlockedCharacterIds()` and player-facing character reads through effective discovery. Continue using the **raw** pivot for recording story/status updates, including in a closed zone. Preserve previous status overlays and room locking; repeated reveals are idempotent and status-only writes cannot revoke discovery.
2. Apply the same effective rule whenever levels unlock through room creation, interrogation, location inspection or procedural request completion. A level already discovered behind a level warrant can still expose its zone under today's map rule. Opening a pin or traveling is a local navigation action, never an additional discovery write.
3. Return only released character fields in the snapshot. Check alternate room responses, player case endpoints, nested relations, and the protected `img_url` download path. A private portrait becomes available when the character is released and may be displayed before board addition. Check that broadcasts for early reveals or status changes expose no hidden character IDs or names. A level unlock that makes a character newly eligible must trigger reconciliation even without a character delta. Reconnect recovers from the authoritative snapshot.
4. Update player decoding and realtime reconciliation atomically with the new wire shape. Keep public, player and admin shapes distinct. Preserve membership checks, released evidence, level locks, filing validation, and verdict branch logic. Where rejection copy says all missed culprits were “on your board,” use neutral investigation wording consistent with the new outcome, without revealing new identities.
5. Exercise the verdict matrix above and the same eligible-ID checks on procedural submissions. Preserve their current evidence/item counts, rewards, penalties and attempt replay semantics. Personal board changes produce no Laravel writes, events, or changes to team discovery.

**Acceptance:** Test zone-first, choice-first, unrelated/status-only choices, two possible reveal paths, duplicates and early death. Assert absence across snapshot, event and protected media while hidden. Show that another member sees a newly eligible dossier after refresh; a removed member cannot fetch it. Run the relevant gameplay security, player contract, investigation request, final verdict and room restart tests. Confirm that classification and projection query counts do not grow once per character.

**Handoff**

- [`GameRoom::unlockedCharacters()`](investigation-game-backend/app/Models/GameRoom.php) is the authoritative query. It requires the raw story bit and a discovered same-case level in the dossier's zone. The room snapshot, portrait authorization, realtime filtering, verdicts and procedural submissions all use that rule. A discovered level can release a dossier while its warrant still blocks entry. Writes use the raw story pivot under the room lock.
- `ItemsUnlocked` sends level references and released character status changes. A level reference triggers snapshot reconciliation even with no character delta. The frontend keeps new dossiers out of local state until the snapshot arrives. Reconnect also reads the snapshot. The previous synthetic `refresh_characters` test now exercises an actual level unlock.
- A released entry in `room.accumulated_characters` looks like this. The roster arrives in character creation order.

```json
{
  "id": 7,
  "case_id": 2,
  "zone_id": 5,
  "name": "Vault suspect",
  "img_url": null,
  "background": "Worked at the vault.",
  "statement": "I opened the vault at ten.\n\nThe label read <sealed>.",
  "default_status": "available",
  "status": "deceased",
  "current_status": "deceased",
  "is_unlocked": true
}
```

- `RoomCharacterDiscoveryTest` exercises both discovery orders, early death, both reveal paths, duplicates, guest refresh and portrait removal. It verifies that a reveal earned in a closed zone still yields an incomplete verdict, while omitting a released culprit follows the 25 Trust branch. Replaying a verdict preserves the original Trust or XP outcome. Unknown and unreleased character IDs receive the same eligibility rejection.
- The query check compared three and 51 seeded characters across two zones, with one and 25 characters released in the corresponding snapshots. The seed and projection query counts were equal across both samples.
- The backend suite ran on migrated in-memory SQLite with 494 tests and 4,565 assertions. The Windows symlink and external MySQL payment race tests skipped. The frontend passed all 458 tests, `npm run lint` and `npm run build`. Targeted Pint reported the same findings as HEAD, and `git diff --check` passed.

### [x] Sprint 4 — Durable personal board and Characters tab

**Depends on:** Sprint 3's player contract. **Entry points:** `src/hooks/{useSuspectVerdict,useViewedItems,useLeaveRoom}.ts`, `src/utils/{characterVerdict,storage}.ts`, `src/pages/GameRoom/{GameRoom,GameRoomLayout}.tsx`, `components/RoomWorkspace/RoomWorkspace.tsx` and `tabs/Characters/{CharactersTab,CharacterPool,CharacterCard}.tsx` under the GameRoom directory, plus `hooks/useRoomDragAndDrop.ts`.

1. Give the campaign and Characters tab a single personal-board owner at the room layout level. Obtain the verified signed-in account ID and numeric room ID before reading or writing. Add a versioned local storage scope separate from the transient keys swept by `clearRoomSessionData`. Never scope by host, invite code or access token alone. Save mutations when the player acts, including roster membership, pool and order. Store only IDs/placement metadata, never narrative text, portraits, guilt or credentials.
2. Use per-character storage entries or an equivalent atomic merge so separate tabs adding different people cannot overwrite each other's changes. Handle duplicate clicks idempotently; adding an already Guilty character must preserve placement and order. Reconcile browser storage events, account/room switches, late snapshots and repeated drops. While room data is loading, keep saved records intact. Filter stale IDs out of rendered cards and submitted selections. Malformed or unavailable storage must leave the interface usable; make a persistence failure visible if progress can only be held in memory.
3. Produce the Suspects and Guilty sections solely from added, currently released characters. Rename the first heading and update the initial empty hint to direct players to the zone preview. Preserve the card portrait/name/deceased stamp, drag behavior, pool ordering, existing Guilty styling, feedback and Close case control. Move the folder glyph/reader off the board card. Keep the unread indicator meaningful: count added characters for the tab badge and clear a character's existing Intel unread state when their background is opened in the preview. Statement reading is independent.
4. Supply the tray and drag overlay with the player's actual selectable board cards. Keep existing drag-to-tray, move-back-to-Suspects and filing flows. Intersect the latest local Guilty selection with released/added IDs at submission time, including rapid move-then-submit. Keep server authorization based on room discovery. Retain the board on navigation, logout and normal explicit leave; only hydrate it after authentication and room access. A different account, room, or newly assigned host uses its own board.

**Acceptance:** Two members in one room start empty and can build different boards. Add, move, refresh, hard refresh, close/reopen, explicitly leave and rejoin an active room, and verify identical roster and placement for the same account. Switch accounts in the same browser; switch rooms and restart the investigation. Verify isolation, late snapshots and cleanup, including same-account two-tab updates. Use the existing hook, Characters tab, layout and departure tests with a small board harness; the production Add control lands in Sprint 5.

**Handoff**

- The working-tree diff is on `codex/character-authoring-sprint-1`. The room layout owns the board after account verification and an authorized room snapshot. Local storage uses `inv_personal_board_v1:<accountId>:<roomId>:<characterId>` with one record per added character. Each record contains the pool and order. Separate records merge additions from multiple tabs, and repeated Add preserves an existing placement. Failed writes leave the board usable in memory with a localized status notice.
- Session cleanup on explicit departure and verdict finalization leaves the durable board available for authorized reentry. A real page departure clears the transient room lookup so reload can use the authorized join path. Laravel still decides room entry, host transfer and abandonment. Intel read markers use account-and-room-scoped session keys.
- Campaign can call `usePersonalBoardActions()` for `hasAdded(id)`, `addSuspect(id)` and `markIntelRead(id)`. Call the Intel action when the background reader opens. The Characters tab, drag overlay and procedural tray use added characters from the released roster. Verdict submission reads the latest Guilty placement and checks host status and initial-interrogation readiness.
- The tests that covered automatic roster population, board-card Intel and session-only placement now enforce the empty board, preview-triggered unread changes and durable ordered placement. Room-layout and hook coverage exercises malformed records, late snapshots, account and room isolation, storage failure, same-tick verdict filing, host transfer and departure cleanup. The browser fixture exercised real storage events in two tabs, keyboard movement, reload, tab close and reopen, separate accounts, long names and missing portraits at desktop and narrow English and Arabic widths.
- Frontend `npm test` passed 453 tests. `npm run lint`, `npm run build` and `git diff --check` passed. Laravel `php artisan test` passed 492 tests with 4,565 assertions on in-memory SQLite and two environment-dependent skips. The production Add control and readers are part of Sprint 5. The live multiplayer browser walkthrough and release checks are part of Sprint 6.

### [x] Sprint 5 — Campaign cards, preview and readers

**Depends on:** Sprints 3–4. **Entry points:** `src/pages/GameRoom/tabs/Campaign/{CampaignMap,ZoneCard,CampaignTab,LevelCard}.tsx` and their styles/tests, `src/hooks/useCaseMedia.ts`, `src/pages/GameRoom/tabs/Characters/CharacterCard.tsx`, both player locale files and the existing shared icon vocabulary. Follow `DESIGN.md` and its component/asset references.

1. Group released people by zone once. Append read-only character names to the existing map-pin summary for that zone. Keep its Travel action and existing level summary. After travel use the existing split layout and shared card structure. Make selection a discriminated level-or-character value; use type-qualified keys so equal numeric IDs never collide. Retain default level selection and active-encounter navigation locks. Reset selection/reader on zone change, return to map or invalid selection; keep valid selection on background refresh.
2. Order characters by creation (stable ascending character ID for normal creation; preserve character creation order across export/import). Each row shows the person's name, a localized Character type and a person icon. Reuse the presentational card and preview shell. Keep level-only gameplay, locks, swaps and encounter actions on the level branch. Character selection uses the existing protected portrait via `useCaseMedia`, with a neutral missing/failed portrait fallback and original artwork colors.
3. Default character preview shows portrait, name and existing deceased stamp where applicable. Keep all three controls together. The folder icon toggles background Intel. Statement toggles its authored text. Only one reader is open at a time; toggling again returns to the portrait view. Reuse the background fallback for empty Intel. Render statement paragraphs as text, handle long English/Arabic content, and keep both readers accessible after adding. Add to Suspects updates the personal board immediately, stays on the current character, and exposes a readable Added state. It never grants evidence, fires a reveal or changes the current reader.
4. Preserve focus and reading position on realtime updates; expose localized names, pressed/added state and keyboard-operable actions. At narrow widths wrap controls without covering the name or text. Keep the base level preview styling and existing unrelated cards/routes intact.

**Acceptance:** Use the real map → summary → travel → character → Intel/Statement → Add → Characters path. Test intersecting numeric IDs, several characters and levels, empty character lists, missing/failed portrait, deceased status, rapid selection, repeated Add and switching between level and character previews. Confirm existing location/encounter flows and level swap icon behave as before.

**Handoff**

- Campaign groups the released room roster once by zone. The map summary and the zone workspace share that ordering. Character rows reuse the level list's `CampaignCard`, and both preview branches use `CampaignPreviewShell`. The workspace and board share `CharacterPortrait`, the person icon, and `DeceasedStamp`. Portraits still use `useCaseMedia`. Case export already orders by character ID, and import creates characters in manifest order.
- The production room layout test travels from the real map, opens Statement and Intel, adds a suspect twice, and finds one card on the Characters tab. Campaign tests cover intersecting IDs, release ordering, failed and missing artwork, deceased status, refresh focus and scroll, returning to the map, and the level workspace swap. `npm test` passed 456 tests. `npm run lint`, `npm run build` and `git diff --check` passed. The focused Laravel case-bundle and room discovery suites passed 12 tests and 255 assertions on in-memory SQLite.
- A local Vite fixture rendered the production room layout with two released characters, two levels with matching IDs, a deceased character, long names and multiline statements. Browser checks exercised English and Arabic at desktop and narrow widths, keyboard pin/dialog/card/reader activation, Escape and Back to map focus return, the reader's scroll region, portrait fallback, and Add without closing the statement. A broken-map fixture also confirmed that its pin remained clickable on mobile.
- Final sign-off in Sprint 6 still needs the live two-player walkthrough with protected artwork and realtime updates, browser zoom, and a reduced-motion browser run. The new reader introduces no animations, and the existing campaign cards, level preview and map preserve their reduced-motion rules.

### [ ] Sprint 6 — End-to-end verification and release

**Depends on:** Sprints 1–5. Run checks in their respective application directories. Keep future sessions reproducible by recording the fixture, accounts/room scenario, exact commands and results.

- **Replacement regression test.** Open a fresh room with an ordinary character already visible in a revealed zone. Visit the Characters tab, refresh, then trigger a second character's story reveal. Both board sections must stay empty. Read Intel and Statement in a zone preview and check again. Add one of the two characters and verify that exactly that card appears in Suspects, including after a hard refresh. Exercise this through the production room layout so an automatic roster fallback fails the test.

- **Backend:** Run focused admin, case-bundle, room projection/access, investigation request, media and verdict tests, then `php artisan test` and `php vendor/laravel/pint/builds/pint --test` on Windows. Use isolated test data. Exercise the playability walkthrough against a fresh case with zone- and choice-revealed culprits, including a verdict reached without opening statements.
- **Frontend:** Run targeted campaign, Characters, verdict, request, departure, persistence and contract suites during their sprints. At integration run `npm test`, `npm run lint` and `npm run build`. Verify malformed, delayed and duplicate data and independent player boards in component/integration tests.
- **Two-player walkthrough:** Have a guest add A while the host's board stays empty. Have the host add B, move B to Guilty and return B to Suspects. Rejoin the same still-active room and verify each roster and ordering. Exercise host transfer and a verdict from the new host's own selection. Verify request support still works from an added card and carries the correct IDs. A solo host's explicit last-member exit can conclude the room under current rules; exercise board restoration in a room that remains accessible.
- **Blind discovery:** Fire a character reveal and a deceased update while their zone is closed. Inspect the room snapshot, event traffic, map, unread indicator and private media. Open the zone and verify a single named card with the correct status. Repeat with the zone opening first. A dead character's dossier can still be read, added and used under existing accusation rules.
- **Rendered UI:** Inspect desktop and narrow mobile widths, EN/LTR and AR/RTL, long names and multiline statements, keyboard-only pin/dialog/card/reader operation, focus return, zoom, missing portraits and reduced motion. Verify the three preview actions, no Intel button on either board pool, and no new gate in the procedural tray.
- **Release:** Deliver coordinated Laravel schema/API and frontend decoder/UI changes. Confirm new-case creation, bundle round-trip, both discovery orders, same-device persistence and the verdict regression matrix. Record failures or blockers explicitly before marking this sprint complete.

**Handoff**

- Verified on 2026-12-02 from the working-tree diff on `codex/character-authoring-sprint-1` at base `9b91006`. The production room layout regression covers an empty board on first visit and refresh, a newly released character arriving in a room snapshot, Intel and Statement reads, and exactly one saved suspect after remount. The English realtime messages now describe the released dossier, lead, and evidence. The Arabic dossier message now directs the player to the character's zone.
- The fixture is `CaseBundleFactory::roomCharacterDiscoveryBundle()`. It imports a published v4 case with an ordinary witness in the initial zone, an ordinary guilty guard in the Vault, and a choice-gated guilty suspect with a private PNG. Phone records require Logs and the suspect. The verdict can be won with both culprits and no dossier reads.
- **Two-player browser walkthrough.** Used separate local origins for the synthetic host and guest. The guest read Avery's Intel and Statement before adding Avery. The host's board stayed empty through the release and both readers. The host added only the Vault suspect, moved the card to Guilty and back, and filed phone records using the card and Logs. Laravel approved the request and released Vault Call. Both accounts restored their own boards on reload and explicit reentry while the other account kept the room active. The guest retained the three-card order. The original host departed, the guest inherited command, and the original host rejoined as a participant. The new host moved both culprits to Guilty, kept Avery in Suspects, and filed the verdict with the culprits' statements unread. Both clients received a perfect solve with 2/2 culprits, no innocent accusations, and 100 XP. Replaying into a fresh room showed an empty board.
- **Blind discovery and private media.** In the first room, Check records set the hidden suspect's deceased status, Read the ledger earned the reveal, and Locate the vault opened the zone. The second browser saw neither the Vault nor an unread badge from the early updates. Opening the zone produced one named suspect in the summary, a deceased dossier, and a decoded private portrait. In the replay, opening the Vault first showed only the guard. Check records then Check the list released the deceased suspect to the other client's open summary. A separate live WebSocket subscription on the guest's private room channel verified that the pre-release delta carried only the witness, the early reveal emitted no extra ItemsUnlocked frame, and the opening delta contained only the two level IDs. The subsequent snapshot contained exactly one deceased suspect. The portrait returned `404` in an unreleased room and `200` after release with `image/png`, `nosniff` and `no-store`. The automated suite also checked revocation on removal and verdict retry safety.
- **Rendered UI.** Inspected desktop at 1280 CSS pixels and mobile at 390 CSS pixels in English and Arabic, with the Arabic reader also checked for page overflow at 320 CSS pixels. Verified long names, multiline statements, literal markup in the English statement, missing portrait fallback, three preview actions, no Intel action in either board pool, keyboard pin/dialog/card/reader activation, and Escape focus return. The mobile English actions wrapped without covering the name or statement. The Arabic reader laid out right-to-left. Native browser zoom and a browser run with the reduced-motion preference enabled remain open. The browser's viewport controls supported responsive sizing but did not change native zoom or expose motion emulation.
- **Release status.** Local Laravel migration and bundle import succeeded against a new SQLite file. The frontend production build passed. Keep the migration, API and frontend together for deployment. No deployment target was provided. Sprint 6 remains open for the two browser settings checks. Full Pint remains red on baseline formatting and Windows line endings. Pint passes for both backend test files changed in Sprint 6.

#### Reproduce the checks

From `investigation-game-frontend`:

```powershell
npm test -- src/pages/GameRoom/GameRoomLayout.test.tsx src/pages/GameRoom/tabs/Campaign src/pages/GameRoom/tabs/Characters src/hooks/useSuspectVerdict.test.tsx src/hooks/useInvestigationRequest.test.tsx src/hooks/useRoomDeparture.test.tsx src/hooks/usePersonalBoard.test.tsx src/services/roomContract.test.ts
npm test
npm run lint
npm run build
```

The focused run passed 147 tests. The full run passed 457 tests across 63 files. Lint and the production build passed.

From `investigation-game-backend`:

```powershell
$env:APP_ENV = 'testing'
$env:DB_CONNECTION = 'sqlite'
$env:DB_DATABASE = ':memory:'
$env:DB_URL = ''
$env:APP_CONFIG_CACHE = 'bootstrap/cache/sprint6-test-config.php'
php artisan test --filter='AdminCharacterRouteTest|CaseBundle|CaseImport|CaseExport|RoomCharacterDiscoveryTest|PlayerContractTest|RoomAccessSecurityTest|PrivateChannelAuthorizationTest|InvestigationRequestSubmissionTest|MediaOwnershipTest|Verdict|CasePlayabilityTest'
php artisan test
php vendor/laravel/pint/builds/pint --test
php vendor/laravel/pint/builds/pint --test tests/Feature/RoomCharacterDiscoveryTest.php tests/Support/CaseBundleFactory.php
```

The focused Laravel run passed 327 tests with 2,328 assertions and one environment-dependent skip. The full run passed 492 tests with 4,565 assertions and two environment-dependent skips. Windows PHP needed to run outside the sandbox for its readability checks. The suites used only in-memory SQLite. `git diff --check` passed from the repository root.

#### Recreate the browser fixture

Use fresh PowerShell sessions. In the backend directory, set the following environment for the migration and for each Laravel process. Give the fixture storage path a new name if it already exists.

```powershell
$env:APP_ENV = 'local'
$env:APP_DEBUG = 'false'
$env:APP_URL = 'http://127.0.0.1:8188'
$env:LARAVEL_STORAGE_PATH = Join-Path $PWD 'storage/sprint6-local-5186'
$env:DB_CONNECTION = 'sqlite'
$env:DB_DATABASE = Join-Path $env:LARAVEL_STORAGE_PATH 'sprint6.sqlite'
$env:DB_URL = ''
$env:APP_CONFIG_CACHE = Join-Path $env:LARAVEL_STORAGE_PATH 'unused-config.php'
$env:APP_KEY = php artisan key:generate --show
$env:FILESYSTEM_DISK = 'local'
$env:CACHE_STORE = 'database'
$env:SESSION_DRIVER = 'array'
$env:QUEUE_CONNECTION = 'database'
$env:BROADCAST_CONNECTION = 'reverb'
$env:REVERB_HOST = '127.0.0.1'
$env:REVERB_PORT = '8189'
$env:REVERB_SCHEME = 'http'
$env:REVERB_APP_ID = 'sprint6-local'
$env:REVERB_APP_KEY = 'sprint6-local'
$env:REVERB_APP_SECRET = 'sprint6-local-test-only'
$env:REVERB_ALLOWED_ORIGINS = '127.0.0.1,localhost'
```

Run the following once to build the fixture. The case is generated from test data. The password is only for the two disposable accounts.

```powershell
if (Test-Path -LiteralPath $env:LARAVEL_STORAGE_PATH) { throw 'Fixture directory already exists' }
New-Item -ItemType Directory -Path $env:LARAVEL_STORAGE_PATH | Out-Null
New-Item -ItemType File -Path $env:DB_DATABASE | Out-Null
php artisan migrate --force
if ($LASTEXITCODE -ne 0) { throw 'Fixture migration failed' }
@'
<?php
require getcwd().'/vendor/autoload.php';
$app = require getcwd().'/bootstrap/app.php';
$app->make(Illuminate\Contracts\Console\Kernel::class)->bootstrap();
$archive = Tests\Support\CaseBundleFactory::roomCharacterDiscoveryBundle();
try {
    $bundle = new Illuminate\Http\UploadedFile($archive, 'case-bundle.zip', 'application/zip', null, true);
    $case = app(App\Services\Case\CaseImportService::class)->import($bundle, true);
} finally {
    unlink($archive);
}
foreach (['host', 'guest'] as $role) {
    App\Models\User::factory()->create([
        'email' => "$role-sprint6@example.test",
        'password' => Illuminate\Support\Facades\Hash::make('Fixture-Only-5186'),
    ]);
}
$case->characters()->where('name', 'Witness')->sole()->update([
    'name' => 'Avery Montgomery, night-shift warehouse records supervisor',
]);
$case->characters()->where('name', 'Vault guard')->sole()->update([
    'name' => 'حارس الخزنة ومسؤول حفظ سجلات المستودع أثناء المناوبة الليلية',
    'statement' => "كنت أعمل أثناء المناوبة الليلية.\n\nثم راجعت سجلات المستودع قبل إغلاق الأبواب.",
]);
'@ | Set-Content -Encoding utf8 (Join-Path $env:LARAVEL_STORAGE_PATH 'seed.php')
php (Join-Path $env:LARAVEL_STORAGE_PATH 'seed.php')
```

Start the API and Reverb in separate backend shells with the fixture environment and the same generated `APP_KEY`.

```powershell
php artisan serve --host=127.0.0.1 --port=8188 --no-reload
php artisan reverb:start --host=127.0.0.1 --port=8189
```

Start Vite twice from the frontend directory, once per port. Open the two origins, sign in as `host-sprint6@example.test` and `guest-sprint6@example.test`, start Factory Case as host and open its `/room/<invite>` URL on the guest origin.

```powershell
$env:VITE_API_BASE_URL = 'http://127.0.0.1:8188'
$env:VITE_REVERB_APP_KEY = 'sprint6-local'
$env:VITE_REVERB_HOST = '127.0.0.1'
$env:VITE_REVERB_PORT = '8189'
$env:VITE_REVERB_SCHEME = 'http'
npm run dev -- --host 127.0.0.1 --port 5188 --strictPort
npm run dev -- --host 127.0.0.1 --port 5190 --strictPort
```

## Session log

| Sprint | Status | Commit or diff | Checks / remaining work |
| --- | --- | --- | --- |
| 1 — Data and authoring | Complete | Working-tree diff on `codex/character-authoring-sprint-1` | Fresh SQLite and focused backend checks passed. Frontend 447 tests, lint and build passed. Full backend suite has eight character-bearing legacy bundle failures assigned to Sprint 2. |
| 2 — Bundles and fixtures | Complete | Working-tree diff on `codex/character-authoring-sprint-1` | Full SQLite backend suite passed with 490 tests and two environment-dependent skips. V4 round trip, validation, grant, cleanup and playability checks passed. Targeted Pint still reports pre-existing findings. |
| 3 — Room discovery and verdict eligibility | Complete | Working-tree diff on `codex/character-authoring-sprint-1` | Full backend and frontend suites, lint and build passed. Two environment-dependent backend tests skipped. Targeted Pint findings match HEAD. |
| 4 — Personal board | Complete | Working-tree diff on `codex/character-authoring-sprint-1` | Frontend 453 tests, lint and build passed. Laravel 492 tests passed with two skips. Browser fixture checked keyboard, local persistence, cross-tab updates and English/Arabic layouts. |
| 5 — Campaign experience | Complete | Working-tree diff on `codex/character-authoring-sprint-1` | Frontend 456 tests, lint and build passed. Focused Laravel discovery and bundle suites passed 12 tests. Local browser fixture covered keyboard, desktop and narrow English/Arabic layouts. Live multiplayer, zoom and reduced-motion sign-off remain in Sprint 6. |
| 6 — Integration and release | Verification in progress | Working-tree diff on `codex/character-authoring-sprint-1` | Automated, live multiplayer and responsive checks passed. Native browser zoom and reduced-motion sign-off remain open. Full Pint reports baseline and line-ending issues. |
