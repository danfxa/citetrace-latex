"use client";

import React, { useRef, useState } from "react";
import {
  ChevronDown,
  FileCode2,
  FileText,
  X,
} from "lucide-react";
import { CitationOccurrence, ProjectFile } from "@/types/project";
import { BibEntrySummary } from "@/lib/citationParser";
import LatexFileManager from "@/components/Sidebar/LatexFileManager";
import ReferencePdfManager from "@/components/Sidebar/ReferencePdfManager";
import FileOutline from "@/components/Sidebar/FileOutline";
import { ScannedPdfResult } from "@/components/Sidebar/ScanFolderModal";

export type SidebarSection = "latex" | "pdf";

interface FileExplorerProps {
  activeSection: SidebarSection;
  onChangeSection: (section: SidebarSection) => void;
  latexFiles: ProjectFile[];
  latexFolders: string[];
  referencePdfs: ProjectFile[];
  pdfFolders: string[];
  pdfFolderPath?: string | null;
  onRescanPdfFolder?: () => void;
  activeFileId: string;
  activeEditorFile?: ProjectFile | null;
  activeCursorLine?: number;
  onJumpToOutlineLine?: (fileId: string, lineNumber: number) => void;
  onCloseSidebar?: () => void;
  activeCompileTexId: string | null;
  mainDocumentFileId?: string | null;
  onSetMainDocument?: (fileId: string) => void;
  selectedPdfId: string | null;
  bibEntries: BibEntrySummary[];
  citationOccurrences?: Map<string, CitationOccurrence[]>;
  isAutoMatching: boolean;
  autoMatchSummary: string | null;
  canMoveLeft: boolean;
  canMoveRight: boolean;
  onMovePaneLeft: () => void;
  onMovePaneRight: () => void;
  onSelectLatexFile: (file: ProjectFile) => void;
  onUploadLatexFiles: (fileList: FileList, targetFolder?: string) => void;
  onCreateLatexFile: (filename: string, folder?: string) => void;
  onRenameLatexFile: (fileId: string, newName: string) => string | null;
  onDeleteLatexFile: (fileId: string) => void;
  onMoveLatexFile: (fileId: string, targetFolder: string) => void;
  onCreateLatexFolder: (folderName: string) => string | null;
  onRenameLatexFolder: (oldName: string, newName: string) => string | null;
  onDeleteLatexFolder: (folderName: string) => void;
  onSelectPdf: (pdf: ProjectFile) => void;
  onUploadPdfFiles: (fileList: FileList, targetFolder?: string) => void;
  onConnectScannedPdfs: (
    files: ScannedPdfResult[],
    detectedFolders: string[],
    autoMatchBib: boolean,
    scannedFolderPath?: string
  ) => void;
  onImportBrowserFolder: (
    fileList: FileList,
    preserveCategories: boolean
  ) => Promise<void>;
  onUpdatePdfCitationKey: (fileId: string, citationKey: string) => void;
  onRenamePdfFile: (fileId: string, newName: string) => Promise<string | null>;
  onDeletePdfFile: (fileId: string) => void;
  onMovePdfFile: (fileId: string, targetFolder: string) => void;
  onCreatePdfFolder: (folderName: string) => string | null;
  onRenamePdfFolder: (oldName: string, newName: string) => string | null;
  onDeletePdfFolder: (folderName: string) => void;
  onRunAutoMatchBib: () => void;
  onJumpToCitation?: (occ: CitationOccurrence) => void;
  onVerifyCitationOccurrence?: (occ: CitationOccurrence) => void;
}

export default function FileExplorer({
  activeSection,
  onChangeSection,
  latexFiles,
  latexFolders,
  referencePdfs,
  pdfFolders,
  pdfFolderPath,
  onRescanPdfFolder,
  activeFileId,
  activeEditorFile = null,
  activeCursorLine = 1,
  onJumpToOutlineLine,
  onCloseSidebar,
  activeCompileTexId,
  mainDocumentFileId,
  onSetMainDocument,
  selectedPdfId,
  bibEntries,
  citationOccurrences,
  isAutoMatching,
  autoMatchSummary,
  onSelectLatexFile,
  onUploadLatexFiles,
  onCreateLatexFile,
  onRenameLatexFile,
  onDeleteLatexFile,
  onMoveLatexFile,
  onCreateLatexFolder,
  onRenameLatexFolder,
  onDeleteLatexFolder,
  onSelectPdf,
  onUploadPdfFiles,
  onConnectScannedPdfs,
  onImportBrowserFolder,
  onUpdatePdfCitationKey,
  onRenamePdfFile,
  onDeletePdfFile,
  onMovePdfFile,
  onCreatePdfFolder,
  onRenamePdfFolder,
  onDeletePdfFolder,
  onRunAutoMatchBib,
  onJumpToCitation,
  onVerifyCitationOccurrence,
}: FileExplorerProps) {
  const splitContainerRef = useRef<HTMLDivElement>(null);
  const [treeHeightPct, setTreeHeightPct] = useState<number>(60);

  const startOutlineResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const onMove = (ev: MouseEvent) => {
      if (!splitContainerRef.current) return;
      const rect = splitContainerRef.current.getBoundingClientRect();
      const pct = ((ev.clientY - rect.top) / rect.height) * 100;
      setTreeHeightPct(Math.max(25, Math.min(82, Math.round(pct))));
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  return (
    <aside className="flex h-full w-full flex-col bg-panel text-main select-none">
      {/* Overleaf-style Top Section Header ("v File tree" / "v Reference PDFs") */}
      <div className="flex h-9 shrink-0 items-center justify-between gap-1.5 border-b border-subtle bg-panel px-2.5">
        <div className="flex items-center gap-1.5 min-w-0">
          <ChevronDown className="w-3.5 h-3.5 text-secondary shrink-0" />
          <span className="text-xs font-semibold text-main truncate">
            {activeSection === "latex" ? "File tree" : "Reference PDFs"}
          </span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {/* Quick compact switcher between File tree & Reference PDFs */}
          <div className="inline-flex rounded bg-app p-0.5 border border-subtle">
            <button
              type="button"
              onClick={() => onChangeSection("latex")}
              title={`File tree (${latexFiles.length})`}
              className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold transition ${
                activeSection === "latex"
                  ? "bg-accent text-white"
                  : "text-secondary hover:text-main"
              }`}
            >
              <FileCode2 className="w-3 h-3" />
              <span>{latexFiles.length}</span>
            </button>
            <button
              type="button"
              onClick={() => onChangeSection("pdf")}
              title={`Reference PDFs (${referencePdfs.length})`}
              className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold transition ${
                activeSection === "pdf"
                  ? "bg-cite text-white"
                  : "text-secondary hover:text-main"
              }`}
            >
              <FileText className="w-3 h-3" />
              <span>{referencePdfs.length}</span>
            </button>
          </div>

          {onCloseSidebar && (
            <button
              type="button"
              onClick={onCloseSidebar}
              title="Tutup panel samping"
              className="rounded p-1 text-muted hover:bg-hover hover:text-main transition"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Sidebar Body */}
      {activeSection === "latex" ? (
        <div
          ref={splitContainerRef}
          className="flex flex-1 min-h-0 flex-col overflow-hidden"
        >
          {/* Top: File Tree */}
          <div
            style={{ height: `${treeHeightPct}%` }}
            className="min-h-0 overflow-hidden"
          >
            <LatexFileManager
              latexFiles={latexFiles}
              folders={latexFolders}
              activeFileId={activeFileId}
              activeCompileTexId={activeCompileTexId}
              mainDocumentFileId={mainDocumentFileId}
              onSetMainDocument={onSetMainDocument}
              onSelectFile={onSelectLatexFile}
              onUploadLatexFiles={onUploadLatexFiles}
              onCreateLatexFile={onCreateLatexFile}
              onRenameLatexFile={onRenameLatexFile}
              onDeleteLatexFile={onDeleteLatexFile}
              onMoveLatexFile={onMoveLatexFile}
              onCreateFolder={onCreateLatexFolder}
              onRenameFolder={onRenameLatexFolder}
              onDeleteFolder={onDeleteLatexFolder}
            />
          </div>

          {/* Overleaf-style Horizontal Grip Divider (····) */}
          <div
            onMouseDown={startOutlineResize}
            title="Tarik atas/bawah untuk mengatur tinggi File tree & File outline"
            className="group flex h-2.5 shrink-0 cursor-row-resize items-center justify-center border-y border-subtle bg-app/70 hover:bg-accent/20 transition"
          >
            <div className="flex items-center gap-0.5">
              <span className="h-1 w-1 rounded-full bg-muted/70 group-hover:bg-accent" />
              <span className="h-1 w-1 rounded-full bg-muted/70 group-hover:bg-accent" />
              <span className="h-1 w-1 rounded-full bg-muted/70 group-hover:bg-accent" />
              <span className="h-1 w-1 rounded-full bg-muted/70 group-hover:bg-accent" />
            </div>
          </div>

          {/* Bottom: File Outline */}
          <div className="flex-1 min-h-0 overflow-hidden">
            <FileOutline
              activeFile={activeEditorFile}
              activeCursorLine={activeCursorLine}
              onJumpToLine={(fileId, lineNumber) =>
                onJumpToOutlineLine?.(fileId, lineNumber)
              }
            />
          </div>
        </div>
      ) : (
        <div className="flex-1 min-h-0 overflow-hidden">
          <ReferencePdfManager
            referencePdfs={referencePdfs}
            folders={pdfFolders}
            pdfFolderPath={pdfFolderPath}
            onRescanPdfFolder={onRescanPdfFolder}
            selectedPdfId={selectedPdfId}
            bibEntries={bibEntries}
            citationOccurrences={citationOccurrences}
            isAutoMatching={isAutoMatching}
            autoMatchSummary={autoMatchSummary}
            onSelectPdf={onSelectPdf}
            onUploadPdfFiles={onUploadPdfFiles}
            onConnectScannedPdfs={onConnectScannedPdfs}
            onImportBrowserFolder={onImportBrowserFolder}
            onUpdatePdfCitationKey={onUpdatePdfCitationKey}
            onRenamePdfFile={onRenamePdfFile}
            onDeletePdfFile={onDeletePdfFile}
            onMovePdfFile={onMovePdfFile}
            onCreateFolder={onCreatePdfFolder}
            onRenameFolder={onRenamePdfFolder}
            onDeleteFolder={onDeletePdfFolder}
            onRunAutoMatchBib={onRunAutoMatchBib}
            onJumpToCitation={onJumpToCitation}
            onVerifyCitationOccurrence={onVerifyCitationOccurrence}
          />
        </div>
      )}
    </aside>
  );
}
