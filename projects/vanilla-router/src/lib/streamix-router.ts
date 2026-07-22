import { APP_BASE_HREF } from '@angular/common';
import {
  ApplicationRef,
  DestroyRef,
  Directive,
  ElementRef,
  EnvironmentInjector,
  EnvironmentProviders,
  EventEmitter,
  Injectable,
  InjectionToken,
  Injector,
  Input,
  ModuleWithProviders,
  NgModule,
  Output,
  Type,
  createComponent,
  createNgModule,
  inject,
  makeEnvironmentProviders,
  runInInjectionContext,
  signal,
} from '@angular/core';

import {
  type ActivatedRoute,
  type DeactivationContext,
  type NavigationContext,
  type NavigationOptions,
  type Route,
  type RouteComponent,
  type RouteRenderContext,
  type Router,
  type RouterState,
  createRouter,
} from './vanilla-router';

export type MaybePromise<T> = T | PromiseLike<T>;
export type Lazy<T> = () => MaybePromise<T | { default: T }>;

export type BeforeEnter = (
  context: NavigationContext,
) => MaybePromise<boolean | string | URL>;

export type BeforeLeave = (
  context: DeactivationContext,
) => MaybePromise<boolean>;

export type RouteLoader<T = unknown> = (
  context: NavigationContext,
) => MaybePromise<T>;

export type RouteLoaders = Readonly<Record<string, RouteLoader>>;

export interface StreamixRoute {
  readonly path: string;
  readonly redirectTo?: string;
  readonly component?: Type<unknown>;
  readonly loadComponent?: Lazy<Type<unknown>>;
  readonly children?: StreamixRoutes;
  readonly loadChildren?: Lazy<StreamixRoutes | Type<unknown>>;
  readonly data?: Readonly<Record<string, unknown>>;
  readonly beforeEnter?: readonly BeforeEnter[];
  readonly beforeLeave?: readonly BeforeLeave[];
  readonly load?: RouteLoaders;
}

export type StreamixRoutes = readonly StreamixRoute[];

export interface StreamixRouterOptions {
  readonly baseHref?: string;
  readonly enableTracing?: boolean;
  readonly maxRedirects?: number;
  readonly onSameUrlNavigation?: 'ignore';
}

export const STREAMIX_ROUTE =
  new InjectionToken<ActivatedRoute>('STREAMIX_ROUTE');

export const STREAMIX_ROUTE_CONTEXT =
  new InjectionToken<RouteRenderContext>('STREAMIX_ROUTE_CONTEXT');

interface RouterConfiguration extends StreamixRouterOptions {
  readonly routes: StreamixRoutes;
}

interface Destroyable {
  destroy(): void;
}

interface AdapterContext {
  readonly injector: EnvironmentInjector;
  readonly render: RenderComponent;
  readonly modules: ModuleRegistry;
}

type RenderComponent = (
  component: Type<unknown>,
  injector: EnvironmentInjector,
) => RouteComponent;

const ROUTER_CONFIGURATION =
  new InjectionToken<RouterConfiguration>('STREAMIX_ROUTER_CONFIGURATION');

const STREAMIX_MODULE_ROUTES =
  new InjectionToken<readonly StreamixRoutes[]>('STREAMIX_MODULE_ROUTES');

const OUTLET_ATTRIBUTE = 'data-router-outlet';

class ModuleRegistry {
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

function unwrapDefault<T>(value: T | { default: T }): T {
  return value !== null && typeof value === 'object' && 'default' in value
    ? (value as { default: T }).default
    : (value as T);
}

function isRouteArray(
  value: StreamixRoutes | Type<unknown>,
): value is StreamixRoutes {
  return Array.isArray(value);
}

function execute<TContext, TResult>(
  injector: EnvironmentInjector,
  handler: (context: TContext) => MaybePromise<TResult>,
  context: TContext,
): Promise<TResult> {
  return runInInjectionContext(injector, () => Promise.resolve(handler(context)));
}

function normalizeRedirect(value: boolean | string | URL): boolean | string {
  return value instanceof URL ? value.href : value;
}

function normalizeBaseHref(value: string): string {
  const base = value.trim() || '/';
  return base.endsWith('/') ? base : `${base}/`;
}

function targetHref(target: string | URL): string {
  return target instanceof URL
    ? `${target.pathname}${target.search}${target.hash}`
    : target;
}

function resolveHref(target: string | URL, baseHref: string): string {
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

function emitOutletEvent(
  host: HTMLElement,
  type: 'vanilla-router-activate' | 'vanilla-router-deactivate',
  component: unknown,
): void {
  host.parentElement
    ?.closest<HTMLElement>(`[${OUTLET_ATTRIBUTE}]`)
    ?.dispatchEvent(new CustomEvent(type, { detail: component }));
}

function createAngularRenderer(appRef: ApplicationRef): RenderComponent {
  return (component, environmentInjector) =>
    (route, context) => {
      const host = document.createElement('streamix-view');
      const elementInjector = Injector.create({
        parent: environmentInjector,
        providers: [
          { provide: STREAMIX_ROUTE, useValue: route },
          { provide: STREAMIX_ROUTE_CONTEXT, useValue: context },
        ],
      });

      const ref = createComponent(component, {
        hostElement: host,
        elementInjector,
        environmentInjector,
      });

      let attached = false;
      let disposed = false;

      try {
        appRef.attachView(ref.hostView);
        attached = true;
        ref.changeDetectorRef.detectChanges();
      } catch (error) {
        if (attached) {
          try {
            appRef.detachView(ref.hostView);
          } catch {}
        }
        ref.destroy();
        throw error;
      }

      return {
        node: host,
        component: ref.instance,

        dispose(): void {
          if (disposed) return;
          disposed = true;

          emitOutletEvent(host, 'vanilla-router-deactivate', ref.instance);

          try {
            if (attached) {
              appRef.detachView(ref.hostView);
              attached = false;
            }
          } finally {
            ref.destroy();
            host.remove(); // Clean up lingering host DOM node physically
          }
        },
      };
    };
}

function adaptRoutes(
  routes: StreamixRoutes,
  context: AdapterContext,
): Route[] {
  return routes.map((route) => adaptRoute(route, context));
}

function adaptRoute(route: StreamixRoute, context: AdapterContext): Route {
  return {
    path: route.path,
    redirectTo: route.redirectTo,
    data: route.data,
    canActivate: adaptBeforeEnter(route.beforeEnter, context.injector),
    canDeactivate: adaptBeforeLeave(route.beforeLeave, context.injector),
    resolve: adaptLoaders(route.load, context.injector),
    children: route.children ? adaptRoutes(route.children, context) : undefined,
    loadComponent: adaptComponent(route, context),
    loadChildren: adaptChildren(route.loadChildren, context),
  };
}

function adaptBeforeEnter(
  handlers: readonly BeforeEnter[] | undefined,
  injector: EnvironmentInjector,
): Route['canActivate'] {
  return handlers?.map(
    (handler) => async (context) =>
      normalizeRedirect(await execute(injector, handler, context)),
  );
}

function adaptBeforeLeave(
  handlers: readonly BeforeLeave[] | undefined,
  injector: EnvironmentInjector,
): Route['canDeactivate'] {
  return handlers?.map(
    (handler) => (context) => execute(injector, handler, context),
  );
}

function adaptLoaders(
  loaders: RouteLoaders | undefined,
  injector: EnvironmentInjector,
): Route['resolve'] {
  if (!loaders) return undefined;

  return Object.fromEntries(
    Object.entries(loaders).map(([key, loader]) => [
      key,
      (context: NavigationContext) => execute(injector, loader, context),
    ]),
  );
}

function adaptComponent(
  route: StreamixRoute,
  context: AdapterContext,
): Route['loadComponent'] {
  if (route.component) {
    return async () => context.render(route.component!, context.injector);
  }

  if (!route.loadComponent) {
    return undefined;
  }

  const loadComponent = route.loadComponent;
  let loaded: Promise<Type<unknown>> | undefined;

  return async () => {
    loaded ??= Promise.resolve(loadComponent()).then(unwrapDefault);
    return context.render(await loaded, context.injector);
  };
}

function adaptChildren(
  loader: StreamixRoute['loadChildren'],
  context: AdapterContext,
): Route['loadChildren'] {
  if (!loader) return undefined;

  let loaded: Promise<Route[]> | undefined;

  return () => {
    loaded ??= loadChildren(loader, context);
    return loaded;
  };
}

async function loadChildren(
  loader: NonNullable<StreamixRoute['loadChildren']>,
  context: AdapterContext,
): Promise<Route[]> {
  const value = unwrapDefault(await loader());

  if (isRouteArray(value)) {
    return adaptRoutes(value, context);
  }

  return loadModuleRoutes(value, context);
}

function loadModuleRoutes(
  moduleType: Type<unknown>,
  parent: AdapterContext,
): Route[] {
  const moduleRef = createNgModule(moduleType, parent.injector);

  try {
    const routeGroups = moduleRef.injector.get(STREAMIX_MODULE_ROUTES, []);
    const routes = routeGroups.flat();

    if (routes.length === 0) {
      throw new Error('Lazy Streamix module has no registered routes.');
    }

    const context: AdapterContext = {
      injector: moduleRef.injector as EnvironmentInjector,
      render: parent.render,
      modules: parent.modules,
    };

    const adapted = adaptRoutes(routes, context);
    parent.modules.add(moduleRef);

    return adapted;
  } catch (error) {
    moduleRef.destroy();
    throw error;
  }
}

@Injectable()
export class StreamixRouter {
  private readonly appRef = inject(ApplicationRef);
  private readonly injector = inject(EnvironmentInjector);
  private readonly destroyRef = inject(DestroyRef);
  private readonly configuration = inject(ROUTER_CONFIGURATION);
  private readonly appBaseHref =
    inject(APP_BASE_HREF, { optional: true }) ?? '/';

  private engine = signal<Router | null>(null);
  private outlet: HTMLElement | null = null;
  private modules = new ModuleRegistry();

  constructor() {
    this.destroyRef.onDestroy(() => this.dispose());
  }

  get active(): boolean {
    return this.engine() !== null;
  }

  get state(): RouterState {
    return this.requireEngine().state;
  }

  get url(): string {
    const current = this.engine()?.state.current;
    return current
      ? `${current.url.pathname}${current.url.search}${current.url.hash}`
      : '';
  }

  connect(outlet: HTMLElement, outletDirective?: StreamixOutlet): void {
    if (this.outlet === outlet) return;
    if (this.outlet) return;

    const modules = new ModuleRegistry();
    const context: AdapterContext = {
      injector: this.injector,
      render: createAngularRenderer(this.appRef),
      modules,
    };

    const engine = createRouter({
      routes: adaptRoutes(this.configuration.routes, context),
      outlet,
      baseHref: this.baseHref,
      enableTracing: this.configuration.enableTracing,
      maxRedirects: this.configuration.maxRedirects,
      onSameUrlNavigation: this.configuration.onSameUrlNavigation,
    });

    try {
      engine.start();
    } catch (error) {
      try {
        engine.dispose();
      } finally {
        modules.dispose();
      }
      throw error;
    }

    this.modules.dispose();
    this.modules = modules;
    this.outlet = outlet;
    this.engine.set(engine);
  }

  disconnect(outlet: HTMLElement): void {
    if (this.outlet === outlet) {
      this.dispose();
    }
  }

  navigate(
    target: string | URL,
    options?: NavigationOptions,
  ): Promise<boolean> {
    return this.requireEngine().navigate(target, options);
  }

  href(target: string | URL): string {
    const href = targetHref(target);
    const engine = this.engine();

    return engine ? engine.href(href) : resolveHref(href, this.baseHref);
  }

  dispose(): void {
    const engine = this.engine();
    const modules = this.modules;

    this.engine.set(null);
    this.outlet = null;
    this.modules = new ModuleRegistry();

    try {
      engine?.dispose();
    } finally {
      modules.dispose();
    }
  }

  private get baseHref(): string {
    return this.configuration.baseHref ?? this.appBaseHref;
  }

  private requireEngine(): Router {
    const engine = this.engine();
    if (!engine) {
      throw new Error('StreamixRouter has no active outlet.');
    }
    return engine;
  }
}

@Directive({
  selector: 'streamix-outlet',
  standalone: true,
  host: {
    [`[attr.${OUTLET_ATTRIBUTE}]`]: '""',
  },
})
export class StreamixOutlet {
  private readonly router = inject(StreamixRouter);
  private readonly element = inject(ElementRef<HTMLElement>).nativeElement;
  private readonly destroyRef = inject(DestroyRef);

  @Output() readonly activate = new EventEmitter<unknown>();
  @Output() readonly deactivate = new EventEmitter<unknown>();

  constructor() {
    const onActivate = (event: Event) =>
      this.activate.emit((event as CustomEvent<unknown>).detail);
    const onDeactivate = (event: Event) =>
      this.deactivate.emit((event as CustomEvent<unknown>).detail);

    this.element.addEventListener('vanilla-router-activate', onActivate);
    this.element.addEventListener('vanilla-router-deactivate', onDeactivate);
    this.router.connect(this.element, this);

    this.destroyRef.onDestroy(() => {
      this.element.removeEventListener('vanilla-router-activate', onActivate);
      this.element.removeEventListener('vanilla-router-deactivate', onDeactivate);
      this.router.disconnect(this.element);
    });
  }
}

@Directive({
  selector: 'a[streamixLink]',
  standalone: true,
  host: {
    '[attr.href]': 'href',
    '(click)': 'onClick($event)',
  },
})
export class StreamixLink {
  private readonly router = inject(StreamixRouter);
  private target: string | URL = '';

  @Input('streamixLink')
  set streamixLink(value: string | URL | null | undefined) {
    this.target = value ?? '';
  }

  get href(): string {
    return this.router.href(this.target);
  }

  onClick(event: MouseEvent): void {
    const anchor = event.currentTarget as HTMLAnchorElement;

    if (!shouldNavigate(event, anchor)) {
      return;
    }

    event.preventDefault();

    void this.router
      .navigate(this.target)
      .catch(reportNavigationError);
  }
}

function shouldNavigate(
  event: MouseEvent,
  anchor: HTMLAnchorElement,
): boolean {
  return !(
    event.defaultPrevented ||
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey ||
    (anchor.target !== '' && anchor.target !== '_self') ||
    anchor.hasAttribute('download') ||
    anchor.relList.contains('external')
  );
}

function reportNavigationError(error: unknown): void {
  queueMicrotask(() => {
    throw error;
  });
}

@NgModule({
  imports: [StreamixOutlet, StreamixLink],
  exports: [StreamixOutlet, StreamixLink],
})
export class StreamixRouterModule {
  static forChild(
    routes: StreamixRoutes,
  ): ModuleWithProviders<StreamixRouterModule> {
    return {
      ngModule: StreamixRouterModule,
      providers: [
        {
          provide: STREAMIX_MODULE_ROUTES,
          useValue: routes,
          multi: true,
        },
      ],
    };
  }
}

export function provideStreamixRouter(
  routes: StreamixRoutes,
  options: StreamixRouterOptions = {},
): EnvironmentProviders {
  return makeEnvironmentProviders([
    StreamixRouter,
    {
      provide: ROUTER_CONFIGURATION,
      useValue: {
        ...options,
        routes,
      } satisfies RouterConfiguration,
    },
  ]);
}
