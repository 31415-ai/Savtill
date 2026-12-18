/// <reference types="vite/client" />

interface WindowEventMap {
  'savtill:drop': CustomEvent<{ dropId?: string; refused?: boolean }>;
}
