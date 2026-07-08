import {
  emitGenAIEvent,
  OtelSpanKind,
  OtelSpanStatusCode,
  tracer,
} from "./telemetry";

type ChatMessage = {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  toolCallId?: string;
};

type Usage = {
  inputTokens: number;
  outputTokens: number;
};

type ToolCall = {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
};

type ChatResult = {
  id: string;
  model: string;
  content: string;
  finishReason: "tool_calls" | "stop";
  usage: Usage;
  toolCalls: ToolCall[];
};

type AgentResult = {
  answer: string;
  model: string;
  provider: string;
  usage: Usage;
  toolResults: Array<Record<string, unknown>>;
};

const AGENT_NAME = "express-sample-agent";

export async function runAgent(
  task: string,
  model: string,
  provider: string,
): Promise<AgentResult> {
  return tracer().startActiveSpan(
    "invoke-agent",
    { kind: OtelSpanKind.CLIENT },
    async (span) => {
      span.setAttribute("gen_ai.operation.name", "invoke_agent");
      span.setAttribute("gen_ai.agent.name", AGENT_NAME);
      span.setAttribute("gen_ai.provider.name", provider);
      span.setAttribute("gen_ai.request.model", model);

      emitGenAIEvent({
        body: task,
        eventName: "gen_ai.user.message",
        operation: "invoke_agent",
        attributes: {
          "gen_ai.agent.name": AGENT_NAME,
          "gen_ai.provider.name": provider,
          "gen_ai.request.model": model,
          role: "user",
        },
      });

      let inputTokens = 0;
      let outputTokens = 0;
      const toolResults: Array<Record<string, unknown>> = [];

      try {
        const messages: ChatMessage[] = [
          {
            role: "system",
            content:
              "You are a sample Express agent that can inspect a task before answering.",
          },
          { role: "user", content: task },
        ];

        const planning = await callLLM({
          provider,
          model,
          messages,
          requestTool: true,
        });
        inputTokens += planning.usage.inputTokens;
        outputTokens += planning.usage.outputTokens;

        for (const toolCall of planning.toolCalls) {
          const toolResult = await executeTool(
            toolCall.name,
            toolCall.arguments,
            toolCall.id,
          );
          toolResults.push(toolResult);
          messages.push({
            role: "assistant",
            content: planning.content,
          });
          messages.push({
            role: "tool",
            content: JSON.stringify(toolResult),
            toolCallId: toolCall.id,
          });
        }

        const final = await callLLM({
          provider,
          model,
          messages,
          requestTool: false,
        });
        inputTokens += final.usage.inputTokens;
        outputTokens += final.usage.outputTokens;

        span.setAttribute("gen_ai.usage.input_tokens", inputTokens);
        span.setAttribute("gen_ai.usage.output_tokens", outputTokens);
        span.setAttribute("gen_ai.response.finish_reasons", JSON.stringify(["stop"]));
        span.setStatus({ code: OtelSpanStatusCode.OK });

        emitGenAIEvent({
          body: {
            exit_status: "success",
            total_input_tokens: inputTokens,
            total_output_tokens: outputTokens,
            tool_count: toolResults.length,
          },
          eventName: "gen_ai.agent.finish",
          operation: "invoke_agent",
          attributes: {
            "gen_ai.agent.name": AGENT_NAME,
            "gen_ai.provider.name": provider,
            "gen_ai.request.model": model,
            "gen_ai.usage.input_tokens": inputTokens,
            "gen_ai.usage.output_tokens": outputTokens,
          },
        });

        return {
          answer: final.content,
          model,
          provider,
          usage: {
            inputTokens,
            outputTokens,
          },
          toolResults,
        };
      } catch (error) {
        span.recordException(error as Error);
        span.setAttribute(
          "error.type",
          error instanceof Error ? error.name : "Error",
        );
        span.setStatus({
          code: OtelSpanStatusCode.ERROR,
          message: error instanceof Error ? error.message : String(error),
        });
        throw error;
      } finally {
        span.end();
      }
    },
  );
}

async function callLLM(params: {
  provider: string;
  model: string;
  messages: ChatMessage[];
  requestTool: boolean;
}): Promise<ChatResult> {
  return tracer().startActiveSpan(
    `chat ${params.model}`,
    { kind: OtelSpanKind.CLIENT },
    async (span) => {
      span.setAttribute("gen_ai.operation.name", "chat");
      span.setAttribute("gen_ai.provider.name", params.provider);
      span.setAttribute("gen_ai.request.model", params.model);
      span.setAttribute("gen_ai.request.temperature", 0);

      for (const message of params.messages) {
        emitGenAIEvent({
          body: message.content,
          eventName: `gen_ai.${message.role}.message`,
          operation: "chat",
          attributes: {
            "gen_ai.provider.name": params.provider,
            "gen_ai.request.model": params.model,
            role: message.role,
            "gen_ai.tool.call.id": message.toolCallId ?? "",
          },
        });
      }

      try {
        const response = await fakeChatCompletion(params);
        const finishReasons = [response.finishReason];

        span.setAttribute("gen_ai.response.model", response.model);
        span.setAttribute("gen_ai.response.id", response.id);
        span.setAttribute(
          "gen_ai.response.finish_reasons",
          JSON.stringify(finishReasons),
        );
        span.setAttribute("gen_ai.usage.input_tokens", response.usage.inputTokens);
        span.setAttribute(
          "gen_ai.usage.output_tokens",
          response.usage.outputTokens,
        );

        emitGenAIEvent({
          body: response.content,
          eventName: "gen_ai.choice",
          operation: "chat",
          attributes: {
            "gen_ai.provider.name": params.provider,
            "gen_ai.request.model": params.model,
            index: 0,
            finish_reason: response.finishReason,
          },
        });

        for (const toolCall of response.toolCalls) {
          emitGenAIEvent({
            body: {
              name: toolCall.name,
              arguments: toolCall.arguments,
            },
            eventName: "gen_ai.tool.call",
            operation: "chat",
            attributes: {
              "gen_ai.provider.name": params.provider,
              "gen_ai.request.model": params.model,
              "gen_ai.tool.name": toolCall.name,
              "gen_ai.tool.call.id": toolCall.id,
            },
          });
        }

        span.setStatus({ code: OtelSpanStatusCode.OK });
        return response;
      } catch (error) {
        span.recordException(error as Error);
        span.setAttribute(
          "error.type",
          error instanceof Error ? error.name : "Error",
        );
        span.setStatus({
          code: OtelSpanStatusCode.ERROR,
          message: error instanceof Error ? error.message : String(error),
        });
        throw error;
      } finally {
        span.end();
      }
    },
  );
}

async function executeTool(
  toolName: string,
  toolInput: Record<string, unknown>,
  toolCallId: string,
): Promise<Record<string, unknown>> {
  return tracer().startActiveSpan(
    `execute_tool ${toolName}`,
    { kind: OtelSpanKind.INTERNAL },
    async (span) => {
      const attributes = {
        "gen_ai.tool.name": toolName,
        "gen_ai.tool.type": "function",
        "gen_ai.tool.call.id": toolCallId,
      };

      span.setAttribute("gen_ai.operation.name", "execute_tool");
      span.setAttribute("gen_ai.tool.name", toolName);
      span.setAttribute("gen_ai.tool.type", "function");
      span.setAttribute("gen_ai.tool.call.id", toolCallId);

      emitGenAIEvent({
        body: toolInput,
        eventName: "gen_ai.tool.input",
        operation: "execute_tool",
        attributes,
      });

      try {
        const startedAt = process.hrtime.bigint();
        const result = dispatchTool(toolName, toolInput);
        const executionTimeSeconds =
          Number(process.hrtime.bigint() - startedAt) / 1_000_000_000;
        const outputBody = JSON.stringify(result);
        emitGenAIEvent({
          body: result,
          eventName: "gen_ai.tool.output",
          operation: "execute_tool",
          attributes: {
            ...attributes,
            "gen_ai.tool.output_bytes": Buffer.byteLength(outputBody),
            "gen_ai.tool.execution_time.seconds": executionTimeSeconds,
          },
        });
        span.setStatus({ code: OtelSpanStatusCode.OK });
        return result;
      } catch (error) {
        span.recordException(error as Error);
        span.setAttribute(
          "error.type",
          error instanceof Error ? error.name : "Error",
        );
        span.setStatus({
          code: OtelSpanStatusCode.ERROR,
          message: error instanceof Error ? error.message : String(error),
        });
        emitGenAIEvent({
          body: error instanceof Error ? error.message : String(error),
          eventName: "gen_ai.tool.output",
          operation: "execute_tool",
          severityText: "ERROR",
          attributes,
        });
        throw error;
      } finally {
        span.end();
      }
    },
  );
}

function dispatchTool(
  toolName: string,
  toolInput: Record<string, unknown>,
): Record<string, unknown> {
  if (toolName !== "analyze_task") {
    throw new Error(`Unknown tool: ${toolName}`);
  }

  const task = String(toolInput.task ?? "");
  const words = task.trim().split(/\s+/).filter(Boolean);

  return {
    word_count: words.length,
    character_count: task.length,
    preview: task.slice(0, 80),
    has_question: task.includes("?"),
  };
}

async function fakeChatCompletion(params: {
  provider: string;
  model: string;
  messages: ChatMessage[];
  requestTool: boolean;
}): Promise<ChatResult> {
  await new Promise((resolve) => setTimeout(resolve, 25));

  const userTask =
    params.messages.find((message) => message.role === "user")?.content ?? "";
  const inputTokens = estimateTokens(
    params.messages.map((message) => message.content).join(" "),
  );

  if (params.requestTool) {
    const toolCallId = `call_${Date.now().toString(36)}`;
    const content = "I will inspect the task before producing the final answer.";
    return {
      id: `chatcmpl_${Date.now().toString(36)}`,
      model: params.model,
      content,
      finishReason: "tool_calls",
      usage: {
        inputTokens,
        outputTokens: estimateTokens(content),
      },
      toolCalls: [
        {
          id: toolCallId,
          name: "analyze_task",
          arguments: { task: userTask },
        },
      ],
    };
  }

  const toolSummary =
    params.messages.find((message) => message.role === "tool")?.content ??
    "{}";
  const content = `Sample answer for "${userTask}". Tool summary: ${toolSummary}`;

  return {
    id: `chatcmpl_${Date.now().toString(36)}`,
    model: params.model,
    content,
    finishReason: "stop",
    usage: {
      inputTokens,
      outputTokens: estimateTokens(content),
    },
    toolCalls: [],
  };
}

function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}
