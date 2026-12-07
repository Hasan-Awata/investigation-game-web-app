# Evidence template development and rollout

## Add a layout

Create a folder under `investigation-game-frontend/src/features/evidence/presentation/templates/<id>/v<version>` containing `definition.json`, `Layout.tsx`, and `Layout.module.css`. Use Background Check v4 as the reference for measured pagination and folder media. Reuse `TablePages` for tables and row-based documents. Definitions declare English and Arabic names, a category, compatible paper types, and ordered fields. Text and row fields declare their limits. Row columns can be text, multiline text, or dates. Layouts receive saved `values`, the display `locale`, and an optional `pageLimit` for the folder preview.

Run `npm run evidence:catalog` from the frontend and commit the generated Laravel catalog alongside the layout. Vite also updates it during development and build. `npm run lint` checks catalog drift. Publish a new version in a new folder and keep earlier definitions and layouts available for their saved reports. Deploy the Laravel catalog before deploying the matching frontend.

## Template acceptance

- Show the document header once, at the beginning of the first page. Keep column labels on continued tables and retain page numbers where the template uses them. Measure each continuation page with its own available space.
- On every page that displays a footer, anchor it to the template's bottom inset even when the document is short. Preserve the template's intended footer visibility, such as a sign-off that appears only on the final page.
- Measure at full paper size before applying folder scaling. Fit as much content as the page can hold with its required headers and footer. Verify short, exact-fit, and near-break content, including long wrapped English and Arabic text. Check that continuation pages use their own available space and preserve content order.
- In the folder variant, load embedded media in the measurement pass and finalize pagination using the loaded media or its settled fallback. Keep the existing capture readiness signal pending until that pass completes. Verify a cold-cache preview and missing media. Background Check v4 covers portraits, signatures, fingerprints, and stamp artwork, including CSS background stamps.

### Phone Records

Choose **Phone Records** for a Document evidence item. Enter a case number, main line number, line owner, and service provider. Each activity row has a date and time, originating and destination numbers, a duration in HH:MM:SS, and a type of SMS or CALL. The footer has an approver field, an optional signature from the shared asset library, and a declassification stamp.

### Financial Records

Choose **Financial Records** for a Document evidence item. Fill in the case details, including the depository institution and account opening date, and enter up to 14 transactions with dates, sources, beneficiaries, numeric amounts, IDs, and statuses. Choose optional signatures for the preparer and approver from the shared document asset library. The header stamp defaults to “Archived.” The certification text goes inside the filing stamp, next to the Anti-Corruption Authority stamp. The sheet also supports an optional file ID and original page reference.
