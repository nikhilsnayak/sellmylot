# Code layout and naming

These rules apply to the app packages: contracts, client-runtime, backend and web. When a rule and
the code disagree, fix one of them in the same change.

## Terms

- **Module**: one domain, such as `Auction` or `Session`. A domain has its own data, rules and
  errors. A module lives in `src/modules/<Domain>/` and has the same name in every package.
- **Feature**: something a person sees and uses, such as creating an auction. A feature has no
  folder. An entry point builds it from the pieces of one or more modules.
- **Entry point**: a file directly in `src/`, or `Backend.ts`. Only entry points compose pieces from
  several modules.
- **Unit**: a piece that runs and needs layers: a web page, an RPC handlers layer, a Cluster entity
  layer, an RPC middleware layer.
- **Domain layer**: a layer a module defines, such as a Command, a Query, a handlers layer or an
  entity layer.
- **Platform layer**: a layer that knows no domain, such as the HTTP client, the RPC client and
  server, the router, secure random, the cluster, serialization, the toaster.

## Folders

```
src/
  <EntryPoint>.ts              composes modules and provides platform layers
  lib/                         infrastructure that knows no domain
  modules/<Domain>/            everything this package does for one domain
```

- A module holds all of its package's code for its domain, pages included.
- Put a file in `lib/` only if it would make sense in an app with different domains.
- An entry point or wiring file holds only its own composition. Code that knows no domain and that
  other files import goes in `lib/`: `RequestError` and the request policy live in client-runtime's
  `lib/rpc/`, not in `AppRpcClient.ts`.
- Contracts splits `lib/` by role, as it splits a module: `Errors.ts`, `Middleware.ts`. The other
  packages group `lib/` by concern once it has more than one file (`lib/db/`, `lib/rpc/`).
- Name each file after its job (`Rpcs.ts`, `Handlers.ts`, `Queries.ts`) or its main export
  (`Auction.ts`, `AuctionPage.ts`, `AuctionPageLogic.ts`).
- Put each test beside its file, under the same name: `AuctionPage.test.ts` tests `AuctionPage.ts`.
  There is no `tests/` folder.
- Client test data for a domain lives in client-runtime's `modules/<Domain>/Fixtures.ts`, and web
  tests import it. Backend tests keep their data in the test file.

## Packages

```
packages/contracts/src/
  AppRpcs.ts                   every module's RPC group, the app middleware, serialization
  lib/
    Errors.ts                  errors any RPC can fail with (InternalServerError)
    Middleware.ts              RPC middleware for every group (RpcDefectBoundaryMiddleware)
  modules/<Domain>/
    Schemas.ts                 ids and data shapes: schemas, brands and their types
    Rules.ts                   pure rules both sides must agree on (minimumBid, softClose)
    Errors.ts                  tagged errors, and each RPC's error union
    Rpcs.ts                    <Domain>Rpcs
    Middleware.ts              RPC middleware the domain defines, and the services it provides

apps/backend/
  Backend.ts                   entry point: the backend Worker, the cluster, the entities, logging
  src/
    AppLayer.ts                entry point: RPC server, middleware
    lib/                       db/, rpc/, cluster/
    modules/<Domain>/
      <Entity>.ts              a Cluster entity, its state and <Entity>Layer (Auction.ts)
      Handlers.ts              <Domain>HandlersLayer for <Domain>Rpcs
      Migrations.ts            the entity's SQLite migrations
      <Name>Middleware.ts      <Name>MiddlewareLayer for a contracts middleware

packages/infra/src/
  Compatibility.ts             the Workers compatibility date every Worker shares
  RpcForwarder.ts              each client website's Worker: forwards /rpc to the backend binding

packages/client-runtime/src/
  AppRpcClient.ts              the RPC client
  AppRpcTestClient.ts          an in-memory RPC client for tests
  lib/                         rpc/ (request errors and request policy), other helpers that know no domain
  modules/<Domain>/
    Queries.ts                 Query services, shared by every component that reads or writes them
    Format.ts                  how the domain's values read on screen
    <Component>Logic.ts        one component's logic and Commands
    Fixtures.ts

apps/web/
  src/
    Main.ts                    entry point: mounts App, provides platform layers
    App.ts                     entry point and composition root: routes to pages, app-wide services
    Routes.ts                  AppRoute
    theme/                     design tokens and shared styles
    modules/<Domain>/
      <Component>.ts           a component: the view for <Component>Logic, or a stateless one
      <Command>.ts             the web implementation of a host Command (ShareAuction.ts)
```

Create a file only when the module has that job. For example, `Session` has no `Rpcs.ts` and
`Auction` has no `Middleware.ts`.

## Dependencies

- Contracts imports no workspace package. Backend, client-runtime and infra import contracts. Web
  imports client-runtime and contracts. Backend imports infra. Web and backend never import each
  other, and web never imports infra.
- `alchemy.run.ts` is the one stack: it imports the backend Worker, which has no public URL, and
  declares each client website, which binds it as `BACKEND` and runs infra's `RpcForwarder.ts`.
  The forwarder sends `/rpc` to that binding, so every client calls the backend on its own origin.
- A module may import `lib/`; `lib/` never imports a module.
- There are no barrel files (`index.ts`). Every import names the file that defines what it imports,
  so a reader sees where each name comes from and an import never pulls in a whole module.
- A module imports another module's files only when its own domain depends on the other one. For
  example, Auction's RPCs import Session's `Middleware.ts`.
- A module never imports an entry point, except for app wiring in client-runtime and web:
  `AppRpcClient.ts` and `Routes.ts`.

## Layers

**A unit provides the domain layers it uses, in the file that defines it. Entry points compose units
and provide only platform layers.**

| Package        | Where domain layers are provided                                                                                                                      | What entry points provide                                                                                                                              |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| contracts      | Defines no layers.                                                                                                                                    | none                                                                                                                                                   |
| client-runtime | Defines them: each `<Component>Logic.ts` exports `<Component>Layer`, which merges the layers of its Commands and Queries. It provides nothing itself. | none                                                                                                                                                   |
| web            | Each component with Commands or Queries, with `Component.provide`: its `<Component>Layer`, and the web implementation of any host Command it runs.    | `Main.ts`: router, HTTP client, RPC client, secure random. `App.ts`: stateful app-wide services.                                                       |
| backend        | `Handlers.ts`, `<Entity>.ts` and middleware files close over any domain service they use with `Layer.provide`.                                        | `AppLayer.ts`: RPC server and protocol, serialization, secure random, digest. `Backend.ts`: cluster, entities, SQL client options, logging, telemetry. |

- A component exports one name: the provided component. There is no bare twin such as
  `AuctionPageNoDeps`.
- Tests use the provided component. A Story or Scene answers Commands and Queries itself, so it
  never builds the component's layers.
- A Scene shows a child component as a leaf: its own view doesn't run. Each component has its own
  test, and a parent's test checks only the markup it draws itself and the slot content it passes.
- Stateful app-wide services, such as a toaster, are provided by `App.ts`, the root component that
  owns their lifetime.
- On the web, this is what makes code splitting possible. A page loaded with `Component.lazy`
  carries its layers into its own chunk only if the page provides them. A static import of the page
  or its layers from an entry point pulls them back into the entry chunk.
- On the backend, chunking doesn't matter. The same rule still holds there, so the whole repository
  works one way.

## Components and Commands

- Every piece of markup is a component or sits inline in its component's view. There are no view
  functions that take `h` and return markup. Pure helpers that compute values are fine.
- A component owns the state and Commands it uses: `JoinSection` owns the name form and
  `JoinAuction`, and `AuctionPage` only picks which phase to show.
- A component with state or Commands has a `<Component>Logic.ts` in client-runtime. A stateless
  component is defined in web with `Html.component`, an empty `model` and a `Schema.Never` message,
  and reads `h.props`.
- A page is the layout for its module: it draws the frame shared by every state and renders the
  component for the current state inside it, as a Next.js `layout` wraps its `children`.
- A parent that narrows a union, such as the auction's phase, passes the narrowed part to its
  children as a prop. Children never narrow it again from the whole value.
- Pure helpers shared by several components of a module live in a client-runtime file named after
  their subject (`Participants.ts`, `Format.ts`).
- A rule the backend enforces and the client must reproduce lives in contracts'
  `modules/<Domain>/Rules.ts`: if it changed on one side only, the two would disagree about the
  domain. A helper only the client needs stays in client-runtime, and one only the backend needs
  stays in the backend. `Rules.ts` imports `Schemas.ts`, never the reverse.
- `<Component>Logic.ts` holds the component's Model, Message and Events schemas, its Commands, the
  pure helpers its view needs, `.logic()` and `<Component>Layer`.
- A Command lives in the logic file of the component that runs it and returns that component's
  messages. If two components need the same write, each keeps its own Command over the same RPC.
- A host Command is declared in client-runtime but needs the host to run, such as one that writes to
  the clipboard. It is declared in the logic file of the component that runs it and implemented in a
  web file of the same module named after the Command, and that component provides the
  implementation.
- Queries live in `Queries.ts`. A Query's cache is shared by every component that reads or writes
  it, so no single component owns it.

## Naming

- One name per concept. A domain's name means the whole domain. Only the module, its entity, its RPC
  group and its route use it bare (`Auction`, `AuctionRpcs`, `AppRoute.Auction`); its parts get
  their own words (`AuctionView`, `AuctionPhase`).
- Schemas: `<Component>Model`, `<Component>Message`, `<Component>Events`.
- Messages state what happened, in the past tense: `UpdatedName`, `RequestedJoin`, `SucceededJoin`,
  `FailedJoin`, `Ticked`. A user's request is `Requested<Action>` and its outcome
  `Succeeded<Action>` or `Failed<Action>`, with the same `<Action>`. While it runs, the status is
  `Busy`.
- Command and Query keys: `<Domain>/<Name>`, with the class named `<Name>` (`Auction/PlaceBid`).
- Layers: `<Thing>Layer` (`AuctionPageLayer`, `AuctionHandlersLayer`, `SessionMiddlewareLayer`). A
  service class exposes its layer as a static `layer`, or `layer<Variant>` when it has several
  (`AppRpcClient.layerHttp`).
- RPCs: `<Domain>.<Verb>` (`Auction.Bid`). RPC error unions: `<Action>Error` (`PlaceBidError`).
  Client failure unions add `RequestError`: `<Action>Failure` (`PlaceBidFailure`).

## Package imports

- `package.json` `imports` maps only folders that other folders of the same package import:
  `#lib/*`, `#modules/*`, `#theme/*`. Map a folder only in packages that have it.
- There is no alias for `src/` itself. Imports within a folder are relative, and so are imports of
  entry-point and wiring files (`../../AppRpcClient.ts`).
- A package's `exports` expose only what other packages import: `./modules/*` and `./lib/*` as files
  without the `.ts` (`"./modules/*": "./src/modules/*.ts"`), and entry points by name (`./AppRpcs`,
  `./AppRpcClient`). Other packages import the exact file:
  `@sellmylot/contracts/modules/Auction/Schemas`.
