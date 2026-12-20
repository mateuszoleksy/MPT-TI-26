import { act, createElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { JSDOM } from 'jsdom';
import { afterEach, expect, test, vi } from 'vitest';
import { mock } from '../src/auth.js';
import { AuthNav } from '../src/components/AuthNav.js';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

test('registers, shows the user, logs out and shows login errors (mock API)', async () => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost/' });
  const win = dom.window;
  vi.stubGlobal('window', win);
  vi.stubGlobal('document', win.document);
  vi.stubGlobal('navigator', win.navigator);
  vi.stubGlobal('localStorage', win.localStorage);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubEnv('VITE_AUTH_MOCK', 'true');
  mock.delay = 0;

  // react-dom checks for DOM support on import, so load it after window is stubbed
  const { createRoot } = await import('react-dom/client');
  const container = win.document.getElementById('root')!;
  const root = createRoot(container);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const $ = (sel: string) => container.querySelector<HTMLElement>(sel);
  const button = (text: string) =>
    [...container.querySelectorAll('button')].find((b) => b.textContent?.trim() === text)!;
  const type = (sel: string, value: string) => {
    const input = $(sel) as HTMLInputElement;
    Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'value')!.set!.call(
      input,
      value,
    );
    input.dispatchEvent(new win.Event('input', { bubbles: true }));
  };
  const submit = () =>
    $('form')!.dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
  const tick = () => act(async () => new Promise((r) => setTimeout(r, 0)));
  // mutations settle a few ticks later, more under load from parallel test files
  const until = async (check: () => boolean) => {
    for (let i = 0; i < 100 && !check(); i++) await tick();
  };

  try {
    await act(async () => {
      root.render(createElement(QueryClientProvider, { client }, createElement(AuthNav)));
    });
    await tick();

    await act(async () => button('Załóż konto').click());
    expect($('[role="dialog"]')).not.toBeNull();
    expect($('#auth-name')).not.toBeNull();

    await act(async () => submit());
    await until(() => !!$('.is-invalid'));
    expect($('#auth-email')!.className).toContain('is-invalid');
    expect(container.textContent).toContain('Podaj poprawny adres e-mail.');

    await act(async () => {
      type('#auth-name', 'Anna');
      type('#auth-email', 'anna@example.com');
      type('#auth-password', 'haslo1234');
    });
    await act(async () => submit());
    await until(() => !$('[role="dialog"]'));
    expect($('[role="dialog"]')).toBeNull();
    expect(container.textContent).toContain('Cześć, Anna');

    await act(async () => button('Wyloguj').click());
    await until(() => !!button('Zaloguj'));
    expect(container.textContent).toContain('Zaloguj');

    await act(async () => button('Zaloguj').click());
    expect($('#auth-name')).toBeNull();
    expect($('#auth-password')!.getAttribute('type')).toBe('password');
    await act(async () => $('[aria-label="Pokaż hasło"]')!.click());
    expect($('#auth-password')!.getAttribute('type')).toBe('text');
    await act(async () => $('[aria-label="Ukryj hasło"]')!.click());
    expect($('#auth-password')!.getAttribute('type')).toBe('password');
    await act(async () => {
      type('#auth-email', 'anna@example.com');
      type('#auth-password', 'zlehaslo');
    });
    await act(async () => submit());
    await until(() => !!$('[role="alert"]'));
    expect($('[role="alert"]')?.textContent).toBe('Nieprawidłowy e-mail lub hasło.');

    await act(async () => win.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape' })));
    expect($('[role="dialog"]')).toBeNull();
  } finally {
    await act(async () => root.unmount());
    client.clear();
  }
});
