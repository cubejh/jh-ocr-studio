import { saveAs } from 'file-saver';

export type DownloadFileKind = 'docx' | 'pdf' | 'zip';
export type SaveFileOutcome = 'saved' | 'cancelled' | 'fallback';

interface SaveFilePickerAcceptType {
  description: string;
  accept: Record<string, string[]>;
}

interface FileSystemWritableFileStreamLike {
  write: (data: Blob) => Promise<void>;
  close: () => Promise<void>;
}

interface FileSystemFileHandleLike {
  name?: string;
  createWritable: () => Promise<FileSystemWritableFileStreamLike>;
}

interface WindowWithFilePicker extends Window {
  showSaveFilePicker?: (options?: {
    suggestedName?: string;
    types?: SaveFilePickerAcceptType[];
    excludeAcceptAllOption?: boolean;
  }) => Promise<FileSystemFileHandleLike>;
}

const FILE_TYPE_CONFIG: Record<DownloadFileKind, SaveFilePickerAcceptType> = {
  docx: {
    description: 'Word 文件 (.docx)',
    accept: {
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ['.docx'],
    },
  },
  pdf: {
    description: 'PDF 文件 (.pdf)',
    accept: {
      'application/pdf': ['.pdf'],
    },
  },
  zip: {
    description: 'ZIP 壓縮檔 (.zip)',
    accept: {
      'application/zip': ['.zip'],
    },
  },
};

function sanitizeSuggestedFilename(name: string, kind: DownloadFileKind): string {
  const cleaned = name
    .replace(/[<>:"/\\|?*\u0000-\u001F]/g, '_')
    .replace(/\s+/g, ' ')
    .trim();
  const ext = `.${kind}`;
  if (!cleaned) {
    return `export${ext}`;
  }
  return cleaned.toLowerCase().endsWith(ext) ? cleaned : `${cleaned}${ext}`;
}

/**
 * Prompts the user to choose a download folder & filename via the native OS Save As dialog
 * (File System Access API on Chrome/Edge/Brave), with automatic fallback to file-saver
 * on browsers that do not support showSaveFilePicker.
 *
 * Accepts either a ready Blob or an async factory () => Promise<Blob> so the Save dialog
 * opens immediately during the click gesture before heavy DOCX/PDF/ZIP generation runs.
 */
export async function saveBlobWithPicker(
  blobOrFactory: Blob | (() => Promise<Blob>),
  suggestedFilename: string,
  kind: DownloadFileKind
): Promise<{ outcome: SaveFileOutcome; savedName: string }> {
  const safeName = sanitizeSuggestedFilename(suggestedFilename, kind);
  const picker = (window as WindowWithFilePicker).showSaveFilePicker;

  if (typeof picker === 'function') {
    let handle: FileSystemFileHandleLike;
    try {
      handle = await picker({
        suggestedName: safeName,
        types: [FILE_TYPE_CONFIG[kind]],
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return { outcome: 'cancelled', savedName: safeName };
      }
      // Fall back to standard browser download if picker is blocked (e.g., cross-origin iframe / SecurityError)
      const blob = typeof blobOrFactory === 'function' ? await blobOrFactory() : blobOrFactory;
      saveAs(blob, safeName);
      return { outcome: 'fallback', savedName: safeName };
    }

    const blob = typeof blobOrFactory === 'function' ? await blobOrFactory() : blobOrFactory;
    const writable = await handle.createWritable();
    try {
      await writable.write(blob);
    } finally {
      await writable.close();
    }
    return { outcome: 'saved', savedName: handle.name || safeName };
  }

  const blob = typeof blobOrFactory === 'function' ? await blobOrFactory() : blobOrFactory;
  saveAs(blob, safeName);
  return { outcome: 'fallback', savedName: safeName };
}
