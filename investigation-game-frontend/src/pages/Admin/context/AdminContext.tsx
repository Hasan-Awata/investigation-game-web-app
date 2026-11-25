import { useEffect } from 'react';
import { useState, useMemo, useCallback, type ReactNode } from 'react';
import { useAdminCases, useAdminRows } from '@/pages/Admin/hooks/useAdminData';
import * as api from '@/services/adminApi';
import type { AdminCase, AdminChoice } from '@/services/adminContract';
import { useAdminTranslation } from '@/pages/Admin/hooks/useAdminTranslation';
import { useConfirm } from '@/pages/Admin/components/AdminUI/ConfirmContext';
import { AdminContext } from './AdminContext.shared';

export function AdminProvider({ children, tab }: { children: ReactNode; tab: string }) {
  const [isDirty, setIsDirty] = useState<boolean>(false);
  const { adminT } = useAdminTranslation();
  const t = adminT.context.adminContext;
  const confirm = useConfirm();

  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (isDirty) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [isDirty]);

  const [caseId, setCaseId] = useState<string>('');
  const [zoneId, setZoneId] = useState<string>('');
  const [levelId, setLevelId] = useState<string>('');

  const catalog = useAdminCases();
  const { data: cases = [] } = catalog;
  const caseRow = cases.find(row => String(row.id) === caseId);
  const activeCase = caseRow ? caseId : '';
  const building = tab === 'interrogation' || tab === 'location';
  const zones = useAdminRows('zones', activeCase, api.fetchAdminZones(activeCase));
  const activeZone = zones.data?.some(zone => String(zone.id) === zoneId) ? zoneId : '';
  const needsLevels = tab === 'levels' || tab === 'requests' || building;
  const levels = useAdminRows('levels', activeCase, api.fetchAdminLevels(activeCase), needsLevels);
  const zoneLevels = useAdminRows('zoneLevels', activeZone, api.fetchAdminZoneLevels(activeZone), !needsLevels);
  const evidence = useAdminRows('evidences', activeCase, api.fetchAdminEvidences(activeCase),
    tab === 'evidences' || tab === 'requests' || building);
  const characters = useAdminRows('characters', activeCase, api.fetchAdminCharacters(activeCase),
    tab === 'characters' || tab === 'requests' || tab === 'evidences' || building);
  const requests = useAdminRows('requests', activeCase, api.fetchAdminRequests(activeCase),
    tab === 'requests' || tab === 'levels');
  const levelRows = needsLevels ? levels.data : zoneLevels.data;
  const levelRow = levelRows?.find(row => String(row.id) === levelId && String(row.zone_id) === activeZone);
  const builderLevel = building && levelRow?.presentation_type === tab ? levelId : '';
  const locationChoices = useAdminRows('locationChoices', builderLevel ? activeCase : '', api.fetchAdminLocationChoices(activeCase));
  const questions = useAdminRows('questions', builderLevel, api.fetchAdminQuestions(builderLevel));
  const choices = useAdminRows('choices', builderLevel, api.fetchAdminChoices(builderLevel));
  const availableZones = useMemo(() => (zones.data ?? []).map(zone => ({
    ...zone, levels: (levelRows ?? []).filter(level => level.zone_id === zone.id),
  })), [zones.data, levelRows]);
  const availableLevels = useMemo(() => (levelRows ?? []).filter(level => String(level.zone_id) === activeZone),
    [levelRows, activeZone]);

  const handleSetCaseId = useCallback(async (id: string) => {
    if (isDirty && !(await confirm({ message: t.switchCaseConfirm, danger: true }))) return;
    setIsDirty(false);
    setCaseId(id);
    setZoneId('');
    setLevelId('');
  }, [isDirty, t, confirm]);

  const handleSetZoneId = useCallback(async (id: string) => {
    if (isDirty && !(await confirm({ message: t.switchZoneConfirm, danger: true }))) return;
    setIsDirty(false);
    setZoneId(id);
    setLevelId('');
  }, [isDirty, t, confirm]);

  const handleSetLevelId = useCallback(async (id: string) => {
    if (isDirty && !(await confirm({ message: t.switchLevelConfirm, danger: true }))) return;
    setIsDirty(false);
    setLevelId(id);
  }, [isDirty, t, confirm]);

  const selectedCase = useMemo<AdminCase | undefined>(() => caseRow && ({
    ...caseRow,
    zones: availableZones,
    evidences: evidence.data ?? [],
    characters: characters.data ?? [],
    investigation_requests: requests.data ?? [],
  }), [caseRow, availableZones, evidence.data, characters.data, requests.data]);
  const selectedZone = useMemo(() => availableZones.find(z => z.id.toString() === zoneId), [availableZones, zoneId]);
  const selectedLevel = useMemo(() => {
    if (!levelRow) return undefined;
    const choicesByQuestion = new Map<number, AdminChoice[]>();
    for (const choice of choices.data ?? []) {
      const rows = choicesByQuestion.get(choice.question_id) ?? [];
      rows.push(choice);
      choicesByQuestion.set(choice.question_id, rows);
    }
    return {
      ...levelRow,
      questions: (questions.data ?? []).map(question => ({ ...question, choices: choicesByQuestion.get(question.id) ?? [] })),
    };
  }, [levelRow, questions.data, choices.data]);

  const scoped = [
    zones, ...(needsLevels ? [levels] : [zoneLevels]),
    ...(tab === 'evidences' || tab === 'requests' || building ? [evidence] : []),
    ...(tab === 'characters' || tab === 'requests' || tab === 'evidences' || building ? [characters] : []),
    ...(tab === 'requests' || tab === 'levels' ? [requests] : []),
    ...(builderLevel ? [questions, choices, locationChoices] : []),
  ];
  const failed = scoped.find(query => query.isError);
  const isLoading = catalog.isLoading || scoped.some(query => query.isLoading);
  const error = (!catalog.data && catalog.error) || failed?.error || null;
  const retry = failed?.refetch ?? catalog.refetch;

  const value = useMemo(() => ({
    caseId: activeCase,
    zoneId: activeZone,
    levelId: levelRow ? levelId : '',
    setCaseId: handleSetCaseId,
    setZoneId: handleSetZoneId,
    setLevelId: handleSetLevelId,
    cases,
    selectedCase,
    availableZones,
    locationChoices: locationChoices.data ?? [],
    selectedZone,
    availableLevels,
    selectedLevel,
    isLoading,
    error,
    retry,
    isDirty,
    setIsDirty
  }), [
    activeCase,
    activeZone,
    levelId,
    levelRow,
    handleSetCaseId,
    handleSetZoneId,
    handleSetLevelId,
    cases,
    selectedCase,
    availableZones,
    locationChoices.data,
    selectedZone,
    availableLevels,
    selectedLevel,
    isLoading,
    error,
    retry,
    isDirty,
    setIsDirty
  ]);

  return <AdminContext.Provider value={value}>{children}</AdminContext.Provider>;
}