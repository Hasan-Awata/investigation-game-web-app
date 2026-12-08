import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Template } from '../model';
import TemplateRenderer from './TemplateRenderer';
import { latestTemplates, readTemplate, templateDefinition } from './catalog';
import { documentAssetOptions, documentStamp } from './templates/documentAssets';
import backgroundStyles from './templates/documents/background_check/v4/Layout.module.css';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'ar' } }) }));

describe('paper evidence templates', () => {
  it('renders the autopsy-specific sections on a forensic report', async () => {
    expect(latestTemplates('forensic').map(entry => entry.id)).toContain('autopsy_report');
    expect(latestTemplates('document').map(entry => entry.id)).not.toContain('autopsy_report');

    render(<TemplateRenderer template={{ id: 'autopsy_report', version: 1, values: {
      patient: 'مرجع ٢١',
      intestinal_contents: [
        { item: 'A-01', description: 'محتويات سائلة', quantity: '٢٠ مل' },
        { item: 'A-02', description: 'بقايا طعام', quantity: '١٠ غ' },
      ],
      cause_of_death: 'قيد الاستكمال',
      estimated_time_of_death: 'بين ٢٢:٠٠ و٢٣:٠٠',
    } }} />);

    const heading = await screen.findByRole('heading', { name: 'تقرير تشريح جثة' });
    const report = within(heading.closest('article')!);
    expect(report.getAllByRole('heading', { name: 'محتويات الأمعاء' })[0]).toBeVisible();
    expect(report.getByText('بقايا طعام')).toBeVisible();
    expect(report.getByRole('heading', { name: 'سبب الوفاة' }).parentElement).toHaveTextContent('قيد الاستكمال');
    expect(report.getByRole('heading', { name: 'وقت الوفاة المقدر' }).parentElement).toHaveTextContent('بين ٢٢:٠٠ و٢٣:٠٠');
    expect(report.queryByText('العلاج المقدّم')).toBeNull();
  });

  it('renders the forensic medical report with localized body findings and a final sign-off', async () => {
    expect(latestTemplates('forensic').map(entry => entry.id)).toContain('medical_report');
    expect(latestTemplates('document').some(entry => entry.id === 'medical_report')).toBe(false);

    render(<TemplateRenderer template={{ id: 'medical_report', version: 1, values: {
      patient: 'مريم صالح', physician: 'د. يارا', stamp_asset: 'top_secret', signature_asset: 'signature_03',
      issuer: 'مكتب الفحوص الطبية', reviewed_by: 'د. رامي', review_signature_asset: 'signature_12',
      remarks: 'Keep with the body chart.',
      injuries: [{ region: 'back_right_leg', kind: 'abrasion', detail: 'Superficial mark' }],
      medications: [{ item: 'MED-02', description: 'Unopened bottle', quantity: '1' }],
    } }} />);

    const heading = await screen.findByRole('heading', { name: 'تقرير طبي' });
    const article = heading.closest('article')!;
    expect(heading.closest('[lang="ar"]')).toHaveAttribute('dir', 'rtl');
    expect(within(article).getByText('خلفي · الساق اليمنى — سحجة')).toBeVisible();
    expect(within(article).getByText('Unopened bottle')).toBeVisible();
    expect(within(article).getByText('د. يارا').closest('footer')).toBeInTheDocument();
    expect(heading.nextElementSibling).toHaveTextContent('مكتب الفحوص الطبية');
    expect(within(article).queryByRole('img', { name: 'سرّي للغاية · ملف قضية' })).toBeNull();
    expect(within(article).getByRole('img', { name: 'توقيع الطبيب' }).parentElement).toHaveTextContent('د. يارا');
    expect(within(article).getByRole('img', { name: 'توقيع الطبيب المراجع' }).parentElement).toHaveTextContent('د. رامي');
    expect(within(article).getByText('Keep with the body chart.').closest('aside')).toContainElement(article.querySelector('figure'));
    expect(article.querySelector('figure svg circle')).toBeInTheDocument();
  });

  it('carries intact medical prose across pages with the masthead first and sign-off last', async () => {
    const observations = 'ملاحظة من المعاينة الطبية. '.repeat(48);
    const remarks = 'ملاحظة بجانب مخطط الجسم. '.repeat(34);
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
      if (!this.matches('[data-medical-probe] article')) return 1131;
      const length = (lane: string) => [...this.querySelectorAll(`[data-medical-lane="${lane}"] [data-medical-text]`)]
        .filter(node => !node.closest('[hidden]'))
        .reduce((sum, node) => sum + (node.textContent?.length ?? 0), 0);
      const shell = this.querySelector('header')?.closest('[hidden]') ? 160 : 430;
      const footer = this.querySelector('footer')?.hidden ? 0 : 80;
      return Math.max(1131, shell + footer + Math.max(length('main'), length('notes')));
    });

    const { container } = render(<TemplateRenderer template={{ id: 'medical_report', version: 1, values: {
      patient: 'مريم صالح', observations, remarks,
    } }} />);
    await screen.findByRole('heading', { name: 'تقرير طبي' });
    await waitFor(() => expect(container.querySelectorAll('article').length).toBeGreaterThan(1));
    const pages = [...container.querySelectorAll('article')];
    expect(container.querySelectorAll('header')).toHaveLength(1);
    expect(container.querySelectorAll('figure')).toHaveLength(1);
    expect(container.querySelectorAll('footer:not([hidden])')).toHaveLength(1);
    expect(pages.at(-1)?.querySelector('footer')).toBeVisible();
    for (const [lane, expected] of [['main', observations], ['notes', remarks]]) {
      const fragments = pages.flatMap(page => [...page.querySelectorAll(`[data-medical-lane="${lane}"] [data-medical-text]`)]
        .map(node => node.textContent));
      expect(fragments.join('')).toBe(expected);
    }
  });

  it('uses custom bounded chart coordinates per medical finding and preserves default points', async () => {
    const region = 'back_right_leg';
    const kind = 'abrasion';
    render(<TemplateRenderer template={{ id: 'medical_report', version: 1, values: {
      patient: 'مريم صالح',
      injuries: [
        { region, kind },
        { region, kind, position_x: '٠', position_y: '١٠٠' },
        { region, kind, position_x: '999', position_y: '0' },
      ],
    } }} />);
    const title = await screen.findByRole('heading', { name: 'تقرير طبي' });
    const points = [...title.closest('article')!.querySelectorAll('figure circle')];
    expect(points.map(point => [point.getAttribute('cx'), point.getAttribute('cy')]))
      .toEqual([['225', '203'], ['11', '255'], ['265', '11']]);
  });

  it.each(['load', 'error'] as const)('waits for the Background Check folder portrait to settle on %s', async event => {
    const portrait = 'blob:background-check-portrait';
    const complete = vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockImplementation(function (this: HTMLImageElement) {
      return this.getAttribute('src') !== portrait || this.dataset.settled === 'true';
    });
    const naturalWidth = vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(200);
    const clientHeight = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(1131);
    try {
      const { container } = render(<TemplateRenderer preview renderPages={pages => pages[0]}
        template={{ id: 'background_check', version: 4, values: { portrait } }} />);
      await screen.findByRole('heading', { name: 'سيرة ذاتية' });
      expect(container.querySelector('[data-document-pagination-pending]')).toBeInTheDocument();
      const measuredPortrait = document.querySelector<HTMLImageElement>(`[inert] img[src="${portrait}"]`)!;
      expect(measuredPortrait).toBeInTheDocument();
      measuredPortrait.dataset.settled = 'true';
      fireEvent[event](measuredPortrait);
      if (event === 'error') {
        expect(document.querySelector('[inert] [data-document-unavailable]')).toBeInTheDocument();
      }
      await waitFor(() => expect(container.querySelector('[data-document-pagination-pending]')).toBeNull());
    } finally {
      clientHeight.mockRestore();
      naturalWidth.mockRestore();
      complete.mockRestore();
    }
  });

  it('keeps fingerprints on page one and carries only the note text that does not fit', async () => {
    const note = 'One two three four five six seven eight nine ten.';
    const clientHeight = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(100);
    const offsetHeight = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(60);
    const computedStyle = window.getComputedStyle.bind(window);
    const style = vi.spyOn(window, 'getComputedStyle').mockImplementation((element, pseudo) => {
      const result = computedStyle(element, pseudo);
      if (element.closest('[inert]')) {
        const findings = element.querySelector(`.${backgroundStyles.findings}`);
        result.height = findings
          ? `${Math.max(30, findings.querySelector('p')!.textContent.length * 2)}px`
          : '10px';
      }
      return result;
    });

    try {
      const { container } = render(<TemplateRenderer template={{ id: 'background_check', version: 4, values: {
        fingerprint_asset: 'default', notes: note,
      } }} />);
      await within(container).findByText('الإبهام الأيمن');
      const [first, second] = container.querySelectorAll('article');
      const initial = first.querySelector(`.${backgroundStyles.note}`)!.textContent;
      const continuation = second.querySelector(`.${backgroundStyles.note}`)!.textContent;
      expect(container.querySelectorAll('article')).toHaveLength(2);
      expect(first.querySelectorAll(`.${backgroundStyles.printGrid} figure`)).toHaveLength(10);
      expect(initial).toBe('One two three ');
      expect(initial + continuation).toBe(note);
    } finally {
      style.mockRestore();
      offsetHeight.mockRestore();
      clientHeight.mockRestore();
    }
  });

  it('discovers Background Check as a document and renders saved mixed-script values in Arabic', async () => {
    expect(latestTemplates('document').map(entry => entry.id)).toContain('background_check');
    expect(latestTemplates('forensic').some(entry => entry.id === 'background_check')).toBe(false);
    expect(latestTemplates('audio')).toEqual([]);
    expect(templateDefinition('background_check', 1)).toBeUndefined();
    expect(templateDefinition('background_check', 2)).toBeUndefined();

    render(<TemplateRenderer template={{ id: 'background_check', version: 4, values: {
      subject: 'ناصر حداد — Nasser Haddad', fingerprint_asset: 'default', arrests: [{ description: '41-S' }],
    } }} />);

    const heading = await screen.findByRole('heading', { name: 'سيرة ذاتية' });
    const sheet = within(heading.closest('article')!);
    for (const label of ['الرقم الوطني', 'رقم الهوية', 'رقم تتبع السجل', 'ملاحظات إضافية']) {
      expect(sheet.getByText(label)).toBeVisible();
    }
    expect(sheet.getAllByRole('figure').filter(figure =>
      figure.querySelector('img[src$="/fingerprints/default.svg"]'))).toHaveLength(10);
    expect(heading.closest('[lang]')).toHaveAttribute('dir', 'rtl');
    const table = screen.getByRole('table', { name: 'سجل التوقيف والأحكام' });
    expect(within(table).getByRole('cell', { name: '41-S' })).toBeInTheDocument();
    expect(screen.getAllByText('ناصر حداد — Nasser Haddad').some(entry => entry.closest('article'))).toBe(true);
  });

  it('renders the expanded identity, sentence and fingerprint fields on the mirrored sheet', async () => {
    expect(latestTemplates('document').find(entry => entry.id === 'background_check')?.version).toBe(4);

    render(<TemplateRenderer template={{ id: 'background_check', version: 4, values: {
      subject: 'ناصر حداد',
      record_id: '051H42',
      aliases: 'أبو نائل',
      arrests: [{ description: 'Charge 41-S', offense_code: '41-S', institution: 'Central Court', term: '6 months' }],
      fingerprint_asset: 'default',
      notes: 'ملاحظة من الملف',
    } }} />);

    const heading = await screen.findByRole('heading', { name: 'سيرة ذاتية' });
    const sheet = within(heading.closest('article')!);
    expect(heading.closest('[lang]')).toHaveAttribute('dir', 'rtl');
    expect(sheet.getByText('أبو نائل')).toBeInTheDocument();
    expect(sheet.getByText('051H42')).toBeInTheDocument();
    expect(sheet.getByRole('columnheader', { name: 'رمز الجنحة' })).toBeInTheDocument();
    expect(sheet.getByRole('columnheader', { name: 'العقوبة' })).toBeInTheDocument();
    expect(sheet.getByText('مصدر الملف')).toBeInTheDocument();
    expect(sheet.getByText('زمرة الدم')).toBeInTheDocument();
    expect(sheet.getByRole('cell', { name: 'Central Court' })).toBeInTheDocument();
    expect(sheet.getByRole('cell', { name: '6 months' })).toBeInTheDocument();
    expect(sheet.getByText('الإبهام الأيمن').closest('figure')?.querySelector('img')).toHaveAttribute('src', expect.stringContaining('/fingerprints/default.svg'));
    expect(sheet.getByText('ملاحظة من الملف')).toBeInTheDocument();
  });

  it('reuses a single shared fingerprint in ten slots and renders the localized stamp', async () => {
    render(<TemplateRenderer template={{ id: 'background_check', version: 4, values: {
      subject: 'Test subject', fingerprint_asset: 'default', signature_asset: 'signature_07',
    } }} />);
    const heading = await screen.findByRole('heading', { name: 'سيرة ذاتية' });
    const sheet = heading.closest('article')!;
    const marks = [...sheet.querySelectorAll('figure img')];
    expect(marks).toHaveLength(10);
    expect(new Set(marks.map(image => image.getAttribute('src'))).size).toBe(1);
    expect(new Set(marks.map(image => (image as HTMLImageElement).style.transform)).size).toBe(10);
    expect(within(sheet).getByRole('img', { name: 'وثيقة رسمية · قيد التحقيق' })).toHaveAttribute('src',
      expect.stringContaining('/stamps/under-investigation-ar.png'));
    expect(within(sheet).getByText('معتمد')).toBeInTheDocument();
    expect(within(sheet).getByRole('img', { name: 'توقيع الضابط المراجع' })).toHaveAttribute('src', expect.stringContaining('/assets/documents/signatures/signature_07.svg'));
  });

  it('shows the localized fallback for an unavailable saved version', () => {
    render(<TemplateRenderer template={{ id: 'background_check', version: 999, values: { subject: 'Saved subject' } }} />);
    expect(screen.getByRole('status')).toHaveTextContent('تعذّر فتح هذا المستند.');
  });

  it('renders the Evidence Log with localized seal, sparse exhibit photos and a signed footer', async () => {
    expect(latestTemplates('document').find(entry => entry.id === 'evidence_log')?.version).toBe(2);
    const onPageCountChange = vi.fn();
    render(<TemplateRenderer pageSelection={{ index: 0, onPageCountChange }} template={{ id: 'evidence_log', version: 2, values: {
      case_number: 'CASE-42',
      form_number: 'GIO-EL-06',
      exhibits: [{ description: 'مفتاح نحاسي', reference: 'EX-02', photo: 'blob:exhibit-photo', custody: 'A. West' }],
      registration_signature: 'signature_07',
      registration_date: '2026-11-27',
    } }} />);

    const table = await screen.findByRole('table', { name: 'سجل الأدلة' });
    expect(screen.queryByText('رقم النموذج')).not.toBeInTheDocument();
    expect(screen.getByText('سجل الأدلة').closest('dt')?.nextElementSibling).toHaveTextContent('GIO-EL-06');
    expect(table.closest('[lang]')).toHaveAttribute('dir', 'rtl');
    expect(within(table).getAllByRole('columnheader')).toHaveLength(5);
    expect(within(table).getAllByRole('row')).toHaveLength(2);
    expect(within(table).getByRole('rowheader')).toHaveTextContent('مفتاح نحاسي');
    expect(within(table).queryByText('EX-02')).not.toBeInTheDocument();
    expect(within(table).getByRole('img', { name: 'صورة المضبوطة 1' })).toHaveAttribute('src', 'blob:exhibit-photo');
    expect(within(table).getByRole('cell', { name: 'A. West' })).toBeVisible();
    expect(screen.getByRole('img', { name: 'مكتب التحقيقات العام' })).toHaveAttribute('src',
      expect.stringContaining('/agency-seals/general-investigations-office-ar.svg?v=2'));
    expect(screen.getByRole('img', { name: 'توقيع مسؤول التسجيل' })).toBeVisible();
    expect(screen.getByText('2026-11-27')).toHaveAttribute('datetime', '2026-11-27');
    expect(onPageCountChange).toHaveBeenCalledWith(1);
  });

  it('fits five exhibits when they have room, keeps the next sheet mounted, and caps the card preview', async () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const matches = (selector: string): boolean => this.matches(selector);
      if (matches('article > div')) return new DOMRect(0, 0, 800, 710);
      if (matches('header')) return new DOMRect(0, 16, 800, 70);
      if (matches('tbody tr')) return new DOMRect(0, 92, 800, 120);
      if (matches('table')) return new DOMRect(0, 80, 800, 732);
      if (matches('footer')) return new DOMRect(0, 812, 800, 100);
      return new DOMRect();
    });
    const onPageCountChange = vi.fn();
    const template: Template = { id: 'evidence_log', version: 2, values: {
      exhibits: [
        { description: 'Brass key', photo: 'blob:brass-key' }, { description: 'Matchbook' },
        { description: 'Film strip' }, { description: 'Note' }, { description: 'Ribbon' },
        { description: 'Pocket watch', photo: 'blob:pocket-watch' },
      ],
      authorized_by: 'R. Sinclair',
    } };
    const { rerender } = render(<TemplateRenderer template={template} pageSelection={{ onPageCountChange }} />);
    await screen.findByRole('img', { name: 'صورة المضبوطة 6' });
    expect(onPageCountChange).toHaveBeenLastCalledWith(2);
    const [first, second] = screen.getAllByRole('article');
    expect(within(first).getAllByRole('rowheader')).toHaveLength(5);
    expect(within(first).queryByText('R. Sinclair')).not.toBeInTheDocument();
    expect(within(second).getByRole('rowheader')).toHaveTextContent('Pocket watch');
    expect(within(second).getByText('R. Sinclair')).toBeVisible();
    const photo = within(second).getByRole('img', { name: 'صورة المضبوطة 6' });

    rerender(<TemplateRenderer template={template} pageSelection={{ index: 1, onPageCountChange }} />);
    expect(screen.getAllByRole('article')).toHaveLength(1);
    expect(screen.queryByRole('rowheader', { name: /Brass key/ })).not.toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'صورة المضبوطة 6' })).toBe(photo);

    rerender(<TemplateRenderer template={template} pageLimit={1} preview />);
    expect(screen.getAllByRole('article')).toHaveLength(1);
    expect(screen.getByRole('rowheader', { name: 'Brass key' })).toBeVisible();
    expect(screen.queryByRole('img', { name: 'صورة المضبوطة 1' })).not.toBeInTheDocument();
    expect(screen.queryByRole('rowheader', { name: 'Pocket watch' })).not.toBeInTheDocument();
  });

  it('renders five Phone Records columns, ordered call data and a signed approval footer', async () => {
    expect(latestTemplates('document').find(entry => entry.id === 'phone_records')?.version).toBe(2);
    expect(latestTemplates('forensic').some(entry => entry.id === 'phone_records')).toBe(false);
    expect(templateDefinition('phone_records', 1)).toBeUndefined();
    const onPageCountChange = vi.fn();
    render(<TemplateRenderer pageSelection={{ index: 0, onPageCountChange }} template={{ id: 'phone_records', version: 2, values: {
      case_number: 'CR-2026-0417',
      main_line: '4 / جناح الردهة',
      line_owner: 'برج غلاسهاوس',
      provider: 'مزود تجريبي',
      calls: [
        { date_time: '2026-10-01 03:07', originating: 'LOOP 0992-C', destination: '4 / جناح الردهة', duration: '00:00:12', type: 'CALL' },
        { date_time: '2026-10-01 03:09', originating: '+1 202-555-0101', destination: '+1 202-555-0102', duration: '00:00:00', type: 'SMS' },
      ],
      approved_by: 'ليلى منصور',
      signature_asset: 'signature_07',
    } }} />);

    const table = await screen.findByRole('table', { name: 'سجل المكالمات' });
    expect(table.closest('[lang]')).toHaveAttribute('dir', 'rtl');
    expect(within(table).getAllByRole('columnheader')).toHaveLength(5);
    expect(within(table).getByRole('columnheader', { name: 'المدة' })).toBeVisible();
    expect(within(table).getByRole('columnheader', { name: 'النوع' })).toBeVisible();
    expect(within(table).getByRole('cell', { name: 'CALL' })).toBeVisible();
    expect(within(table).getByRole('cell', { name: 'SMS' })).toBeVisible();
    expect(within(table).getByRole('cell', { name: 'LOOP 0992-C' })).toBeVisible();
    expect(within(table).getByRole('cell', { name: '00:00:12' })).toBeVisible();
    const sheet = within(table.closest('article')!);
    expect(sheet.getByText('2026-10-01 03:07')).toBeVisible();
    expect(sheet.getByText('وزارة الاتصالات')).toBeVisible();
    expect(sheet.getByText('سري . للاستخدام الرسمي فقط')).toBeVisible();
    expect(sheet.getByText('CR-2026-0417')).toBeVisible();
    expect(sheet.getByText('ليلى منصور')).toBeVisible();
    expect(screen.queryByText('قارن الداخلي 3313 بسجلات الرحلات.')).not.toBeInTheDocument();
    expect(screen.queryByText(/EXCH-T4-0930/)).not.toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'توقيع الاعتماد' })).toBeVisible();
    expect(onPageCountChange).toHaveBeenCalledWith(1);
  });

  it('renders Financial Records as a document with six transaction columns and typed case details', async () => {
    expect(latestTemplates('document').filter(entry => entry.id === 'financial_records')).toHaveLength(1);
    expect(latestTemplates('forensic').some(entry => entry.id === 'financial_records')).toBe(false);
    const onPageCountChange = vi.fn();
    render(<TemplateRenderer pageSelection={{ index: 0, onPageCountChange }} template={{ id: 'financial_records', version: 2, values: {
      target: 'Meridian Holdings',
      depository_institution: 'مصرف المرفأ',
      account_opening_date: '2022-03-14',
      approved_by: 'ليلى منصور',
      prepared_signature: 'signature_07',
      approved_signature: 'signature_12',
      file_id: 'FFD-2048',
      transactions: [{ date: '2026-08-03', source: 'Bank 005', beneficiary: 'شركة الساحل', amount: 'USD 1,920.00', transaction_id: 'TX-34', status: 'غير مؤكدة' }],
    } }} />);

    const table = await screen.findByRole('table', { name: 'المعاملات المالية' });
    expect(screen.getByRole('heading', { name: 'كشف سجل مالي' })).toBeVisible();
    expect(screen.queryByText('ملف القضية', { exact: true })).not.toBeInTheDocument();
    expect(table.closest('[lang]')).toHaveAttribute('dir', 'rtl');
    expect(within(table).getAllByRole('columnheader')).toHaveLength(6);
    expect(within(table).getByText('2026-08-03')).toHaveAttribute('datetime', '2026-08-03');
    expect(within(table).getByRole('cell', { name: '1,920.00' })).toBeVisible();
    expect(within(table).getByRole('cell', { name: 'غير مؤكدة' })).toBeVisible();
    expect(screen.getByText('Meridian Holdings')).toBeVisible();
    expect(screen.getByText('المؤسسة المصرفية')).toBeVisible();
    expect(screen.getByText('مصرف المرفأ')).toBeVisible();
    expect(screen.getByText('تاريخ فتح الحساب')).toBeVisible();
    expect(screen.getByText('2022-03-14')).toHaveAttribute('datetime', '2022-03-14');
    expect(screen.queryByText('ناصر حداد')).not.toBeInTheDocument();
    expect(screen.queryByText('2026-10-02')).not.toBeInTheDocument();
    expect(screen.queryByText('للاستخدام الداخلي')).not.toBeInTheDocument();
    expect(screen.getByText('ليلى منصور')).toBeVisible();
    expect(screen.getByRole('img', { name: 'توقيع المُعدّ' })).toHaveAttribute('src', expect.stringContaining('/signatures/signature_07.svg'));
    expect(screen.getByRole('img', { name: 'توقيع المُعتمِد' })).toHaveAttribute('src', expect.stringContaining('/signatures/signature_12.svg'));
    expect(screen.getByText('نسخة مصدّقة')).toBeVisible();
    expect(screen.queryByText('سري', { exact: true })).not.toBeInTheDocument();
    const roundStamp = screen.getByRole('img', { name: 'وثيقة رسمية · قيد التحقيق' });
    const authorityStamp = screen.getByRole('img', { name: 'معتمد رسميًا' });
    expect(roundStamp).toHaveAttribute('src', expect.stringContaining('/stamps/under-investigation-ar.png'));
    expect(roundStamp.parentElement).toContainElement(screen.getByText('طُوبقت القيود مع كشف الأمانات الأصلي'));
    expect(authorityStamp.parentElement).toContainElement(screen.getByText('هيئة مكافحة الفساد'));
    expect(screen.getByText('FFD-2048')).toBeVisible();
    expect(onPageCountChange).toHaveBeenCalledWith(1);
  });

  it('uses one stamp option per design and selects the artwork for the document language', () => {
    const stampOptions = documentAssetOptions('stamp').map(([id]) => id);
    for (const id of ['top_secret', 'under_investigation', 'verified_evidence', 'officially_certified']) {
      expect(stampOptions.filter(key => key === id)).toHaveLength(1);
      for (const locale of ['ar', 'en'] as const) {
        expect(documentStamp(id, locale)?.url).toContain(`/stamps/${id.replaceAll('_', '-')}-${locale}.png`);
      }
    }
    expect(documentStamp('filed', 'en')).toEqual(documentStamp('under_investigation', 'en'));
    expect(documentStamp('reviewed', 'ar')).toEqual(documentStamp('officially_certified', 'ar'));
  });

  it('reads empty field maps from the API and rejects a list of field values', () => {
    const template = { id: 'background_check', version: 4 };
    expect(readTemplate({ template: { ...template, values: [] } })).toEqual({ ...template, values: {} });
    expect(readTemplate({ template: { ...template, values: ['Unexpected field'] } })).toBeUndefined();
  });
});
