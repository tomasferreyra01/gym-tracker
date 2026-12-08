import { describe, expect, it } from 'vitest';
import { discardOwnerToConfirm, resendSecondsLeft, sanitizeCode, shouldAutoSubmit } from './signInLogic';

describe('sanitizeCode', () => {
  it('strips everything but digits and caps at six', () => {
    expect(sanitizeCode('12 34-56')).toBe('123456');
    expect(sanitizeCode('1234567890')).toBe('123456');
    expect(sanitizeCode('abc')).toBe('');
  });
});

describe('shouldAutoSubmit', () => {
  it('submits only a complete code while idle', () => {
    expect(shouldAutoSubmit('12345', false)).toBe(false);
    expect(shouldAutoSubmit('123456', false)).toBe(true);
    expect(shouldAutoSubmit('123456', true)).toBe(false);
  });
});

describe('resendSecondsLeft', () => {
  it('is zero before any code was sent', () => {
    expect(resendSecondsLeft(null, 1000)).toBe(0);
  });
  it('counts down from 60 and rounds partial seconds up', () => {
    expect(resendSecondsLeft(0, 0)).toBe(60);
    expect(resendSecondsLeft(0, 1)).toBe(60);
    expect(resendSecondsLeft(0, 1001)).toBe(59);
    expect(resendSecondsLeft(0, 59_999)).toBe(1);
  });
  it('is zero once the cooldown has passed', () => {
    expect(resendSecondsLeft(0, 60_000)).toBe(0);
    expect(resendSecondsLeft(0, 90_000)).toBe(0);
  });
});

describe('discardOwnerToConfirm', () => {
  it('asks when another account left unsynced sets on this device', () => {
    expect(discardOwnerToConfirm({ count: 3, ownerEmail: 'ana@example.com' }, 'bob@example.com')).toBe('ana@example.com');
  });
  it('does not ask for the same owner (case and spaces ignored), nothing unsynced, or no owner', () => {
    expect(discardOwnerToConfirm({ count: 3, ownerEmail: 'Ana@Example.com' }, ' ana@example.com ')).toBeNull();
    expect(discardOwnerToConfirm({ count: 0, ownerEmail: 'ana@example.com' }, 'bob@example.com')).toBeNull();
    expect(discardOwnerToConfirm({ count: 3 }, 'bob@example.com')).toBeNull();
  });
});
