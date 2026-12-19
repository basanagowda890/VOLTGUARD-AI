import React, { useRef, useState } from 'react';
import { FileSpreadsheet, UploadCloud, X } from 'lucide-react';
import { cn } from '@/utils/cn';
import { formatBytes } from '@/utils/format';

interface FileUploaderProps {
  onFileSelected: (file: File) => void;
  selectedFile: File | null;
  onClear?: () => void;
  accept?: string;
  maxSizeMb?: number;
  disabled?: boolean;
  error?: string | null;
}

export const FileUploader: React.FC<FileUploaderProps> = ({
  onFileSelected,
  selectedFile,
  onClear,
  accept = '.csv,text/csv',
  maxSizeMb = 500,
  disabled = false,
  error,
}) => {
  const [isDragging, setIsDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const handleFiles = (files: FileList | null) => {
    if (disabled || !files || files.length === 0) return;
    onFileSelected(files[0]);
  };

  return (
    <div className="space-y-3">
      <div
        onDragOver={(e) => {
          e.preventDefault();
          if (!disabled) setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragging(false);
          if (!disabled) handleFiles(e.dataTransfer.files);
        }}
        className={cn(
          'relative flex flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-10 text-center transition-all',
          isDragging
            ? 'border-blue-500 bg-blue-500/10'
            : 'border-slate-700/80 bg-[#0B1322]/70 hover:border-slate-600',
          disabled && 'cursor-not-allowed opacity-65',
          error && 'border-red-500/50 bg-red-500/5',
        )}
      >
        <input
          ref={inputRef}
          type="file"
          accept={accept}
          disabled={disabled}
          onChange={(e) => {
            handleFiles(e.target.files);
            e.target.value = '';
          }}
          className="hidden"
          aria-label="Upload CSV dataset"
        />
        <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-xl border border-blue-500/25 bg-blue-500/10 text-blue-400">
          <UploadCloud className="h-6 w-6" />
        </div>
        <p className="text-sm font-semibold text-slate-100">
          Drag and drop your historical CSV dataset here
        </p>
        <p className="mt-1 text-xs text-slate-400">
          Maximum upload size: {maxSizeMb} MB • UTF-8 CSV format
        </p>
        <button
          type="button"
          disabled={disabled}
          onClick={() => inputRef.current?.click()}
          className="vg-btn-primary mt-4 text-xs"
        >
          Browse Files
        </button>
      </div>

      {error && (
        <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-400">
          {error}
        </p>
      )}

      {selectedFile && (
        <div className="flex items-center justify-between rounded-xl border border-slate-700/70 bg-[#0D1728] px-4 py-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-cyan-500/30 bg-cyan-500/10 text-cyan-400">
              <FileSpreadsheet className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-slate-100">{selectedFile.name}</p>
              <p className="text-xs text-slate-400 tabular-nums">
                {formatBytes(selectedFile.size)} • CSV Dataset
              </p>
            </div>
          </div>
          {onClear && (
            <button
              type="button"
              disabled={disabled}
              onClick={onClear}
              aria-label="Remove selected file"
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100 disabled:opacity-50"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      )}
    </div>
  );
};
