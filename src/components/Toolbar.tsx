import React from 'react';
import { useEditor } from '../context/EditorContext';
import type { Tool } from '../types';

interface ToolDef {
  id: Tool;
  label: string;
  shortcut: string;
  icon: React.ReactNode;
  description: string;
}

const tools: ToolDef[] = [
  {
    id: 'select',
    label: 'Select / Move',
    shortcut: 'V',
    description: 'Click to select; drag any text or image to reposition it',
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="M5 3l14 9-7 1-3 7-4-17z"/>
      </svg>
    ),
  },
  {
    id: 'editText',
    label: 'Edit Text',
    shortcut: 'T',
    description: 'Click text to edit it in the same font',
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/>
        <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/>
      </svg>
    ),
  },
  {
    id: 'editParagraph',
    label: 'Edit Paragraph',
    shortcut: 'P',
    description: 'Click a paragraph to edit & reflow it (bullets preserved)',
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <line x1="21" y1="6" x2="3" y2="6" />
        <line x1="21" y1="12" x2="3" y2="12" />
        <line x1="17" y1="18" x2="3" y2="18" />
      </svg>
    ),
  },
  {
    id: 'replaceImage',
    label: 'Replace Image',
    shortcut: 'I',
    description: 'Click an image to replace it (auto-resizes to fit)',
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <rect x="3" y="3" width="18" height="18" rx="2"/>
        <circle cx="8.5" cy="8.5" r="1.5"/>
        <polyline points="21 15 16 10 5 21"/>
      </svg>
    ),
  },
];

interface ToolbarProps {
  scale: number;
  onScaleChange: (s: number) => void;
}

export default function Toolbar({ scale, onScaleChange }: ToolbarProps) {
  const { state, dispatch } = useEditor();

  React.useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === 'v' || e.key === 'V') dispatch({ type: 'SET_TOOL', payload: 'select' });
      if (e.key === 't' || e.key === 'T') dispatch({ type: 'SET_TOOL', payload: 'editText' });
      if (e.key === 'p' || e.key === 'P') dispatch({ type: 'SET_TOOL', payload: 'editParagraph' });
      if (e.key === 'i' || e.key === 'I') dispatch({ type: 'SET_TOOL', payload: 'replaceImage' });
      if ((e.ctrlKey || e.metaKey) && e.key === 'z') { e.preventDefault(); dispatch({ type: 'UNDO' }); }
      if ((e.ctrlKey || e.metaKey) && (e.key === 'y' || (e.shiftKey && e.key === 'z'))) {
        e.preventDefault(); dispatch({ type: 'REDO' });
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [dispatch]);

  return (
    <aside className="w-16 flex flex-col items-center py-4 gap-1 bg-[#0d1b2a] border-r border-slate-800 flex-shrink-0">
      {tools.map((tool) => (
        <button
          key={tool.id}
          onClick={() => dispatch({ type: 'SET_TOOL', payload: tool.id })}
          className={`tool-btn group relative ${state.tool === tool.id ? 'active' : ''}`}
          title={`${tool.label} (${tool.shortcut})`}
        >
          {tool.icon}
          {/* Tooltip */}
          <div className="absolute left-full ml-2 top-1/2 -translate-y-1/2 z-50 hidden group-hover:block pointer-events-none">
            <div className="bg-slate-900 border border-slate-700 text-white text-xs rounded-lg px-3 py-2 whitespace-nowrap shadow-xl">
              <div className="font-semibold">{tool.label} <span className="text-slate-400 ml-1">{tool.shortcut}</span></div>
              <div className="text-slate-400 mt-0.5">{tool.description}</div>
            </div>
          </div>
        </button>
      ))}

      <div className="w-8 h-px bg-slate-700 my-3" />

      {/* Zoom controls */}
      <button
        onClick={() => onScaleChange(Math.min(scale + 0.25, 3))}
        className="tool-btn"
        title="Zoom in (+)"
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <circle cx="11" cy="11" r="8"/>
          <line x1="21" y1="21" x2="16.65" y2="16.65"/>
          <line x1="11" y1="8" x2="11" y2="14"/>
          <line x1="8" y1="11" x2="14" y2="11"/>
        </svg>
      </button>

      <div className="text-xs text-slate-400 font-mono">{Math.round(scale * 100)}%</div>

      <button
        onClick={() => onScaleChange(Math.max(scale - 0.25, 0.5))}
        className="tool-btn"
        title="Zoom out (-)"
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <circle cx="11" cy="11" r="8"/>
          <line x1="21" y1="21" x2="16.65" y2="16.65"/>
          <line x1="8" y1="11" x2="14" y2="11"/>
        </svg>
      </button>

      <button
        onClick={() => onScaleChange(1.5)}
        className="tool-btn text-xs"
        title="Reset zoom"
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M21 3H3v7h18V3z"/>
          <path d="M21 14H3v7h18v-7z"/>
          <path d="M8 3v18"/>
        </svg>
      </button>
    </aside>
  );
}
