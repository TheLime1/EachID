export const integrationPattern =
  /\b(Claude Code|Claude|Codex|ChatGPT|MCP|Cursor|Grok Build|OpenCode|Pi|Gemini CLI|VS Code|Copilot CLI|JetBrains|PyCharm)\b/g;

// Keep visible names accessible and copyable. CSS supplies the decorative marks.
export function withIntegrationMarks(text: string) {
  const parts = text.split(integrationPattern);
  if (parts.length === 1) return text;
  return parts.map((part, i) =>
    i % 2 ? <span key={i} data-integration={part}>{part}</span> : part,
  );
}
