# Adjustable price additions

These two scripts are alternatives for a future approved database update. Neither runs at application startup. They replace the check on new order prices. They do not change products, old orders, payment records or saved settings.

## Before an update

The app needs its existing pricing capability and an intact pricing schema. With the original database check, a Super Admin can switch the standard additions on and off. The editor lets them try other amounts and explains why saving those amounts is unavailable. Both the editor and the server enforce this limit.

Only use these files with the matching version of the app. Keep the current database intact during local review. For an approved installation, confirm the target and recovery point, pause all writers, and verify the original pricing schema before replacing the check. Stop if any check fails.

* **MariaDB** requires the six existing pricing migrations. Use `mariadb.sql` with a client that supports its delimiter statements and stops on error. It checks the existing trigger fingerprint and keeps the price check ahead of the order acceptance check.
* **D1** requires the original D1 pricing schema. Check the full schema and the original trigger fingerprint first. Use `d1.sql` as one atomic D1 batch, split only at the statement breakpoint as in `tests/price-additions.test.ts`. Never run the drop statement on its own.

## Verification

Check the full pricing schema again and verify that `priceAdditionAccess` reports `adjustable`. Confirm the normal Super Admin save flow, customer price, checkout and retained order totals in an isolated copy before resuming writes. The reviewed fingerprints are in `lib/products/price-addition-access.ts`. An unknown result must block changes.

With no saved policy, the original prices still apply. Each save records a version and a reason. Turning additions off keeps the amounts for next time. For a pause, use the switch in Business settings. Avoid reverting to an older app or trigger after saving a policy. Older code may ignore the switch or reject new orders.
