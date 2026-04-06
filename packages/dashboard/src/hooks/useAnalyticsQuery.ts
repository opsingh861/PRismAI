import { useCallback, useEffect, useRef, useState } from 'react';
import type { AnalyticsQuery, ApiEnvelope } from '../api/types';

const POLL_INTERVAL_MS = 30_000;

type UseAnalyticsQueryOptions<TData> = {
  fetcher: (query: AnalyticsQuery) => Promise<ApiEnvelope<TData>>;
  initialData: TData;
  query: AnalyticsQuery;
};

type UseAnalyticsQueryResult<TData> = {
  data: TData;
  error: string | null;
  isRefreshing: boolean;
  lastUpdated: Date | null;
  loading: boolean;
  refetch: () => Promise<void>;
};

const toErrorMessage = (error: unknown): string => {
  if (error instanceof Error) {
    return error.message;
  }
  return 'Unexpected analytics error';
};

export const useAnalyticsQuery = <TData>({
  fetcher,
  initialData,
  query
}: UseAnalyticsQueryOptions<TData>): UseAnalyticsQueryResult<TData> => {
  const [data, setData] = useState<TData>(initialData);
  const [loading, setLoading] = useState<boolean>(true);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const requestIdRef = useRef(0);
  const isMountedRef = useRef(true);

  const execute = useCallback(
    async (mode: 'initial' | 'refresh') => {
      const requestId = ++requestIdRef.current;
      if (mode === 'initial') {
        setLoading(true);
      } else {
        setIsRefreshing(true);
      }
      setError(null);

      try {
        const response = await fetcher(query);
        if (!isMountedRef.current || requestId !== requestIdRef.current) {
          return;
        }
        setData(response.data);
        setLastUpdated(new Date());
      } catch (requestError) {
        if (!isMountedRef.current || requestId !== requestIdRef.current) {
          return;
        }
        setError(toErrorMessage(requestError));
      } finally {
        if (!isMountedRef.current || requestId !== requestIdRef.current) {
          return;
        }
        if (mode === 'initial') {
          setLoading(false);
        } else {
          setIsRefreshing(false);
        }
      }
    },
    [fetcher, query]
  );

  useEffect(() => {
    isMountedRef.current = true;
    void execute('initial');
    const timerId = window.setInterval(() => {
      void execute('refresh');
    }, POLL_INTERVAL_MS);

    return () => {
      isMountedRef.current = false;
      window.clearInterval(timerId);
    };
  }, [execute]);

  const refetch = useCallback(async () => {
    await execute('initial');
  }, [execute]);

  return {
    data,
    loading,
    isRefreshing,
    error,
    lastUpdated,
    refetch
  };
};
