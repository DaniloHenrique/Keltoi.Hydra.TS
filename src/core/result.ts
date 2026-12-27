import type { IError } from "./error";
import type { IOk } from "./ok";
import { ResultType } from "./result-types";

export class Result<T> {
    constructor(
        private readonly code: number,
        private readonly data: T|null = null,
        private readonly message: string|null = null
    ) {}

    public static buildFromError<T>(error:IError,data:T|null){
        return new Result<T>(error.code,data,error.message)
    }

    public static buildFromOk<T>(ok:IOk<T>, message:string|null){
        return new Result<T>(ok.code,ok.data,message)
    }

    public static buildFromResultType(type:ResultType,message:string){
        return new Result<ResultType>(type,type,message)
    }

    get isError(): boolean {
        return this.code > 299;
    }

    get error():IError {
        return {
            code: this.code, 
            message: this.message ?? 'Unknown error'
        };
    }

    get ok():IOk<T|null> {
        return {
            code: this.code, 
            data: this.data
        };
    }


}