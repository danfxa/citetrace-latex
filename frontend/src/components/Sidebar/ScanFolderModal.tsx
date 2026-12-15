"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Check,
  ChevronRight,
  FileText,
  Folder,
  FolderOpen,
  FolderSearch,
  FolderUp,
  HardDrive,
  Loader2,
  Sparkles,
  X,
} from "lucide-react";

export interface ScannedPdfResult {
  name: string;
  localPath: string;
  folder?: string;
  sizeBytes: number;
}

interface ScanFolderModalProps {
  isOpen: boolean;
  onClose: () => void;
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
}

export default function ScanFolderModal({
  isOpen,
  onClose,
  onConnectScannedPdfs,
  onImportBrowserFolder,
}: ScanFolderModalProps) {
  const browserFolderInputRef = useRef<HTMLInputElement>(null);

  const [activeTab, setActiveTab] = useState<"path" | "picker">("path");
  const [folderPath, setFolderPath] = useState("");
  const [isRecursive, setIsRecursive] = useState(true);
  const [useSubfoldersAsCategories, setUseSubfoldersAsCategories] =
    useState(true);
  const [autoMatchBib, setAutoMatchBib] = useState(true);

  const [suggestedPaths, setSuggestedPaths] = useState<Record<string, string>>(
    {}
  );
  const [isScanning, setIsScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);

  const [scannedFiles, setScannedFiles] = useState<ScannedPdfResult[]>([]);
  const [detectedFolders, setDetectedFolders] = useState<string[]>([]);
  const [scannedFolderName, setScannedFolderName] = useState<string>("");

  const [isProcessingBrowserFolder, setIsProcessingBrowserFolder] =
    useState(false);

  // Fetch system suggested paths on mount
  useEffect(() => {
    if (!isOpen) return;
    (async () => {
      try {
        const res = await fetch("/api/workspace/scan-folder");
        if (res.ok) {
          const data = (await res.json()) as {
            suggestedPaths?: Record<string, string>;
          };
          if (data.suggestedPaths) {
            setSuggestedPaths(data.suggestedPaths);
            if (!folderPath && data.suggestedPaths.cwd) {
              setFolderPath(data.suggestedPaths.cwd);
            }
          }
        }
      } catch {
        // Ignore
      }
    })();
  }, [isOpen, folderPath]);

  if (!isOpen) return null;

  const handleScanPath = async (overridePath?: string) => {
    const target = (overridePath ?? folderPath).trim();
    if (!target) {
      setScanError("Silakan masukkan path folder.");
      return;
    }

    setIsScanning(true);
    setScanError(null);
    setScannedFiles([]);
    setDetectedFolders([]);

    try {
      const res = await fetch("/api/workspace/scan-folder", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          folderPath: target,
          recursive: isRecursive,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error ?? "Gagal memindai folder.");
      }

      setScannedFolderName(data.folderName);
      setScannedFiles(data.files || []);
      setDetectedFolders(data.detectedFolders || []);
    } catch (err) {
      setScanError(
        err instanceof Error
          ? err.message
          : "Terjadi kesalahan saat memindai folder."
      );
    } finally {
      setIsScanning(false);
    }
  };

  const handleConfirmConnect = () => {
    if (scannedFiles.length === 0) return;
    const finalFiles = useSubfoldersAsCategories
      ? scannedFiles
      : scannedFiles.map((f) => ({ ...f, folder: undefined }));

    onConnectScannedPdfs(
      finalFiles,
      useSubfoldersAsCategories ? detectedFolders : [],
      autoMatchBib,
      folderPath.trim() || undefined
    );
    onClose();
  };

  const handleBrowserFolderSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      setIsProcessingBrowserFolder(true);
      try {
        await onImportBrowserFolder(e.target.files, useSubfoldersAsCategories);
        onClose();
      } finally {
        setIsProcessingBrowserFolder(false);
        e.target.value = "";
      }
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
      <div className="flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-subtle bg-surface text-main shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-subtle bg-panel px-5 py-3.5">
          <div className="flex items-center gap-2">
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-accent/15 text-accent">
              <FolderSearch className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-main">
                Baca PDF dari Folder Komputer
              </h2>
              <p className="text-[11px] text-secondary">
                Hubungkan referensi PDF yang ada di komputer tanpa perlu upload manual
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-muted hover:bg-hover hover:text-main transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tab Selection */}
        <div className="flex border-b border-subtle bg-app/60 px-5 pt-2">
          <button
            type="button"
            onClick={() => {
              setActiveTab("path");
              setScanError(null);
            }}
            className={`flex items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-semibold transition ${
              activeTab === "path"
                ? "border-accent text-accent"
                : "border-transparent text-secondary hover:text-main"
            }`}
          >
            <HardDrive className="w-3.5 h-3.5" />
            <span>Pindai Path Folder (Langsung dari Disk)</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab("picker");
              setScanError(null);
            }}
            className={`flex items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-semibold transition ${
              activeTab === "picker"
                ? "border-accent text-accent"
                : "border-transparent text-secondary hover:text-main"
            }`}
          >
            <FolderUp className="w-3.5 h-3.5" />
            <span>Pilih Folder via Finder (Browser)</span>
          </button>
        </div>

        {/* Content Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {activeTab === "path" ? (
            <>
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-main flex items-center justify-between">
                  <span>Alamat / Path Folder di Komputer</span>
                  <span className="text-[10px] font-normal text-muted">
                    Mendukung path Mac / Linux / Windows
                  </span>
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={folderPath}
                    onChange={(e) => {
                      setFolderPath(e.target.value);
                      setScanError(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        handleScanPath();
                      }
                    }}
                    placeholder="Contoh: /Users/nama/Documents/Jurnal atau ~/Documents"
                    className="flex-1 rounded-lg border border-subtle bg-app px-3 py-2 text-xs font-mono text-main placeholder:text-muted focus:border-accent focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={isScanning || !folderPath.trim()}
                    onClick={() => handleScanPath()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-accent-hover disabled:opacity-50 transition"
                  >
                    {isScanning ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <FolderSearch className="w-3.5 h-3.5" />
                    )}
                    <span>{isScanning ? "Memindai..." : "Pindai"}</span>
                  </button>
                </div>

                {/* Shortcut paths */}
                {Object.keys(suggestedPaths).length > 0 && (
                  <div className="flex flex-wrap items-center gap-1 pt-1">
                    <span className="text-[10px] text-muted mr-1">
                      Pintas cepat:
                    </span>
                    {suggestedPaths.cwd && (
                      <button
                        type="button"
                        onClick={() => {
                          setFolderPath(suggestedPaths.cwd);
                          handleScanPath(suggestedPaths.cwd);
                        }}
                        className="rounded border border-subtle bg-panel px-2 py-0.5 text-[10px] text-secondary hover:border-accent/40 hover:text-accent transition"
                      >
                        📁 Proyek Saat Ini
                      </button>
                    )}
                    {suggestedPaths.documents && (
                      <button
                        type="button"
                        onClick={() => {
                          setFolderPath(suggestedPaths.documents);
                          handleScanPath(suggestedPaths.documents);
                        }}
                        className="rounded border border-subtle bg-panel px-2 py-0.5 text-[10px] text-secondary hover:border-accent/40 hover:text-accent transition"
                      >
                        📁 Documents
                      </button>
                    )}
                    {suggestedPaths.downloads && (
                      <button
                        type="button"
                        onClick={() => {
                          setFolderPath(suggestedPaths.downloads);
                          handleScanPath(suggestedPaths.downloads);
                        }}
                        className="rounded border border-subtle bg-panel px-2 py-0.5 text-[10px] text-secondary hover:border-accent/40 hover:text-accent transition"
                      >
                        📁 Downloads
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* Options */}
              <div className="rounded-xl border border-subtle bg-panel/50 p-3 space-y-2">
                <label className="flex items-center gap-2 text-xs text-main cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isRecursive}
                    onChange={(e) => setIsRecursive(e.target.checked)}
                    className="rounded border-subtle accent-accent"
                  />
                  <span>Sertakan sub-folder di dalamnya (rekursif)</span>
                </label>

                <label className="flex items-center gap-2 text-xs text-main cursor-pointer">
                  <input
                    type="checkbox"
                    checked={useSubfoldersAsCategories}
                    onChange={(e) =>
                      setUseSubfoldersAsCategories(e.target.checked)
                    }
                    className="rounded border-subtle accent-accent"
                  />
                  <span>
                    Jadikan nama sub-folder sebagai Kategori Folder PDF otomatis
                  </span>
                </label>

                <label className="flex items-center gap-2 text-xs text-main cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoMatchBib}
                    onChange={(e) => setAutoMatchBib(e.target.checked)}
                    className="rounded border-subtle accent-accent"
                  />
                  <span className="flex items-center gap-1">
                    <Sparkles className="w-3 h-3 text-cite" />
                    Otomatis cocokkan isi PDF dengan daftar pustaka (.bib)
                  </span>
                </label>
              </div>

              {scanError && (
                <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-700 dark:text-rose-400 space-y-2">
                  <div className="flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0 text-rose-500 mt-0.5" />
                    <div className="space-y-1">
                      <p className="font-semibold text-main">
                        Kendala Akses Folder
                      </p>
                      <p className="text-[11px] leading-relaxed opacity-90">
                        {scanError}
                      </p>
                    </div>
                  </div>

                  <div className="pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        setActiveTab("picker");
                        setTimeout(() => {
                          browserFolderInputRef.current?.click();
                        }, 50);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-accent-hover transition"
                    >
                      <FolderUp className="w-3.5 h-3.5" />
                      <span>Pilih Folder Ini via Finder (Bypass EPERM)</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Hasil Pemindaian */}
              {scannedFiles.length > 0 && (
                <div className="space-y-2 rounded-xl border border-accent/30 bg-active/20 p-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-main">
                      <FolderOpen className="w-4 h-4 text-accent" />
                      <span>
                        Ditemukan {scannedFiles.length} file PDF di &ldquo;
                        {scannedFolderName}&rdquo;
                      </span>
                    </div>
                    {detectedFolders.length > 0 && (
                      <span className="rounded-full bg-accent/15 px-2 py-0.5 text-[10px] font-semibold text-accent">
                        {detectedFolders.length} Kategori
                      </span>
                    )}
                  </div>

                  <div className="max-h-48 overflow-y-auto rounded-lg border border-subtle bg-surface p-2 space-y-1">
                    {scannedFiles.slice(0, 15).map((file, idx) => (
                      <div
                        key={idx}
                        className="flex items-center justify-between gap-2 text-[11px] py-1 border-b border-subtle/50 last:border-0"
                      >
                        <div className="flex items-center gap-1.5 min-w-0">
                          <FileText className="w-3.5 h-3.5 text-cite shrink-0" />
                          <span className="truncate font-medium text-main">
                            {file.name}
                          </span>
                        </div>
                        {file.folder && (
                          <span className="rounded bg-panel px-1.5 py-0.5 text-[9px] text-secondary shrink-0">
                            {file.folder}
                          </span>
                        )}
                      </div>
                    ))}
                    {scannedFiles.length > 15 && (
                      <p className="text-[10px] text-muted italic text-center pt-1">
                        ...dan {scannedFiles.length - 15} file PDF lainnya.
                      </p>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={handleConfirmConnect}
                    className="flex w-full items-center justify-center gap-2 rounded-lg bg-accent px-4 py-2.5 text-xs font-bold text-white shadow-sm hover:bg-accent-hover transition"
                  >
                    <Check className="w-4 h-4" />
                    <span>
                      Hubungkan {scannedFiles.length} PDF ke Proyek Ini
                    </span>
                  </button>
                </div>
              )}
            </>
          ) : (
            /* Tab Picker: Menggunakan Dialog Finder bawaan browser */
            <div className="space-y-4 text-center py-4">
              <input
                ref={browserFolderInputRef}
                type="file"
                multiple
                // @ts-expect-error webkitdirectory is standard across Chromium/Safari/Firefox
                webkitdirectory=""
                directory=""
                className="hidden"
                onChange={handleBrowserFolderSelected}
              />

              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-accent/15 text-accent shadow-sm">
                <FolderUp className="w-7 h-7" />
              </div>

              <div className="max-w-md mx-auto space-y-1">
                <h3 className="text-sm font-bold text-main">
                  Pilih Folder di macOS Finder
                </h3>
                <p className="text-xs text-secondary leading-relaxed">
                  Pilih folder manapun di Mac Anda. Seluruh file PDF beserta
                  struktur subfolder di dalamnya akan langsung dimuat ke panel
                  Referensi PDF secara otomatis.
                </p>
              </div>

              <label className="inline-flex items-center gap-2 text-xs text-main cursor-pointer justify-center">
                <input
                  type="checkbox"
                  checked={useSubfoldersAsCategories}
                  onChange={(e) =>
                    setUseSubfoldersAsCategories(e.target.checked)
                  }
                  className="rounded border-subtle accent-accent"
                />
                <span>
                  Otomatis kelompokkan berdasarkan nama sub-folder
                </span>
              </label>

              <div>
                <button
                  type="button"
                  disabled={isProcessingBrowserFolder}
                  onClick={() => browserFolderInputRef.current?.click()}
                  className="inline-flex items-center gap-2 rounded-xl bg-accent px-5 py-2.5 text-xs font-bold text-white shadow-sm hover:bg-accent-hover disabled:opacity-50 transition"
                >
                  {isProcessingBrowserFolder ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Memproses folder...</span>
                    </>
                  ) : (
                    <>
                      <FolderOpen className="w-4 h-4" />
                      <span>Buka Folder di Komputer...</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
