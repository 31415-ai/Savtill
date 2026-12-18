import controls from './Controls.module.css';

export function LoadError({
  what,
  onRetry,
  className = '',
}: {
  what: string;
  onRetry: () => void;
  className?: string;
}) {
  return (
    <p role="alert" className={`${controls.loadError} ${className}`}>
      Couldn’t load {what}.
      <button type="button" className={controls.textButton} onClick={onRetry}>
        Try again
      </button>
    </p>
  );
}
