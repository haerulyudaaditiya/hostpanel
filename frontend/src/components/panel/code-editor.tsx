import { css } from "@codemirror/lang-css";
import { html } from "@codemirror/lang-html";
import { javascript } from "@codemirror/lang-javascript";
import { json } from "@codemirror/lang-json";
import { php } from "@codemirror/lang-php";
import { sql } from "@codemirror/lang-sql";
import CodeMirror, { EditorView, type Extension } from "@uiw/react-codemirror";
import { useMemo, type KeyboardEvent } from "react";
import { useTheme } from "@/lib/theme";

interface CodeEditorProps {
  filename: string;
  value: string;
  onChange: (value: string) => void;
  readOnly?: boolean;
  onSaveShortcut?: () => void;
}

const hostpanelEditorTheme = EditorView.theme({
  "&": {
    fontSize: "12.5px",
    fontFamily: "var(--font-mono)",
    backgroundColor: "var(--surface-inset)",
    color: "var(--text-primary)",
  },
  ".cm-content": {
    padding: "12px 0",
    fontFamily: "var(--font-mono)",
  },
  ".cm-gutters": {
    backgroundColor: "var(--surface)",
    color: "var(--text-muted)",
    borderRight: "1px solid var(--border-hairline)",
    fontFamily: "var(--font-mono)",
  },
  ".cm-activeLineGutter": {
    backgroundColor: "var(--brand-accent-soft)",
    color: "var(--text-primary)",
  },
  ".cm-activeLine": {
    backgroundColor: "var(--brand-accent-soft)",
  },
  ".cm-cursor": {
    borderLeftColor: "var(--brand-accent)",
  },
  "&.cm-focused": {
    outline: "none",
  },
  ".cm-scroller": {
    overflow: "auto",
  },
});

function resolveLanguageExtensions(filename: string): Extension[] {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".php") || lower.endsWith(".phtml")) {
    return [php()];
  }
  if (lower.endsWith(".html") || lower.endsWith(".htm")) {
    return [html()];
  }
  if (lower.endsWith(".css")) {
    return [css()];
  }
  if (lower.endsWith(".json")) {
    return [json()];
  }
  if (lower.endsWith(".sql")) {
    return [sql()];
  }
  if (lower.endsWith(".tsx")) {
    return [javascript({ jsx: true, typescript: true })];
  }
  if (lower.endsWith(".ts")) {
    return [javascript({ typescript: true })];
  }
  if (lower.endsWith(".jsx")) {
    return [javascript({ jsx: true })];
  }
  if (lower.endsWith(".js") || lower.endsWith(".mjs") || lower.endsWith(".cjs")) {
    return [javascript()];
  }
  return [];
}

export default function CodeEditor({
  filename,
  value,
  onChange,
  readOnly = false,
  onSaveShortcut,
}: CodeEditorProps) {
  const { resolvedTheme } = useTheme();
  const extensions = useMemo(
    () => [hostpanelEditorTheme, ...resolveLanguageExtensions(filename)],
    [filename],
  );

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
      event.preventDefault();
      onSaveShortcut?.();
    }
  }

  return (
    <div
      onKeyDown={handleKeyDown}
      className="overflow-hidden rounded-md border border-border-hairline focus-within:border-brand-accent focus-within:ring-2 focus-within:ring-ring/25"
    >
      <CodeMirror
        value={value}
        height="min(52vh, 420px)"
        theme={resolvedTheme}
        extensions={extensions}
        onChange={onChange}
        readOnly={readOnly}
        basicSetup={{
          lineNumbers: true,
          highlightActiveLine: true,
          highlightActiveLineGutter: true,
          bracketMatching: true,
          foldGutter: true,
          indentOnInput: true,
        }}
      />
    </div>
  );
}
