const DEFAULT_OPENAI_BASE_URL = "https://api.openai.com/v1";
const DEFAULT_OLLAMA_BASE_URL = "http://localhost:11434";

export async function askProvider(prompt, options) {
  const provider = (options.provider ?? "openai").toLowerCase();

  if (!options.model) {
    throw new Error("Missing model. Use --model or PATCHGUARD_MODEL.");
  }

  if (provider === "ollama") {
    return askOllama(prompt, options);
  }

  if (provider === "openai") {
    return askOpenAICompatible(prompt, options);
  }

  throw new Error(`Unsupported provider: ${provider}. Use openai or ollama.`);
}

export function buildOpenAICompatibleRequest(prompt, options) {
  return {
    model: options.model,
    temperature: parseTemperature(options.temperature),
    messages: [
      {
        role: "system",
        content:
          "You generate production-quality regression tests from repository context. Follow the user's output constraints exactly.",
      },
      {
        role: "user",
        content: prompt,
      },
    ],
  };
}

export function buildOllamaRequest(prompt, options) {
  return {
    model: options.model,
    prompt,
    stream: false,
    options: {
      temperature: parseTemperature(options.temperature),
    },
  };
}

export function extractOpenAICompatibleText(payload) {
  const text = payload?.choices?.[0]?.message?.content;
  if (!text) {
    throw new Error("Provider response did not include choices[0].message.content.");
  }
  return text;
}

export function extractOllamaText(payload) {
  if (!payload?.response) {
    throw new Error("Ollama response did not include response text.");
  }
  return payload.response;
}

async function askOpenAICompatible(prompt, options) {
  const baseUrl = trimTrailingSlash(options.baseUrl ?? DEFAULT_OPENAI_BASE_URL);
  const apiKeyEnv = options.apiKeyEnv ?? "PATCHGUARD_API_KEY";
  const apiKey = process.env[apiKeyEnv] ?? process.env.OPENAI_API_KEY;

  if (!apiKey) {
    throw new Error(`Missing API key. Set ${apiKeyEnv} or OPENAI_API_KEY.`);
  }

  const response = await fetch(`${baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${apiKey}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(buildOpenAICompatibleRequest(prompt, options)),
  });

  return extractOpenAICompatibleText(await readJsonResponse(response));
}

async function askOllama(prompt, options) {
  const baseUrl = trimTrailingSlash(options.baseUrl ?? DEFAULT_OLLAMA_BASE_URL);
  const response = await fetch(`${baseUrl}/api/generate`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
    },
    body: JSON.stringify(buildOllamaRequest(prompt, options)),
  });

  return extractOllamaText(await readJsonResponse(response));
}

async function readJsonResponse(response) {
  const text = await response.text();

  if (!response.ok) {
    throw new Error(`Provider request failed with HTTP ${response.status}: ${text}`);
  }

  try {
    return JSON.parse(text);
  } catch {
    throw new Error("Provider response was not valid JSON.");
  }
}

function parseTemperature(value) {
  if (value === undefined || value === null || value === "") {
    return 0.2;
  }

  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 2) {
    throw new Error("--temperature must be a number between 0 and 2.");
  }

  return parsed;
}

function trimTrailingSlash(value) {
  return value.replace(/\/+$/, "");
}
