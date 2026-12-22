# Tally Bridge architecture

## Product shape

Tally Bridge is a single-page operations dashboard for developers and analysts. It sends XML requests to a configured Tally Prime HTTP endpoint, normalizes the response, renders records, and exports the same dataset as JSON, XML, or XLSX.

## Runtime boundary

The browser calls `/api/tally/*` on the application server. The server performs the outbound request to Tally because a browser cannot safely or reliably call an arbitrary local Tally port from a hosted preview. The shipping product is live-only and requires the server to reach the Tally machine.

## Security boundary

The connector accepts only localhost or private-network Tally endpoints unless a host is explicitly included in `TALLY_ALLOWED_HOSTS`. It resolves internal hostnames before connecting, rejects public destinations, bounds request bodies and Tally responses, limits request timeouts, disables proxy forwarding for the Tally call, and rate-limits connector routes.

## Backend modules

- `server/tally.ts`: endpoint validation, request construction, XML transport, response parsing, and field/date validation.
- `server/_core/index.ts`: REST endpoints for connection tests and dataset retrieval, security headers, request limits, and rate limiting.
- `client/src/pages/Home.tsx`: dashboard state, persisted endpoint settings, date filters, field profile editing, table rendering, and client-side export controls.

## Design direction

The approved direction is **Ledger Paper**: a light, document-inspired workspace with warm white surfaces, ink-black typography, muted indigo accents, and tables as the main content.

- **Design movement:** editorial accounting workspace with restrained enterprise tooling.
- **Core principles:** clear hierarchy, dense but calm data surfaces, visible operational status, and low-friction export actions.
- **Color philosophy:** warm paper and graphite make the product feel dependable; indigo marks actions and selected state; green and red are reserved for connection health.
- **Layout paradigm:** a narrow left rail for navigation and context, with a wide working canvas that changes by dataset.
- **Signature elements:** paper-like cards, small uppercase metadata labels, and a visible connection strip that behaves like a control-room status line.
- **Interaction philosophy:** every action reports its source, state, and next diagnostic step.
- **Animation:** use short fades and subtle status transitions only; no decorative motion.
- **Typography:** Source Sans 3 for readable data and headings, with a compact monospace treatment for host, port, and request metadata.
- **Brand essence:** Tally data without the XML friction. Precise, calm, inspectable.
- **Brand voice:** direct and operational. Example: “Tally is reachable.” “Keep Tally open while this request runs.”
- **Wordmark:** a small indigo ledger mark formed by three offset horizontal rules beside the Tally Bridge name.
- **Signature brand color:** muted indigo `#4F46E5`.
