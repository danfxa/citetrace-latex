import type * as Monaco from "monaco-editor";
import { BibEntrySummary } from "@/lib/citationParser";

let languageRegistered = false;
let completionDisposable: Monaco.IDisposable | null = null;

/**
 * Registers custom LaTeX and BibTeX syntax highlighting + eye-friendly warm/soft-dark
 * themes in Monaco Editor, along with context-aware `\cite{...}` auto-completion.
 */
export function registerLatexLanguage(
  monaco: typeof Monaco,
  getBibEntries: () => BibEntrySummary[]
): void {
  if (!languageRegistered) {
    monaco.languages.register({
      id: "latex",
      extensions: [".tex", ".sty", ".cls"],
    });
    monaco.languages.register({ id: "bibtex", extensions: [".bib"] });

    monaco.languages.setLanguageConfiguration("latex", {
      comments: { lineComment: "%" },
      brackets: [
        ["{", "}"],
        ["[", "]"],
        ["(", ")"],
      ],
      autoClosingPairs: [
        { open: "{", close: "}" },
        { open: "[", close: "]" },
        { open: "(", close: ")" },
        { open: "$", close: "$" },
        { open: "`", close: "'" },
      ],
      surroundingPairs: [
        { open: "{", close: "}" },
        { open: "[", close: "]" },
        { open: "$", close: "$" },
      ],
    });

    monaco.languages.setMonarchTokensProvider("latex", {
      defaultToken: "",
      tokenPostfix: ".latex",
      tokenizer: {
        root: [
          [/%.*$/, "comment"],
          [
            /\\(?:cite|citep|citet|citealp|citealt|parencite|textcite|autocite)\*?(?:\[[^\]]*\])?/,
            { token: "keyword.cite", next: "@citeArg" },
          ],
          [
            /\\(?:begin|end)\b/,
            { token: "keyword.environment", next: "@envArg" },
          ],
          [
            /\\(?:documentclass|usepackage|section|subsection|subsubsection|title|author|date|bibliography|bibliographystyle)\*?/,
            "keyword.structure",
          ],
          [/\\[a-zA-Z@]+\*?/, "keyword"],
          [/\$\$[\s\S]*?\$\$/, "string.math"],
          [/\$[^$]*\$/, "string.math"],
          [/\\\[[\s\S]*?\\\]/, "string.math"],
          [/[{}]/, "delimiter.curly"],
          [/[\[\]]/, "delimiter.square"],
        ],
        citeArg: [
          [/\{/, "delimiter.curly"],
          [/[^}]+/, "variable.citation"],
          [/\}/, { token: "delimiter.curly", next: "@pop" }],
        ],
        envArg: [
          [/\{/, "delimiter.curly"],
          [/[^}]+/, "type.identifier"],
          [/\}/, { token: "delimiter.curly", next: "@pop" }],
        ],
      },
    });

    monaco.languages.setMonarchTokensProvider("bibtex", {
      defaultToken: "",
      tokenPostfix: ".bib",
      tokenizer: {
        root: [
          [/%.*$/, "comment"],
          [/@[a-zA-Z]+/, "keyword.environment"],
          [
            /\b(?:author|title|journal|booktitle|year|volume|number|pages|publisher|doi|url|file)\b(?=\s*=)/i,
            "keyword",
          ],
          [/"[^"]*"/, "string"],
          [/[{}]/, "delimiter.curly"],
        ],
      },
    });

    // Crisp Overleaf-style Bright Code Editor theme (matches Overleaf's signature light code canvas)
    monaco.editor.defineTheme("citetrace-overleaf-light", {
      base: "vs",
      inherit: true,
      rules: [
        { token: "comment", foreground: "6B7280", fontStyle: "italic" },
        { token: "keyword", foreground: "1D4ED8" },
        { token: "keyword.structure", foreground: "1E40AF", fontStyle: "bold" },
        {
          token: "keyword.environment",
          foreground: "1D4ED8",
          fontStyle: "bold",
        },
        { token: "keyword.cite", foreground: "B45309", fontStyle: "bold" },
        {
          token: "variable.citation",
          foreground: "92400E",
          fontStyle: "underline",
        },
        { token: "type.identifier", foreground: "0F766E" },
        { token: "string.math", foreground: "0E7490" },
        { token: "delimiter.curly", foreground: "475569" },
      ],
      colors: {
        "editor.background": "#FFFFFF",
        "editor.foreground": "#1E293B",
        "editor.lineHighlightBackground": "#F1F5F9",
        "editorGutter.background": "#F8FAFC",
        "editorLineNumber.foreground": "#94A3B8",
        "editorLineNumber.activeForeground": "#334155",
        "editorCursor.foreground": "#1F8A4C",
        "editor.selectionBackground": "#D1FAE5",
      },
    });

    // Eye-friendly Warm Ivory Paper theme (low-glare academic daylight)
    monaco.editor.defineTheme("citetrace-warm", {
      base: "vs",
      inherit: true,
      rules: [
        { token: "comment", foreground: "878378", fontStyle: "italic" },
        { token: "keyword", foreground: "335E87" },
        { token: "keyword.structure", foreground: "6A4C93", fontStyle: "bold" },
        {
          token: "keyword.environment",
          foreground: "256D59",
          fontStyle: "bold",
        },
        { token: "keyword.cite", foreground: "A85B14", fontStyle: "bold" },
        {
          token: "variable.citation",
          foreground: "8C4A0E",
          fontStyle: "underline",
        },
        { token: "type.identifier", foreground: "256D59" },
        { token: "string.math", foreground: "9B3D48" },
        { token: "delimiter.curly", foreground: "6F6B61" },
      ],
      colors: {
        "editor.background": "#FAF8F3",
        "editor.foreground": "#2B302C",
        "editor.lineHighlightBackground": "#F1EEE6",
        "editorLineNumber.foreground": "#9E998E",
        "editorLineNumber.activeForeground": "#4A4E4B",
        "editorCursor.foreground": "#2A6F5B",
        "editor.selectionBackground": "#CFE3DC",
      },
    });

    // Eye-friendly Soft Charcoal Dark theme (warm muted contrast, not pitch black)
    monaco.editor.defineTheme("citetrace-soft-dark", {
      base: "vs-dark",
      inherit: true,
      rules: [
        { token: "comment", foreground: "767E8A", fontStyle: "italic" },
        { token: "keyword", foreground: "82A6D6" },
        { token: "keyword.structure", foreground: "B39DDB", fontStyle: "bold" },
        {
          token: "keyword.environment",
          foreground: "6FB39D",
          fontStyle: "bold",
        },
        { token: "keyword.cite", foreground: "DFAC68", fontStyle: "bold" },
        {
          token: "variable.citation",
          foreground: "E9C48C",
          fontStyle: "underline",
        },
        { token: "type.identifier", foreground: "7EC4AD" },
        { token: "string.math", foreground: "D98E96" },
        { token: "delimiter.curly", foreground: "939AA5" },
      ],
      colors: {
        "editor.background": "#21252B",
        "editor.foreground": "#D7DAE0",
        "editor.lineHighlightBackground": "#2A2F37",
        "editorLineNumber.foreground": "#5C6370",
        "editorLineNumber.activeForeground": "#ABB2BF",
        "editorCursor.foreground": "#6FB39D",
        "editor.selectionBackground": "#354442",
      },
    });

    languageRegistered = true;
  }

  if (completionDisposable) {
    completionDisposable.dispose();
  }

  completionDisposable = monaco.languages.registerCompletionItemProvider(
    "latex",
    {
      triggerCharacters: ["\\", "{"],
      provideCompletionItems: (model, position) => {
        const linePrefix = model.getValueInRange({
          startLineNumber: position.lineNumber,
          startColumn: 1,
          endLineNumber: position.lineNumber,
          endColumn: position.column,
        });

        const word = model.getWordUntilPosition(position);
        const range: Monaco.IRange = {
          startLineNumber: position.lineNumber,
          endLineNumber: position.lineNumber,
          startColumn: word.startColumn,
          endColumn: word.endColumn,
        };

        const citeContext = /\\(?:cite|citep|citet)\*?(?:\[[^\]]*\])?\{([^}]*)$/.exec(
          linePrefix
        );
        if (citeContext) {
          const entries = getBibEntries();
          return {
            suggestions: entries.map((entry) => ({
              label: entry.key,
              kind: monaco.languages.CompletionItemKind.Reference,
              detail: entry.year
                ? `${entry.author ?? "Unknown"} (${entry.year})`
                : entry.type,
              documentation: entry.title ?? `BibTeX entry: ${entry.key}`,
              insertText: entry.key,
              range,
            })),
          };
        }

        const slashRange: Monaco.IRange = {
          startLineNumber: position.lineNumber,
          endLineNumber: position.lineNumber,
          startColumn: linePrefix.endsWith("\\")
            ? position.column - 1
            : word.startColumn,
          endColumn: position.column,
        };

        const snippets: Array<{
          label: string;
          insertText: string;
          detail: string;
        }> = [
          {
            label: "\\cite{}",
            insertText: "\\cite{${1:key}}",
            detail: "Insert tracked bibliography citation",
          },
          {
            label: "\\section{}",
            insertText: "\\section{${1:Section Title}}",
            detail: "Top-level document section",
          },
          {
            label: "\\subsection{}",
            insertText: "\\subsection{${1:Subsection Title}}",
            detail: "Second-level document subsection",
          },
          {
            label: "\\textbf{}",
            insertText: "\\textbf{${1:text}}",
            detail: "Bold text",
          },
          {
            label: "\\emph{}",
            insertText: "\\emph{${1:text}}",
            detail: "Emphasized/italic text",
          },
          {
            label: "\\begin{equation}",
            insertText:
              "\\begin{equation}\n\t${1:E = mc^2}\n\t\\label{eq:${2:name}}\n\\end{equation}",
            detail: "Numbered equation environment",
          },
          {
            label: "\\begin{figure}",
            insertText:
              "\\begin{figure}[htbp]\n\t\\centering\n\t\\includegraphics[width=0.8\\textwidth]{${1:figure.pdf}}\n\t\\caption{${2:Caption}}\n\t\\label{fig:${3:label}}\n\\end{figure}",
            detail: "Figure environment",
          },
          {
            label: "\\begin{itemize}",
            insertText: "\\begin{itemize}\n\t\\item ${1:First item}\n\\end{itemize}",
            detail: "Bulleted list",
          },
        ];

        return {
          suggestions: snippets.map((s) => ({
            label: s.label,
            kind: monaco.languages.CompletionItemKind.Snippet,
            insertText: s.insertText,
            insertTextRules:
              monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
            detail: s.detail,
            range: slashRange,
          })),
        };
      },
    }
  );
}
