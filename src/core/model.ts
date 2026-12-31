import type { IEntity } from "./entity";
import type { IEntityFactory } from "./entity-factory";

export interface IModel<TKey, TEntity extends IEntity<TKey>> {
  readonly factory:IEntityFactory<TKey,TEntity>

  entity():TEntity
}
