import { randomUUID } from 'node:crypto';

/**
 * E2E test files run in parallel against one Redis. With a shared queue
 * prefix, a worker of one file's app could take another file's job and then
 * close mid-job when its file ends; the job stays locked until BullMQ's
 * stalled check, longer than the tests wait (flaky import-jobs e2e). Each
 * file gets its own prefix, so only its own app consumes its jobs.
 */
process.env.QUEUE_PREFIX = `queue-e2e-${randomUUID().slice(0, 8)}`;
