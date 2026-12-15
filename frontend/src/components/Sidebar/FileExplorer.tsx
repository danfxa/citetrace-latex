"use client";

import React from "react";
import {
  ArrowLeft,
  ArrowRight,
  FileCode2,
  FileText,
} from "lucide-react";
import { CitationOccurrence, ProjectFile } from "@/types/project";
import { BibEntrySummary } from "@/lib/citationParser";
import LatexFileManager from "@/components/Sidebar/LatexFileManager";
import ReferencePdfManager from "@/components/Sidebar/ReferencePdfManager";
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
  activeCompileTexId,
  mainDocumentFileId,
  onSetMainDocument,
  selectedPdfId,
  bibEntries,
  citationOccurrences,
  isAutoMatching,
  autoMatchSummary,
  canMoveLeft,
  canMoveRight,
  onMovePaneLeft,
  onMovePaneRight,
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
  return (
    <aside className="flex h-full w-full flex-col bg-panel text-main select-none">
      {/* Header Panel dengan Switcher [File LaTeX | Referensi PDF] + Geser Posisi Panel */}
      <div className="flex h-11 shrink-0 items-center justify-between gap-1 border-b border-subtle bg-panel px-2">
        <div className="grid flex-1 grid-cols-2 rounded-lg bg-app p-0.5 border border-subtle gap-0.5">
          <button
            type="button"
            onClick={() => onChangeSection("latex")}
            className={`flex items-center justify-center gap-1 rounded-md py-1 text-[11px] font-semibold transition ${
              activeSection === "latex"
                ? "bg-surface text-accent shadow-sm"
                : "text-secondary hover:text-main"
            }`}
          >
            <FileCode2 className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">LaTeX ({latexFiles.length})</span>
          </button>

          <button
            type="button"
            onClick={() => onChangeSection("pdf")}
            className={`flex items-center justify-center gap-1 rounded-md py-1 text-[11px] font-semibold transition ${
              activeSection === "pdf"
                ? "bg-surface text-cite shadow-sm"
                : "text-secondary hover:text-main"
            }`}
          >
            <FileText className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">PDF ({referencePdfs.length})</span>
          </button>
        </div>

        {/* Tombol Geser Urutan Panel */}
        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            disabled={!canMoveLeft}
            onClick={onMovePaneLeft}
            title="Geser panel Manajemen File ke kiri"
            className="rounded p-1 text-muted hover:bg-hover hover:text-main disabled:opacity-25"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={!canMoveRight}
            onClick={onMovePaneRight}
            title="Geser panel Manajemen File ke kanan"
            className="rounded p-1 text-muted hover:bg-hover hover:text-main disabled:opacity-25"
          >
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Konten Manajer Sesuai Tab Aktif */}
      <div className="flex-1 min-h-0 overflow-hidden">
        {activeSection === "latex" ? (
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
        ) : (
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
        )}
      </div>
    </aside>
  );
}
