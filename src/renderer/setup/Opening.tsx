import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { OpeningArt } from '../graphics/OpeningArt';
import { useAction, useApi, useKeyStatus } from '../app/api';
import { useWorkspace } from '../app/workspace';
import { useTools } from '../app/feeds';
import { refreshSession } from '../app/queries';
import { Icon, IconButton } from '../ui/Icon';
import controls from '../ui/Controls.module.css';
import styles from './Opening.module.css';

export function KeyForm({
  onBack,
  onSaved,
}: {
  onBack?: () => void;
  onSaved: () => void;
}) {
  const api = useApi();
  const cache = useQueryClient();
  const key = useKeyStatus();
  const [value, setValue] = useState('');
  const [visible, setVisible] = useState(false);
  const action = useAction();
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);
  useEffect(() => {
    if (!visible) return;
    const hide = () => setVisible(false);
    window.addEventListener('blur', hide);
    document.addEventListener('visibilitychange', hide);
    return () => {
      window.removeEventListener('blur', hide);
      document.removeEventListener('visibilitychange', hide);
    };
  }, [visible]);

  return (
    <form
      autoComplete="off"
      className={styles.form}
      onSubmit={(event) => {
        event.preventDefault();
        if (!value.trim()) return;
        void action.run(async () => {
          const status = await api.keys.set.mutate({
            value: value.trim(),
          });
          setValue('');
          cache.setQueryData(['keyStatus'], status);
          onSaved();
        });
      }}
      onKeyDown={(event) => {
        if (onBack && event.key === 'Escape' && !action.pending) {
          event.stopPropagation();
          onBack();
        }
      }}
    >
      <div className={`${controls.writer} ${styles.keyRow}`}>
        {onBack && (
          <IconButton
            icon="prev"
            label="Back"
            disabled={action.pending}
            onClick={onBack}
          />
        )}
        <input
          ref={input}
          value={value}
          type={visible ? 'text' : 'password'}
          onChange={(e) => {
            setValue(e.target.value);
            action.clear();
          }}
          aria-label="SubQ API key"
          placeholder="Paste your SubQ API key"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={8192}
          disabled={action.pending}
        />
        {value && (
          <IconButton
            icon={visible ? 'hide' : 'reveal'}
            label="Hold to show key"
            aria-pressed={visible}
            onPointerDown={(e) => {
              if (e.button === 0) {
                e.currentTarget.setPointerCapture(e.pointerId);
                setVisible(true);
              }
            }}
            onLostPointerCapture={() => setVisible(false)}
            onPointerUp={() => setVisible(false)}
            onBlur={() => setVisible(false)}
            onKeyDown={(e) => {
              if (e.key === ' ' || e.key === 'Enter') {
                e.preventDefault();
                setVisible(true);
              }
            }}
            onKeyUp={() => setVisible(false)}
          />
        )}
        <button
          className={controls.send}
          aria-label="Continue with API key"
          title="Continue"
          disabled={action.pending || !value.trim()}
        >
          <Icon name="forward" size={20} />
        </button>
      </div>
      {value && key.data?.canRemember === false && (
        <p className={styles.hint}>
          Keyring unavailable. This key lasts until you quit.
        </p>
      )}
      {action.error && (
        <p role="alert" className={controls.error}>
          {action.error}
        </p>
      )}
    </form>
  );
}

export function useDemo() {
  const api = useApi();
  const cache = useQueryClient();
  const open = useWorkspace((s) => s.open);
  const action = useAction();
  function start(demoId?: string) {
    return action.run(async () => {
      const { sessionId } = await api.runs.create.mutate({
        mode: 'demo',
        fileIds: [],
        text: '',
        commandId: crypto.randomUUID(),
        ...(demoId ? { demoId } : {}),
      });
      refreshSession(cache, sessionId);
      open(sessionId);
    });
  }
  return { start, pending: action.pending, error: action.error };
}

export function Opening({ hasDemo }: { hasDemo: boolean }) {
  const [enterKey, setEnterKey] = useState(false);
  const keyButton = useRef<HTMLButtonElement>(null);
  const startDemo = useDemo();
  const navigate = useWorkspace((s) => s.navigate);
  const tools = useTools();

  return (
    <section
      className={`${styles.entry} ${controls.scroll}`}
      aria-labelledby="welcome-title"
    >
      <div className={styles.opening}>
        <h1 id="welcome-title">
          <span className={controls.srOnly}>Savtill</span>
          <OpeningArt className={styles.art} />
        </h1>
        <p className={styles.line}>
          Research with <span>SubQ Savant 1.4</span>
        </p>
        <div className={styles.access}>
          {enterKey ? (
            <KeyForm
              onBack={() => {
                setEnterKey(false);
                requestAnimationFrame(() => keyButton.current?.focus());
              }}
              onSaved={() =>
                navigate(
                  tools.data?.capabilities.transcribe.ready &&
                    tools.data.capabilities.youtube.ready
                    ? 'home'
                    : 'setup',
                )
              }
            />
          ) : (
            <div className={styles.choices}>
              <button
                className={controls.primary}
                ref={keyButton}
                onClick={() => setEnterKey(true)}
                disabled={startDemo.pending}
              >
                <Icon name="key" /> Use API key
              </button>
              {hasDemo && (
                <button
                  className={controls.secondary}
                  disabled={startDemo.pending}
                  onClick={() => void startDemo.start()}
                >
                  <Icon name="play" />
                  Watch demo
                </button>
              )}
            </div>
          )}
          {startDemo.error && (
            <p role="alert" className={controls.error}>
              {startDemo.error}
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
