import { useEffect, useSyncExternalStore } from 'react';
import english from './translations.en.json';

export type Language = 'fr' | 'en';
const preferenceKey = 'retail-live-language';
const listeners = new Set<() => void>();
const messages: Readonly<Record<string, string>> = english;

function storedLanguage(): Language {
  if (typeof window === 'undefined') return 'fr';
  const requested = new URL(window.location.href).searchParams.get('lang');
  if (requested === 'fr' || requested === 'en') return requested;
  try {
    return window.localStorage.getItem(preferenceKey) === 'en' ? 'en' : 'fr';
  } catch (error) {
    if (!(error instanceof DOMException)) throw error;
    console.warn('Language preference storage is unavailable.', error);
    return 'fr';
  }
}

let language = storedLanguage();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
const snapshot = () => language;

export function setLanguage(next: Language) {
  language = next;
  try {
    window.localStorage.setItem(preferenceKey, next);
  } catch (error) {
    if (!(error instanceof DOMException)) throw error;
    console.warn('The language choice could not be saved.', error);
  }
  const url = new URL(window.location.href);
  if (url.protocol === 'https:' || url.protocol === 'http:') {
    url.searchParams.set('lang', next);
    window.history.replaceState(window.history.state, '', url);
  }
  listeners.forEach(listener => listener());
}

export function useLanguage() {
  const current = useSyncExternalStore(subscribe, snapshot, () => 'fr' as const);
  useEffect(() => {
    document.documentElement.lang = current;
    document.title = current === 'en' ? 'Retail Live | Omnichannel control centre' : 'Retail Live | Pilotage omnicanal';
  }, [current]);
  return current;
}

export function t(source: string, values: readonly unknown[] = [], current: Language = language) {
  const key = source.trim();
  const translated = current === 'en' ? messages[key] : undefined;
  const message = translated === undefined ? source
    : source.slice(0, source.indexOf(key)) + translated + source.slice(source.indexOf(key) + key.length);
  return message.replace(/\{(\d+)\}/g, (placeholder: string, index: string) =>
    Number(index) < values.length ? String(values[Number(index)]) : placeholder);
}

export const locale = () => language === 'en' ? 'en-GB' : 'fr-FR';
const formats = Object.fromEntries((['fr', 'en'] as const).map(lang => {
  const code = lang === 'en' ? 'en-GB' : 'fr-FR';
  return [lang, {
    money: new Intl.NumberFormat(code, { style: 'currency', currency: 'EUR' }),
    wholeMoney: new Intl.NumberFormat(code, { style: 'currency', currency: 'EUR', minimumFractionDigits: 0, maximumFractionDigits: 0 }),
    delta: new Intl.NumberFormat(code, { style: 'currency', currency: 'EUR', signDisplay: 'exceptZero' }),
    integer: new Intl.NumberFormat(code, { maximumFractionDigits: 0 }),
    decimal: new Intl.NumberFormat(code, { minimumFractionDigits: 1, maximumFractionDigits: 1 }),
    date: new Intl.DateTimeFormat(code, { dateStyle: 'short', timeStyle: 'medium', timeZone: 'UTC' }),
  }];
}));
export function formatters() {
  const result = formats[language];
  if (!result) throw new Error('Unsupported Retail language');
  return result;
}

export function localizeLabels<T>(source: T, current: Language = language): T {
  const copy = structuredClone(source);
  function visit(value: unknown) {
    if (Array.isArray(value)) value.forEach(visit);
    else if (value !== null && typeof value === 'object') {
      for (const [key, child] of Object.entries(value)) {
        if (typeof child === 'string' && ['displayName', 'title', 'description'].includes(key)) {
          Object.defineProperty(value, key, { value: t(child, [], current), enumerable: true, writable: true, configurable: true });
        } else visit(child);
      }
    }
  }
  visit(copy);
  return copy;
}
