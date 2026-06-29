import React, { useState, useEffect, useRef } from 'react';
import { useEditor } from '../context/EditorContext';
import type { TextItemData, ImageItemData, ParagraphData } from '../types';

interface EditPanelProps {
  pages: { textItems: TextItemData[]; imageItems: ImageItemData[]; paragraphs: ParagraphData[] }[];
  onRequestImageReplace: (item: ImageItemData, pageIndex: number) => void;
}

export default function EditPanel({ pages, onRequestImageReplace }: EditPanelProps) {
  const { state, dispatch, getChange, getTextForElement, getTextForParagraph } = useEditor();
  const { selectedElement, tool, changes } = state;
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [localText, setLocalText] = useState('');

  const selectedTextItem = selectedElement?.type === 'text'
    ? pages[selectedElement.pageIndex]?.textItems.find(t => t.id === selectedElement.elementId)
    : null;

  const selectedParagraph = selectedElement?.type === 'paragraph'
    ? pages[selectedElement.pageIndex]?.paragraphs.find(p => p.id === selectedElement.elementId)
    : null;

  const selectedImageItem = selectedElement?.type === 'image'
    ? pages[selectedElement.pageIndex]?.imageItems.find(i => i.id === selectedElement.elementId)
    : null;

  // Sync local text when selection changes
  useEffect(() => {
    if (selectedTextItem) {
      setLocalText(getTextForElement(selectedTextItem));
      setTimeout(() => textareaRef.current?.focus(), 50);
    } else if (selectedParagraph) {
      setLocalText(getTextForParagraph(selectedParagraph));
      setTimeout(() => textareaRef.current?.focus(), 50);
    }
  }, [selectedElement?.elementId]);

  function commitParagraph() {
    if (!selectedParagraph || !selectedElement) return;
    if (localText === selectedParagraph.text && !getChange(selectedParagraph.id)) return;
    dispatch({
      type: 'APPLY_PARAGRAPH_CHANGE',
      payload: {
        elementId: selectedParagraph.id,
        pageIndex: selectedElement.pageIndex,
        newText: localText,
        paragraph: selectedParagraph,
      },
    });
  }

  function commitText() {
    if (!selectedTextItem || !selectedElement) return;
    if (localText === selectedTextItem.text && !getChange(selectedTextItem.id)) return;
    dispatch({
      type: 'APPLY_TEXT_CHANGE',
      payload: {
        elementId: selectedTextItem.id,
        pageIndex: selectedElement.pageIndex,
        newText: localText,
        item: selectedTextItem,
      },
    });
  }

  function revertElement(id: string) {
    if (selectedTextItem) setLocalText(selectedTextItem.text);
    dispatch({ type: 'REVERT_ELEMENT', payload: { elementId: id } });
  }

  const changeCount = changes.size;

  return (
    <aside className="w-72 flex flex-col bg-[#0d1b2a] border-l border-slate-800 overflow-hidden">
      {/* Panel header */}
      <div className="px-4 py-3 border-b border-slate-800">
        <h2 className="text-sm font-semibold text-white">Edit Panel</h2>
        {changeCount > 0 && (
          <p className="text-xs text-slate-400 mt-0.5">
            {changeCount} pending edit{changeCount !== 1 ? 's' : ''}
          </p>
        )}
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {/* No selection */}
        {!selectedElement && (
          <div className="text-center py-12 space-y-3">
            <div className="w-12 h-12 rounded-full bg-slate-800 flex items-center justify-center mx-auto">
              {tool === 'editText' ? (
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#64748b" strokeWidth="2">
                  <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/>
                  <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/>
                </svg>
              ) : tool === 'replaceImage' ? (
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#64748b" strokeWidth="2">
                  <rect x="3" y="3" width="18" height="18" rx="2"/>
                  <circle cx="8.5" cy="8.5" r="1.5"/>
                  <polyline points="21 15 16 10 5 21"/>
                </svg>
              ) : (
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#64748b" strokeWidth="2">
                  <path d="M5 3l14 9-7 1-3 7-4-17z"/>
                </svg>
              )}
            </div>
            <div className="space-y-1">
              <p className="text-sm font-medium text-slate-400">
                {tool === 'editText'
                  ? 'Click any text to edit it'
                  : tool === 'editParagraph'
                  ? 'Click any paragraph to edit it'
                  : tool === 'replaceImage'
                  ? 'Click any image to replace it'
                  : 'Drag any text or image to move it'}
              </p>
              <p className="text-xs text-slate-500">
                {tool === 'editText'
                  ? 'Font, size and style are preserved automatically'
                  : tool === 'editParagraph'
                  ? 'Whole-block editing with reflow; bullets are detected'
                  : tool === 'replaceImage'
                  ? 'New image will be resized to match the original'
                  : 'Drag to reposition · T text · P paragraph · I image'}
              </p>
            </div>
          </div>
        )}

        {/* Text editor */}
        {selectedTextItem && selectedElement && (
          <div className="space-y-3 fade-in">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold text-slate-300 uppercase tracking-wider">Text Element</h3>
              {getChange(selectedTextItem.id)?.type === 'text' && (
                <button
                  onClick={() => revertElement(selectedTextItem.id)}
                  className="text-xs text-red-400 hover:text-red-300"
                >
                  Revert
                </button>
              )}
            </div>

            {/* Font info */}
            <div className="bg-slate-800/60 rounded-lg p-3 space-y-1.5">
              <div className="flex justify-between text-xs">
                <span className="text-slate-400">Font</span>
                <span
                  className="text-slate-200 max-w-[60%] truncate text-right"
                  style={{
                    fontFamily: selectedTextItem.cssFont.split(/\d+px\s*/)[1] || 'inherit',
                    fontWeight: selectedTextItem.fontWeight,
                    fontStyle: selectedTextItem.fontStyle,
                  }}
                >
                  {selectedTextItem.fontName
                    .replace(/^[A-Z]{6}\+/, '')
                    .replace(/-/g, ' ') || 'Auto-detected'}
                </span>
              </div>
              <div className="flex justify-between text-xs">
                <span className="text-slate-400">Size</span>
                <span className="text-slate-200">{selectedTextItem.fontSize.toFixed(1)}px</span>
              </div>
              <div className="flex justify-between text-xs">
                <span className="text-slate-400">Weight</span>
                <span className="text-slate-200">{selectedTextItem.fontWeight === '700' ? 'Bold' : 'Regular'}</span>
              </div>
              <div className="flex justify-between text-xs">
                <span className="text-slate-400">Style</span>
                <span className="text-slate-200">{selectedTextItem.fontStyle === 'italic' ? 'Italic' : 'Normal'}</span>
              </div>
              <div className="flex justify-between text-xs items-center">
                <span className="text-slate-400">Color</span>
                <div className="flex items-center gap-2">
                  <div
                    className="w-4 h-4 rounded border border-slate-600"
                    style={{ background: selectedTextItem.color }}
                  />
                  <span className="text-slate-200 text-xs">{selectedTextItem.color}</span>
                </div>
              </div>
            </div>

            {/* Preview of font */}
            <div className="bg-white rounded-lg p-3">
              <p
                className="text-sm break-words"
                style={{
                  fontFamily: selectedTextItem.cssFont.split(/\d+px\s*/)[1] || 'inherit',
                  fontWeight: selectedTextItem.fontWeight,
                  fontStyle: selectedTextItem.fontStyle,
                  color: selectedTextItem.color,
                }}
              >
                {localText || selectedTextItem.text}
              </p>
            </div>

            {/* Text editor */}
            <div className="space-y-2">
              <label className="text-xs text-slate-400 font-medium">Edit Text</label>
              <textarea
                ref={textareaRef}
                value={localText}
                onChange={(e) => setLocalText(e.target.value)}
                onBlur={commitText}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    commitText();
                  }
                  if (e.key === 'Escape') {
                    setLocalText(getTextForElement(selectedTextItem));
                    textareaRef.current?.blur();
                  }
                }}
                rows={3}
                className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-sky-500 resize-none"
                placeholder="Enter new text…"
                style={{
                  fontFamily: selectedTextItem.cssFont.split(/\d+px\s*/)[1] || 'inherit',
                  fontWeight: selectedTextItem.fontWeight,
                  fontStyle: selectedTextItem.fontStyle,
                }}
              />
              <p className="text-xs text-slate-500">Press Enter or click away to apply</p>
            </div>

            <button onClick={commitText} className="btn-primary w-full justify-center">
              Apply Text Change
            </button>
          </div>
        )}

        {/* Paragraph editor */}
        {selectedParagraph && selectedElement && (
          <div className="space-y-3 fade-in">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold text-slate-300 uppercase tracking-wider">
                {selectedParagraph.isList ? 'List Block' : 'Paragraph'}
              </h3>
              {getChange(selectedParagraph.id)?.type === 'paragraph' && (
                <button
                  onClick={() => {
                    setLocalText(selectedParagraph.text);
                    dispatch({ type: 'REVERT_ELEMENT', payload: { elementId: selectedParagraph.id } });
                  }}
                  className="text-xs text-red-400 hover:text-red-300"
                >
                  Revert
                </button>
              )}
            </div>

            <div className="bg-slate-800/60 rounded-lg p-3 space-y-1.5">
              <div className="flex justify-between text-xs">
                <span className="text-slate-400">Lines</span>
                <span className="text-slate-200">{selectedParagraph.lines.length}</span>
              </div>
              <div className="flex justify-between text-xs">
                <span className="text-slate-400">Size</span>
                <span className="text-slate-200">{(selectedParagraph.pdfFontSize || 0).toFixed(1)}pt</span>
              </div>
              <div className="flex justify-between text-xs">
                <span className="text-slate-400">Width</span>
                <span className="text-slate-200">{Math.round(selectedParagraph.pdfWidth)}pt</span>
              </div>
              <div className="flex justify-between text-xs">
                <span className="text-slate-400">Type</span>
                <span className="text-slate-200">{selectedParagraph.isList ? 'Bulleted/numbered' : 'Body text'}</span>
              </div>
            </div>

            {selectedParagraph.hasMixedStyles && (
              <div className="flex gap-2 bg-amber-900/20 border border-amber-800/40 rounded-lg p-2.5">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#f59e0b" strokeWidth="2" className="flex-shrink-0 mt-0.5">
                  <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
                  <line x1="12" y1="9" x2="12" y2="13" /><line x1="12" y1="17" x2="12.01" y2="17" />
                </svg>
                <p className="text-xs text-amber-300/90">
                  This block mixes <strong>bold/regular</strong> text. Reflowing it applies one style to all of it. To keep inline bold exact, edit those words with the <strong>Text tool (T)</strong> instead.
                </p>
              </div>
            )}

            <div className="space-y-2">
              <label className="text-xs text-slate-400 font-medium">
                Edit paragraph — text reflows to fit{selectedParagraph.isList ? '; keep the leading •/number per item' : ''}
              </label>
              <textarea
                ref={textareaRef}
                value={localText}
                onChange={(e) => setLocalText(e.target.value)}
                onBlur={commitParagraph}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    setLocalText(getTextForParagraph(selectedParagraph));
                    textareaRef.current?.blur();
                  }
                }}
                rows={8}
                className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-violet-500 resize-y"
                placeholder="Edit paragraph text…"
                style={{
                  fontFamily: selectedParagraph.fontFamily || 'inherit',
                  fontWeight: selectedParagraph.fontWeight,
                  fontStyle: selectedParagraph.fontStyle,
                }}
              />
              <p className="text-xs text-slate-500">
                Each line wraps to the block width. Click away to apply. As text grows, edited blocks below shift down.
              </p>
            </div>

            <button onClick={commitParagraph} className="btn-primary w-full justify-center">
              Apply Paragraph
            </button>
          </div>
        )}

        {/* Image editor */}
        {selectedImageItem && selectedElement && (
          <div className="space-y-3 fade-in">
            <h3 className="text-xs font-semibold text-slate-300 uppercase tracking-wider">Image Element</h3>

            <div className="bg-slate-800/60 rounded-lg p-3 space-y-1.5">
              <div className="flex justify-between text-xs">
                <span className="text-slate-400">Width</span>
                <span className="text-slate-200">{Math.round(selectedImageItem.pdfWidth)}pt</span>
              </div>
              <div className="flex justify-between text-xs">
                <span className="text-slate-400">Height</span>
                <span className="text-slate-200">{Math.round(selectedImageItem.pdfHeight)}pt</span>
              </div>
              <div className="flex justify-between text-xs">
                <span className="text-slate-400">Aspect Ratio</span>
                <span className="text-slate-200">
                  {(selectedImageItem.pdfWidth / selectedImageItem.pdfHeight).toFixed(2)}:1
                </span>
              </div>
            </div>

            {/* Preview current/replacement */}
            {getChange(selectedImageItem.id)?.type === 'image' && (
              <div className="space-y-1">
                <p className="text-xs text-amber-400 font-medium">Replacement image:</p>
                <img
                  src={(getChange(selectedImageItem.id) as { previewUrl: string }).previewUrl}
                  alt="Replacement preview"
                  className="w-full rounded-lg object-contain bg-slate-800 max-h-48"
                />
                <p className="text-xs text-slate-500">Will be resized to {Math.round(selectedImageItem.pdfWidth)} × {Math.round(selectedImageItem.pdfHeight)} pt</p>
              </div>
            )}

            <button
              onClick={() => onRequestImageReplace(selectedImageItem, selectedElement.pageIndex)}
              className="btn-primary w-full justify-center"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <rect x="3" y="3" width="18" height="18" rx="2"/>
                <circle cx="8.5" cy="8.5" r="1.5"/>
                <polyline points="21 15 16 10 5 21"/>
              </svg>
              {getChange(selectedImageItem.id) ? 'Change Image' : 'Replace Image'}
            </button>

            {getChange(selectedImageItem.id) && (
              <button
                onClick={() => dispatch({ type: 'REVERT_ELEMENT', payload: { elementId: selectedImageItem.id } })}
                className="btn-secondary w-full justify-center"
              >
                Revert to Original
              </button>
            )}
          </div>
        )}

        {/* Changes summary */}
        {changeCount > 0 && (
          <div className="mt-4 border-t border-slate-800 pt-4 space-y-2">
            <h3 className="text-xs font-semibold text-slate-400 uppercase tracking-wider">Pending Changes</h3>
            <div className="space-y-1">
              {Array.from(changes.values()).slice(0, 8).map((change) => (
                <div key={change.elementId} className="flex items-center gap-2 text-xs text-slate-400 bg-slate-800/40 rounded px-2 py-1.5">
                  <div className={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${change.type === 'text' ? 'bg-sky-400' : change.type === 'paragraph' ? 'bg-violet-400' : 'bg-emerald-400'}`} />
                  <span className="truncate">
                    {change.type === 'text' || change.type === 'paragraph'
                      ? `"${change.newText.replace(/\n/g, ' ').slice(0, 25)}${change.newText.length > 25 ? '…' : ''}"`
                      : `Image on page ${change.pageIndex + 1}`}
                  </span>
                </div>
              ))}
              {changeCount > 8 && (
                <p className="text-xs text-slate-500 text-center">+{changeCount - 8} more</p>
              )}
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
