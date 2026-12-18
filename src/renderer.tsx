import { createRoot } from 'react-dom/client';
import { createTRPCClient } from '@trpc/client';
import { ipcLink } from 'electron-trpc/renderer';
import type { EngineRouter } from './engine/router';
import './renderer/app/theme.css';
import { Savtill } from './renderer/app/Savtill';

const api = createTRPCClient<EngineRouter>({ links: [ipcLink()] });
createRoot(document.getElementById('root')!).render(<Savtill api={api} />);
