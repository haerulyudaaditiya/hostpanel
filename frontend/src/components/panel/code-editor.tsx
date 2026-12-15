import { css } from "@codemirror/lang-css";
import { html } from "@codemirror/lang-html";
import { javascript } from "@codemirror/lang-javascript";
import { json } from "@codemirror/lang-json";
import { php } from "@codemirror/lang-php";
import { sql } from "@codemirror/lang-sql";
import CodeMirror, { EditorView, type Extension } from "@uiw/react-codemirror";
import { useMemo, type KeyboardEvent } from "react";
import { useTheme } from "@/lib/theme";
import { cn } from "@/lib/utils";

interface CodeEditorProps {
  filename: string;
  value: string;
  onChange: (value: string) => void;
  readOnly?: boolean;
  onSaveShortcut?: () => void;
  height?: string;
  frameless?: boolean;
}

function buildEditorTheme(isDark: boolean): Extension {
  if (isDark) {
    return EditorView.theme(
      {
        "&": {
          fontSize: "12.5px",
          fontFamily: "var(--font-mono)",
          backgroundColor: "#111514",
          color: "#EFF3F1",
        },
        ".cm-content": {
          padding: "12px 0",
          fontFamily: "var(--font-mono)",
        },
        ".cm-gutters": {
          backgroundColor: "#151918",
          color: "#7F8E88",
          borderRight: "1px solid var(--border-hairline)",
          fontFamily: "var(--font-mono)",
        },
        ".cm-activeLineGutter": {
          backgroundColor: "rgba(116, 227, 190, 0.12)",
          color: "#EFF3F1",
        },
        ".cm-activeLine": {
          backgroundColor: "rgba(116, 227, 190, 0.08)",
        },
        "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection": {
          backgroundColor: "rgba(116, 227, 190, 0.22)",
        },
        ".cm-cursor, .cm-dropCursor": {
          borderLeftColor: "#74E3BE",
        },
        ".cm-matchingBracket": {
          backgroundColor: "rgba(116, 227, 190, 0.18)",
          outline: "1px solid rgba(116, 227, 190, 0.40)",
        },
        ".cm-foldPlaceholder": {
          backgroundColor: "#1D2220",
          border: "1px solid var(--border-hairline)",
          color: "#9AA6A1",
        },
        "&.cm-focused": {
          outline: "none",
        },
        ".cm-scroller": {
          overflow: "auto",
        },
      },
      { dark: true },
    );
  }

  return EditorView.theme(
    {
      "&": {
        fontSize: "12.5px",
        fontFamily: "var(--font-mono)",
        backgroundColor: "#FFFFFF",
        color: "#101A17",
      },
      ".cm-content": {
        padding: "12px 0",
        fontFamily: "var(--font-mono)",
      },
      ".cm-gutters": {
        backgroundColor: "#F4F6F4",
        color: "#5D6B65",
        borderRight: "1px solid var(--border-hairline)",
        fontFamily: "var(--font-mono)",
      },
      ".cm-activeLineGutter": {
        backgroundColor: "rgba(35, 107, 88, 0.10)",
        color: "#101A17",
      },
      ".cm-activeLine": {
        backgroundColor: "rgba(35, 107, 88, 0.06)",
      },
      "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection": {
        backgroundColor: "rgba(35, 107, 88, 0.18)",
      },
      ".cm-cursor, .cm-dropCursor": {
        borderLeftColor: "#236B58",
      },
      ".cm-matchingBracket": {
        backgroundColor: "rgba(35, 107, 88, 0.16)",
        outline: "1px solid rgba(35, 107, 88, 0.35)",
      },
      ".cm-foldPlaceholder": {
        backgroundColor: "#E9ECE9",
        border: "1px solid var(--border-hairline)",
        color: "#4B5853",
      },
      "&.cm-focused": {
        outline: "none",
      },
      ".cm-scroller": {
        overflow: "auto",
      },
    },
    { dark: false },
  );
}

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
  height = "min(58vh, 520px)",
  frameless = false,
}: CodeEditorProps) {
  const { resolvedTheme } = useTheme();
  const isDark = resolvedTheme === "dark";
  const extensions = useMemo(
    () => [buildEditorTheme(isDark), ...resolveLanguageExtensions(filename)],
    [filename, isDark],
  );

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (onSaveShortcut && (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
      event.preventDefault();
      onSaveShortcut();
    }
  }

  return (
    <div
      onKeyDown={handleKeyDown}
      className={cn(
        "overflow-hidden",
        frameless
          ? "border-0 rounded-none"
          : "rounded-md border border-border-hairline focus-within:border-brand-accent focus-within:ring-2 focus-within:ring-ring/25",
      )}
    >
      <CodeMirror
        value={value}
        height={height}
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
