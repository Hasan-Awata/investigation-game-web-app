import { inspectLocation } from '@/services/api';
import { failure, type RetryMetadata } from '@/utils/Result';

const retryDelays = [300, 900] as const;

export function isTransientInspectionFailure({ status, kind }: RetryMetadata): boolean {
  return !kind && (status === undefined || status === 408 || (status >= 500 && status < 600));
}

function waitForRetry(delay: number, signal?: AbortSignal): Promise<void> {
  return new Promise(resolve => {
    if (signal?.aborted) {
      resolve();
      return;
    }

    const timer = setTimeout(finish, delay);
    signal?.addEventListener('abort', finish, { once: true });

    function finish() {
      clearTimeout(timer);
      signal?.removeEventListener('abort', finish);
      resolve();
    }
  });
}

export async function inspectLocationWithRetry(roomId: number, choiceId: number, signal?: AbortSignal) {
  for (let attempt = 0; ; attempt += 1) {
    if (signal?.aborted) return failure('Inspection cancelled.', undefined, { kind: 'cancelled' });

    const timeout = AbortSignal.timeout(8_000);
    const attemptSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
    const result = await inspectLocation(roomId, choiceId, attemptSignal);
    const delay = retryDelays[attempt];
    if (result.isSuccess || delay === undefined || !isTransientInspectionFailure(result)) return result;

    await waitForRetry(delay, signal);
  }
}
