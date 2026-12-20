# Spotheon release verification and error retention

## Release checklist

1. Verify the intended SHA on main passed Tests, both installs and builds, lint, and the emulator suite. Use a clean tracked tree. Confirm the Firebase project `mystickymap`, enabled billing, available cap headroom and active services, the restricted Maps browser key and App Check settings, and the enabled `CONTACT_EMAIL_CONFIG` version and runtime access. Record the current Hosting release, Functions revisions, scheduler target and active traffic. Hold the release during spend cap enforcement.
2. The site at spotheon.app uses Firebase Hosting. Follow the production key check and build in the README. A CI build can be keyless. The predeploy hook verifies that the Hosting artifact matches HEAD. Vite reads Git directly or accepts a full `GITHUB_SHA` or `COMMIT_SHA` in a source archive. Ensure a trusted build supplies the SHA for any archive-based App Hosting rollout. The separate App Hosting backend requires its own explicit rollout decision.
3. Deploy only changed Functions by name. The Firebase predeploy hook compiles tracked output, verifies a clean diff, and stamps ignored `functions/lib/source.json` for discovery. Check each Gen 2 function's `source_sha` label against HEAD, then record its serving Cloud Run revision, traffic, concurrency and retry settings. Verify Eventarc uses the named database. Confirm the existing `firebase-schedule-maintainSpatialCounts-us-west2` job is hourly (`0 * * * *`, UTC), without a second job. Verify one normal scheduled run and the existing completed checkpoint. Avoid a new backfill.
4. Publish Hosting from the same checkout after server checks. Fetch [version.json](https://spotheon.app/version.json) with cache disabled. Require HTTP 200, JSON, `Cache-Control: no-store`, expected `sha`, package `version`, UTC `builtAt` and production `environment`. Compare with admin diagnostics. The existing QA run can perform this single static read without any timing change. The announcement level and release notes are independent of source identity.
5. If validation fails, stop the rollout. Use Hosting release history to roll back to the recorded good version. Restore only affected Functions from their verified prior source with the same deployment hooks and configuration, then recheck traffic, triggers and the hourly job. If the prior source is uncertain, preserve that revision and resolve provenance before replacing it. Do not delete triggers, reset checkpoints or revert data as a code rollback.

## Firestore TTL

Only the `errorLogs` collection group in the named application database is in scope, including any same-named subcollections. The callable writes an absolute Firestore Timestamp to `expiresAt`, normally 30 days after admission or 90 days for critical logs. No policy offset is needed. This policy does not cover notes, the shared rate ledger, Cloud Logging or the default database.

Inspect the policy and check for historical records and conflicting policies first. An existing expired timestamp can cause deletion as soon as a policy takes effect. Do not backfill, change existing documents or enable against historical data without review and authorization.

```sh
gcloud firestore fields ttls list --project=mystickymap --database=ai-studio-fe373ee0-539f-469d-ab1f-5d550c2627d6 --collection-group=errorLogs
# Only when absent and safe to enable, then repeat the list command until ACTIVE.
gcloud firestore fields ttls update expiresAt --collection-group=errorLogs --enable-ttl --async --project=mystickymap --database=ai-studio-fe373ee0-539f-469d-ab1f-5d550c2627d6
```

To stop future expiration after an approved retention change, use the same update command with `--disable-ttl` in place of `--enable-ttl`. Deleted documents cannot be recovered by changing the policy. Keep indexes separate. TTL does not require a query index and the app does not query this field. Preserve inherited settings unless a measured indexing cost warrants changing them. Avoid a general Firestore deploy because the repository's unscoped Firestore block selects the default database.

[TTL deletions](https://firebase.google.com/docs/firestore/ttl) are billable. Storage decreases after deletion, typically within 24 hours of expiration. Records may remain readable until then. Missing or null timestamps do not expire. Keep access control independent of deletion timing. Refer to the [field commands](https://docs.cloud.google.com/sdk/gcloud/reference/firestore/fields/ttls/update).

## Limits and monitoring

- The browser keeps INFO local and samples WARNING at 25%. ERROR and CRITICAL are deduplicated and subject to circuit breaking. The server independently validates requests, limits callers, and writes sanitized diagnostics before optional persistence.
- The ledger charges slots in transactions of up to five at admission, UTC minute by minute. Normal messages can consume the first 40 slots and critical messages can consume up to the combined 120. The bound assumes aligned instance clocks. Late database commits can land in a later minute. Restarts and failures can waste unused grants. There is no refund or catch-up burst. This ceiling excludes ledger operations, endpoint invocations and Cloud Logging ingestion.
- Compare per-revision CPU, attempts and errors with billing SKUs, Firestore operations and Scheduler history over comparable active periods. Gross usage governs [spend caps](https://docs.cloud.google.com/billing/docs/how-to/budgets-spend-caps). Credits can reduce the invoice while a cap remains enforced.
