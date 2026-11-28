# Verify Nextcloud photo persistence

## Objective and evidence

Prevent a completed inspector profile when Nextcloud has not stored its photo.
The adapter currently follows redirects, accepts any successful PUT status, and
accepts MKCOL 405 without verifying a collection. The precise production cause is
not established. Preserve the named inspector folders and configured DAV root.

## Authorized scope and constraints

Local adapter and regression-test changes only. No remote access, deployment,
production data deletion, URL changes, or frontend changes. Deleting the reported
04:20 UTC profile requires separate explicit user permission and identification.

## Delivery

- Strategy: exception-ok; user explicitly accepted size:exception and keeping the
  fix and tests together. Initial forecast approximately 300 authored lines.
- Actual: 430 authored changed lines (source and tests), plus this recovery
  document. One cohesive work unit; no push or PR authorized.
- Branch: fix/nextcloud-upload-verification.
- Review boundary: 22e5470 (branch point); RDD on, default source.
- Rollback: adapter and related regression fixtures only.

## Tasks

- [x] NC-01: Reject false DAV successes and verify photo persistence.
  - Route: delegated direct; new validation logic and regression tests require
    reading before writing and multiple non-trivial files.
  - Accept only PUT 201/204, disable redirect following, confirm MKCOL 405 with
    DAV collection evidence, and verify the uploaded file before returning.
  - Throw FileStorageUnavailableError on failed verification so existing profile
    compensation executes. Preserve sanitized diagnostics and path validation.
  - Observe RED then GREEN for HTML 200, redirects 302, false 405, and a missing
    post-upload file. Retain valid new/existing collection and named-folder cases.
  - Checks: focused adapter tests; relevant compensation tests; deno task check.
    DB integration is pending unless an authorized local runner is available.
  - Verification: adapter 14/14; compensation 9/9; deno task check passed
    (259 tests). RED/GREEN observed by writer for requested false-success cases
    and trailing-slash/namespace/wrapper regressions. Independent verifier
    reproduced and confirmed correction of namespace rebinding and nested HTML;
    focused tests 23/23. Parent focused adapter spot check passed 14/14.
  - DB integration and live Nextcloud checks: not run; no remote authorization.
  - Implementation commit: 23d36a4; size exception accepted. Native assessment is
    medium, review due (slice_budget_reached). User explicitly declined native
    review for this candidate; exact decline returned declined_this_candidate
    and matched the target. No review approval or receipt is claimed. Future
    reviews remain enabled. Independent verification passed. Final functional check:
    deno task check passed (259 tests, 46 steps). Pre-commit
    assessment unavailable due to untracked task document; never treated as low
    risk. Reassess the committed work unit against branch point when committed.

## Progress and next step

Local implementation, work-unit commit, checks, and review consent handling are
complete. DAV parsing intentionally supports
a narrow subset; unsupported descendant namespace declarations fail closed.
Production cause and live compatibility remain unverified. Preserve the reported
04:20 UTC profile; deletion permission has not been granted. Implementation is
committed locally; native review was skipped by explicit user choice. A staged diff check found
an extra blank line at EOF in this document; normalized before review freeze.

Next: publishing, deployment, live Nextcloud verification, and deletion of the
reported profile each remain outside this local task's authorization.
