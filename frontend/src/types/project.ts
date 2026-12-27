export type FileKind =
  | "tex"
  | "bib"
  | "sty"
  | "image"
  | "asset-pdf"
  | "pdf";

export type ThemeMode = "warm-light" | "soft-dark";

export type PaneId = "sidebar" | "editor" | "viewer";

export interface ProjectFile {
  id: string;
  name: string;
  kind: FileKind;
  /** Optional category/folder name (empty or undefined means root level) */
  folder?: string;
  /** Text content for .tex, .bib, .sty, .cls files */
  content?: string;
  /** Persistent URL for uploaded project assets (images or figure PDFs) */
  assetUrl?: string;
  /** Stored disk filename inside .workspace_data/assets */
  storedAssetName?: string;
  /** Direct local filesystem path if referenced from an existing disk folder */
  localPath?: string;
  /** Persistent URL or object URL for reference .pdf files */
  pdfUrl?: string;
  /** Raw File object if uploaded in the current browser session */
  rawFile?: File;
  /** Optional BibTeX citation key associated with a reference PDF */
  citationKey?: string;
  /** Whether the citationKey was matched automatically from .bib */
  autoMatched?: boolean;
  sizeBytes?: number;
}

export interface BoundingBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  nx0: number;
  ny0: number;
  nx1: number;
  ny1: number;
}

export interface CandidateMatch {
  rank: number;
  similarity_score: number;
  page_number: number;
  page_width: number;
  page_height: number;
  matched_sentence: string;
  union_bbox: BoundingBox;
  line_bboxes: BoundingBox[];
  verdict?: "strong" | "partial" | "weak";
  reason?: string;
}

export interface CitationVerifyResponse {
  citation_key: string;
  pdf_filename: string;
  cleaned_query: string;
  best_match: CandidateMatch;
  alternatives: CandidateMatch[];
  total_sentences_indexed: number;
  filtered_references_count?: number;
  engine?: string;
}

export interface DetectedCitation {
  sentence: string;
  citationKeys: string[];
  activeKey: string;
  startOffset: number;
  endOffset: number;
  lineNumber: number;
}

export interface CitationOccurrence {
  fileId: string;
  fileName: string;
  lineNumber: number;
  sentence: string;
  citationKey: string;
}

export interface EditorJumpLocation {
  fileId: string;
  lineNumber: number;
  timestamp: number;
}

export type RightPaneMode = "compiled" | "source" | "split";

export interface AuthUser {
  id: string;
  email: string;
  name: string;
}

export interface ProjectSummary {
  id: string;
  name: string;
  updatedAt: string;
  latexCount: number;
  pdfCount: number;
  projectFolderPath?: string | null;
  pdfFolderPath?: string | null;
  ownerName?: string;
  isOwner?: boolean;
  lastModifiedBy?: string;
  archived?: boolean;
  tags?: string[];
}

export interface PersistedWorkspaceState {
  projectId?: string;
  projectName?: string;
  projectFolderPath?: string | null;
  pdfFolderPath?: string | null;
  latexFiles: Array<Omit<ProjectFile, "rawFile">>;
  latexFolders: string[];
  referencePdfs: Array<Omit<ProjectFile, "rawFile">>;
  pdfFolders: string[];
  openTabIds: string[];
  activeEditorFileId: string;
  lastActiveTexId: string;
  mainDocumentFileId?: string | null;
  selectedPdfId: string | null;
  theme: ThemeMode;
  paneOrder: PaneId[];
  paneWidths: Record<PaneId, number>;
  splitRatio: number;
}

export type CollaboratorRole = "owner" | "editor" | "viewer" | "supervisor";

export type InviteRole = "editor" | "viewer" | "supervisor";

export interface ProjectMember {
  id: string;
  projectId: string;
  displayName: string;
  email?: string;
  role: CollaboratorRole;
  joinedViaToken?: string;
  joinedAt: string;
}

export interface ProjectInviteToken {
  id: string;
  projectId: string;
  projectName?: string;
  token: string;
  role: InviteRole;
  createdByName: string;
  maxUses: number;
  usedCount: number;
  expiresAt: string;
  revoked: boolean;
  createdAt: string;
}

export type AnnotationKind = "highlight" | "strikethrough";

export interface NormalizedRect {
  nx0: number;
  ny0: number;
  nx1: number;
  ny1: number;
}

export interface SupervisorAnnotationReply {
  id: string;
  authorName: string;
  authorRole: CollaboratorRole;
  text: string;
  createdAt: string;
}

export interface SupervisorAnnotation {
  id: string;
  projectId: string;
  pageNumber: number;
  kind: AnnotationKind;
  selectedText: string;
  comment: string;
  authorId: string;
  authorName: string;
  authorRole: CollaboratorRole;
  lineBoxes: NormalizedRect[];
  resolved: boolean;
  replies: SupervisorAnnotationReply[];
  createdAt: string;
}

export type ChangeLogAction =
  | "edit_file"
  | "create_file"
  | "rename_file"
  | "delete_file"
  | "upload_pdf"
  | "delete_pdf"
  | "join_collaborator"
  | "revoke_token"
  | "restore_version"
  | "compile";

export interface ProjectChangeLog {
  id: string;
  projectId: string;
  fileId?: string;
  fileName?: string;
  actorId: string;
  actorName: string;
  action: ChangeLogAction;
  summary: string;
  addedLines: number;
  removedLines: number;
  diffPatch?: string;
  contentSnapshot?: string;
  createdAt: string;
}
