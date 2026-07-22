# Vanilla Router

`vanilla-router` can render routes as regular DOM nodes or as Angular components. The Angular adapter is a focused replacement for the parts of Angular Router needed by an application shell: route matching, `<router-outlet>`, `[routerLink]`, standalone components, and lazy NgModules.

## Angular setup

Configure it during bootstrap and import the outlet and link directives where their templates use them:

```ts
import { bootstrapApplication } from '@angular/platform-browser';
import { provideVanillaRouter, type AngularRoutes } from 'vanilla-router';

const routes: AngularRoutes = [
  { path: '', component: HomeComponent },
  { path: 'settings', loadComponent: () => import('./settings.component').then(m => m.SettingsComponent) },
  { path: 'admin', loadChildren: () => import('./admin/admin.module').then(m => m.AdminModule) },
];

bootstrapApplication(AppComponent, {
  providers: [provideVanillaRouter(routes)],
});
```

```ts
import { Component } from '@angular/core';
import { VanillaRouterLink, VanillaRouterOutlet } from 'vanilla-router';

@Component({
  standalone: true,
  imports: [VanillaRouterLink, VanillaRouterOutlet],
  template: `
    <a routerLink="/settings">Settings</a>
    <router-outlet />
  `,
})
export class AppComponent {}
```

Nested routes use the same `<router-outlet>` directive in their parent component. Routed components can inject `VANILLA_ACTIVATED_ROUTE` to access the matched URL, parameters, query parameters, and route data, or `VANILLA_ROUTE_RENDER_CONTEXT` to access navigation and destroy signals.

## Lazy NgModules

A lazy module registers its child routes with `VanillaRouterModule.forChild`:

```ts
import { NgModule } from '@angular/core';
import { VanillaRouterModule } from 'vanilla-router';

@NgModule({
  imports: [
    VanillaRouterModule.forChild([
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
