import { create } from 'zustand';
import type { RunId, Selection } from '../../engine/types';

type Screen = 'opening' | 'setup' | 'home' | 'chat';
type Panel = 'history' | 'key' | 'media' | 'update' | 'youtube-update' | null;

export interface Composition {
  text: string;
  fileIds: string[];
  selection?: Selection;
}

interface Workspace {
  screen: Screen;
  panel: Panel;
  sessionId: string | null;
  submittedRunId?: RunId;
  preference: boolean;
  showPictures: boolean;
  drafts: Record<string, Composition>;
  navigate(screen: 'opening' | 'setup' | 'home'): void;
  open(sessionId: string, submittedRunId?: RunId): void;
  show(panel: Panel): void;
  includeVideos(enabled: boolean): void;
  displayPictures(enabled: boolean): void;
  draft(id: string, value: Composition | undefined): void;
}

export const useWorkspace = create<Workspace>((set) => ({
  screen: 'opening',
  panel: null,
  sessionId: null,
  preference: window.localStorage.getItem('video') !== 'off',
  showPictures: window.localStorage.getItem('pictures') !== 'off',
  drafts: {},
  navigate(screen) {
    if (screen === 'home') {
      window.localStorage.removeItem('session');
    }
    set({ screen, sessionId: null, submittedRunId: undefined, panel: null });
  },
  open(sessionId, submittedRunId) {
    window.localStorage.setItem('session', sessionId);
    set({ screen: 'chat', sessionId, submittedRunId, panel: null });
  },
  show: (panel) => set({ panel }),
  includeVideos(preference) {
    window.localStorage.setItem('video', preference ? 'on' : 'off');
    set({ preference });
  },
  displayPictures(showPictures) {
    window.localStorage.setItem('pictures', showPictures ? 'on' : 'off');
    set({ showPictures });
  },
  draft(id, value) {
    set(({ drafts }) => {
      const next = { ...drafts };
      if (value) next[id] = value;
      else delete next[id];
      return { drafts: next };
    });
  },
}));
