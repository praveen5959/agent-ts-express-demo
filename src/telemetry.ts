import {
  diag,
  DiagConsoleLogger,
  DiagLogLevel,
  trace,
  SpanKind,
  SpanStatusCode,
} from "@opentelemetry/api";
import { NodeSDK } from "@opentelemetry/sdk-node";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";
import { resourceFromAttributes } from "@opentelemetry/resources";

const serviceName = process.env.OTEL_SERVICE_NAME || "agents-ts-express-demo";
const otlpEndpoint =
  process.env.OTEL_EXPORTER_OTLP_ENDPOINT || "http://localhost:4318";
const tracesUrl = `${otlpEndpoint.replace(/\/$/, "")}/v1/traces`;

let _tracer = trace.getTracer("agents-ts-express-demo", "0.1.0");
let sdk: NodeSDK | undefined;

export function initTelemetry() {
  if (sdk) {
    return sdk;
  }

  diag.setLogger(new DiagConsoleLogger(), DiagLogLevel.ERROR);

  const resource = resourceFromAttributes({
    "service.name": serviceName,
  });

  sdk = new NodeSDK({
    resource,
    traceExporter: new OTLPTraceExporter({ url: tracesUrl }),
    metricReaders: [],
  });

  sdk.start();

  _tracer = trace.getTracer("agents-ts-express-demo", "0.1.0");

  return sdk;
}

export async function shutdownTelemetry() {
  if (!sdk) {
    return;
  }

  await sdk.shutdown();
  sdk = undefined;
}

export const tracer = () => _tracer;
export const OtelSpanKind = SpanKind;
export const OtelSpanStatusCode = SpanStatusCode;

export type GenAIAttributes = Record<
  string,
  string | number | boolean | string[] | number[] | boolean[]
>;

type GenAIEventBody = string | number | boolean | Record<string, unknown> | unknown[];

export function emitGenAIEvent(args: {
  body: GenAIEventBody;
  eventName: string;
  operation: "invoke_agent" | "chat" | "execute_tool";
  attributes?: GenAIAttributes;
  severityText?: "INFO" | "WARN" | "ERROR";
}) {
  const activeSpan = trace.getActiveSpan();
  activeSpan?.addEvent(args.eventName, {
    body: formatEventBody(args.body),
    "event.severity": args.severityText ?? "INFO",
    "gen_ai.operation.name": args.operation,
    "gen_ai.event.name": args.eventName,
    ...(args.attributes ?? {}),
  });
}

function formatEventBody(body: GenAIEventBody): string | number | boolean {
  if (
    typeof body === "string" ||
    typeof body === "number" ||
    typeof body === "boolean"
  ) {
    return body;
  }

  return JSON.stringify(body);
}
