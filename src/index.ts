import express from "express";
import { initTelemetry } from "./telemetry";
import { runAgent } from "./agent";

initTelemetry();

const app = express();
app.use(express.json());

app.get("/health", (_req, res) => {
  res.json({ status: "ok" });
});

app.post("/agent", async (req, res) => {
  const { task, model, provider } = req.body;
  if (!task || typeof task !== "string") {
    return res
      .status(400)
      .json({ error: "Request body must include a `task` string." });
  }

  try {
    const result = await runAgent(
      task,
      model || "gpt-4o-mini",
      provider || "openai",
    );
    return res.json(result);
  } catch (error) {
    console.error("Agent run failed:", error);
    return res.status(500).json({ error: "Agent instrumentation failed." });
  }
});

const port = Number(process.env.PORT || 3001);
app.listen(port, () => {
  console.log(`Sample agent server listening on http://localhost:${port}`);
  console.log(
    "Set OTEL_EXPORTER_OTLP_ENDPOINT to the OTLP traces endpoint before sending requests.",
  );
});
