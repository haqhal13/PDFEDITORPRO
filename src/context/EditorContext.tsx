import React, { createContext, useContext, useReducer, useCallback } from 'react';
import type { Tool, SelectedElement, Change, PageData, TextItemData, ImageItemData, ParagraphData, TextChange, ParagraphChange } from '../types';

interface EditorState {
  tool: Tool;
  scale: number;
  selectedElement: SelectedElement | null;
  changes: Map<string, Change>;
  pages: PageData[];
  fileName: string;
  isExporting: boolean;
  undoStack: Map<string, Change>[];
  redoStack: Map<string, Change>[];
}

type Action =
  | { type: 'SET_TOOL'; payload: Tool }
  | { type: 'SET_SCALE'; payload: number }
  | { type: 'SET_PAGES'; payload: PageData[] }
  | { type: 'SET_FILE_NAME'; payload: string }
  | { type: 'SELECT_ELEMENT'; payload: SelectedElement | null }
  | { type: 'APPLY_TEXT_CHANGE'; payload: { elementId: string; pageIndex: number; newText: string; item: TextItemData } }
  | { type: 'APPLY_PARAGRAPH_CHANGE'; payload: { elementId: string; pageIndex: number; newText: string; paragraph: ParagraphData } }
  | { type: 'APPLY_IMAGE_CHANGE'; payload: { elementId: string; pageIndex: number; item: ImageItemData; newImageBytes: Uint8Array; newImageType: 'jpg' | 'png'; previewUrl: string } }
  | { type: 'MOVE_ELEMENT'; payload: { elementId: string; pageIndex: number; type: 'text' | 'image' | 'paragraph'; offsetXPdf: number; offsetYPdf: number; item?: TextItemData; paragraph?: ParagraphData } }
  | { type: 'REVERT_ELEMENT'; payload: { elementId: string } }
  | { type: 'UNDO' }
  | { type: 'REDO' }
  | { type: 'SET_EXPORTING'; payload: boolean }
  | { type: 'RESET' };

function editorReducer(state: EditorState, action: Action): EditorState {
  switch (action.type) {
    case 'SET_TOOL':
      return { ...state, tool: action.payload, selectedElement: null };

    case 'SET_SCALE':
      return { ...state, scale: action.payload };

    case 'SET_PAGES':
      return { ...state, pages: action.payload };

    case 'SET_FILE_NAME':
      return { ...state, fileName: action.payload };

    case 'SELECT_ELEMENT':
      return { ...state, selectedElement: action.payload };

    case 'APPLY_TEXT_CHANGE': {
      const { elementId, pageIndex, newText, item } = action.payload;
      const newChanges = new Map(state.changes);
      const existing = newChanges.get(elementId);
      const originalText = existing?.type === 'text' ? existing.originalText : item.text;
      newChanges.set(elementId, {
        type: 'text',
        elementId,
        pageIndex,
        originalText,
        newText,
        item,
      });
      return {
        ...state,
        changes: newChanges,
        undoStack: [...state.undoStack, new Map(state.changes)],
        redoStack: [],
      };
    }

    case 'APPLY_PARAGRAPH_CHANGE': {
      const { elementId, pageIndex, newText, paragraph } = action.payload;
      const newChanges = new Map(state.changes);
      const existing = newChanges.get(elementId);
      const originalText = existing?.type === 'paragraph' ? existing.originalText : paragraph.text;
      newChanges.set(elementId, {
        type: 'paragraph',
        elementId,
        pageIndex,
        originalText,
        newText,
        paragraph,
      });
      return {
        ...state,
        changes: newChanges,
        undoStack: [...state.undoStack, new Map(state.changes)],
        redoStack: [],
      };
    }

    case 'APPLY_IMAGE_CHANGE': {
      const { elementId, pageIndex, item, newImageBytes, newImageType, previewUrl } = action.payload;
      const newChanges = new Map(state.changes);
      newChanges.set(elementId, {
        type: 'image',
        elementId,
        pageIndex,
        item,
        newImageBytes,
        newImageType,
        previewUrl,
      });
      return {
        ...state,
        changes: newChanges,
        undoStack: [...state.undoStack, new Map(state.changes)],
        redoStack: [],
      };
    }

    case 'MOVE_ELEMENT': {
      const { elementId, pageIndex, type, offsetXPdf, offsetYPdf, item, paragraph } = action.payload;
      const newChanges = new Map(state.changes);
      const existing = newChanges.get(elementId);
      let next: Change | undefined;
      if (type === 'text' && (item || existing?.type === 'text')) {
        const it = item || (existing as TextChange).item;
        next = {
          type: 'text',
          elementId,
          pageIndex,
          originalText: existing?.type === 'text' ? existing.originalText : it.text,
          newText: existing?.type === 'text' ? existing.newText : it.text,
          item: it,
          offsetXPdf,
          offsetYPdf,
        };
      } else if (type === 'paragraph' && (paragraph || existing?.type === 'paragraph')) {
        const pa = paragraph || (existing as ParagraphChange).paragraph;
        next = {
          type: 'paragraph',
          elementId,
          pageIndex,
          originalText: existing?.type === 'paragraph' ? existing.originalText : pa.text,
          newText: existing?.type === 'paragraph' ? existing.newText : pa.text,
          paragraph: pa,
          offsetXPdf,
          offsetYPdf,
        };
      } else if (type === 'image' && existing?.type === 'image') {
        next = { ...existing, offsetXPdf, offsetYPdf };
      }
      if (!next) return state;
      newChanges.set(elementId, next);
      return {
        ...state,
        changes: newChanges,
        undoStack: [...state.undoStack, new Map(state.changes)],
        redoStack: [],
      };
    }

    case 'REVERT_ELEMENT': {
      const { elementId } = action.payload;
      if (!state.changes.has(elementId)) return state;
      const newChanges = new Map(state.changes);
      const removed = newChanges.get(elementId);
      // Release any object URL held by an image change to avoid leaks
      if (removed?.type === 'image' && removed.previewUrl) {
        URL.revokeObjectURL(removed.previewUrl);
      }
      newChanges.delete(elementId);
      return {
        ...state,
        changes: newChanges,
        undoStack: [...state.undoStack, new Map(state.changes)],
        redoStack: [],
      };
    }

    case 'UNDO': {
      if (state.undoStack.length === 0) return state;
      const prev = state.undoStack[state.undoStack.length - 1];
      return {
        ...state,
        changes: prev,
        undoStack: state.undoStack.slice(0, -1),
        redoStack: [new Map(state.changes), ...state.redoStack],
      };
    }

    case 'REDO': {
      if (state.redoStack.length === 0) return state;
      const next = state.redoStack[0];
      return {
        ...state,
        changes: next,
        undoStack: [...state.undoStack, new Map(state.changes)],
        redoStack: state.redoStack.slice(1),
      };
    }

    case 'SET_EXPORTING':
      return { ...state, isExporting: action.payload };

    case 'RESET':
      return initialState;

    default:
      return state;
  }
}

const initialState: EditorState = {
  tool: 'select',
  scale: 1.5,
  selectedElement: null,
  changes: new Map(),
  pages: [],
  fileName: '',
  isExporting: false,
  undoStack: [],
  redoStack: [],
};

interface EditorContextValue {
  state: EditorState;
  dispatch: React.Dispatch<Action>;
  getChange: (elementId: string) => Change | undefined;
  getTextForElement: (item: TextItemData) => string;
  getTextForParagraph: (para: ParagraphData) => string;
}

const EditorContext = createContext<EditorContextValue | null>(null);

export function EditorProvider({ children }: { children: React.ReactNode }) {
  const [state, dispatch] = useReducer(editorReducer, initialState);

  const getChange = useCallback(
    (elementId: string) => state.changes.get(elementId),
    [state.changes]
  );

  const getTextForElement = useCallback(
    (item: TextItemData) => {
      const change = state.changes.get(item.id);
      return change?.type === 'text' ? change.newText : item.text;
    },
    [state.changes]
  );

  const getTextForParagraph = useCallback(
    (para: ParagraphData) => {
      const change = state.changes.get(para.id);
      return change?.type === 'paragraph' ? change.newText : para.text;
    },
    [state.changes]
  );

  return (
    <EditorContext.Provider value={{ state, dispatch, getChange, getTextForElement, getTextForParagraph }}>
      {children}
    </EditorContext.Provider>
  );
}

export function useEditor() {
  const ctx = useContext(EditorContext);
  if (!ctx) throw new Error('useEditor must be used inside EditorProvider');
  return ctx;
}
