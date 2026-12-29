// Adaptive, bounded batch conversion queue (pure logic, no React/DOM dependency).
// Supports per-job cancellation, pause/resume, retry-failed, adaptive concurrency,
// conflict-free output naming, and honest run summaries.

export function resolveConflictName(name, usedNames) {
  const taken = usedNames instanceof Set ? usedNames : new Set(usedNames || []);
  if (!taken.has(name)) return name;
  const match = /^(.*?)(\.[^./\\]+)?$/.exec(name);
  const stem = match?.[1] || name;
  const ext = match?.[2] || '';
  let index = 1;
  let candidate = `${stem} (${index})${ext}`;
  while (taken.has(candidate)) {
    index += 1;
    candidate = `${stem} (${index})${ext}`;
  }
  return candidate;
}

export function reserveOutputNames(outputs, usedNames) {
  const taken = usedNames instanceof Set ? usedNames : new Set(usedNames || []);
  const reserved = [];
  return {
    taken,
    outputs: (outputs || []).map((out) => {
      const name = resolveConflictName(out.name, taken);
      taken.add(name);
      reserved.push(name);
      return { ...out, name, originalName: out.name };
    }),
  };
}

export function computeSummary(jobs = [], durationMs = 0) {
  const counts = { total: jobs.length, waiting: 0, processing: 0, completed: 0, failed: 0, cancelled: 0, skipped: 0 };
  let inputBytes = 0;
  let outputBytes = 0;
  let outputCount = 0;
  for (const job of jobs) {
    const status = job.status || 'waiting';
    if (counts[status] != null) counts[status] += 1;
    inputBytes += job.file?.size || job.size || 0;
    for (const out of job.outputs || []) {
      outputBytes += out.blob?.size || 0;
      outputCount += 1;
    }
  }
  const finished = counts.completed + counts.failed + counts.cancelled + counts.skipped;
  return {
    ...counts,
    finished,
    totalOutputs: outputCount,
    inputBytes,
    outputBytes,
    durationMs: Math.max(0, Math.round(durationMs)),
    throughputPerSec: durationMs > 0 ? counts.completed / (durationMs / 1000) : 0,
  };
}

export function createAdaptiveLimiter({ min = 1, max = 4, start = 2, fastMs = 1200 } = {}) {
  let limit = Math.max(min, Math.min(max, start));
  const durations = [];
  let size = 0;
  return {
    get limit() { return limit; },
    canStart(running) { return running < limit; },
    record(ms, failed = false) {
      durations.push(ms);
      size += 1;
      if (failed) {
        limit = Math.max(min, limit - 1);
        return limit;
      }
      if (size >= 2) {
        const avg = durations.reduce((a, b) => a + b, 0) / durations.length;
        durations.length = 0;
        size = 0;
        if (avg < fastMs) limit = Math.min(max, limit + 1);
        else if (avg > fastMs * 4) limit = Math.max(min, limit - 1);
      }
      return limit;
    },
  };
}

/**
 * Run jobs with bounded adaptive concurrency.
 * worker(job, { signal, isCancelled }) must return an array of { name, blob } or throw.
 */
export function runAdaptiveQueue({
  jobs = [],
  worker,
  onlyFailed = false,
  minConcurrency = 1,
  maxConcurrency = 4,
  startConcurrency = 2,
  fastMs = 1200,
  resolveNames = null,
  onOutputs = null,
  onJobUpdate = () => {},
  onProgress = () => {},
} = {}) {
  const snapshot = jobs.map((j) => ({ ...j, outputs: [...(j.outputs || [])] }));
  const limiter = createAdaptiveLimiter({ min: minConcurrency, max: maxConcurrency, start: startConcurrency, fastMs });
  const cancelledJobs = new Set();
  const controllers = new Map();
  let paused = false;
  let cancelledAll = false;
  let running = 0;
  let resolveDone;
  let startedAt = 0;

  const done = new Promise((resolve) => { resolveDone = resolve; });

  const eligible = (job) => {
    if (cancelledJobs.has(job.id) || job.__cancelled) return false;
    if (!job.compatible) return false;
    if (onlyFailed) return job.status === 'failed';
    return job.status !== 'completed' && job.status !== 'skipped' && job.status !== 'cancelled';
  };

  const setJob = (id, patch) => {
    const idx = snapshot.findIndex((j) => j.id === id);
    if (idx < 0) return;
    snapshot[idx] = { ...snapshot[idx], ...patch };
    onJobUpdate(snapshot[idx], snapshot);
  };

  const promote = () => {
    // Promote waiting jobs to cancelled when global cancel happens.
    for (const job of snapshot) {
      if (cancelledAll && job.status === 'waiting') {
        setJob(job.id, { status: 'cancelled', error: 'Cancelled' });
      } else if (cancelledJobs.has(job.id) && job.status === 'waiting') {
        setJob(job.id, { status: 'cancelled', error: 'Cancelled' });
      }
    }
  };

  const pump = () => {
    if (cancelledAll || paused) {
      if (!paused && running === 0) finish();
      return;
    }
    const pending = snapshot.filter((j) => j.status === 'waiting' || (onlyFailed && j.status === 'failed'));
    // immediate cancellation of queued jobs
    for (const job of pending) {
      if (cancelledJobs.has(job.id)) {
        setJob(job.id, { status: 'cancelled', error: 'Cancelled' });
      }
    }
    while (running < limiter.limit) {
      const next = snapshot.find((j) => (j.status === 'waiting' || (onlyFailed && j.status === 'failed')) && !cancelledJobs.has(j.id) && j.compatible);
      if (!next) break;
      launch(next);
    }
    if (running === 0 && !snapshot.some((j) => (j.status === 'waiting' || (onlyFailed && j.status === 'failed')) && !cancelledJobs.has(j.id) && j.compatible)) {
      finish();
    }
  };

  const launch = (job) => {
    running += 1;
    const controller = new AbortController();
    controllers.set(job.id, controller);
    setJob(job.id, { status: 'processing', error: '' });
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    Promise.resolve()
      .then(() => worker({ ...job }, {
        signal: controller.signal,
        isCancelled: () => cancelledJobs.has(job.id) || cancelledAll,
      }))
      .then(async (outputs) => {
        const elapsed = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;
        if (cancelledJobs.has(job.id) || cancelledAll) {
          setJob(job.id, { status: 'cancelled', error: 'Cancelled', outputs: [] });
          return;
        }
        const named = resolveNames ? resolveNames(outputs || []) : (outputs || []);
        if (onOutputs) await onOutputs(named, job);
        if (cancelledJobs.has(job.id) || cancelledAll) {
          setJob(job.id, { status: 'cancelled', error: 'Cancelled', outputs: [] });
          return;
        }
        setJob(job.id, { status: 'completed', outputs: named, error: '' });
        limiter.record(elapsed, false);
      })
      .catch((err) => {
        const elapsed = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;
        if (cancelledJobs.has(job.id) || cancelledAll) {
          setJob(job.id, { status: 'cancelled', error: 'Cancelled' });
        } else {
          setJob(job.id, { status: 'failed', error: err?.message || 'Conversion failed' });
          limiter.record(elapsed, true);
        }
      })
      .finally(() => {
        controllers.delete(job.id);
        running -= 1;
        onProgress(computeSummary(snapshot), limiter.limit);
        pump();
      });
  };

  let finished = false;
  const finish = () => {
    if (finished) return;
    if (running > 0) return;
    finished = true;
    for (const job of snapshot) {
      if (job.status === 'waiting' || job.status === 'processing') {
        setJob(job.id, { status: 'cancelled', error: 'Cancelled' });
      }
    }
    const durationMs = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt;
    resolveDone({ jobs: snapshot, summary: computeSummary(snapshot, durationMs) });
  };

  // Kick off on next microtask so callers can attach handlers.
  queueMicrotask(() => {
    startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const valid = snapshot.filter((j) => j.status === 'skipped');
    void valid;
    pump();
  });

  return {
    done,
    pause() { paused = true; },
    resume() { if (!cancelledAll) { paused = false; pump(); } },
    isPaused() { return paused; },
    cancelJob(id) {
      cancelledJobs.add(id);
      const idx = snapshot.findIndex((j) => j.id === id);
      if (idx >= 0 && snapshot[idx].status === 'waiting') {
        setJob(id, { status: 'cancelled', error: 'Cancelled' });
      } else if (idx >= 0 && snapshot[idx].status === 'processing') {
        try { controllers.get(id)?.abort(); } catch { /* noop */ }
        // Underlying conversion libraries are synchronous; mark status after it settles.
      }
      if (paused) promote();
    },
    cancelAll() {
      cancelledAll = true;
      for (const controller of controllers.values()) {
        try { controller.abort(); } catch { /* noop */ }
      }
      if (running === 0) finish();
    },
    getLimit() { return limiter.limit; },
  };
}
