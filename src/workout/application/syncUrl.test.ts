import { describe, expect, it } from 'vitest';
import { syncUrlProblem } from './syncUrl';

describe('syncUrlProblem', () => {
  it('accepts Apps Script web app URLs', () => {
    expect(syncUrlProblem('https://script.google.com/macros/s/AKfycb_x-1/exec')).toBeNull();
    expect(syncUrlProblem('https://script.google.com/a/macros/example.com/s/AKfycb/exec')).toBeNull();
  });
  it('refuses anything that would send the token elsewhere or in the clear', () => {
    expect(syncUrlProblem('not a url')).toMatch('no es válida');
    expect(syncUrlProblem('http://script.google.com/macros/s/x/exec')).toMatch('https://');
    for (const url of [
      'https://script.google.com.evil.example/macros/s/x/exec',
      'https://evil.example/script.google.com/exec',
      'https://script.google.com@evil.example/exec',
      'https://user:pw@script.google.com/macros/s/x/exec',
      'https://script.google.com:8443/macros/s/x/exec',
      'https://script.googleusercontent.com/macros/echo',
    ]) {
      expect(syncUrlProblem(url), url).toMatch('tiene que ser de https://script.google.com/');
    }
  });
});
