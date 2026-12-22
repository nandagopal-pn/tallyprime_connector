# Tally Bridge requirements

Tally Bridge must let a developer configure a Tally Prime host, port, and request timeout, test the connection, and fetch company context, ledgers, vouchers, and stock items. The interface must state that Tally Prime must remain open and that the configured port must match Tally, commonly port 9000.

Voucher requests require `From` and `To` dates in `YYYY-MM-DD` format. Invalid dates and reversed ranges must be rejected before a request is sent.

Users must be able to choose the requested fields for each dataset and add version-specific field names. The server must validate field syntax before putting fields into XML. The app must show actionable errors for a closed Tally instance, a port mismatch, timeouts, incompatible fields or reports, and invalid XML responses.

Fetched records must be exportable as JSON, XML, and XLSX. Exporters must escape XML values, sanitize spreadsheet formula-like values, and use safe filenames.

The connector is live-only. Mock mode, demo datasets, demo labels, and fake records are not part of the shipping product.

The server must restrict outbound Tally connections to localhost and private-network targets or explicitly configured allowed hosts. Request bodies, response sizes, timeouts, and endpoint request rates must be bounded.
