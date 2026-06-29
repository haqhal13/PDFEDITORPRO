import React, { useEffect, useRef, useCallback } from 'react';
import type { PDFPageProxy } from 'pdfjs-dist/types/src/display/api';
import { renderPageToCanvas } from '../utils/pdfParser';
import { useEditor } from '../context/EditorContext';

interface PagePanelProps {
  pages: PDFPageProxy[];
  pageOps: PageOp[];
  onDeletePage: (idx: number) => void;
  onRotatePage: (idx: number, dir: 1 | -1) => void;
  onMovePage: (from: number, to: number) => void;
  onMergePDF: () => void;
}

export interface PageOp {
  deleted: boolean;
  rotation: 0 | 90 | 180 | 270;
}

function PageThumb({ page, index, op, onDelete, onRotate, onMoveUp, onMoveDown, isFirst, isLast }: {
  page: PDFPageProxy;
  index: number;
  op: PageOp;
  onDelete: () => void;
  onRotate: (dir: 1 | -1) => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
  isFirst: boolean;
  isLast: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const { state, dispatch } = useEditor();
  const isSelected = state.selectedElement?.pageIndex === index;

  useEffect(() => {
    if (!canvasRef.current || op.deleted) return;
    renderPageToCanvas(page, canvasRef.current, 0.2);
  }, [page, op.deleted]);

  if (op.deleted) {
    return (
      <div className="flex flex-col items-center gap-1 opacity-40 py-2 border-b border-slate-800 last:border-0">
        <div className="w-24 h-16 bg-slate-800 rounded flex items-center justify-center">
          <span className="text-xs text-red-400">Deleted</span>
        </div>
        <span className="text-xs text-slate-500">Page {index + 1}</span>
      </div>
    );
  }

  return (
    <div
      className={`flex flex-col items-center gap-1 py-2 border-b border-slate-800 last:border-0 cursor-pointer group`}
      onClick={() => dispatch({ type: 'SELECT_ELEMENT', payload: null })}
    >
      <div
        className={`relative rounded border transition-all duration-150 overflow-hidden ${
          isSelected ? 'border-sky-500' : 'border-slate-700 hover:border-slate-500'
        }`}
        style={{ transform: `rotate(${op.rotation}deg)` }}
      >
        <canvas ref={canvasRef} className="max-w-[80px] max-h-[100px]" />
      </div>

      <span className="text-xs text-slate-400 mt-0.5">Page {index + 1}</span>

      {/* Controls */}
      <div className="flex gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
        <button
          onClick={(e) => { e.stopPropagation(); onRotate(-1); }}
          className="w-5 h-5 flex items-center justify-center rounded bg-slate-700 hover:bg-slate-600 text-slate-300"
          title="Rotate CCW"
        >
          <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
            <polyline points="1 4 1 10 7 10"/>
            <path d="M3.51 15a9 9 0 1 0 .49-3.57"/>
          </svg>
        </button>
        <button
          onClick={(e) => { e.stopPropagation(); onRotate(1); }}
          className="w-5 h-5 flex items-center justify-center rounded bg-slate-700 hover:bg-slate-600 text-slate-300"
          title="Rotate CW"
        >
          <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
            <polyline points="23 4 23 10 17 10"/>
            <path d="M20.49 15a9 9 0 1 1-.49-3.57"/>
          </svg>
        </button>
        <button
          onClick={(e) => { e.stopPropagation(); onMoveUp(); }}
          disabled={isFirst}
          className="w-5 h-5 flex items-center justify-center rounded bg-slate-700 hover:bg-slate-600 text-slate-300 disabled:opacity-30"
          title="Move up"
        >
          <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
            <polyline points="18 15 12 9 6 15"/>
          </svg>
        </button>
        <button
          onClick={(e) => { e.stopPropagation(); onMoveDown(); }}
          disabled={isLast}
          className="w-5 h-5 flex items-center justify-center rounded bg-slate-700 hover:bg-slate-600 text-slate-300 disabled:opacity-30"
          title="Move down"
        >
          <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
            <polyline points="6 9 12 15 18 9"/>
          </svg>
        </button>
        <button
          onClick={(e) => { e.stopPropagation(); onDelete(); }}
          className="w-5 h-5 flex items-center justify-center rounded bg-red-900/60 hover:bg-red-700 text-red-300"
          title="Delete page"
        >
          <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
            <polyline points="3 6 5 6 21 6"/>
            <path d="M19 6l-1 14H6L5 6"/>
            <path d="M10 11v6M14 11v6"/>
            <path d="M9 6V4h6v2"/>
          </svg>
        </button>
      </div>
    </div>
  );
}

export default function PagePanel({ pages, pageOps, onDeletePage, onRotatePage, onMovePage, onMergePDF }: PagePanelProps) {
  const activeCount = pageOps.filter(op => !op.deleted).length;

  return (
    <aside className="w-28 flex flex-col bg-[#0d1b2a] border-r border-slate-800 overflow-hidden flex-shrink-0">
      <div className="px-2 py-2 border-b border-slate-800 flex items-center justify-between">
        <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider">Pages</span>
        <span className="text-xs text-slate-500">{activeCount}</span>
      </div>

      <div className="flex-1 overflow-y-auto px-2">
        {pages.map((page, i) => (
          <PageThumb
            key={i}
            page={page}
            index={i}
            op={pageOps[i] || { deleted: false, rotation: 0 }}
            onDelete={() => onDeletePage(i)}
            onRotate={(dir) => onRotatePage(i, dir)}
            onMoveUp={() => onMovePage(i, i - 1)}
            onMoveDown={() => onMovePage(i, i + 1)}
            isFirst={i === 0}
            isLast={i === pages.length - 1}
          />
        ))}
      </div>

      <div className="p-2 border-t border-slate-800">
        <button
          onClick={onMergePDF}
          className="w-full flex items-center justify-center gap-1 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs rounded-lg py-2 transition-colors"
          title="Merge another PDF"
        >
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M12 5v14M5 12l7-7 7 7"/>
          </svg>
          Merge PDF
        </button>
      </div>
    </aside>
  );
}
