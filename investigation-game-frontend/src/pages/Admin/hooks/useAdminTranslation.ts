import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import i18n from '@/i18n';
import { translations } from '@/locales/ar/translationAdmin';
import { translations as english } from '@/locales/en/translationAdmin';

i18n.addResourceBundle('ar', 'admin', translations);
i18n.addResourceBundle('en', 'admin', english);

export type AdminTranslationSchema = typeof translations;

/**
 * Resolves the entire admin translation tree against i18next once per language
 * instead of rebuilding ~500 `t()` lookups on every render. `t` and
 * `i18n.language` are the only inputs that can change the resolved values.
 */
export function useAdminTranslation() {
  const { t, i18n: instance } = useTranslation('admin');
  const locale = instance.resolvedLanguage?.startsWith('ar') ? translations : english;

  const adminT = useMemo(
    () => buildKeyMap(locale, (path) => t(path)) as AdminTranslationSchema,
    [locale, t],
  );

  return { adminT };
}

function buildKeyMap(obj: Record<string, unknown>, tFunc: (path: string) => string, currentPath = ''): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const key in obj) {
    const fullPath = currentPath ? `${currentPath}.${key}` : key;
    if (typeof obj[key] === 'function') {
      result[key] = obj[key];
    } else if (typeof obj[key] === 'object' && obj[key] !== null) {
      result[key] = buildKeyMap(obj[key] as Record<string, unknown>, tFunc, fullPath);
    } else {
      result[key] = tFunc(fullPath);
    }
  }
  return result;
}
