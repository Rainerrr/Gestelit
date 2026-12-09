# Claude Responses bridge (local tests only)

Serves the subset of the OpenAI Responses API that Gestelit uses (function tools, `tool_choice`,
`previous_response_id` chains, strict `text.format` JSON) from the Claude CLI (`claude -p`), so the
app's real AI code paths run locally with no OpenAI key. Claude gets no tools of its own; it only
decides which of the app's tools to call, and the app runs them against the local database.

```bash
openssl rand -hex 24 > token && chmod 600 token
BRIDGE_TOKEN=$(cat token) node bridge.mjs --port 8798 --model sonnet --log calls.jsonl
# .env.test:  OPENAI_BASE_URL=http://127.0.0.1:8798/v1  OPENAI_API_KEY=<token>  OPENAI_MODEL=gpt-6-luna
```

Results describe the app's prompts, tools, scoping and memory running on Claude, **not** gpt-6-luna.
Binds 127.0.0.1 only and needs the bearer token. No streaming.
