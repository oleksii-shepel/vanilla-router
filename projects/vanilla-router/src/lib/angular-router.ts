import { APP_BASE_HREF } from '@angular/common';
import {
  ApplicationRef,
  ComponentRef,
  Directive,
  ElementRef,
  EnvironmentInjector,
  EnvironmentProviders,
  HostBinding,
  HostListener,
  Injectable,
  InjectionToken,
  Injector,
  Input,
  ModuleWithProviders,
  NgModule,
  OnDestroy,
  Type,
  createComponent,
  createNgModule,
  inject,
  makeEnvironmentProviders,
  provideEnvironmentInitializer,
} from '@angular/core';

import {
  ActivatedRoute,
  CanActivate,
  CanDeactivate,
  NavigationOptions,
  Resolve,
  Route,
  RouteComponent,
  Router,
  RouterState,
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
  canActivate?: CanActivate[];
  canDeactivate?: CanDeactivate[];
  resolve?: Record<string, Resolve>;
}

export type AngularRoutes = AngularRoute[];

export interface VanillaRouterOptions {
  baseHref?: string;
  enableTracing?: boolean;
  maxRedirects?: number;
}

interface RouterConfiguration extends VanillaRouterOptions {
  readonly routes: AngularRoutes;
}

/** Inject this token from a routed component to read its matched URL, params, and data. */
export const VANILLA_ACTIVATED_ROUTE = new InjectionToken<ActivatedRoute>('VANILLA_ACTIVATED_ROUTE');

const VANILLA_ROUTER_CONFIGURATION = new InjectionToken<RouterConfiguration>('VANILLA_ROUTER_CONFIGURATION');
const VANILLA_ROUTER_ROUTES = new InjectionToken<AngularRoutes[]>('VANILLA_ROUTER_ROUTES');

function unwrapDefault<T>(value: T | { default: T }): T {
  return value !== null && typeof value === 'object' && 'default' in value
    ? value.default
    : value as T;
}

function isRouteArray(value: AngularRoutes | Type<unknown>): value is AngularRoutes {
  return Array.isArray(value);
}

function linkTarget(value: string | readonly unknown[] | null | undefined): string {
  if (typeof value === 'string') return value;
  if (!value) return '';

  const target = value.map(segment => String(segment).replace(/^\/+|\/+$/g, '')).filter(Boolean).join('/');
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

  get state(): RouterState {
    return this.requireRouter().state;
  }

  get url(): string {
    const route = this.router?.state.current;
    return route ? route.url.pathname + route.url.search + route.url.hash : '';
  }

  start(): void {
    this.startRequested = true;
    this.router?.start();
  }

  navigateByUrl(target: string | URL, options?: NavigationOptions): Promise<boolean> {
    this.requireRouter().navigate(target, options);
    return Promise.resolve(true);
  }

  navigate(commands: string | readonly unknown[], options?: NavigationOptions): Promise<boolean> {
    return this.navigateByUrl(linkTarget(commands), options);
  }

  href(target: string | readonly unknown[]): string {
    return this.requireRouter().href(linkTarget(target));
  }

  registerOutlet(outlet: HTMLElement): void {
    if (this.outlet && this.outlet !== outlet) return;
    this.outlet = outlet;

    if (!this.router) {
      this.router = createRouter({
        routes: this.toVanillaRoutes(this.configuration.routes, this.environmentInjector),
        outlet,
        baseHref: this.configuration.baseHref ?? this.baseHref,
        enableTracing: this.configuration.enableTracing,
        maxRedirects: this.configuration.maxRedirects,
      });
    }

    if (this.startRequested) this.router.start();
  }

  unregisterOutlet(outlet: HTMLElement): void {
    if (this.outlet !== outlet) return;
    this.router?.dispose();
    this.router = null;
    this.outlet = null;
  }

  ngOnDestroy(): void {
    this.router?.dispose();
    this.router = null;
    for (const moduleRef of this.lazyModuleRefs) moduleRef.destroy();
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

    return {
      path: route.path,
      redirectTo: route.redirectTo,
      data: route.data,
      canActivate: route.canActivate,
      canDeactivate: route.canDeactivate,
      resolve: route.resolve,
      children: route.children ? this.toVanillaRoutes(route.children, environmentInjector) : undefined,
      loadComponent: component
        ? () => this.angularComponent(component, environmentInjector)
        : loadComponent
          ? async () => this.angularComponent(unwrapDefault(await loadComponent()), environmentInjector)
          : undefined,
      loadChildren: loadChildren
        ? async () => {
          const loaded = unwrapDefault(await loadChildren());
          if (isRouteArray(loaded)) return this.toVanillaRoutes(loaded, environmentInjector);

          const moduleRef = createNgModule(loaded, environmentInjector);
          this.lazyModuleRefs.add(moduleRef);
          const routeGroups = moduleRef.injector.get(VANILLA_ROUTER_ROUTES, []);
          const childRoutes = routeGroups.flat();
          if (childRoutes.length === 0) {
            throw new Error('Lazy NgModule has no routes. Import VanillaRouterModule.forChild(routes).');
          }
          return this.toVanillaRoutes(childRoutes, moduleRef.injector as EnvironmentInjector);
        }
        : undefined,
    };
  }

  private angularComponent(component: Type<unknown>, environmentInjector: EnvironmentInjector): RouteComponent {
    return (route) => {
      const hostElement = document.createElement('vanilla-router-view');
      const elementInjector = Injector.create({
        providers: [{ provide: VANILLA_ACTIVATED_ROUTE, useValue: route }],
        parent: environmentInjector,
      });
      const componentRef = createComponent(component, { environmentInjector, elementInjector, hostElement });
      this.applicationRef.attachView(componentRef.hostView);
      componentRef.changeDetectorRef.detectChanges();

      return {
        node: hostElement,
        dispose: () => this.destroyComponent(componentRef),
      };
    };
  }

  private destroyComponent(componentRef: ComponentRef<unknown>): void {
    this.applicationRef.detachView(componentRef.hostView);
    componentRef.destroy();
  }
}

/** A drop-in `<router-outlet>` element for templates that import this directive. */
@Directive({ selector: 'router-outlet', standalone: true })
export class VanillaRouterOutlet implements OnDestroy {
  private readonly router = inject(VanillaRouter);
  private readonly element = inject(ElementRef<HTMLElement>);

  constructor() {
    this.element.nativeElement.setAttribute('data-router-outlet', '');
    this.router.registerOutlet(this.element.nativeElement);
  }

  ngOnDestroy(): void {
    this.router.unregisterOutlet(this.element.nativeElement);
  }
}

/** Minimal Angular-compatible `[routerLink]` directive. */
@Directive({ selector: '[routerLink]', standalone: true })
export class VanillaRouterLink {
  private readonly router = inject(VanillaRouter);
  private target: string | readonly unknown[] = '';

  @Input('routerLink')
  set routerLink(value: string | readonly unknown[] | null | undefined) {
    this.target = value ?? '';
  }

  @HostBinding('attr.href')
  get href(): string {
    return this.router.href(this.target);
  }

  @HostListener('click', ['$event'])
  onClick(event: MouseEvent): boolean {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return true;
    event.preventDefault();
    void this.router.navigate(this.target);
    return false;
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
