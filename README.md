# LangSmith Tracing for Devin

> [!IMPORTANT]
> **Experimental.** This plugin only supports Devin Cloud sessions today. Support for the Devin CLI and desktop app is in progress, so expect changes along the way and let us know what you'd like to see.

Sends your Devin Cloud sessions to [LangSmith](https://smith.langchain.com) so you can see what Devin actually did.

## What you need

- A Devin organization where you can edit the plugin manifest
- A LangSmith account and an API key from [smith.langchain.com](https://smith.langchain.com) under **Settings** then **API Keys**

Nothing gets installed on your machine since the plugin runs inside each Devin Cloud session.

## Install

1. Save your LangSmith API key as an org secret named `LANGSMITH_API_KEY` at [app.devin.ai/secrets](https://app.devin.ai/secrets).
2. Open the Plugins tab at [app.devin.ai/customize](https://app.devin.ai/customize), click the gear icon, choose **Edit manifest** and add this entry to `requiredPlugins`:

   ```json
   {
     "source": "github",
     "repo": "langchain-ai/langsmith-devin-plugins",
     "env": {
       "LANGSMITH_API_KEY": "secret:org:LANGSMITH_API_KEY",
       "LANGSMITH_AGENT_ID": "devin"
     }
   }
   ```

3. Replace `devin` with your LangSmith agent ID. Start a Devin Cloud session and check the agent's **Tracing** page after Devin responds. Traces go to its Production environment.

Agent routing requires plugin v0.1.1 or later. In a project-based workspace, set `LANGSMITH_PROJECT` instead of `LANGSMITH_AGENT_ID` and check the project for traces.

Pick yourself as the manifest scope to try it, or your organization to trace everyone's sessions.

## What gets traced

Each turn shows up as a trace with your prompt and Devin's reply. The commands Devin runs and the other tools it calls appear inside the turn with their inputs and outputs, and a turn's runs share a thread so a whole session reads as one conversation.

Add a Devin API key to also read each session's event log, which fills in the first prompt, Devin's model steps and any commands that ran before the plugin started.

A command or file edit inside a git repo is tagged with the repository, branch and commit it worked in, and each turn carries the first repository it touched.

Browser actions and Devin listing its MCP servers and tools show up as tool runs too. Each step carries its cost in ACUs, Devin's billing unit, and each turn carries its own total along with the session's running total and mode.

## When nothing shows up

- **No traces at all.** Check that the `LANGSMITH_API_KEY` secret exists and that the manifest entry points at it.
- **Traces rejected with a 403.** Check that `LANGSMITH_ENDPOINT` matches your key’s region or server. If you set `LANGSMITH_AGENT_ID`, make sure the key belongs to an agent-based workspace.
- **No model steps or first prompt.** Devin's API turned down `DEVIN_API_KEY` or `DEVIN_ORG_ID`, so the plugin fell back to tracing from hooks and says so in `langsmith_plugins_base/worker.log`.
- **Still stuck.** The plugin logs to `langsmith_plugins_base/tracer.log` inside the folder Devin gives it, which you can read from the session's shell under `/opt/.devin/plugins_cache/data`.

## Privacy

Each turn uploads your prompts, Devin's replies and every tool call's inputs and outputs. Secrets such as API keys, tokens and credentials in URLs are stripped before upload, but redaction isn't a guarantee, so leave the plugin out of sessions whose content can't leave Devin.

## Settings

Each setting is an entry under `env` in the manifest, either a plain value or a `secret:org:` reference.

| Setting              | Default                           | What it does                                                       |
| -------------------- | --------------------------------- | ------------------------------------------------------------------ |
| `LANGSMITH_API_KEY`  | none                              | Your LangSmith key, and nothing is traced without it               |
| `LANGSMITH_AGENT_ID` | none | LangSmith agent ID. Traces go to its Production environment. |
| `LANGSMITH_PROJECT` (deprecated) | `devin` | Use only in project-based workspaces. Ignored when `LANGSMITH_AGENT_ID` is set. |
| `LANGSMITH_ENDPOINT` | `https://api.smith.langchain.com` | Which server to send to, such as an EU or self-hosted LangSmith    |
| `DEVIN_API_KEY`      | none                              | A Devin API key that lets the plugin read each session's event log |
| `DEVIN_ORG_ID`       | none                              | Your Devin org ID, needed along with `DEVIN_API_KEY`               |

## Known gaps

These apply to Devin Cloud, since the Devin CLI and desktop app aren't supported yet.

- Devin doesn't record model names, token counts or the prompts it sends to its model anywhere a plugin can read
- Without `DEVIN_API_KEY` the plugin traces from hooks alone, so you lose:
  - The first prompt of a session and a prompt that wakes a sleeping session
  - Commands and whole turns that finished before Devin started the plugin
  - Devin's model steps, with its thinking and the tool calls each one chose
  - Browser actions and MCP listings
  - ACU costs
- A turn stopped by putting the session to sleep closes only when the session wakes, since the plugin runs on the session's machine and sleeps with it
