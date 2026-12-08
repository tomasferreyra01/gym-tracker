import { describe, expect, it } from 'vitest';
import { gateDecision } from './gate';

describe('gateDecision', () => {
  it('does not gate a build without accounts', () => {
    expect(gateDecision({ status: 'unavailable' })).toBe('open');
  });

  it('waits while the stored session is being read, so sign-in never flashes for a signed-in user', () => {
    expect(gateDecision({ status: 'loading' })).toBe('loading');
  });

  it('keeps the app open for a stored session whose refresh is pending offline', () => {
    expect(gateDecision({ status: 'session-pending' })).toBe('open');
  });

  it('opens for a signed-in user and gates a signed-out one', () => {
    expect(gateDecision({ status: 'signed-in', user: { id: 'u1', email: 'a@b.co' } })).toBe('open');
    expect(gateDecision({ status: 'signed-out' })).toBe('sign-in');
  });
});
