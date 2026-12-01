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
- `DEVIN_API_KEY` and `DEVIN_ORG_ID` let the plugin read each session's event log, which adds the first prompt, model steps and any commands that ran before tracing started

## What you won't see

Devin doesn't record model names or token counts anywhere a plugin can read. Without `DEVIN_API_KEY` there are no model steps, the first prompt of a session and a prompt that wakes a sleeping session aren't sent, and a session's first commands can run before Devin starts the plugin, so they aren't traced.
