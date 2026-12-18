"use client";

import Editor, { type OnMount } from "@monaco-editor/react";
import { Save } from "lucide-react";
import { useRef } from "react";
import { languageFor } from "@/lib/utils";
import { Button } from "../ui/button";

export function CodeEditor({
  path,
  value,
  dirty,
  readOnly,
  onChange,
  onSave,
}: {
  path: string | null;
  value: string;
  dirty: boolean;
  readOnly: boolean;
  onChange: (v: string) => void;
  onSave: () => void;
}) {
  const saveRef = useRef(onSave);
  saveRef.current = onSave;

  const handleMount: OnMount = (editor, monaco) => {
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => saveRef.current());
    // The sandbox type-checks for real; keep the editor quiet about unresolved imports.
    monaco.languages.typescript.typescriptDefaults.setDiagnosticsOptions({ noSemanticValidation: true });
  };

  if (!path) {
    return <div className="flex h-full items-center justify-center text-sm text-slate-500">Select a file to view its code</div>;
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex h-9 items-center justify-between border-b border-ink-800 px-3">
        <span className="truncate font-mono text-xs text-slate-300">
          {path}
          {dirty && <span className="ml-1 text-ember-400">●</span>}
        </span>
        <Button variant="ghost" size="sm" onClick={onSave} disabled={!dirty || readOnly}>
          <Save className="h-3.5 w-3.5" /> Save
        </Button>
      </div>
      <div className="flex-1">
        <Editor
          path={path}
          value={value}
          language={languageFor(path)}
          theme="vs-dark"
          onChange={(v) => onChange(v ?? "")}
          onMount={handleMount}
          options={{
            readOnly,
            fontSize: 13,
            minimap: { enabled: false },
            scrollBeyondLastLine: false,
            fontFamily: "var(--font-mono)",
            tabSize: 2,
            automaticLayout: true,
          }}
        />
      </div>
    </div>
  );
}
