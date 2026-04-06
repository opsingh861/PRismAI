import { createGracefulShutdownController, createLoggerOptions, createServiceLogger, createServiceMetrics, getActiveLogContext, getEnv, initTracing, shutdownTracing } from '@prismai/shared';
import Fastify from 'fastify';
import { createClient } from 'redis';
import { Pool } from 'pg';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
const MAX_RANGE_DAYS = 365;
const MAX_TOP_REPOS = 50;
const DEFAULT_TOP_REPOS = 10;
const DEFAULT_RANGE_HOURS = 24;
const DEFAULT_CACHE_TTL_SECONDS = 60;
const loadAnalyticsApiEnv = () => getEnv();
const iso = (value) => value.toISOString();
const isValidDate = (value) => !Number.isNaN(Date.parse(value));
const toNumber = (value) => Number(value ?? 0);
const normalizeRange = (query, reply) => {
    const now = new Date();
    const start = query.start ? new Date(query.start) : new Date(now.getTime() - DEFAULT_RANGE_HOURS * 60 * 60 * 1000);
    const end = query.end ? new Date(query.end) : now;
    if ((query.start && !isValidDate(query.start)) || (query.end && !isValidDate(query.end))) {
        void reply.code(400).send({ error: 'Invalid date range: start/end must be valid ISO-8601 values.' });
        return undefined;
    }
    if (start >= end) {
        void reply.code(400).send({ error: 'Invalid date range: start must be before end.' });
        return undefined;
    }
    const maxEnd = new Date(start.getTime() + MAX_RANGE_DAYS * 24 * 60 * 60 * 1000);
    if (end > maxEnd) {
        void reply
            .code(400)
            .send({ error: `Date range too large: max supported range is ${MAX_RANGE_DAYS} days.` });
        return undefined;
    }
    const bucket = query.bucket ?? 'hour';
    if (bucket !== 'hour' && bucket !== 'day') {
        void reply.code(400).send({ error: "Invalid bucket: expected 'hour' or 'day'." });
        return undefined;
    }
    const filters = {};
    if (query.repoId !== undefined) {
        if (!/^\d+$/.test(query.repoId)) {
            void reply.code(400).send({ error: 'Invalid repoId: expected a positive integer.' });
            return undefined;
        }
        const parsedRepoId = Number.parseInt(query.repoId, 10);
        if (!Number.isInteger(parsedRepoId) || parsedRepoId <= 0) {
            void reply.code(400).send({ error: 'Invalid repoId: expected a positive integer.' });
            return undefined;
        }
        filters.repoId = parsedRepoId;
    }
    if (query.repoOwner !== undefined) {
        const value = query.repoOwner.trim();
        if (value.length === 0) {
            void reply.code(400).send({ error: 'Invalid repoOwner: expected a non-empty string.' });
            return undefined;
        }
        filters.repoOwner = value;
    }
    if (query.repoName !== undefined) {
        const value = query.repoName.trim();
        if (value.length === 0) {
            void reply.code(400).send({ error: 'Invalid repoName: expected a non-empty string.' });
            return undefined;
        }
        filters.repoName = value;
    }
    return { start, end, bucket, filters };
};
const parseLimit = (limit, reply) => {
    if (limit === undefined) {
        return DEFAULT_TOP_REPOS;
    }
    if (!/^\d+$/.test(limit)) {
        void reply.code(400).send({ error: `Invalid limit: expected integer between 1 and ${MAX_TOP_REPOS}.` });
        return undefined;
    }
    const parsed = Number.parseInt(limit, 10);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > MAX_TOP_REPOS) {
        void reply.code(400).send({ error: `Invalid limit: expected integer between 1 and ${MAX_TOP_REPOS}.` });
        return undefined;
    }
    return parsed;
};
const buildWhereClause = (range, filters, timestampColumn) => {
    const clauses = [`${timestampColumn} >= $1`, `${timestampColumn} < $2`];
    const params = [range.start, range.end];
    if (filters.repoId !== undefined) {
        params.push(filters.repoId);
        clauses.push(`repo_id = $${params.length}`);
    }
    if (filters.repoOwner !== undefined) {
        params.push(filters.repoOwner);
        clauses.push(`repo_owner = $${params.length}`);
    }
    if (filters.repoName !== undefined) {
        params.push(filters.repoName);
        clauses.push(`repo_name = $${params.length}`);
    }
    return {
        whereSql: `WHERE ${clauses.join(' AND ')}`,
        params
    };
};
const shiftParamIndexes = (sql, offset) => sql.replace(/\$(\d+)/g, (_match, indexValue) => `$${Number(indexValue) + offset}`);
const createCacheKey = (route, query) => {
    const entries = Object.entries(query)
        .filter(([, value]) => value !== undefined)
        .sort(([a], [b]) => a.localeCompare(b));
    const normalized = JSON.stringify(entries);
    return `analytics-api:${route}:${normalized}`;
};
const getCachedJson = async (redis, key) => {
    if (!redis) {
        return null;
    }
    const cached = await redis.get(key);
    if (!cached) {
        return null;
    }
    try {
        return JSON.parse(cached);
    }
    catch {
        return null;
    }
};
const setCachedJson = async (redis, key, ttlSeconds, payload) => {
    if (!redis) {
        return;
    }
    await redis.set(key, JSON.stringify(payload), { EX: ttlSeconds });
};
const buildMeta = (range) => ({
    start: iso(range.start),
    end: iso(range.end),
    bucket: range.bucket,
    filters: range.filters,
    generatedAt: iso(new Date())
});
const queryRows = async (pool, sql, values) => {
    const result = await pool.query(sql, values);
    return result.rows;
};
export const createAnalyticsApi = async () => {
    const env = loadAnalyticsApiEnv();
    const metrics = createServiceMetrics('analytics_api');
    const app = Fastify({
        logger: createLoggerOptions('analytics_api', env.LOG_LEVEL)
    });
    const pool = new Pool({
        connectionString: env.DATABASE_URL,
        ssl: env.TIMESCALE_SSL ? { rejectUnauthorized: false } : undefined
    });
    const redisCacheTtl = Math.max(5, Math.min(env.CACHE_TTL_SECONDS, DEFAULT_CACHE_TTL_SECONDS));
    let redis = null;
    try {
        const client = createClient({ url: env.REDIS_URL });
        client.on('error', (error) => {
            app.log.warn({ err: error }, 'Redis client error');
        });
        await client.connect();
        redis = client;
    }
    catch (error) {
        app.log.warn({ err: error }, 'Redis unavailable, continuing without cache');
    }
    app.get('/api/analytics/summary', async (request, reply) => {
        const range = normalizeRange(request.query, reply);
        if (!range) {
            return;
        }
        const cacheKey = createCacheKey('summary', request.query);
        const cached = await getCachedJson(redis, cacheKey);
        if (cached) {
            return reply.send(cached);
        }
        const where = buildWhereClause(range, range.filters, 'bucket');
        const rows = await queryRows(pool, `
          SELECT
            COALESCE(SUM(volume_events), 0)::TEXT AS total_events,
            COALESCE(SUM(reviews_completed), 0)::TEXT AS reviews_completed,
            COALESCE(SUM(issues_found), 0)::TEXT AS issues_found,
            AVG(avg_latency_ms) AS avg_latency_ms,
            MAX(max_latency_ms) AS max_latency_ms,
            COALESCE(SUM(cache_hits), 0)::TEXT AS cache_hits,
            COALESCE(SUM(cache_misses), 0)::TEXT AS cache_misses
          FROM repo_stats
          ${where.whereSql}
        `, where.params);
        const row = rows[0];
        const cacheHits = toNumber(row.cache_hits);
        const cacheMisses = toNumber(row.cache_misses);
        const totalCacheEvents = cacheHits + cacheMisses;
        const response = {
            meta: buildMeta(range),
            data: {
                totalEvents: toNumber(row.total_events),
                reviewsCompleted: toNumber(row.reviews_completed),
                issuesFound: toNumber(row.issues_found),
                avgLatencyMs: row.avg_latency_ms === null ? null : Number(row.avg_latency_ms),
                maxLatencyMs: row.max_latency_ms === null ? null : Number(row.max_latency_ms),
                cacheHitRate: totalCacheEvents === 0 ? null : cacheHits / totalCacheEvents
            }
        };
        await setCachedJson(redis, cacheKey, redisCacheTtl, response);
        return reply.send(response);
    });
    app.get('/api/analytics/volume', async (request, reply) => {
        const range = normalizeRange(request.query, reply);
        if (!range) {
            return;
        }
        const where = buildWhereClause(range, range.filters, 'bucket');
        const params = [range.bucket, ...where.params];
        const rows = await queryRows(pool, `
          SELECT
            date_trunc($1::TEXT, bucket) AS bucket,
            COALESCE(SUM(volume_events), 0)::TEXT AS volume_events
          FROM repo_stats
          ${shiftParamIndexes(where.whereSql, 1)}
          GROUP BY 1
          ORDER BY 1 ASC
        `, params);
        return reply.send({
            meta: buildMeta(range),
            data: rows.map((row) => ({
                bucket: iso(new Date(row.bucket)),
                volumeEvents: toNumber(row.volume_events)
            }))
        });
    });
    app.get('/api/analytics/issues', async (request, reply) => {
        const range = normalizeRange(request.query, reply);
        if (!range) {
            return;
        }
        const where = buildWhereClause(range, range.filters, 'bucket');
        const params = [range.bucket, ...where.params];
        const rows = await queryRows(pool, `
          SELECT
            date_trunc($1::TEXT, bucket) AS bucket,
            COALESCE(SUM(issues_found), 0)::TEXT AS issues_found
          FROM repo_stats
          ${shiftParamIndexes(where.whereSql, 1)}
          GROUP BY 1
          ORDER BY 1 ASC
        `, params);
        return reply.send({
            meta: buildMeta(range),
            data: rows.map((row) => ({
                bucket: iso(new Date(row.bucket)),
                issuesFound: toNumber(row.issues_found)
            }))
        });
    });
    app.get('/api/analytics/latency', async (request, reply) => {
        const range = normalizeRange(request.query, reply);
        if (!range) {
            return;
        }
        const where = buildWhereClause(range, range.filters, 'event_time');
        const params = [range.bucket, ...where.params];
        const rows = await queryRows(pool, `
          SELECT
            date_trunc($1::TEXT, event_time) AS bucket,
            AVG(latency_ms) AS avg_latency_ms,
            percentile_cont(0.5) WITHIN GROUP (ORDER BY latency_ms) AS p50_latency_ms,
            percentile_cont(0.95) WITHIN GROUP (ORDER BY latency_ms) AS p95_latency_ms,
            MAX(latency_ms) AS max_latency_ms
          FROM review_events
          ${shiftParamIndexes(where.whereSql, 1)}
            AND latency_ms IS NOT NULL
          GROUP BY 1
          ORDER BY 1 ASC
        `, params);
        return reply.send({
            meta: buildMeta(range),
            data: rows.map((row) => ({
                bucket: iso(new Date(row.bucket)),
                avgLatencyMs: row.avg_latency_ms === null ? null : Number(row.avg_latency_ms),
                p50LatencyMs: row.p50_latency_ms === null ? null : Number(row.p50_latency_ms),
                p95LatencyMs: row.p95_latency_ms === null ? null : Number(row.p95_latency_ms),
                maxLatencyMs: row.max_latency_ms === null ? null : Number(row.max_latency_ms)
            }))
        });
    });
    app.get('/api/analytics/repos/top', async (request, reply) => {
        const range = normalizeRange(request.query, reply);
        if (!range) {
            return;
        }
        const limit = parseLimit(request.query.limit, reply);
        if (limit === undefined) {
            return;
        }
        const metric = request.query.metric ?? 'volume';
        if (metric !== 'volume' && metric !== 'issues' && metric !== 'latency') {
            return reply
                .code(400)
                .send({ error: "Invalid metric: expected one of 'volume', 'issues', 'latency'." });
        }
        const cacheKey = createCacheKey('repos-top', request.query);
        const cached = await getCachedJson(redis, cacheKey);
        if (cached) {
            return reply.send(cached);
        }
        const where = buildWhereClause(range, range.filters, 'bucket');
        const metricOrderBy = metric === 'issues'
            ? 'SUM(issues_found) DESC'
            : metric === 'latency'
                ? 'AVG(avg_latency_ms) DESC NULLS LAST'
                : 'SUM(volume_events) DESC';
        const rows = await queryRows(pool, `
          SELECT
            repo_id::TEXT,
            repo_owner,
            repo_name,
            COALESCE(SUM(volume_events), 0)::TEXT AS volume_events,
            COALESCE(SUM(reviews_completed), 0)::TEXT AS reviews_completed,
            COALESCE(SUM(issues_found), 0)::TEXT AS issues_found,
            AVG(avg_latency_ms) AS avg_latency_ms,
            COALESCE(SUM(cache_hits), 0)::TEXT AS cache_hits,
            COALESCE(SUM(cache_misses), 0)::TEXT AS cache_misses
          FROM repo_stats
          ${where.whereSql}
          GROUP BY repo_id, repo_owner, repo_name
          ORDER BY ${metricOrderBy}
          LIMIT $${where.params.length + 1}
        `, [...where.params, limit]);
        const response = {
            meta: {
                ...buildMeta(range),
                limit,
                metric
            },
            data: rows.map((row) => {
                const cacheHits = toNumber(row.cache_hits);
                const cacheMisses = toNumber(row.cache_misses);
                const cacheTotal = cacheHits + cacheMisses;
                return {
                    repoId: toNumber(row.repo_id),
                    repoOwner: row.repo_owner,
                    repoName: row.repo_name,
                    volumeEvents: toNumber(row.volume_events),
                    reviewsCompleted: toNumber(row.reviews_completed),
                    issuesFound: toNumber(row.issues_found),
                    avgLatencyMs: row.avg_latency_ms === null ? null : Number(row.avg_latency_ms),
                    cacheHitRate: cacheTotal === 0 ? null : cacheHits / cacheTotal
                };
            })
        };
        await setCachedJson(redis, cacheKey, redisCacheTtl, response);
        return reply.send(response);
    });
    app.get('/api/analytics/cache-hit-rate', async (request, reply) => {
        const range = normalizeRange(request.query, reply);
        if (!range) {
            return;
        }
        const where = buildWhereClause(range, range.filters, 'bucket');
        const params = [range.bucket, ...where.params];
        const rows = await queryRows(pool, `
          SELECT
            date_trunc($1::TEXT, bucket) AS bucket,
            COALESCE(SUM(cache_hits), 0)::TEXT AS cache_hits,
            COALESCE(SUM(cache_misses), 0)::TEXT AS cache_misses
          FROM repo_stats
          ${shiftParamIndexes(where.whereSql, 1)}
          GROUP BY 1
          ORDER BY 1 ASC
        `, params);
        return reply.send({
            meta: buildMeta(range),
            data: rows.map((row) => {
                const cacheHits = toNumber(row.cache_hits);
                const cacheMisses = toNumber(row.cache_misses);
                const total = cacheHits + cacheMisses;
                return {
                    bucket: iso(new Date(row.bucket)),
                    cacheHits,
                    cacheMisses,
                    hitRate: total === 0 ? null : cacheHits / total
                };
            })
        });
    });
    app.get('/health', async () => ({ ok: true }));
    app.get('/metrics', async (_request, reply) => {
        const payload = await metrics.getMetricsPayload();
        return reply.header('Content-Type', payload.contentType).send(payload.body);
    });
    app.addHook('onClose', async () => {
        await pool.end();
        if (redis) {
            await redis.quit();
        }
    });
    return app;
};
export const startAnalyticsApi = async () => {
    const env = loadAnalyticsApiEnv();
    const app = await createAnalyticsApi();
    await app.listen({ port: env.ANALYTICS_API_PORT, host: '0.0.0.0' });
};
const isDirectExecution = process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectExecution) {
    const logger = createServiceLogger('analytics_api');
    const start = async () => {
        await initTracing({ serviceName: 'analytics-api' });
        const env = loadAnalyticsApiEnv();
        const app = await createAnalyticsApi();
        const shutdownController = createGracefulShutdownController({
            serviceName: 'analytics-api',
            onShutdown: async () => {
                const results = await Promise.allSettled([app.close(), shutdownTracing()]);
                for (const result of results) {
                    if (result.status === 'rejected') {
                        logger.error({ ...getActiveLogContext(), err: result.reason }, 'Shutdown step failed');
                    }
                }
            }
        });
        shutdownController.bindSignals();
        try {
            await app.listen({ port: env.ANALYTICS_API_PORT, host: '0.0.0.0' });
        }
        catch (error) {
            await shutdownController.shutdown();
            throw error;
        }
    };
    start().catch((error) => {
        logger.error({ ...getActiveLogContext(), err: error }, 'Analytics API failed');
        process.exitCode = 1;
    });
}
export { loadAnalyticsApiEnv };
