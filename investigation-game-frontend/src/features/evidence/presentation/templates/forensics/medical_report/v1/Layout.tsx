import type { Definition } from '../../../../../model';
import type { LayoutProps } from '../../../../catalog';
import { ForensicReport } from '../../ForensicReport';
import definitionJson from './definition.json';

export default function Layout(layout: LayoutProps) {
  return <ForensicReport layout={layout} definition={definitionJson as Definition}
    specimenSection="medications" conclusionSections={['treatment']} />;
}
