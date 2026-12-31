import type { IEntity } from "./entity";
import type { IModel } from "./model";
import type { Result } from "./result";
import type { ResultType } from "./result-types";

export interface IModelValidator<
    TKey,
    TEntity extends IEntity<TKey>,
    TModel extends IModel<TKey,TEntity>
>{
    validate(model:TModel):Result<ResultType|TEntity>;
} 