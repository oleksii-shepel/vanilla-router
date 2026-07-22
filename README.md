# Vanilla Router

`vanilla-router` renders regular DOM nodes. Streamix is its deliberately small Angular component bridge: it supports standalone components, lazy route arrays, and lazy NgModules without adopting Angular Router serializers or root-module configuration.

## Streamix setup

Configure it during bootstrap and import the outlet and link directives where their templates use them:

```ts
import { bootstrapApplication } from '@angular/platform-browser';
import { provideStreamixRouter, type StreamixRoutes } from 'vanilla-router';

const routes: StreamixRoutes = [
  { path: '', component: HomeComponent },
  { path: 'settings', loadComponent: () => import('./settings.component').then(m => m.SettingsComponent) },
  { path: 'admin', loadChildren: () => import('./admin/admin.module').then(m => m.AdminModule) },
];

bootstrapApplication(AppComponent, {
  providers: [provideStreamixRouter(routes)],
});
```

```ts
import { Component } from '@angular/core';
import { StreamixLink, StreamixOutlet } from 'vanilla-router';

@Component({
  standalone: true,
  imports: [StreamixLink, StreamixOutlet],
  template: `
    <a streamixLink="/settings">Settings</a>
    <streamix-outlet />
  `,
})
export class AppComponent {}
```

Nested routes use the same `<streamix-outlet>` directive in their parent component. Routed components can inject `STREAMIX_ROUTE` to access the matched URL, parameters, query parameters, and route data, or `STREAMIX_ROUTE_CONTEXT` to access navigation and destroy signals.

## Lazy NgModules

A lazy module registers its child routes with `StreamixRouterModule.forChild`:

```ts
import { NgModule } from '@angular/core';
import { StreamixRouterModule } from 'vanilla-router';

@NgModule({
  imports: [
    StreamixRouterModule.forChild([
      { path: '', component: AdminHomeComponent },
      { path: 'users', component: UsersComponent },
    ]),
  ],
})
export class AdminModule {}
```

## Checks

```bash
npm run test:types
npm test
npx ng build vanilla-router
```
