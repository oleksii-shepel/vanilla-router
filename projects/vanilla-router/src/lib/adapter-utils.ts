import {
  type DestroyRef,
  type EnvironmentInjector,
  runInInjectionContext,
} from '@angular/core';

import { ROUTER_LOCATION_CHANGE_EVENT } from './router-events';

export type MaybePromise<T> = T | PromiseLike<T>;

export interface Destroyable {
  destroy(): void;
}

export class ModuleRegistry {
  private readonly refs: Destroyable[] = [];

  add(ref: Destroyable): void {
    this.refs.push(ref);
  }

  dispose(): void {
    for (let index = this.refs.length - 1; index >= 0; index--) {
      try {
        this.refs[index].destroy();
      } catch {}
    }
    this.refs.length = 0;
  }
}

export function unwrapDefault<T>(value: T | { default: T }): T {
  return value !== null && typeof value === 'object' && 'default' in value
    ? (value as { default: T }).default
    : (value as T);
}

export function runWithInjector<TContext, TResult>(
  injector: EnvironmentInjector,
  handler: (context: TContext) => MaybePromise<TResult>,
  context: TContext,
): Promise<TResult> {
  return runInInjectionContext(injector, () => Promise.resolve(handler(context)));
}

export function normalizeBaseHref(value: string): string {
  const base = value.trim() || '/';
  return base.endsWith('/') ? base : `${base}/`;
}

export function targetHref(target: string | URL): string {
  return target instanceof URL
    ? `${target.pathname}${target.search}${target.hash}`
    : target;
}

export function resolveHref(target: string | URL, baseHref: string): string {
  const href = targetHref(target);

  if (href === '' || /^[a-z][a-z\d+\-.]*:/i.test(href)) {
    return href;
  }

  if (href.startsWith('?') || href.startsWith('#')) {
    const url = new URL(href, window.location.href);
    return `${url.pathname}${url.search}${url.hash}`;
  }

  const base = normalizeBaseHref(baseHref);
  if (href.startsWith('/')) {
    const url = new URL(href, window.location.origin);
    const basePath = base === '/' ? '/' : base.slice(0, -1);
    if (
      basePath !== '/' &&
      url.pathname !== basePath &&
      !url.pathname.startsWith(`${basePath}/`)
    ) {
      url.pathname = `${basePath}/${url.pathname.slice(1)}`;
    }
    return `${url.pathname}${url.search}${url.hash}`;
  }

  const relativeBase =
    base === '/' ||
    window.location.pathname === base.slice(0, -1) ||
    window.location.pathname.startsWith(base)
      ? window.location.href
      : `${window.location.origin}${base}`;
  const url = new URL(href, relativeBase);
  return `${url.pathname}${url.search}${url.hash}`;
}

export function watchRouterLocation(
  destroyRef: DestroyRef,
  refresh: () => void,
): void {
  if (typeof window === 'undefined') {
    return;
  }

  const listener = () => refresh();
  window.addEventListener(ROUTER_LOCATION_CHANGE_EVENT, listener);
  window.addEventListener('popstate', listener);

  destroyRef.onDestroy(() => {
    window.removeEventListener(ROUTER_LOCATION_CHANGE_EVENT, listener);
    window.removeEventListener('popstate', listener);
  });
}
