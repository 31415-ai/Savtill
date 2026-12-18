import {
  Component,
  useEffect,
  useReducer,
  useState,
  type ReactNode,
} from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import {
  AnimatePresence,
  MotionConfig,
  motion,
  useReducedMotion,
} from 'motion/react';
import { ArtworkDefs } from '../graphics/ArtworkDefs';
import { KeyForm, Opening } from '../setup/Opening';
import { MediaSetup } from '../setup/MediaSetup';
import { Sheet } from '../ui/Sheet';
import { Home } from '../chat/Home';
import { Header } from '../chat/Header';
import { History } from '../chat/History';
import { Conversation, loadConversation } from '../chat/load';
import {
  ApiContext,
  createCache,
  useAppInfo,
  useKeyStatus,
  type Api,
} from './api';
import { useWorkspace } from './workspace';
import { useLiveSessions, useLiveTools } from './feeds';
import controls from '../ui/Controls.module.css';
import styles from './Savtill.module.css';

function Chat({ sessionId }: { sessionId: string }) {
  const [, loaded] = useReducer((n: number) => n + 1, 0);
  const [error, setError] = useState<unknown>();
  useEffect(() => {
    if (!Conversation) void loadConversation().then(loaded, setError);
  }, []);
  if (error) throw error;
  return Conversation ? <Conversation sessionId={sessionId} /> : <Header />;
}

class WindowBoundary extends Component<
  { children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? (
      <div className={styles.failure} role="alert">
        Savtill couldn’t open this view.
        <button
          className={controls.secondary}
          onClick={() => window.location.reload()}
        >
          Reload
        </button>
      </div>
    ) : (
      this.props.children
    );
  }
}

export function Savtill({ api }: { api: Api }) {
  const [cache] = useState(createCache);
  return (
    <WindowBoundary>
      <ApiContext value={api}>
        <QueryClientProvider client={cache}>
          <MotionConfig reducedMotion="user">
            <ArtworkDefs />
            <Launch />
          </MotionConfig>
        </QueryClientProvider>
      </ApiContext>
    </WindowBoundary>
  );
}

function Launch() {
  const info = useAppInfo();
  const key = useKeyStatus();
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (ready || !info.data?.ready || !key.data) return;
    const { open, navigate } = useWorkspace.getState();
    const previous = window.localStorage.getItem('session');
    const seen =
      !info.data.firstLaunch || window.sessionStorage.getItem('setupShown');
    if (previous) open(previous);
    else if (seen || key.data.source !== 'none') navigate('home');
    else {
      navigate('opening');
      window.sessionStorage.setItem('setupShown', '1');
    }
    setReady(true);
  }, [ready, info.data, key.data]);
  if (!ready) {
    if (key.isError || info.isError || info.data?.ready === false)
      return (
        <div role="alert" className={styles.failure}>
          Savtill couldn’t connect to the research engine.
          <button
            className={controls.secondary}
            onClick={() => {
              void info.refetch();
              void key.refetch();
            }}
          >
            Try again
          </button>
        </div>
      );
    return null;
  }
  return (
    <Workspace
      platform={info.data?.platform}
      hasDemo={!!info.data?.demos.length}
    />
  );
}

function Workspace({
  platform,
  hasDemo,
}: {
  platform?: string;
  hasDemo: boolean;
}) {
  const screen = useWorkspace((s) => s.screen);
  const id = useWorkspace((s) => s.sessionId);
  const show = useWorkspace((s) => s.show);
  const panel = useWorkspace((s) => s.panel);
  const navigate = useWorkspace((s) => s.navigate);
  const reduce = useReducedMotion();
  useLiveSessions();
  useLiveTools();
  useEffect(() => {
    if (screen === 'opening' || screen === 'setup' || panel) return;
    const onKey = (e: KeyboardEvent) => {
      if (
        !(e.metaKey || e.ctrlKey) ||
        e.isComposing ||
        e.repeat ||
        document.querySelector('[role=dialog]')
      )
        return;
      if (e.key.toLowerCase() === 'k') {
        e.preventDefault();
        show('history');
      }
      if (e.key.toLowerCase() === 'n') {
        e.preventDefault();
        navigate('home');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [screen, panel, navigate, show]);
  const close = () => show(null);
  return (
    <>
      <motion.main
        key={screen === 'opening' || screen === 'setup' ? screen : 'workspace'}
        data-platform={platform}
        className={styles.workspace}
        initial={
          reduce || screen === 'opening' ? false : { opacity: 0.15, y: 4 }
        }
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.24 }}
      >
        {screen === 'opening' ? (
          <Opening hasDemo={hasDemo} />
        ) : screen === 'setup' ? (
          <MediaSetup close={() => navigate('home')} />
        ) : screen === 'chat' && id ? (
          <Chat key={id} sessionId={id} />
        ) : (
          <>
            <Header hasDemo={hasDemo} />
            <Home />
          </>
        )}
      </motion.main>
      <AnimatePresence>
        {panel === 'history' && <History key="history" close={close} />}
        {panel === 'key' && (
          <Sheet key="key" title="SubQ API key" close={close}>
            <div className={styles.key}>
              <KeyForm onSaved={close} />
            </div>
          </Sheet>
        )}
        {(panel === 'media' ||
          panel === 'update' ||
          panel === 'youtube-update') && (
          <Sheet
            key="media"
            title="Media tools"
            close={close}
            hideTitle
            layout="tools"
          >
            <MediaSetup
              modal
              update={panel !== 'media'}
              target={panel === 'youtube-update' ? 'youtube' : 'media'}
              close={close}
            />
          </Sheet>
        )}
      </AnimatePresence>
    </>
  );
}
