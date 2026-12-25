import { DEFAULT_MODEL, FREE_MODEL_OPTIONS, FreeModelOption } from './config/models';

export { DEFAULT_MODEL, FREE_MODEL_OPTIONS };
export type { FreeModelOption };

export type WorkspaceTab = 'ocr' | 'quick' | 'pdf' | 'docx' | 'settings';

export type LogLevel = 'info' | 'progress' | 'success' | 'warn' | 'error';

export interface TerminalLogEntry {
  id: string;
  timestamp: string;
  level: LogLevel;
  message: string;
}

export interface OcrPromptFlags {
  markedOnly: boolean;
  generateSolutions: boolean;
  mergeQA: boolean;
  ignoreHandwriting: boolean;
  extractFigures: boolean;
}

export interface DocxStyleOptions {
  fontColor: string; // #FF0000
  fontSizePt: number; // 12
  italicMath: boolean; // true
  convertScripts: boolean; // true: convert outside-$...$ ^{}, _{}, ^2, _1 to native Word sup/sub
  filenamePrefix: string; // optional prefix (empty = no prefix)
}

export interface UserSettingsData {
  defaultModel: string;
  useCustomModel: boolean;
  customModelName: string;
  defaultFontColor: string;
  defaultFontSizePt: number;
  defaultItalicMath: boolean;
  defaultExtractFigures: boolean;
  defaultMarkedOnly: boolean;
  defaultGenerateSolutions: boolean;
  defaultMergeQA: boolean;
  defaultIgnoreHandwriting: boolean;
  defaultAppendPrompt: string;
  defaultFilenamePrefix: string;
}

export const DEFAULT_USER_SETTINGS: UserSettingsData = {
  defaultModel: DEFAULT_MODEL,
  useCustomModel: false,
  customModelName: '',
  defaultFontColor: '#FF0000',
  defaultFontSizePt: 12,
  defaultItalicMath: true,
  defaultExtractFigures: false,
  defaultMarkedOnly: false,
  defaultGenerateSolutions: false,
  defaultMergeQA: false,
  defaultIgnoreHandwriting: false,
  defaultAppendPrompt: '',
  defaultFilenamePrefix: '',
};

export type PromptCategory = 'append' | 'full' | 'quick';

export interface CustomPromptItem {
  id: string;
  ownerId: string;
  title: string;
  content: string;
  category: PromptCategory;
  updatedAtLabel?: string;
}

export interface DetectedFigure {
  id: string;
  pageIndex: number;
  label: string;
  ymin: number;
  xmin: number;
  ymax: number;
  xmax: number;
}

export interface CroppedFigureAsset extends DetectedFigure {
  dataUrl: string;
  width: number;
  height: number;
  displayWidth?: number;
  displayHeight?: number;
  included: boolean;
}

export interface OcrOutputDocument {
  id: string;
  sourceLabel: string;
  outputFilename: string;
  sourceType: 'pdf' | 'images';
  pageCount: number;
  text: string;
  figures: CroppedFigureAsset[];
  docxBlob: Blob | null;
  status: 'pending' | 'processing' | 'done' | 'error';
  errorMessage?: string;
}

export interface QuotaAlertState {
  visible: boolean;
  failedModel: string;
  message: string;
}

export type ApiKeySource = 'none' | 'session' | 'local' | 'cloud';

export interface CloudApiKeyVaultRecord {
  ownerId: string;
  version: number;
  ciphertext: string;
  iv: string;
  salt: string;
  kdfIterations: number;
  keyHint: string;
  updatedAtLabel?: string;
}
