# LangSmith for Devin

Traces your Devin Cloud sessions to LangSmith, so each turn shows up as a trace with its tool calls and Devin's reply.

## Set up

1. Save your LangSmith API key as an org secret named `LANGSMITH_API_KEY` at [app.devin.ai/secrets](https://app.devin.ai/secrets).
2. Open the Plugins tab at [app.devin.ai/customize](https://app.devin.ai/customize), click the gear icon, choose Edit manifest and add this entry to `requiredPlugins`:

   ```json
   {
     "source": "github",
     "repo": "langchain-ai/langsmith-devin-plugins",
     "env": {
       "LANGSMITH_API_KEY": "secret:org:LANGSMITH_API_KEY",
       "LANGSMITH_PROJECT": "devin"
     }
   }
   ```

3. Start a Devin Cloud session and its traces appear in the `devin` project.

Pick yourself as the manifest scope to try it, or your organization to trace everyone's sessions.

## Settings

- `LANGSMITH_API_KEY` is required, and nothing is traced without it
- `LANGSMITH_PROJECT` names the project and defaults to `devin`
- `LANGSMITH_ENDPOINT` points at an EU or self-hosted LangSmith

## What you won't see

Devin doesn't give plugins its model calls, model name or token counts, and it doesn't send the first prompt of a session or a prompt that wakes a sleeping session. A session's first commands can also run before Devin starts the plugin, so they aren't traced.
