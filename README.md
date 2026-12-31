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

## User examples: create and get

These examples wire the contracts into application handlers. The `User` entity, factory, model, validator, repository implementation, and handlers are application code. Hydra provides `IEntity`, `IEntityFactory`, `IModel`, `IModelValidator`, `ICommandHandler`, `IQueryHandler`, `IDbRepository`, and `Result` as the contracts and building blocks.

The model below implements Hydra's `IModel` and adds an application-specific `view()` method for converting a repository entity into a query response. `IModel` itself only requires `factory` and `entity()`.

```ts
import {
  Result,
  ResultType,
  type IEntity,
  type IEntityFactory,
  type IModel,
  type IModelValidator,
  type IDbRepository,
  type ICommandHandler,
  type IQueryHandler,
} from "@keltoi/hydra-ts";

class User implements IEntity<string> {
  constructor(
    readonly id: string,
    readonly name: string,
  ) {}

  toKey() {
    return { id: this.id };
  }

  toData() {
    return { name: this.name };
  }
}

class UserFactory implements IEntityFactory<string, User> {
  readonly tableName = "users";

  build(data: any): User {
    return new User(data.id, data.name);
  }
}

type UserInput = { id: string; name: string };
type UserView = { id: string; name: string };

class UserModel implements IModel<string, User> {
  constructor(
    readonly factory: IEntityFactory<string, User>,
    private readonly data: UserInput,
  ) {}

  entity(): User {
    return this.factory.build(this.data);
  }

  view(user: User): UserView {
    return { id: user.id, name: user.name };
  }
}

class UserValidation implements IModelValidator<string, User, UserModel> {
  validate(model: UserModel): Result<User | ResultType> {
    const user = model.entity();

    if (!user.id || !user.name.trim()) {
      return new Result<ResultType>(422, ResultType.Validation, "User id and name are required");
    }

    return new Result<User>(200, user);
  }
}
```

### Create a user with a command handler

`ICommandHandler.execute()` returns a result code. Validation produces the entity through the model's factory, then the repository persists that entity. The handler turns the repository response into the command result.

```ts
class CreateUserCommandHandler implements ICommandHandler<UserModel> {
  constructor(
    private readonly validation: UserValidation,
    private readonly users: IDbRepository<User>,
  ) {}

  async execute(model: UserModel): Promise<Result<ResultType>> {
    const checked = this.validation.validate(model);
    const user = checked.ok.data;

    if (checked.isError || user === null || typeof user !== "object") {
      const code = checked.isError ? checked.error.code : ResultType.Validation;
      const message = checked.isError ? checked.error.message : "User validation returned no entity";
      return new Result<ResultType>(code, code as ResultType, message);
    }

    const saved = await this.users.create(user);

    if (saved.isError) {
      const code = saved.error.code;
      return new Result<ResultType>(code, code as ResultType, saved.error.message);
    }

    return new Result<ResultType>(saved.ok.code, ResultType.Created);
  }
}

const factory = new UserFactory();
const model = new UserModel(factory, { id: "u-42", name: "Ada Lovelace" });
declare const validation: UserValidation;
declare const userRepository: IDbRepository<User>;

const createUser = new CreateUserCommandHandler(validation, userRepository);
const created = await createUser.execute(model);
```

Here `validation` is a `UserValidation` and `userRepository` is an application-provided `IDbRepository<User>` implementation, such as a configured `DbRepository` subclass. `DbRepository.create()` returns the created entity when the insert succeeds; this command handler reports the status code to its caller.

### Get a user with a query handler

The repository's `get()` method accepts an entity because it uses `entity.toKey()` to form the lookup. The query model therefore uses the factory to build a key-bearing entity, then maps the entity returned by the repository to the query response.

```ts
class GetUserQueryHandler implements IQueryHandler<UserModel, UserView> {
  constructor(private readonly users: IDbRepository<User>) {}

  async query(model: UserModel): Promise<Result<UserView | ResultType>> {
    const found = await this.users.get(model.entity());

    if (found.isError) {
      const code = found.error.code;
      return new Result<UserView | ResultType>(code, code as ResultType, found.error.message);
    }

    const user = found.ok.data;
    if (user === null || typeof user !== "object") {
      return new Result<UserView | ResultType>(404, ResultType.NotFound, "User was not returned");
    }

    return new Result<UserView>(found.ok.code, model.view(user));
  }
}

const lookup = new UserModel(factory, { id: "u-42", name: "" });
const getUser = new GetUserQueryHandler(userRepository);
const result = await getUser.query(lookup);
```

The lookup model only needs an id for this repository operation; the blank name is not validated because this example's query handler performs a key lookup directly. If an application wants every read to pass validation too, it can add that validation step to the query handler. In both flows the repository owns persistence, the factory builds entities, and the application model shapes the input or output data.

## Installation and build

```sh
npm install @keltoi/hydra-ts
```

## License

MIT © [Keltoi.Tech](https://keltoi.tech)

keltoi.tech



