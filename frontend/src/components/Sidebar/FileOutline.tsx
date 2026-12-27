"use client";

import React, { useMemo, useState } from "react";
import { ChevronDown, ChevronRight, ListTree } from "lucide-react";
import { ProjectFile } from "@/types/project";

export interface OutlineEntry {
  id: string;
  level: number; // 0 = part/chapter, 1 = section, 2 = subsection, 3 = subsubsection
  title: string;
  lineNumber: number;
}

interface FileOutlineProps {
  activeFile: ProjectFile | null;
  activeCursorLine?: number;
  onJumpToLine: (fileId: string, lineNumber: number) => void;
}

const HEADING_REGEX =
  /^\s*\\(part|chapter|section|subsection|subsubsection)\*?(?:\[[^\]]*\])?\{(.+)\}/;

const LEVEL_MAP: Record<string, number> = {
  part: 0,
  chapter: 0,
  section: 1,
  subsection: 2,
  subsubsection: 3,
};

function cleanLatexTitle(raw: string): string {
  // Strip trailing braces / comments cleanly while preserving readable title
  let text = raw.replace(/%.*$/, "").trim();
  // Remove outer closing brace if matched greedily
  let depth = 1;
  let endIdx = text.length;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "{") depth++;
    else if (text[i] === "}") {
      depth--;
      if (depth === 0) {
        endIdx = i;
        break;
      }
    }
  }
  text = text.slice(0, endIdx).trim();
  return text || "Untitled section";
}

export default function FileOutline({
  activeFile,
  activeCursorLine = 1,
  onJumpToLine,
}: FileOutlineProps) {
  const [collapsed, setCollapsed] = useState(false);
  const [collapsedSections, setCollapsedSections] = useState<
    Record<string, boolean>
  >({});

  const entries = useMemo<OutlineEntry[]>(() => {
    if (!activeFile || activeFile.kind !== "tex" || !activeFile.content) {
      return [];
    }
    const lines = activeFile.content.split(/\r?\n/);
    const result: OutlineEntry[] = [];
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (line.trimStart().startsWith("%")) continue;
      const m = HEADING_REGEX.exec(line);
      if (m) {
        const cmd = m[1];
        const title = cleanLatexTitle(m[2]);
        result.push({
          id: `outline-${i + 1}-${cmd}`,
          level: LEVEL_MAP[cmd] ?? 1,
          title,
          lineNumber: i + 1,
        });
      }
    }
    return result;
  }, [activeFile]);

  // Determine active outline entry based on current cursor line
  const activeEntryId = useMemo(() => {
    let activeId: string | null = null;
    for (const entry of entries) {
      if (entry.lineNumber <= activeCursorLine) {
        activeId = entry.id;
      } else {
        break;
      }
    }
    return activeId;
  }, [entries, activeCursorLine]);

  // Determine which entries have children (for Overleaf-like collapse chevron)
  const visibleRows = useMemo(() => {
    const rows: Array<{
      entry: OutlineEntry;
      hasChildren: boolean;
      isCollapsed: boolean;
    }> = [];
    let hiddenBelowLevel: number | null = null;

    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      if (hiddenBelowLevel !== null) {
        if (entry.level > hiddenBelowLevel) {
          continue;
        }
        hiddenBelowLevel = null;
      }
      const next = entries[i + 1];
      const hasChildren = Boolean(next && next.level > entry.level);
      const isCol = Boolean(collapsedSections[entry.id]);
      if (hasChildren && isCol) {
        hiddenBelowLevel = entry.level;
      }
      rows.push({ entry, hasChildren, isCollapsed: isCol });
    }
    return rows;
  }, [entries, collapsedSections]);

  return (
    <div className="flex h-full min-h-0 flex-col bg-panel text-main select-none">
      {/* Header matching Overleaf's "v File outline" */}
      <button
        type="button"
        onClick={() => setCollapsed((prev) => !prev)}
        className="flex h-8 shrink-0 items-center justify-between border-b border-subtle px-2.5 text-xs font-semibold text-main hover:bg-hover/60 transition"
      >
        <span className="flex items-center gap-1.5">
          {collapsed ? (
            <ChevronRight className="w-3.5 h-3.5 text-secondary" />
          ) : (
            <ChevronDown className="w-3.5 h-3.5 text-secondary" />
          )}
          <span>File outline</span>
        </span>
        {entries.length > 0 && (
          <span className="text-[10px] font-normal text-muted">
            {entries.length}
          </span>
        )}
      </button>

      {!collapsed && (
        <div className="flex-1 overflow-y-auto px-1.5 py-1.5 space-y-0.5">
          {!activeFile || activeFile.kind !== "tex" ? (
            <div className="flex flex-col items-center justify-center py-6 px-3 text-center text-[11px] text-muted">
              <ListTree className="w-4 h-4 mb-1.5 opacity-60" />
              <span>Buka file .tex untuk melihat struktur dokumen.</span>
            </div>
          ) : entries.length === 0 ? (
            <div className="py-5 px-3 text-center text-[11px] text-muted leading-relaxed">
              Belum ada{" "}
              <code className="font-mono text-secondary">\section&#123;&#125;</code>{" "}
              pada{" "}
              <span className="font-mono text-secondary">
                {activeFile.name}
              </span>
              .
            </div>
          ) : (
            visibleRows.map(({ entry, hasChildren, isCollapsed }) => {
              const isActive = entry.id === activeEntryId;
              const indentPx = Math.max(0, entry.level - 1) * 14;
              return (
                <div
                  key={entry.id}
                  style={{ paddingLeft: `${indentPx + 4}px` }}
                  className={`group flex items-center gap-1 rounded-md pr-2 py-1 text-[12px] cursor-pointer transition ${
                    isActive
                      ? "bg-[#1e7a44] text-white font-medium shadow-2xs"
                      : "text-secondary hover:bg-hover hover:text-main"
                  }`}
                  onClick={() => onJumpToLine(activeFile.id, entry.lineNumber)}
                  title={`${entry.title} (Baris ${entry.lineNumber})`}
                >
                  {hasChildren ? (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setCollapsedSections((prev) => ({
                          ...prev,
                          [entry.id]: !prev[entry.id],
                        }));
                      }}
                      className={`p-0.5 rounded shrink-0 ${
                        isActive
                          ? "text-white/90 hover:bg-white/15"
                          : "text-muted hover:text-main"
                      }`}
                    >
                      {isCollapsed ? (
                        <ChevronRight className="w-3 h-3" />
                      ) : (
                        <ChevronDown className="w-3 h-3" />
                      )}
                    </button>
                  ) : (
                    <span className="w-4 shrink-0" />
                  )}
                  <span className="truncate flex-1">{entry.title}</span>
                </div>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}
