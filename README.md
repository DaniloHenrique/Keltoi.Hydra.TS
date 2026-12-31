# Keltoi.Hydra.TS

Keltoi.Hydra.TS is a TypeScript library of domain contracts and persistence building blocks. It combines entity and model abstractions, validation contracts, repository interfaces and a Knex-backed database repository in a ports-and-adapters style.

The central idea is to keep an input model, a validated entity, and a repository response as distinct parts of an action. An action coordinates them; each part has a focused responsibility.

## The model–validation–entity–repository cycle

A typical command or query follows this sequence:

1. The application creates a model from input data.
2. A validation component receives that model and checks it.
3. If valid, validation asks the model for its entity.
4. The model uses its injected entity factory to build the entity instance.
5. The action passes the validated entity to a repository for persistence or lookup.
6. The repository returns a `Result` describing its response.
7. The action can map repository data back through the model and return an application result.

```text
input -> model -> validation -> model.entity() -> entity factory -> entity
                                                       |
                                                       v
result <- model mapping <- Result <- repository <- validated entity
```

The factory is the bridge from model data to a concrete entity class. The model does not validate itself. Validation owns that decision and receives a model in its `validate` method.

### The contracts in this package

`IModel<TKey, TEntity>` requires a factory and an `entity()` method:

```ts
export interface IModel<TKey, TEntity extends IEntity<TKey>> {
  readonly factory: IEntityFactory<TKey, TEntity>;
  entity(): TEntity;
}
```

`IEntityFactory` names the storage table and builds an entity from data. `IModelValidator` accepts a model and returns a `Result` containing a result type or entity:

```ts
export interface IEntityFactory<TKey, TEntity extends IEntity<TKey>> {
  readonly tableName: string;
  build(data: {}): TEntity;
}

export interface IModelValidator<
  TKey,
  TEntity extends IEntity<TKey>,
  TModel extends IModel<TKey, TEntity>
> {
  validate(model: TModel): Result<ResultType | TEntity>;
}
```

These are contracts, not ready-made concrete classes. The package does not currently define a model base class, a validator implementation, or a command/query action that wires the whole cycle together. Applications supply those pieces and decide how validation errors and repository responses map to their public result.

### Example: create action in an application

The following example shows how an application can implement the contracts. `User`, `UserFactory`, `UserModel`, and `UserValidation` are application-defined types. The method names on the repository follow Hydra's database repository contract.

```ts
class UserModel implements IModel<string, User> {
  constructor(
    readonly factory: IEntityFactory<string, User>,
    private readonly input: { id: string; name: string }
  ) {}

  entity(): User {
    return this.factory.build(this.input);
  }
}

class UserValidation implements IModelValidator<string, User, UserModel> {
  validate(model: UserModel): Result<User | ResultType> {
    // Check input rules here. On success, model.entity() uses the model's factory.
    if (!model) {
      return new Result<ResultType>(422, ResultType.Validation, "Invalid input");
    }

    return new Result<User>(200, model.entity());
  }
}

async function createUser(
  input: { id: string; name: string },
  factory: IEntityFactory<string, User>,
  validation: UserValidation,
  repository: IDbRepository<User>
): Promise<Result<User | ResultType>> {
  const model = new UserModel(factory, input);
  const checked = validation.validate(model);

  if (checked.isError || checked.ok.data === null || typeof checked.ok.data !== "object") {
    return checked;
  }

  return repository.create(checked.ok.data);
}
```

This is an orchestration example, not a prescribed implementation. `Result` exposes `isError`, `error`, and `ok`; its `ok.data` is nullable, so the action checks that validation returned data before passing it to the repository. The example's main point is the dependency direction: validation asks the model for an entity, and the model delegates construction to its factory.

For read actions, a model can similarly interpret data returned by a repository and shape the result returned to the caller. The exact mapping belongs to the application model/action design; the current `IModel` contract itself only declares `factory` and `entity()`.

## Actions and handlers

Hydra defines handler contracts for common action shapes:

- `ICommandHandler<TCommand>.execute(command)` returns `Promise<Result<ResultType>>`.
- `IQueryHandler<TQuery, TResult>.query(query)` returns `Promise<Result<TResult | ResultType>>`.
- `IUseCaseHandler<TParam, TResult>.handle(param)` returns `Promise<Result<TResult | ResultType>>`.
- `IListHandler<TResult>.list()` returns `Promise<Result<TResult[] | ResultType>>`.

These interfaces describe entry points; they do not implement the cycle above. An application handler is a natural place to coordinate model construction, validation and repository calls.

`INode` and `Chain` provide a minimal asynchronous pipeline shape. `INode.next(param)` returns another node, and `Chain.handle(input, param)` invokes the first node's `next` method. They are generic building blocks, not a configured validation-to-repository pipeline.

## Entities and domain interfaces

An `IEntity<TKey>` exposes a stable `id` and two persistence projections: `toKey()` and `toData()`. The database repository uses these projections to form queries and writes.

Additional interfaces compose common domain properties:

- `IBeing<TKey>` adds a `description`.
- `IThing<TKey>` adds a `name`.
- `ISubstance<TKey>` combines `IBeing` and `IThing`.
- `ITraceable<TKey>` adds `createdAt`.
- `IChangeable<TKey>` adds optional `updatedAt` and an `active` flag.
- `IKeyLinking<TKeyAbscissa, TKeyOrdinate>` represents a pair of related keys.
- `ILinking<...>` represents a relation between two entities using that composite key.
- `IModelEntity<TKey>` describes an entity that can expose a model through `toModel()`.

These are TypeScript interfaces, so applications provide the concrete entity classes and their serialization behavior.

## Results and errors

Repository and handler contracts use `Result<T>`. A result carries a numeric code and optional data and message. `isError` is true for codes above 299; `error` exposes a structured `{ code, message }`, and `ok` exposes `{ code, data }`.

`ResultType` supplies common codes: `Success` (200), `Created` (201), `Updated` (202), `Deleted` (204), `BadRequest` (400), `Unauthorized` (401), `Forbidden` (403), `NotFound` (404), `Validation` (422), and `InternalServerError` (500). `IOk<T>` and `IError` are the corresponding lightweight shapes. Repository implementations decide which result type to return for each operation.

## Repositories and contexts

Repositories isolate data access behind contracts. Hydra has two repository boundaries: database repositories work with entities and a local database context, while API repositories describe operations against an API that lives outside the application boundary. The API repository pattern is intended to serve the model-facing side of that boundary: an application can use its models to represent or translate the remote API's request and response data while keeping transport details behind a repository contract.

The current API contracts are generic over `TEntity`: `IApiRepository<TEntity>` carries an `IApiContext`, `IReadRepository<TEntity>` defines `get` and `list`, and `ICommandRepository<TEntity>` defines `create`, `insert`, `update`, and `delete`. `IRestRepository<TEntity>` combines the read and command contracts. They define the boundary only; this package does not include a concrete HTTP client or API repository adapter, nor do these interfaces currently require `IModel` as their generic type. An application can place model-to-API mapping in its model/application layer and implement the repository against the remote service.

`IApiContext` is an agnostic representation of API context: it exposes a `Url` without prescribing a specific HTTP client or transport. `Url` stores a host name, port, and path. This lets an API repository depend on a small context contract while the application supplies the concrete access mechanism.

`IDbRepository<TEntity>` defines `insert`, `create`, `get`, `update`, `delete`, and `list`, plus a transaction setter. `IDbContext` exposes a Knex instance; `DbContext` wraps it and can create a `TransactionContext`.

`DbRepository<TKey, TEntity>` is the concrete Knex-backed base repository. It uses the injected entity factory's `tableName` for queries and `build()` to turn returned database rows into entity instances. `ThingRepository` adds `getByName`; `SubstanceRepository` adds `getByName` and `getByDescription`. The repository returns `Result` values and does not perform model validation.

The repository layer supports database-specific contracts for paging, cursor paging, ordering, searching, date-time, changeable, being, thing, substance and linking behavior. These interfaces let applications express specialized repository capabilities. They do not all have concrete implementations in this package.

## Project layout

```text
src/
  core/       Entity, model, factory, validation, result, and domain contracts
  context/    API and database context contracts and implementations
  handler/    Command, query, use-case, list, node, and chain contracts/building blocks
  repository/ API contracts and Knex-backed database repositories
  index.ts    Public package exports
```

## Installation and build

```sh
npm install
npm run build
```

The build uses `tsdown` to compile `src/index.ts` as an ES module and generate declaration files in `dist/`. The package entry points are configured in `package.json`.

The repository also defines an `npm test` script using Vitest. The checked-in `tests/core.test.ts` is currently commented out and refers to older APIs, so it does not serve as a current executable example of the model/validation flow.

## What changed from the earlier documentation

The earlier README described `IModel` as a DTO with `validate() -> Result`. That no longer matches the source: `IModel` now receives/exposes an `IEntityFactory` and provides `entity()`. Validation is represented separately by `IModelValidator.validate(model)`.

The earlier basic-usage snippet constructed `ThingRepository` with only a context and passed a plain object to `create`. The current constructor requires both an `IEntityFactory` and an `IDbContext`; `create` accepts a built entity, not an arbitrary input object. The entity factory is also used by `DbRepository` to build entities from database rows.

The earlier directory and feature descriptions overstated what the code currently implements. The code has repository interfaces and some concrete Knex repositories, but not a general action pipeline, concrete validators, concrete API repository adapters, or implementations for every specialized repository contract. CQRS-style handler interfaces and chain primitives are present as contracts/building blocks; applications still compose the full action flow.

The durable concepts remain: entities are distinct from persistence, repositories encapsulate data access, contexts provide infrastructure, results carry operation outcomes, and interfaces allow implementations to be substituted. The revised flow makes the model/factory/validation responsibilities explicit and grounds each claim in the current source.

## Contributing

1. Fork the repository and create a feature branch.
2. Make changes that fit the existing TypeScript contracts and implementation style.
3. Run the available checks for the change before opening a pull request.

Keep repositories focused on persistence and use the core types consistently.

## License

MIT © Keltoi.io




