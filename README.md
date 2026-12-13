# Hastabazaar

Handmade Nepal. For a Sustainable World.

The customer storefront, Seller Studio and Super Admin share one application. This repository starts with a fresh source snapshot. It contains no customer database or seller catalogue.

## Check a change

Use Node.js 22.13 or newer and npm. From a clean checkout, run the following commands.

```sh
npm ci
npm run lint
npm run typecheck
node --test tests/release-plan.test.mjs tests/prepare-release-schema-input.test.mjs
```

The local preview requires a separately provisioned, approved checkout with its own disposable data. Run `npm run local:check` there before `npm run dev`. A checkout without that setup should stop. Keep credentials, uploads, the company stamp, backups and generated evidence outside Git. Use isolated fixtures for tests.

## Release checks

Open a pull request against `main`. The verification workflow runs on Linux. Use the manual workflow to request a specific review path. Selecting a path cannot approve or deploy a release.

| Path | When to use it | What to check |
| --- | --- | --- |
| Database | First release or any change to data structures or migrations | Rehearse on a separate database. Verify backup and restore, row counts and financial totals in paisa. Review the migration plan before running it. |
| Code | The database can stay exactly as it is | Compare the packaged schema and migration hashes with the live package. Require zero migrations. Check staging before owner approval. |
| Hotfix | One focused fix based directly on the deployed commit | Test the fix, rehearse rollback and confirm a backup. Database changes still need database review. |

Keep the full deployed commit in the repository variable `HASTABAZAAR_PRODUCTION_COMMIT` only after a verified production release. The first release uses the database path. File checks help choose the path. They do not prove that an upgrade is safe.

Staging delivery starts disabled. A code-only push to `main` can use the staging job only after the owner enables `HASTABAZAAR_STAGING_ENABLED` and configures the protected staging environment. Keep its SSH credentials and verified host key there. Production requires separate approval of the exact package tested in staging.

## Private settings

Configure the customer feedback mailbox on the server using `HASTABAZAAR_FEEDBACK_RECIPIENT`. The staging mail route stays restricted to QA. To use the approved company stamp for eligible documents, set `HASTABAZAAR_COMPANY_STAMP_FILE` to the absolute path of the approved JSON file outside the web root. Missing or mismatched assets leave the stamp unavailable. Never commit the file or put it into a public build.

Use separate databases, storage, email settings and provider credentials for each environment. Keep real payment and courier keys out of public builds, logs and pull requests.
