import { describe, expect, it } from 'vitest';
import { vmStatusBucket } from './overviewCounts';

describe('vmStatusBucket', () => {
  it.each([
    'ErrorUnschedulable',
    'ErrImagePull',
    'ImagePullBackOff',
    'CrashLoopBackOff',
    'DataVolumeError',
    'ErrorPvcNotFound',
    'Unknown',
  ])('counts %s as an error', status => {
    expect(vmStatusBucket(status)).toBe('error');
  });

  it.each([
    ['Running', 'running'],
    ['Paused', 'paused'],
    ['Migrating', 'migrating'],
    ['Stopped', 'stopped'],
    ['Halted', 'stopped'],
    ['Starting', 'stopped'],
    [undefined, 'stopped'],
  ])('counts %s as %s', (status, bucket) => {
    expect(vmStatusBucket(status)).toBe(bucket);
  });
});
