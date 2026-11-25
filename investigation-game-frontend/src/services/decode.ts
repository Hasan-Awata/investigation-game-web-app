/** Decoders throw before an invalid wire value can enter application state. */
export type Decoder<T> = (value: unknown) => T;

export class InvalidPayload extends Error {
  constructor() {
    super('The server returned an invalid response.');
  }
}

export const invalid = (): never => { throw new InvalidPayload(); };

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export const string: Decoder<string> = value => typeof value === 'string' ? value : invalid();
export const nonempty: Decoder<string> = value => typeof value === 'string' && value.trim() ? value : invalid();
export const number: Decoder<number> = value => typeof value === 'number' && Number.isFinite(value) ? value : invalid();
export const integer: Decoder<number> = value => typeof value === 'number' && Number.isSafeInteger(value) ? value : invalid();
export const id: Decoder<number> = value => typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : invalid();
export const boolean: Decoder<boolean> = value => typeof value === 'boolean' ? value : invalid();
export const date: Decoder<string> = value =>
  typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)
  && Number.isFinite(Date.parse(value)) ? value : invalid();

export const optional = <T>(decode: Decoder<T>): Decoder<T | undefined> => value => value === undefined ? undefined : decode(value);
export const nullable = <T>(decode: Decoder<T>): Decoder<T | null> => value => value === null ? null : decode(value);
export const list = <T>(decode: Decoder<T>): Decoder<T[]> => value => Array.isArray(value) ? value.map(decode) : invalid();
export const oneOf = <T extends string>(...values: T[]): Decoder<T> => value => {
  const match = values.find(candidate => candidate === value);
  return match ?? invalid();
};

type Shape = Record<string, Decoder<unknown>>;
type Output<S extends Shape> = {
  [K in keyof S as undefined extends ReturnType<S[K]> ? never : K]: ReturnType<S[K]>;
} & {
  [K in keyof S as undefined extends ReturnType<S[K]> ? K : never]?: ReturnType<S[K]>;
};

export const object = <S extends Shape>(shape: S): Decoder<Output<S>> => value => {
  if (!isRecord(value)) return invalid();
  const entries = Object.entries(shape).map(([key, decode]) => [key, decode(Object.hasOwn(value, key) ? value[key] : undefined)]);
  // Every output key is produced by its corresponding decoder above.
  return Object.fromEntries(entries.filter(([, decoded]) => decoded !== undefined)) as Output<S>;
};

export const dictionary = <T>(decode: Decoder<T>): Decoder<Record<string, T>> => value => {
  if (!isRecord(value)) return invalid();
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, decode(item)]));
};
