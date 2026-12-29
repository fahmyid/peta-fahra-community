import { createServer } from 'node:http';
import { createHash, randomUUID } from 'node:crypto';
import { Queue, Worker, type Job } from 'bullmq';
import { Redis } from 'ioredis';

type JobStatus = 'queued' | 'running' | 'done' | 'failed';

type QueueJob = {
  id: string;
  queue: string;
  status: JobStatus;
  payload: Record<string, unknown>;
  createdAt: string;
  startedAt?: string;
  finishedAt?: string;
  result?: unknown;
  error?: string;
  attempts: number;
};

type Body = {
  queue?: string;
  payload?: Record<string, unknown>;
};

export const queues = [
  'export-render',
  'thumbnail-render',
  'attachment-processing',
  'backup',
  'retention-purge',
  'notification',
  'document-compaction',
] as const;

const HOST = process.env.WORKER_HOST ?? '127.0.0.1';
const PORT = Number(process.env.WORKER_PORT ?? '3700');
const HOSTNAME_FOR_LOG = `http://${HOST}:${PORT}`;
const enabledQueues = new Set<string>(queues);
const jobs = new Map<string, QueueJob>();
const startedAt = new Date().toISOString();
const redisUrl = process.env.REDIS_URL?.trim();
const inMemoryAllowed = process.env.WORKER_ALLOW_IN_MEMORY === '1' || process.env.NODE_ENV !== 'production';
const redisConnection = redisUrl ? new Redis(redisUrl, { maxRetriesPerRequest: null }) : null;
const redisQueues = new Map<string, Queue>();
const redisWorkers = new Map<string, Worker>();
const completionWaiters = new Map<string, (job: QueueJob) => void>();
const MAX_BODY_BYTES = Number(process.env.WORKER_MAX_BODY_BYTES ?? 1_048_576);
const JOB_STATE_PREFIX = process.env.WORKER_JOB_STATE_PREFIX ?? 'peta:worker:job:';
let redisReady = false;
let redisError: string | undefined;

function createResponse(statusCode: number, payload: unknown): string {
  return JSON.stringify(payload, null, 2) + '\n';
}

function nowIso(): string {
  return new Date().toISOString();
}

function listJobs(statusFilter?: JobStatus) {
  const values = [...jobs.values()];
  const filtered = statusFilter ? values.filter((job) => job.status === statusFilter) : values;
  filtered.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  return filtered.slice(-200);
}

function readJsonBody(request: import('node:http').IncomingMessage): Promise<Body | null> {
  return new Promise((resolve) => {
    let raw = '';
    let size = 0;
    let oversized = false;
    request.on('data', (chunk) => {
      size += Buffer.byteLength(chunk);
      if (size > MAX_BODY_BYTES) {
        oversized = true;
        return;
      }
      raw += chunk.toString('utf8');
    });
    request.on('end', () => {
      if (oversized) {
        resolve(null);
        return;
      }
      if (!raw.trim()) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(raw) as Body;
        resolve(parsed);
      } catch {
        resolve({});
      }
    });
  });
}

function persistJobRecord(job: QueueJob): void {
  if (!redisConnection || !redisReady) return;
  void redisConnection.set(`${JOB_STATE_PREFIX}${job.id}`, JSON.stringify(job), 'EX', 60 * 60 * 24 * 30).catch((error) => {
    redisError = error instanceof Error ? error.message : String(error);
  });
}

async function hydratePersistedJobs(): Promise<void> {
  if (!redisConnection || !redisReady) return;
  try {
    const keys = await redisConnection.keys(`${JOB_STATE_PREFIX}*`);
    if (keys.length === 0) return;
    const records = await redisConnection.mget(keys);
    for (const raw of records) {
      if (!raw) continue;
      try {
        const job = JSON.parse(raw) as QueueJob;
        if (job?.id && enabledQueues.has(job.queue) && !jobs.has(job.id)) jobs.set(job.id, job);
      } catch {
        // Ignore malformed state; the queue remains the source of truth.
      }
    }
  } catch (error) {
    redisError = error instanceof Error ? error.message : String(error);
  }
}

async function loadPersistedJob(id: string): Promise<QueueJob | undefined> {
  if (!redisConnection || !redisReady) return undefined;
  const raw = await redisConnection.get(`${JOB_STATE_PREFIX}${id}`);
  if (!raw) return undefined;
  try {
    const job = JSON.parse(raw) as QueueJob;
    if (job?.id && enabledQueues.has(job.queue)) {
      jobs.set(job.id, job);
      return job;
    }
  } catch {
    // Ignore malformed state.
  }
  return undefined;
}

function createJobRecord(queue: string, payload: Record<string, unknown>): QueueJob {
  const id = randomUUID();
  return {
    id,
    queue,
    payload,
    status: 'queued',
    createdAt: nowIso(),
    attempts: 0,
  };
}

function transition(job: QueueJob, status: JobStatus, fields: Partial<QueueJob> = {}) {
  const updated: QueueJob = {
    ...job,
    status,
    ...fields,
  };
  jobs.set(job.id, updated);
  persistJobRecord(updated);
  return updated;
}

if (redisConnection) {
  redisConnection.on('ready', () => { redisReady = true; redisError = undefined; void hydratePersistedJobs(); });
  redisConnection.on('error', (error) => { redisReady = false; redisError = error instanceof Error ? error.message : String(error); });
  for (const queueName of queues) {
    const queue = new Queue(queueName, { connection: redisConnection, defaultJobOptions: { attempts: 3, backoff: { type: 'exponential', delay: 250 }, removeOnComplete: 1000, removeOnFail: 1000 } });
    redisQueues.set(queueName, queue);
    const worker = new Worker(queueName, async (bullJob: Job<Record<string, unknown>>) => {
      const existing = jobs.get(bullJob.id!);
      const record = existing ?? {
        id: bullJob.id!, queue: queueName, payload: bullJob.data ?? {}, status: 'queued' as JobStatus,
        createdAt: nowIso(), attempts: 0,
      };
      if (!existing) jobs.set(record.id, record);
      transition(record, 'running', { startedAt: record.startedAt ?? nowIso(), attempts: bullJob.attemptsMade + 1 });
      // Queue handlers are deliberately explicit. Until a queue has a real artifact
      // handler, fail it instead of reporting a false successful completion.
      throw new Error(`Queue handler not implemented: ${queueName}`);
    }, { connection: redisConnection, concurrency: Number(process.env.WORKER_CONCURRENCY ?? '4') });
    worker.on('completed', (bullJob) => {
      const record = bullJob?.id ? jobs.get(bullJob.id) : undefined; if (!record) return;
      const updated = transition(record, 'done', { finishedAt: nowIso(), result: bullJob.returnvalue, attempts: bullJob.attemptsMade });
      completionWaiters.get(record.id)?.(updated); completionWaiters.delete(record.id);
    });
    worker.on('failed', (bullJob, error) => {
      if (!bullJob?.id) return; const record = jobs.get(bullJob.id); if (!record) return;
      const final = bullJob.attemptsMade >= (bullJob.opts.attempts ?? 3);
      const updated = transition(record, final ? 'failed' : 'queued', final ? { finishedAt: nowIso(), error: error.message, attempts: bullJob.attemptsMade } : { attempts: bullJob.attemptsMade });
      if (final) { completionWaiters.get(record.id)?.(updated); completionWaiters.delete(record.id); }
    });
    redisWorkers.set(queueName, worker);
  }
}

function runWorkerLike(job: QueueJob): Promise<QueueJob> {
  return Promise.resolve(transition(job, 'failed', {
    finishedAt: nowIso(),
    error: 'Durable Redis queue is required for job execution',
  }));
}

async function handleQueueJob(queue: string, payload: Record<string, unknown>): Promise<QueueJob> {
  const job = createJobRecord(queue, payload);
  jobs.set(job.id, job);
  persistJobRecord(job);
  if (redisUrl) {
    const queueClient = redisQueues.get(queue);
    if (!queueClient) return transition(job, 'failed', { finishedAt: nowIso(), error: 'Redis queue is not configured' });
    const completion = new Promise<QueueJob>((resolve) => {
      completionWaiters.set(job.id, resolve);
      setTimeout(() => { if (completionWaiters.delete(job.id)) resolve(jobs.get(job.id) ?? job); }, 5000);
    });
    await queueClient.add(queue, payload, { jobId: job.id });
    return await completion;
  }
  if (!inMemoryAllowed) {
    return transition(job, 'failed', { finishedAt: nowIso(), error: 'Durable Redis queue is required' });
  }
  try {
    const result = await runWorkerLike(job);
    return result;
  } catch (error) {
    const message = error instanceof Error ? error.message : 'unknown worker failure';
    return transition(job, 'failed', { finishedAt: nowIso(), error: message, attempts: job.attempts + 1 });
  }
}

function workerManifest() {
  return {
    ok: redisUrl ? redisReady : inMemoryAllowed,
    service: 'peta-worker',
    startedAt,
    hostname: HOST,
    port: PORT,
    queueCount: queues.length,
    queues: [...queues],
    backend: redisUrl ? (redisReady ? 'bullmq-redis' : 'bullmq-redis-unavailable') : (inMemoryAllowed ? 'in-memory-dev' : 'durable-backend-required'),
    redis: { configured: Boolean(redisUrl), ready: redisReady, error: redisError },
    memoryUsageMb: Math.round(process.memoryUsage().rss / 1024 / 1024),
    jobs: {
      total: jobs.size,
      queued: listJobs('queued').length,
      running: listJobs('running').length,
      done: listJobs('done').length,
      failed: listJobs('failed').length,
    },
  };
}

function parseJobQueue(value: string | undefined): string | null {
  if (!value) return null;
  const normalized = value.trim();
  return enabledQueues.has(normalized) ? normalized : null;
}

function parseBodyAsJob(body: Body) {
  const queue = parseJobQueue(body.queue);
  const payload = body.payload ?? {};
  if (!queue) {
    return { ok: false, error: `queue is required and must be one of: ${queues.join(', ')}` };
  }
  return { ok: true, queue, payload: payload as Record<string, unknown> };
}

const server = createServer(async (request, response) => {
  const requestId = createHash('sha1').update(`${Date.now()}-${request.socket.remoteAddress}`).digest('hex').slice(0, 12);
  response.setHeader('content-type', 'application/json; charset=utf-8');
  response.setHeader('x-request-id', requestId);

  const url = new URL(request.url ?? '/', `http://${request.headers.host ?? HOSTNAME_FOR_LOG}`);
  if (url.pathname === '/health/live') {
    response.statusCode = 200;
    response.end(createResponse(200, { ok: true, service: 'peta-worker', status: 'healthy', requestId, now: nowIso() }));
    return;
  }

  if (url.pathname === '/health/ready') {
    const ready = redisUrl ? redisReady : inMemoryAllowed;
    response.statusCode = ready ? 200 : 503;
    response.end(
      createResponse(response.statusCode, {
        ...workerManifest(),
        requestId,
        status: ready ? 'ready' : 'degraded',
      })
    );
    return;
  }

  if (url.pathname === '/jobs' && request.method === 'GET') {
    const statusFilter = (url.searchParams.get('status') ?? undefined) as JobStatus | undefined;
    response.statusCode = 200;
    response.end(createResponse(200, { ok: true, jobs: listJobs(statusFilter), requestId }));
    return;
  }

  if (url.pathname === '/jobs' && request.method === 'POST') {
    const body = await readJsonBody(request);
    if (body === null) {
      response.statusCode = 413;
      response.end(createResponse(413, { ok: false, error: 'Request body too large', requestId }));
      return;
    }
    const parsed = parseBodyAsJob(body);
    if (!parsed.ok || !parsed.queue) {
      response.statusCode = 400;
      response.end(createResponse(400, { ok: false, error: parsed.error, requestId }));
      return;
    }
    if (redisUrl && !redisReady) {
      response.statusCode = 503;
      response.end(createResponse(503, { ok: false, error: 'Durable queue is unavailable', requestId }));
      return;
    }
    let job: QueueJob;
    try {
      job = await handleQueueJob(parsed.queue, parsed.payload);
    } catch (error) {
      response.statusCode = 503;
      response.end(createResponse(503, { ok: false, error: 'Job could not be queued', requestId }));
      return;
    }
    response.statusCode = 200;
    response.end(createResponse(200, { ok: true, requestId, job }));
    return;
  }

  if (url.pathname.startsWith('/jobs/')) {
    const id = url.pathname.replace('/jobs/', '');
    if (!id) {
      response.statusCode = 404;
      response.end(createResponse(404, { ok: false, error: 'Job id required', requestId }));
      return;
    }
    const job = jobs.get(id) ?? await loadPersistedJob(id);
    if (!job) {
      response.statusCode = 404;
      response.end(createResponse(404, { ok: false, error: `Job not found: ${id}`, requestId }));
      return;
    }
    response.statusCode = 200;
    response.end(createResponse(200, { ok: true, requestId, job }));
    return;
  }

  response.statusCode = 404;
  response.end(createResponse(404, { ok: false, error: 'Not found', requestId }));
});

server.listen(PORT, HOST, () => {
  console.log(`Peta worker contract loaded: ${queues.join(', ')}`);
  console.log(`Peta worker service listening on ${HOST}:${PORT}`);
});

process.on('SIGINT', () => {
  console.log('Shutting down worker...');
  void Promise.all([...redisWorkers.values()].map((worker) => worker.close()));
  void redisConnection?.quit();
  server.close();
});

process.on('SIGTERM', () => {
  console.log('Shutting down worker...');
  void Promise.all([...redisWorkers.values()].map((worker) => worker.close()));
  void redisConnection?.quit();
  server.close();
});
