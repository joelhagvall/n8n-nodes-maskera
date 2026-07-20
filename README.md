# n8n-nodes-maskera

An experimental [n8n](https://n8n.io/) community node for redacting and restoring
Swedish personally identifiable information (PII) locally with
[Maskera](https://maskera.dev/).

The node makes no network requests. Its default operation replaces structured PII with
stable placeholders before workflow data is sent to an external service. A later node can
restore those placeholders after processing.

> This repository is an early community-node integration. It isn't published to npm or
> verified for n8n Cloud yet.

## Operations

### Redact

Detects PII and returns:

- `maskedText`: text with PII replaced by stable placeholders
- `restoreMap`: placeholder-to-original-value map for a later Restore operation
- `detectionCount`: number of redactions
- `detectedLabels`: labels detected in the input
- `redactions`: positions, labels, and placeholders without duplicated source values

Standard mode uses Maskera's high-confidence detectors for Swedish identifiers, contact
details, payment identifiers, IP addresses, and URLs. Extended mode also enables heuristic
detectors for street addresses, apartment numbers, and Swedish registration plates.

### Restore

Replaces Maskera placeholders in processed text with their original values. This is useful
after an LLM or another service has processed only the masked text.

## Example

Input:

```text
Personnummer 19900101-2385, telefon 070-174 06 58, e-post anna@example.com.
```

Text sent to the external service:

```text
Personnummer [PERSONNUMMER_1], telefon [TELEFON_1], e-post [EPOST_1].
```

The included [`examples/privacy-safe-ai-roundtrip.json`](examples/privacy-safe-ai-roundtrip.json)
is an importable workflow for the local `n8n-node dev` environment and runs without API
credentials. The development loader registers local nodes under the `CUSTOM` package name.
The example uses a Code node to stand in for an external AI service; replace that node with
your preferred AI integration when testing a real workflow.

![Maskera replacing four types of Swedish PII with local placeholders in n8n](docs/images/privacy-safe-ai-roundtrip.png)

## Local development

Requirements:

- Node.js 20 or later
- npm

Install dependencies and run the node in n8n's official local development environment:

```bash
npm install
npm test
npm run lint
npm run build
npm run dev
```

Then open [http://localhost:5678](http://localhost:5678). The `dev` command rebuilds the
project and starts a local n8n instance with the Maskera node loaded.

## Credentials

None. Redaction and restoration happen inside the n8n process using the embedded,
deterministic Maskera core. The package has no runtime dependencies and makes no network
requests.

## Privacy considerations

- The Maskera node itself doesn't transmit data.
- The restore map contains original PII and must remain on the trusted side of the workflow.
- n8n can retain node inputs and outputs as execution data. Configure execution retention and
  redaction settings appropriately before processing real personal data.
- This first release uses Maskera's deterministic rule layer. Free-text names and other NER
  model detections aren't included yet.

Use synthetic or officially reserved test data while developing workflows.

## Compatibility

Developed with the official `@n8n/node-cli` and tested on Node.js 20 and later.

## Resources

- [Maskera](https://maskera.dev/)
- [`@maskera/core`](https://www.npmjs.com/package/@maskera/core)
- [n8n community-node documentation](https://docs.n8n.io/integrations/community-nodes/)
- [n8n node development tooling](https://docs.n8n.io/integrations/creating-nodes/build/n8n-node/)
- [n8n execution-data guidance](https://docs.n8n.io/hosting/scaling/execution-data/)

## License

MIT. The embedded Maskera core is also MIT-licensed; see [`NOTICE`](NOTICE).
