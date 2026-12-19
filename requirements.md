# Tally Bridge requirements

Tally Bridge must let a developer configure a Tally Prime host and port, test the connection, and fetch company context, ledgers, vouchers, and stock items. The interface must state that Tally Prime must remain open and that the configured port must match Tally, commonly port 9000.

Voucher requests require `From` and `To` dates in `YYYY-MM-DD` format. Invalid dates and reversed ranges must be rejected before a request is sent.

Users must be able to choose fields for each dataset so the request can be adapted to Tally version differences. The app must show actionable errors for a closed Tally instance, a port mismatch, timeouts, incompatible fields or reports, and invalid XML responses.

Fetched records must be exportable as JSON, XML, and XLSX. Mock mode must be available so the product can be demonstrated when the deployed server cannot reach a user's local Tally machine.
