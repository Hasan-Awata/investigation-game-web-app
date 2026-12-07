import type { Values } from '../../model';

export function textReader(values: Values) {
  return (key: string): string => {
    const value = values[key];
    return typeof value === 'string' ? value : '';
  };
}

export function rowValues(values: Values, key: string): Record<string, string>[] {
  const value = values[key];
  return Array.isArray(value) ? value : [];
}
