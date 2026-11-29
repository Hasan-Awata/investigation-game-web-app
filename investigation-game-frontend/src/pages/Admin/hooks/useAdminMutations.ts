import { notificationIcons } from '@/components/notificationIcons';
import toast from 'react-hot-toast';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import * as adminApi from '@/services/adminApi';
import type { Result, ValidationErrors } from '@/utils/Result';
import { InvalidPayload } from '@/services/decode';

export type AdminEntityType =
  | 'case'
  | 'zone'
  | 'level'
  | 'question'
  | 'evidence'
  | 'request'
  | 'character';

interface ApiMethods {
  create: (fd: FormData) => Promise<Result<unknown>>;
  update: (id: number, fd: FormData) => Promise<Result<unknown>>;
  del: (id: number) => Promise<Result<unknown>>;
  import?: (file: File, storeLocally: boolean) => Promise<Result<unknown>>;
  name: string;
}

export interface ImportBundlePayload {
  file: File;
  storeLocally: boolean;
}

export function useAdminMutations(entityType: AdminEntityType) {
  const queryClient = useQueryClient();

  const apiMap: Record<AdminEntityType, ApiMethods> = {
    'case': { create: adminApi.createAdminCase, update: adminApi.updateAdminCase, del: adminApi.deleteAdminCase, import: adminApi.importAdminCase, name: 'Case' },
    'zone': { create: adminApi.createAdminZone, update: adminApi.updateAdminZone, del: adminApi.deleteAdminZone, name: 'Zone' },
    'level': { create: adminApi.createAdminLevel, update: adminApi.updateAdminLevel, del: adminApi.deleteAdminLevel, name: 'Level' },
    'question': { create: adminApi.createAdminQuestion, update: adminApi.updateAdminQuestion, del: adminApi.deleteAdminQuestion, name: 'Node' },
    'evidence': { create: adminApi.createAdminEvidence, update: adminApi.updateAdminEvidence, del: adminApi.deleteAdminEvidence, name: 'Evidence' },
    'request': { create: adminApi.createAdminInvestigationRequest, update: adminApi.updateAdminInvestigationRequest, del: adminApi.deleteAdminInvestigationRequest, name: 'Request protocol' },
    'character': { create: adminApi.createAdminCharacter, update: adminApi.updateAdminCharacter, del: adminApi.deleteAdminCharacter, name: 'Character' },
  };

  const methods = apiMap[entityType];

  const refresh = () => {
    if (entityType === 'case') {
      void queryClient.invalidateQueries({ queryKey: ['adminCases'] });
      void queryClient.invalidateQueries({ queryKey: ['cases'] });
    }
    const affected = {
      case: ['zones', 'levels', 'zoneLevels', 'questions', 'choices', 'locationChoices', 'evidences', 'characters', 'requests'],
      zone: ['zones', 'levels', 'zoneLevels', 'questions', 'choices', 'locationChoices'],
      level: ['levels', 'zoneLevels', 'questions', 'choices', 'locationChoices', 'requests'],
      question: ['questions', 'choices', 'locationChoices'],
      evidence: ['evidences', 'requests', 'choices'],
      character: ['characters', 'requests', 'choices'],
      request: ['requests', 'levels', 'zoneLevels'],
    };
    for (const name of affected[entityType]) {
      void queryClient.invalidateQueries({ queryKey: ['adminAuthoring', name] });
    }
  };

  const handleSuccess = (action: 'created' | 'updated' | 'deleted' | 'imported') => {
    toast.success(`${methods.name} successfully ${action === 'imported' ? 'imported successfully' : action}.`, { icon: notificationIcons[action] });
    refresh();
  };

  const handleError = (error: Error) => {
    if (error instanceof InvalidPayload) refresh();
    toast.error(error.message);
  };

  const unwrap = (result: Result<unknown>) => {
    if (result.isSuccess) return result.value;
    if (result.kind === 'invalid-response') throw new InvalidPayload();
    throw Object.assign(new Error(result.errorMessage), { errors: result.errors });
  };

  const createMutation = useMutation({
    mutationFn: async (formData: FormData) => unwrap(await methods.create(formData)),
    onSuccess: () => handleSuccess('created'),
    onError: handleError,
  });

  const updateMutation = useMutation({
    mutationFn: async ({ id, formData }: { id: number, formData: FormData }) => unwrap(await methods.update(id, formData)),
    onSuccess: () => handleSuccess('updated'),
    onError: handleError,
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: number) => unwrap(await methods.del(id)),
    onSuccess: () => handleSuccess('deleted'),
    onError: handleError,
  });

  const importMutation = useMutation<unknown, Error & { errors?: ValidationErrors }, ImportBundlePayload>({
    mutationFn: async ({ file, storeLocally }: ImportBundlePayload) => {
      if (!methods.import) throw new Error(`Bundle import is not supported for ${methods.name}.`);
      return unwrap(await methods.import(file, storeLocally));
    },
    onSuccess: () => handleSuccess('imported'),
    onError: handleError,
  });

  const isProcessing = createMutation.isPending || updateMutation.isPending || deleteMutation.isPending || importMutation.isPending;

  return {
    createEntity: createMutation.mutate,
    updateEntity: updateMutation.mutate,
    deleteEntity: deleteMutation.mutate,
    importEntity: importMutation.mutate,
    isProcessing
  };
}
