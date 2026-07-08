# Agents TS Express Demo

Sample TypeScript Express app with manual OpenTelemetry GenAI instrumentation for Parseable.

## What It Emits

- `invoke-agent` span for each `POST /agent` request.
- `chat {model}` spans for simulated LLM calls.
- `execute_tool {tool.name}` spans for tool execution.
- Span events for `gen_ai.user.message`, `gen_ai.system.message`, `gen_ai.choice`, `gen_ai.tool.call`, `gen_ai.tool.input`, `gen_ai.tool.output`, and `gen_ai.agent.finish`.
- Event payloads are stored in the span event `body` attribute; object bodies are JSON encoded because OTel span event attributes do not support nested objects.

The sample uses a fake chat completion so it can run without provider credentials. Replace `fakeChatCompletion` in `src/agent.ts` with a real SDK call and keep the surrounding span/event code.

## Run Locally

```bash
npm install
npm run build
npm run dev
```

Send a sample agent request:

```bash
curl -s http://localhost:3001/agent \
  -H 'content-type: application/json' \
  -d '{"task":"Summarize what this sample agent should demonstrate."}'
```

## Parseable Observability

1. Copy `.env.example` to `.env` and fill in the placeholder Parseable values.
2. Compute basic auth locally:

   ```bash
   export PARSEABLE_BASIC_AUTH=$(printf "%s" "${PARSEABLE_USERNAME}:${PARSEABLE_PASSWORD}" | base64)
   ```

3. Start the OpenTelemetry Collector:

   ```bash
   docker compose -f docker-compose.otel.yml up -d
   ```

4. Run the app with OTLP pointing to the collector:

   ```bash
   export OTEL_SERVICE_NAME=agents-ts-express-demo
   export OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318
   export OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf
   export PORT=3001
   npm run dev
   ```

In the Parseable traces stream, look for `gen_ai.operation.name` values `invoke_agent`, `chat`, and `execute_tool`.
- Span events contain `gen_ai.event.name` values for message, choice, tool, and finish events.

Keep prompt, completion, and tool content events disabled or redacted in production unless your privacy policy allows full content capture.
