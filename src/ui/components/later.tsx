import type { ComponentType } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { LoadError, LoadingState } from './Screen';

/** A part of the interface most learners never open. Its code comes when it is first shown; it is precached like the rest. */
export function later<P extends object>(load: () => Promise<ComponentType<P>>, { quiet = false }: { /** A dialog has no place of its own to say that it loads. */ quiet?: boolean } = {}) {
  let loaded: ComponentType<P> | null = null;
  return function Later(props: P) {
    const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>(loaded ? 'ready' : 'loading');
    useEffect(() => {
      if (loaded) return;
      load().then(
        (component) => {
          loaded = component;
          setStatus('ready');
        },
        (error: unknown) => {
          console.error(error);
          setStatus('failed');
        },
      );
    }, []);
    if (loaded && status === 'ready') {
      const Loaded = loaded;
      return <Loaded {...props} />;
    }
    if (quiet) return null;
    return status === 'failed' ? <LoadError onRetry={() => location.reload()} /> : <LoadingState />;
  };
}
