type ShutdownSignal = 'SIGINT' | 'SIGTERM';

export interface GracefulShutdownController {
  shutdown: () => Promise<void>;
  bindSignals: () => void;
}

export interface CreateGracefulShutdownControllerOptions {
  serviceName: string;
  onShutdown: () => Promise<void>;
}

const SIGNALS: ShutdownSignal[] = ['SIGINT', 'SIGTERM'];

export const createGracefulShutdownController = (
  options: CreateGracefulShutdownControllerOptions
): GracefulShutdownController => {
  let shutdownPromise: Promise<void> | null = null;
  let signalHandlersBound = false;

  const shutdown = async (): Promise<void> => {
    if (shutdownPromise) {
      return shutdownPromise;
    }

    shutdownPromise = (async () => {
      try {
        await options.onShutdown();
      } catch (error: unknown) {
        process.exitCode = 1;
        process.stderr.write(
          `[${options.serviceName}] graceful shutdown failed: ${
            error instanceof Error ? error.message : String(error)
          }\n`
        );
      }
    })();

    return shutdownPromise;
  };

  const bindSignals = (): void => {
    if (signalHandlersBound) {
      return;
    }
    signalHandlersBound = true;

    for (const signal of SIGNALS) {
      process.once(signal, () => {
        void shutdown().finally(() => {
          process.exit(process.exitCode ?? 0);
        });
      });
    }
  };

  return {
    shutdown,
    bindSignals
  };
};
