import React, { useCallback, useState } from 'react';

interface DropZoneProps {
  onFile: (file: File) => void;
}

export default function DropZone({ onFile }: DropZoneProps) {
  const [isDragging, setIsDragging] = useState(false);

  const handleFile = useCallback((file: File) => {
    if (file.type !== 'application/pdf') {
      alert('Please select a PDF file.');
      return;
    }
    onFile(file);
  }, [onFile]);

  const onDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files[0];
    if (file) handleFile(file);
  }, [handleFile]);

  const onInputChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) handleFile(file);
  }, [handleFile]);

  return (
    <div className="flex-1 flex items-center justify-center p-8 bg-[#1a1a2e]">
      <div
        onDragOver={(e) => { e.preventDefault(); setIsDragging(true); }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={onDrop}
        className={`
          w-full max-w-xl border-2 border-dashed rounded-2xl p-16 text-center transition-all duration-200
          ${isDragging
            ? 'border-sky-400 bg-sky-400/10 scale-[1.01]'
            : 'border-slate-700 hover:border-slate-500 bg-slate-900/40'
          }
        `}
      >
        <div className="space-y-6">
          {/* Icon */}
          <div className="mx-auto w-20 h-20 bg-slate-800 rounded-2xl flex items-center justify-center">
            <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke={isDragging ? '#38bdf8' : '#64748b'} strokeWidth="1.5">
              <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
              <polyline points="14 2 14 8 20 8"/>
              <line x1="16" y1="13" x2="8" y2="13"/>
              <line x1="16" y1="17" x2="8" y2="17"/>
              <polyline points="10 9 9 9 8 9"/>
            </svg>
          </div>

          <div className="space-y-2">
            <h2 className="text-2xl font-bold text-white">PDF Editor Pro</h2>
            <p className="text-slate-400 text-sm">
              {isDragging ? 'Drop your PDF here' : 'Edit text in the same font · Replace images at the same size'}
            </p>
          </div>

          <div className="space-y-3">
            <label className="btn-primary cursor-pointer mx-auto w-fit">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
                <polyline points="17 8 12 3 7 8"/>
                <line x1="12" y1="3" x2="12" y2="15"/>
              </svg>
              Open PDF File
              <input type="file" accept=".pdf,application/pdf" className="hidden" onChange={onInputChange} />
            </label>

            <p className="text-xs text-slate-500">or drag and drop a PDF anywhere</p>
          </div>

          {/* Feature list */}
          <div className="grid grid-cols-2 gap-3 pt-4 border-t border-slate-800">
            {[
              { icon: '✏️', label: 'Edit text', desc: 'Same font & size' },
              { icon: '🖼️', label: 'Replace images', desc: 'Auto-resized to fit' },
              { icon: '↩️', label: 'Undo / Redo', desc: 'Full edit history' },
              { icon: '⬇️', label: 'Export PDF', desc: 'Download edited file' },
            ].map((f) => (
              <div key={f.label} className="text-left bg-slate-800/40 rounded-xl p-3 space-y-0.5">
                <div className="text-base">{f.icon}</div>
                <div className="text-sm font-medium text-slate-200">{f.label}</div>
                <div className="text-xs text-slate-500">{f.desc}</div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
