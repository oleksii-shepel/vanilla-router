# vanilla-router

`vanilla-router` provides three router surfaces built on the same navigation engine:

- `createRouter(...)`: framework-agnostic DOM router
- `AngularRouter`: Angular adapter with Angular-style route definitions, `<router-outlet>`, and `[routerLink]`
- `StreamixRouter`: Angular adapter with typed path/query helpers and Streamix-specific route hooks

All three share the same core behavior for matching, guards, resolvers, history integration, scroll restoration, view transitions, and preloading.

## Build

```bash
ng build vanilla-router
```

## Test

```bash
npm test
```

## Shared Behavior

These features are implemented in the core router and therefore available through all three surfaces:

- nested routes
- lazy route trees via `loadChildren`
- lazy components via `loadComponent`
- redirects
- guard pipelines
- resolver pipelines
- browser history state
- back/forward integration
- scroll restoration
- View Transitions API integration
- lazy preloading

### Back Button Behavior

Yes: when the user clicks the browser Back or Forward button, the router navigates through the previous route.

Behavior details:

- if the previous history entry is another route inside the same SPA document, the browser fires `popstate` and the router runs a normal navigation
- that navigation still goes through route matching, `canDeactivate`, `canActivate`, resolvers, lazy loading, and rendering
- if the navigation succeeds, the previous route becomes active
- if the navigation is blocked, the router restores the current URL and keeps the current route active
- if `scrollRestoration: 'restore'` is enabled, saved scroll is restored on back/forward navigations

This means browser history is not bypassed, but it is still router-controlled.

If the previous history entry is a different document entirely, the browser leaves the SPA in the normal way.

## 1. Core DOM Router

Use `createRouter(config)` when you want the routing engine without Angular component mounting.

```ts
import { createRouter, type Route } from 'vanilla-router';

const routes: Route[] = [
  {
    path: '',
    loadComponent: async () => () => document.createTextNode('Home'),
  },
  {
    path: 'about',
    loadComponent: async () => () => document.createTextNode('About'),
  },
];

const router = createRouter({
  routes,
  outlet: document.getElementById('app'),
});

router.start();
```

### Core Route Shape

`Route` supports:

- `path`
- `loadComponent`
- `children`
- `loadChildren`
- `redirectTo`
- `data`
- `resolve`
- `canActivate`
- `canDeactivate`
- `preload`
- `viewTransition`

### Core Router API

The returned router instance exposes:

- `start()`
- `stop()`
- `dispose()`
- `navigate(target, options?)`
- `replace(target, state?)`
- `back()`
- `forward()`
- `href(target)`
- `createLink(to, text, className?)`
- `updateHistoryState(state)`
- `preload()`
- `state`

### Router State

`router.state` exposes:

- `current`
- `pending`
- `phase`
- `error`
- `path`
- `params`
- `query`
- `data`
- `historyState`
- `routeConfig`

`current.params` are always raw string params from the path template. If you want parsed params, use adapter-level `paramsSchema` support described below.

### Navigation Options

Programmatic navigation supports:

```ts
await router.navigate('/projects/42', {
  replace: false,
  state: { from: 'dashboard' },
});
```

### Core Runtime Options

`createRouter({ ... })` supports:

- `baseHref`
- `enableTracing`
- `maxRedirects`
- `onSameUrlNavigation`
- `scrollRestoration`
- `preloading`
- `viewTransitions`
- `navigateExternal`
- `onOutletActivate`
- `render`
- `renderNotFound`
- `renderError`
- `onStateChange`

### Scroll Restoration

Available modes:

- `preserve`: do not change scroll
- `top`: scroll to `(0, 0)` after successful navigation
- `restore`: restore saved scroll on browser back/forward, otherwise scroll to top

### View Transitions

`viewTransitions` supports:

- `true` / `false`
- a predicate function receiving `{ from, to, url, phase, routeConfig, routeChain, error }`

Routes can override the global behavior with `viewTransition?: boolean`.

```ts
const router = createRouter({
  routes,
  outlet,
  viewTransitions: ({ from, to, phase }) =>
    phase === 'success' && from?.path !== to?.path,
});
```

### Preloading

Available strategies:

- `none`
- `eager`
- `idle`

Routes can opt out with `preload: false`, and you can manually trigger preloading with `router.preload()`.

## 2. Angular Adapter: `AngularRouter`

Use `provideVanillaRouter(routes, options)` when you want Angular-mounted components with Angular-style route definitions.

```ts
import { bootstrapApplication } from '@angular/platform-browser';
import {
  VanillaRouterOutlet,
  provideVanillaRouter,
  type AngularRoutes,
} from 'vanilla-router';

const routes: AngularRoutes = [
  {
    path: '',
    component: HomePageComponent,
  },
  {
    path: 'projects/:projectId',
    loadComponent: () => import('./project.page').then(m => m.ProjectPageComponent),
  },
];

bootstrapApplication(AppComponent, {
  providers: [provideVanillaRouter(routes)],
});
```

Template:

```html
<router-outlet></router-outlet>
```

### Angular Route Shape

`AngularRoute` supports:

- `path`
- `component`
- `loadComponent`
- `children`
- `loadChildren`
- `redirectTo`
- `data`
- `resolve`
- `canActivate`
- `canDeactivate`
- `preload`
- `viewTransition`
- `paramsSchema`

### Angular Router API

Inject `AngularRouter` to access:

- `start()`
- `navigateByUrl(url, options?)`
- `navigate(commands, options?)`
- `href(commands)`
- `updateHistoryState(state)`
- `preload()`
- `state`
- `url`
- `active`

### Router Outlet And Links

- `VanillaRouterOutlet` mounts the routed Angular component tree
- `VanillaRouterLink` is a minimal Angular-compatible `[routerLink]` directive

```html
<a routerLink="/projects/42">Project</a>
<router-outlet></router-outlet>
```

### Activated Route Injection

Inject `VANILLA_ACTIVATED_ROUTE` inside a routed component:

```ts
const route = inject(VANILLA_ACTIVATED_ROUTE);
```

That gives access to:

- `url`
- `path`
- `params`
- `queryParams`
- `data`
- `historyState`
- `config`

### `paramsSchema`

`paramsSchema` parses path params into typed values and exposes them through `route.data.__params`.

```ts
const routes: AngularRoutes = [
  {
    path: 'projects/:projectId',
    component: ProjectPageComponent,
    paramsSchema: {
      projectId: s.number({ min: 1 }),
    },
  },
];
```

Inside the routed component:

```ts
const route = inject(VANILLA_ACTIVATED_ROUTE);
const params = route.data.__params as { projectId: number };
```

## 3. Streamix Router

Use `provideStreamixRouter(routes, options)` when you want Angular mounting plus typed navigation helpers for paths, params, and query strings.

```ts
import { bootstrapApplication } from '@angular/platform-browser';
import {
  StreamixOutlet,
  StreamixRouter,
  provideStreamixRouter,
  type StreamixRoutes,
} from 'vanilla-router';

const routes = [
  {
    path: '',
    component: HomePageComponent,
  },
  {
    path: 'projects/:projectId',
    loadComponent: () => import('./project.page').then(m => m.ProjectPageComponent),
  },
] as const satisfies StreamixRoutes;

bootstrapApplication(AppComponent, {
  providers: [provideStreamixRouter(routes)],
});
```

Template:

```html
<streamix-outlet />
```

### Streamix Route Shape

`StreamixRoute` supports:

- `path`
- `component`
- `loadComponent`
- `children`
- `loadChildren`
- `redirectTo`
- `data`
- `beforeEnter`
- `beforeLeave`
- `load`
- `paramsSchema`
- `searchSchema`
- `preload`
- `viewTransition`

You do not need a helper like `defineRoute()`. Define routes directly and keep literal typing with `as const satisfies StreamixRoutes`.

### Standalone Components

`component` and `loadComponent` are standalone-first. Routed components are created with Angular's runtime component API.

`loadChildren` supports:

- returning another `StreamixRoutes` array
- returning an NgModule that registers child routes through `StreamixRouterModule.forChild(routes)`

### Streamix Router API

Inject `StreamixRouter` to access:

- `typed.navigate(...)`
- `typed.href(...)`
- `typedNavigate`
- `typedHref`
- `navigate(target, options?)`
- `rawNavigate(target, options?)`
- `href(target)`
- `rawHref(target)`
- `updateHistoryState(state)`
- `preload()`
- `state`
- `url`
- `active`

Use `typed.navigate(...)` and `typed.href(...)` when you want compile-time checking. Use `navigate(...)` or `rawNavigate(...)` as escape hatches for arbitrary URLs.

### Typed Params And Query

`paramsSchema` and `searchSchema` are separate:

- `paramsSchema` is for path params like `:projectId`
- `searchSchema` is for the query string

```ts
import { s, type StreamixRoutes } from 'vanilla-router';

const routes = [
  {
    path: 'projects/:projectId',
    component: ProjectPageComponent,
    paramsSchema: {
      projectId: s.number({ min: 1 }),
    },
    searchSchema: {
      tab: s.string('overview'),
      page: s.number({ default: 1, min: 1 }),
      tags: s.array(),
      draft: s.optional(s.boolean()),
    },
  },
] as const satisfies StreamixRoutes;
```

Typed navigation:

```ts
class ProjectActions {
  private readonly router = inject(StreamixRouter<typeof routes>);

  openProject(projectId: number) {
    return this.router.typed.navigate('projects/:projectId', { projectId }, {
      search: {
        tab: 'activity',
        page: 2,
      },
      state: { from: 'dashboard' },
    });
  }

  projectHref(projectId: number) {
    return this.router.typed.href('projects/:projectId', { projectId }, {
      search: { tab: 'overview' },
    });
  }
}
```

### Runtime Parsed Params And Search

Parsed values are merged into route data under reserved keys:

- `__params`
- `__search`

```ts
const route = inject(STREAMIX_ROUTE);

const params = route.data.__params as {
  projectId: number;
};

const search = route.data.__search as {
  tab: string;
  page: number;
  tags: readonly string[];
  draft?: boolean;
};
```

Raw route params remain available through `route.params` as strings. Parsed values live in `route.data.__params`.

### Streamix Directives

- `StreamixOutlet` mounts the routed Angular component tree and emits `activate` / `deactivate`
- `StreamixLink` keeps anchor `href` synchronized and intercepts local navigations
- `StreamixRouterModule.forChild(routes)` registers routes from a lazy NgModule

## Schema Helpers

Use the shared schema helpers from `s`:

- `s.string(defaultValue?)`
- `s.number({ default?, min?, max? })`
- `s.boolean(defaultValue?)`
- `s.array(defaultValue?)`
- `s.date(defaultValue?)`
- `s.optional(inner)`

Recommended usage:

- `paramsSchema`: `string`, `number`, `boolean`, `date`, `optional(...)`
- `searchSchema`: `string`, `number`, `boolean`, `array`, `date`, `optional(...)`

`searchSchema` is query-only. It does not apply validation rules to path segments.
