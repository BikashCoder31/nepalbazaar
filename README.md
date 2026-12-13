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

## New test accounts on private staging

Keep the fixed QA inbox list and the staging mail cutoff. Enable `SMTP_STAGING_NUMBERED_ACCOUNT_ALIASES=true` only in the private staging mail configuration. Leave the setting out elsewhere. The older seller-only switch still works on its own.

First confirm that the QA mailbox receives mail with a plus sign in the address. Use a new number for each test account. These addresses all reach that one inbox. Keep it private because it receives sign-in and password reset codes.

| Account | Example address | Next step |
| --- | --- | --- |
| Customer | `qa-staging+customer-1@hastabazaar.com` | Sign up and check the email code. |
| Seller | `qa-staging+seller-1@hastabazaar.com` | Sign up, verify the email and apply for a shop. An authorized reviewer checks the application. |
| Admin | `qa-staging+admin-1@hastabazaar.com` | The Super Admin invites this exact address and chooses its permissions. Verify the email and complete the staff sign-in checks. |

Use 2, 3 and so on for more accounts. Each address has its own account. The tag alone gives no staff access. Keep the single Super Admin and the normal sign-in, approval and sending limits. Use fictional details and simulated payments during these checks.

## Private settings

Configure the customer feedback mailbox on the server using `HASTABAZAAR_FEEDBACK_RECIPIENT`. The staging mail route stays restricted to QA. To use the approved company stamp for eligible documents, set `HASTABAZAAR_COMPANY_STAMP_FILE` to the absolute path of the approved JSON file outside the web root. Missing or mismatched assets leave the stamp unavailable. Never commit the file or put it into a public build.

Use separate databases, storage, email settings and provider credentials for each environment. Keep real payment and courier keys out of public builds, logs and pull requests.
