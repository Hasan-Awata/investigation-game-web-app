import { assetUrl } from '@/utils/assetUrl';
import type { AssetGroup, Label, Locale } from '../../model';
import manifest from './document-assets.generated.json';

type Asset = { path: string | Record<Locale, string>; label: Label; frame?: boolean };
const assets: Record<AssetGroup, Record<string, Asset>> = manifest;

type AgencySeal = 'communications' | 'defense' | 'finance' | 'intelligence' | 'interior' | 'justice'
  | 'anti-narcotics-unit' | 'border-maritime-ports-authority' | 'counter-terrorism-forces'
  | 'cyber-crime-unit' | 'internal-security-service' | 'special-operations-administration';

export function agencySeal(name: AgencySeal) {
  return assetUrl(`/assets/documents/agency-seals/${name}.svg`);
}

export function investigationsOfficeSeal(locale: Locale) {
  return {
    url: assetUrl(`/assets/documents/agency-seals/general-investigations-office-${locale}.svg?v=2`),
    label: locale === 'ar' ? 'مكتب التحقيقات العام' : 'General Investigations Office',
  };
}

export function documentAssetOptions(group: AssetGroup) {
  return Object.entries(assets[group]);
}

export function documentAsset(group: AssetGroup, id: string, locale: Locale = 'en') {
  if (!Object.hasOwn(assets[group], id)) return;
  const { path, label, frame } = assets[group][id];
  const url = assetUrl(typeof path === 'string' ? path : path[locale]);
  // Saved documents keep their signature IDs while browsers fetch the revised artwork.
  return { url: group === 'signature' ? `${url}?v=2` : url, label, frame };
}

const savedStampReplacements = new Map([['filed', 'under_investigation'], ['reviewed', 'officially_certified']]);

export function documentStamp(id: string, locale: Locale) {
  return documentAsset('stamp', savedStampReplacements.get(id) ?? id, locale);
}
