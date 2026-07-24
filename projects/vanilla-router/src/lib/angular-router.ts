import { APP_BASE_HREF } from '@angular/common';
import {
  ApplicationRef,
  ChangeDetectorRef,
  ComponentRef,
  DestroyRef,
  Directive,
  ElementRef,
  EnvironmentInjector,
  EnvironmentProviders,
  EventEmitter,
  HostBinding,
  HostListener,
  Injectable,
  InjectionToken,
  Injector,
  Input,
  ModuleWithProviders,
  NgModule,
  OnDestroy,
  Output,
  Type,
  createComponent,
  createNgModule,
  inject,
  makeEnvironmentProviders,
  provideEnvironmentInitializer,
  runInInjectionContext,
  signal,
} from '@angular/core';

import { unwrapDefault, watchRouterLocation } from './adapter-utils';
import { resolveRouterUrl, routerHref } from './router-url';
import { parseParamsRecord, type ParamSchema } from './search-schema';
import {
  OUTLET_ACTIVATE_EVENT,
  OUTLET_DEACTIVATE_EVENT,
  dispatchOutletLifecycleEvent,
} from './router-events';
import {
  ActivatedRoute,
  CanActivate,
  CanDeactivate,
  NavigationContext,
  NavigationOptions,
  PreloadingStrategy,
  Resolve,
  Route,
  RouteComponent,
  RouteRenderContext,
  Router,
  RouterState,
  type ScrollRestorationMode,
  type ViewTransitionsOption,
  createRouter,
} from './vanilla-router';

type MaybePromise<T> = T | PromiseLike<T>;

/** Route definitions accepted by the Angular runtime adapter. */
export interface AngularRoute {
  path: string;
  component?: Type<unknown>;
  loadComponent?: () => MaybePromise<Type<unknown> | { default: Type<unknown> }>;
  loadChildren?: () => MaybePromise<AngularRoutes | Type<unknown> | { default: AngularRoutes | Type<unknown> }>;
  redirectTo?: string;
  data?: Record<string, unknown>;
  children?: AngularRoutes;
  preload?: boolean;
  viewTransition?: boolean;
  paramsSchema?: Record<string, ParamSchema<unknown>>;
  canActivate?: CanActivate[];
  canDeactivate?: CanDeactivate[];
  resolve?: Record<string, Resolve>;
}

export type AngularRoutes = AngularRoute[];

export interface VanillaRouterOptions {
  baseHref?: string;
  enableTracing?: boolean;
  maxRedirects?: number;
  onSameUrlNavigation?: 'ignore';
  scrollRestoration?: ScrollRestorationMode;
  preloading?: PreloadingStrategy;
  viewTransitions?: ViewTransitionsOption;
}

interface RouterConfiguration extends VanillaRouterOptions {
  readonly routes: AngularRoutes;
}

const EMPTY_ROUTER_STATE: RouterState = Object.freeze({
  current: null,
  pending: false,
  phase: null,
  error: null,
  path: '',
  params: Object.freeze({}),
  query: Object.freeze({}),
  data: Object.freeze({}),
  historyState: null,
  routeConfig: null,
});

function snapshotRouterState(state: RouterState): RouterState {
  return Object.freeze({
    current: state.current,
    pending: state.pending,
    phase: state.phase,
    error: state.error,
    path: state.path,
    params: state.params,
    query: state.query,
    data: state.data,
    historyState: state.historyState,
    routeConfig: state.routeConfig,
  });
}

/** Inject this token from a routed component to read its matched URL, params, and data. */
export const VANILLA_ACTIVATED_ROUTE = new InjectionToken<ActivatedRoute>('VANILLA_ACTIVATED_ROUTE');

/** Inject this token from a routed component to access navigation and destroy signals. */
export const VANILLA_ROUTE_RENDER_CONTEXT = new InjectionToken<RouteRenderContext>(
  'VANILLA_ROUTE_RENDER_CONTEXT'
);

const VANILLA_ROUTER_CONFIGURATION = new InjectionToken<RouterConfiguration>('VANILLA_ROUTER_CONFIGURATION');
const VANILLA_ROUTER_ROUTES = new InjectionToken<AngularRoutes[]>('VANILLA_ROUTER_ROUTES');

function isRouteArray(value: AngularRoutes | Type<unknown>): value is AngularRoutes {
  return Array.isArray(value);
}

function linkTarget(value: string | readonly unknown[] | null | undefined): string {
  if (typeof value === 'string') return value;
  if (!value) return '';

  const target = value.map(segment => {
    if (typeof segment !== 'string' && typeof segment !== 'number') {
      throw new Error('VanillaRouterLink supports only string and number route commands. Matrix parameters are not supported.');
    }
    return String(segment).replace(/^\/+|\/+$/g, '');
  }).filter(Boolean).join('/');
  return String(value[0] ?? '').startsWith('/') ? `/${target}` : target;
}

/**
 * Angular-aware router service. It retains the DOM router's URL matching and
 * navigation semantics while mounting route components through Angular.
 */
@Injectable()
export class VanillaRouter implements OnDestroy {
  private readonly applicationRef = inject(ApplicationRef);
  private readonly environmentInjector = inject(EnvironmentInjector);
  private readonly baseHref = inject(APP_BASE_HREF, { optional: true }) ?? '/';
  private readonly configuration = inject(VANILLA_ROUTER_CONFIGURATION);
  private readonly lazyModuleRefs = new Set<{ destroy(): void }>();

  private outlet: HTMLElement | null = null;
  private router: Router | null = null;
  private startRequested = false;
  private readonly stateValue = signal<RouterState>(EMPTY_ROUTER_STATE);

  get active(): boolean {
    return this.router !== null;
  }

  get state(): RouterState {
    return this.stateValue();
  }

  get url(): string {
    const route = this.stateValue().current;
    return route ? route.url.pathname + route.url.search + route.url.hash : '';
  }

  start(): void {
    this.startRequested = true;
    this.router?.start();
  }

  navigateByUrl(target: string | URL, options?: NavigationOptions): Promise<boolean> {
    if (!this.router) {
      return Promise.reject(
        new Error('VanillaRouter needs a <router-outlet> before it can navigate.')
      );
    }

    try {
      return this.router.navigate(target, options);
    } catch (error) {
      return Promise.reject(error);
    }
  }

  navigate(commands: string | readonly unknown[], options?: NavigationOptions): Promise<boolean> {
    return this.navigateByUrl(linkTarget(commands), options);
  }

  updateHistoryState(state: unknown): void {
    this.requireRouter().updateHistoryState(state);
  }

  preload(): Promise<void> {
    return this.requireRouter().preload();
  }

  href(target: string | readonly unknown[]): string {
    const url = linkTarget(target);
    return this.router?.href(url) ?? routerHref(
      resolveRouterUrl(
        url,
        this.configuration.baseHref ?? this.baseHref,
        window.location,
        'href',
      ),
    );
  }

  registerOutlet(outlet: HTMLElement): void {
    if (this.outlet === outlet) return;
    if (this.outlet) {
      throw new Error('VanillaRouter is already connected to another root outlet.');
    }
    this.outlet = outlet;

    if (!this.router) {
      this.router = createRouter({
        routes: this.toVanillaRoutes(this.configuration.routes, this.environmentInjector),
        outlet,
        baseHref: this.configuration.baseHref ?? this.baseHref,
        enableTracing: this.configuration.enableTracing,
        maxRedirects: this.configuration.maxRedirects,
        onSameUrlNavigation: this.configuration.onSameUrlNavigation,
        scrollRestoration: this.configuration.scrollRestoration,
        preloading: this.configuration.preloading,
        viewTransitions: this.configuration.viewTransitions,
        onOutletActivate: (target, component) => {
          dispatchOutletLifecycleEvent(target, OUTLET_ACTIVATE_EVENT, component);
        },
        onStateChange: state => {
          this.stateValue.set(snapshotRouterState(state));
        },
      });
    }

    if (this.startRequested) this.router.start();
  }

  unregisterOutlet(outlet: HTMLElement): void {
    if (this.outlet !== outlet) return;
    this.router?.dispose();
    this.router = null;
    this.outlet = null;
    this.stateValue.set(EMPTY_ROUTER_STATE);
  }

  ngOnDestroy(): void {
    this.router?.dispose();
    this.router = null;
    this.outlet = null;
    this.stateValue.set(EMPTY_ROUTER_STATE);

    for (const moduleRef of this.lazyModuleRefs) {
      try {
        moduleRef.destroy();
      } catch (error) {
        console.error('[VanillaRouter] Lazy module cleanup failed', error);
      }
    }
    this.lazyModuleRefs.clear();
  }

  private requireRouter(): Router {
    if (!this.router) {
      throw new Error('VanillaRouter needs a <router-outlet> before it can navigate.');
    }
    return this.router;
  }

  private toVanillaRoutes(routes: AngularRoutes, environmentInjector: EnvironmentInjector): Route[] {
    return routes.map(route => this.toVanillaRoute(route, environmentInjector));
  }

  private toVanillaRoute(route: AngularRoute, environmentInjector: EnvironmentInjector): Route {
    const component = route.component;
    const loadComponent = route.loadComponent;
    const loadChildren = route.loadChildren;
    let loadedComponent: Promise<Type<unknown>> | undefined;
    let loadedChildren: Promise<Route[]> | undefined;

    return {
      path: route.path,
      redirectTo: route.redirectTo,
      data: route.data,
      preload: route.preload,
      viewTransition: route.viewTransition,
      canActivate: this.wrapCanActivate(route.canActivate, environmentInjector),
      canDeactivate: this.wrapCanDeactivate(route.canDeactivate, environmentInjector),
      resolve: this.wrapResolvers(route.resolve, route.paramsSchema, environmentInjector),
      children: route.children ? this.toVanillaRoutes(route.children, environmentInjector) : undefined,
      loadComponent: component
        ? () => this.angularComponent(component, environmentInjector)
        : loadComponent
          ? async () => {
              loadedComponent ??= Promise.resolve(loadComponent())
                .then(unwrapDefault)
                .catch(error => {
                  loadedComponent = undefined;
                  throw error;
                });
              return this.angularComponent(await loadedComponent, environmentInjector);
            }
          : undefined,
      loadChildren: loadChildren
        ? () => {
            loadedChildren ??= (async () => {
              const loaded = unwrapDefault(await loadChildren());
              if (isRouteArray(loaded)) {
                return this.toVanillaRoutes(loaded, environmentInjector);
              }

              const moduleRef = createNgModule(loaded, environmentInjector);
              try {
                const routeGroups = moduleRef.injector.get(VANILLA_ROUTER_ROUTES, []);
                const childRoutes = routeGroups.flat();
                if (childRoutes.length === 0) {
                  throw new Error(
                    'Lazy NgModule has no routes. Import VanillaRouterModule.forChild(routes).',
                  );
                }
                const adaptedRoutes = this.toVanillaRoutes(
                  childRoutes,
                  moduleRef.injector as EnvironmentInjector,
                );
                this.lazyModuleRefs.add(moduleRef);
                return adaptedRoutes;
              } catch (error) {
                moduleRef.destroy();
                throw error;
              }
            })().catch(error => {
              loadedChildren = undefined;
              throw error;
            });
            return loadedChildren;
          }
        : undefined,
    };
  }

  private wrapCanActivate(
    guards: CanActivate[] | undefined,
    environmentInjector: EnvironmentInjector,
  ): CanActivate[] | undefined {
    return guards?.map(guard => context => runInInjectionContext(environmentInjector, () =>
      typeof guard === 'function' ? guard(context) : guard.canActivate(context)
    ));
  }

  private wrapCanDeactivate(
    guards: CanDeactivate[] | undefined,
    environmentInjector: EnvironmentInjector,
  ): CanDeactivate[] | undefined {
    return guards?.map(guard => context => runInInjectionContext(environmentInjector, () =>
      typeof guard === 'function' ? guard(context) : guard.canDeactivate(context)
    ));
  }

  private wrapResolvers(
    resolvers: Record<string, Resolve> | undefined,
    paramsSchema: Record<string, ParamSchema<unknown>> | undefined,
    environmentInjector: EnvironmentInjector,
  ): Record<string, Resolve> | undefined {
    if (!resolvers && !paramsSchema) return undefined;

    const mergedResolvers: Record<string, Resolve> = {
      ...resolvers,
      ...(paramsSchema ? {
        __params: (context: NavigationContext) =>
          parseParamsRecord(paramsSchema, context.params),
      } : {}),
    };

    return Object.fromEntries(Object.entries(mergedResolvers).map(([key, resolver]) => [
      key,
      (context: NavigationContext) => runInInjectionContext(environmentInjector, () =>
        typeof resolver === 'function' ? resolver(context) : resolver.resolve(context)
      ),
    ]));
  }

  private angularComponent(component: Type<unknown>, environmentInjector: EnvironmentInjector): RouteComponent {
    return (route, context) => {
      const hostElement = document.createElement('vanilla-router-view');
      const elementInjector = Injector.create({
        providers: [
          { provide: VANILLA_ACTIVATED_ROUTE, useValue: route },
          { provide: VANILLA_ROUTE_RENDER_CONTEXT, useValue: context },
        ],
        parent: environmentInjector,
      });
      const componentRef = createComponent(component, {
        environmentInjector,
        elementInjector,
        hostElement,
      });
      let attached = false;

      try {
        this.applicationRef.attachView(componentRef.hostView);
        attached = true;
        componentRef.changeDetectorRef.detectChanges();
      } catch (error) {
        if (attached) {
          try {
            this.applicationRef.detachView(componentRef.hostView);
          } catch {}
        }
        componentRef.destroy();
        hostElement.remove();
        throw error;
      }

      return {
        node: hostElement,
        component: componentRef.instance,
        dispose: () => this.destroyComponent(componentRef, hostElement),
      };
    };
  }

  private destroyComponent(componentRef: ComponentRef<unknown>, hostElement: HTMLElement): void {
    const outlet = hostElement.parentElement;
    if (outlet?.matches('[data-router-outlet]')) {
      dispatchOutletLifecycleEvent(
        outlet,
        OUTLET_DEACTIVATE_EVENT,
        componentRef.instance,
      );
    }
    try {
      this.applicationRef.detachView(componentRef.hostView);
    } finally {
      componentRef.destroy();
      hostElement.remove();
    }
  }
}

/** A drop-in `<router-outlet>` element for templates that import this directive. */
@Directive({ selector: 'router-outlet', standalone: true })
export class VanillaRouterOutlet implements OnDestroy {
  private readonly router = inject(VanillaRouter);
  private readonly element = inject(ElementRef<HTMLElement>);
  private connectedRoot = false;

  @Output() readonly activate = new EventEmitter<unknown>();
  @Output() readonly deactivate = new EventEmitter<unknown>();

  constructor() {
    const outlet = this.element.nativeElement;
    outlet.setAttribute('data-router-outlet', '');

    if (!this.router.active) {
      this.router.registerOutlet(outlet);
      this.connectedRoot = true;
    }
  }

  ngOnDestroy(): void {
    if (this.connectedRoot) {
      this.router.unregisterOutlet(this.element.nativeElement);
    }
  }

  @HostListener(OUTLET_ACTIVATE_EVENT, ['$event'])
  onActivate(event: Event): void {
    this.activate.emit((event as CustomEvent<unknown>).detail);
  }

  @HostListener(OUTLET_DEACTIVATE_EVENT, ['$event'])
  onDeactivate(event: Event): void {
    this.deactivate.emit((event as CustomEvent<unknown>).detail);
  }
}

/** Minimal Angular-compatible `[routerLink]` directive. */
@Directive({ selector: '[routerLink]', standalone: true })
export class VanillaRouterLink {
  private readonly changeDetectorRef = inject(ChangeDetectorRef);
  private readonly destroyRef = inject(DestroyRef);
  private readonly router = inject(VanillaRouter);
  private target: string | readonly unknown[] = '';
  @HostBinding('attr.href') href = '';

  constructor() {
    watchRouterLocation(this.destroyRef, () => this.refreshHref());
    this.refreshHref();
  }

  @Input('routerLink')
  set routerLink(value: string | readonly unknown[] | null | undefined) {
    this.target = value ?? '';
    this.refreshHref();
  }

  @HostListener('click', ['$event'])
  onClick(event: MouseEvent): boolean {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return true;

    const link = event.currentTarget;
    if (
      link instanceof HTMLAnchorElement &&
      (link.target && link.target !== '_self' ||
        link.hasAttribute('download') ||
        link.rel.split(/\s+/).includes('external'))
    ) {
      return true;
    }

    event.preventDefault();
    void this.router.navigate(this.target).catch(error => {
      queueMicrotask(() => { throw error; });
    });
    return false;
  }

  private refreshHref(): void {
    this.href = this.router.href(this.target);
    this.changeDetectorRef.markForCheck();
  }
}

/** Registers routes declared by an eagerly or lazily loaded NgModule. */
@NgModule({
  imports: [VanillaRouterOutlet, VanillaRouterLink],
  exports: [VanillaRouterOutlet, VanillaRouterLink],
})
export class VanillaRouterModule {
  static forChild(routes: AngularRoutes): ModuleWithProviders<VanillaRouterModule> {
    return {
      ngModule: VanillaRouterModule,
      providers: [{ provide: VANILLA_ROUTER_ROUTES, useValue: routes, multi: true }],
    };
  }
}

/** Configures the Angular runtime adapter and starts initial navigation at bootstrap. */
export function provideVanillaRouter(
  routes: AngularRoutes,
  options: VanillaRouterOptions = {},
): EnvironmentProviders {
  return makeEnvironmentProviders([
    VanillaRouter,
    { provide: VANILLA_ROUTER_CONFIGURATION, useValue: { routes, ...options } },
    provideEnvironmentInitializer(() => inject(VanillaRouter).start()),
  ]);
}
