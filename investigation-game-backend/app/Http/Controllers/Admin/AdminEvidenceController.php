<?php

namespace App\Http\Controllers\Admin;

use App\Enums\EvidenceType;
use App\Http\Controllers\Controller;
use App\Http\Requests\Admin\EvidenceRequest;
use App\Models\Evidence;
use App\Models\GameCase;
use App\Services\Case\EvidenceDeletion;
use App\Services\Case\EvidenceMediaReadiness;
use App\Services\Case\EvidenceTemplateMedia;
use App\Services\MediaService;
use App\Support\EvidenceTemplateCatalog;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;
use Throwable;

class AdminEvidenceController extends Controller
{
    public function __construct(
        private readonly MediaService $mediaService,
        private readonly EvidenceTemplateMedia $templateMedia,
        private readonly EvidenceMediaReadiness $mediaReadiness,
    ) {}

    public function store(EvidenceRequest $request): JsonResponse
    {
        $validated = $request->validated();
        $evidence = $this->saveWithMedia($request, [
            'case_id' => $validated['case_id'],
            'title' => $validated['title'],
            'description' => $validated['description'] ?? null,
            'evidence_type' => $validated['evidence_type'],
            'metadata' => ($validated['metadata'] ?? []) ?: null,
            'is_initial' => $request->boolean('is_initial'),
            'is_vital_for_conviction' => $request->boolean('is_vital_for_conviction'),
        ]);

        return response()->json(['message' => 'Evidence added successfully.', 'evidence' => $evidence], 201);
    }

    public function update(EvidenceRequest $request, Evidence $evidence): JsonResponse
    {
        $validated = $request->validated();
        $updateData = [
            'case_id' => $validated['case_id'],
            'title' => $validated['title'],
            'description' => $validated['description'] ?? null,
            'evidence_type' => $validated['evidence_type'],
            'is_initial' => $request->boolean('is_initial'),
            'is_vital_for_conviction' => $request->boolean('is_vital_for_conviction'),
        ];

        if (array_key_exists('metadata', $validated)) {
            $updateData['metadata'] = $validated['metadata'] ?: null;
        }

        $evidence = $this->saveWithMedia($request, $updateData, $evidence);

        return response()->json(['message' => 'Evidence updated successfully.', 'evidence' => $evidence->refresh()], 200);
    }

    public function destroy(Evidence $evidence, EvidenceDeletion $deletion): JsonResponse
    {
        $deletion->delete($evidence);

        return response()->json(['message' => 'Evidence deleted.'], 200);
    }

    private function saveWithMedia(EvidenceRequest $request, array $data, ?Evidence $evidence = null): Evidence
    {
        $created = [];
        $oldUrls = [];
        $oldMetadata = null;
        try {
            $saved = DB::transaction(function () use ($request, $data, $evidence, &$created, &$oldUrls, &$oldMetadata) {
                $case = GameCase::query()->lockForUpdate()->findOrFail($data['case_id']);
                $type = EvidenceType::from($data['evidence_type']);
                $scopeChanged = false;
                if ($evidence !== null) {
                    $evidence = Evidence::query()->lockForUpdate()->findOrFail($evidence->id);
                    $oldMetadata = $evidence->metadata ?? [];
                    $scopeChanged = $evidence->case_id !== (int) $data['case_id'] || $evidence->evidence_type->value !== $data['evidence_type'];
                    if (! array_key_exists('metadata', $data) && $scopeChanged && (array_key_exists('template', $oldMetadata) || array_key_exists('doc', $oldMetadata))) {
                        throw ValidationException::withMessages(['metadata.template' => 'Include evidence metadata when changing the case or type of a paper record.']);
                    }
                }

                foreach (['image' => ['img_url', 'clear_img'], 'audio' => ['audio_url', 'clear_audio']] as $file => [$column, $clear]) {
                    $oldUrl = $evidence?->getRawOriginal($column);
                    $oldUrls[$column] = $oldUrl;
                    if ($request->hasFile($file)) {
                        $data[$column] = $this->mediaService->store($request->file($file), $case->id, $created);
                    } elseif ($request->boolean($clear) || ($request->exists($column) && $request->input($column) === null)) {
                        $data[$column] = null;
                    } elseif ($evidence === null) {
                        $data[$column] = $request->filled($column) ? $request->input($column) : null;
                    } elseif ($request->filled($column) && ! $this->mediaUrlsMatch($request->input($column), $oldUrl)) {
                        $data[$column] = $request->input($column);
                    }
                    if (isset($data[$column])) {
                        $reference = $this->mediaService->existingCaseReference($data[$column], $case->id, $file === 'audio');
                        if ($reference !== null) {
                            $data[$column] = $reference;
                        } elseif ($oldUrl === null || $scopeChanged || ! $this->mediaUrlsMatch($data[$column], $oldUrl)) {
                            throw ValidationException::withMessages([$column => "Upload or select a valid {$file} file from this case."]);
                        }
                    } elseif ($oldUrl !== null && $scopeChanged && ! array_key_exists($column, $data)) {
                        throw ValidationException::withMessages([$column => 'Replace or clear case media before moving this evidence.']);
                    }
                }
                if (isset($data['metadata']['template'])) {
                    if ($evidence === null) {
                        $data['metadata']['template'] = EvidenceTemplateCatalog::withDefaults($data['metadata']['template']);
                    }
                    $data['metadata'] = $this->templateMedia->resolve($data['metadata'], $case, $request->templateUploads(), $created);
                }
                if (isset($data['metadata']['url'])) {
                    $url = $data['metadata']['url'];
                    $isAudio = $type->isPaper() ? null : $type === EvidenceType::Audio;
                    $reference = is_string($url) ? $this->mediaService->existingCaseReference($url, $case->id, $isAudio) : null;
                    if ($reference !== null) {
                        $data['metadata']['url'] = $reference;
                    } elseif ($scopeChanged || $url !== ($oldMetadata['url'] ?? null)) {
                        throw ValidationException::withMessages(['metadata.url' => "Select valid {$type->value} evidence media from this case."]);
                    }
                }
                $candidate = ($evidence ?? new Evidence)->fill($data);
                if ($case->is_published && (! $candidate->exists
                    || $candidate->isDirty(['evidence_type', 'img_url', 'audio_url'])
                    || ($candidate->metadata['url'] ?? null) !== ($oldMetadata['url'] ?? null))) {
                    $errors = $this->mediaReadiness->errors($candidate);
                    if ($errors !== []) {
                        throw ValidationException::withMessages($errors);
                    }
                }
                $candidate->save();

                return $candidate;
            });
        } catch (Throwable $exception) {
            $this->mediaService->deleteCaseOrphans((int) $data['case_id'], $created);
            throw $exception;
        }

        $removed = [];
        foreach ($oldUrls as $column => $oldUrl) {
            if ($oldUrl !== null && $saved->getRawOriginal($column) !== $oldUrl) {
                $removed[] = $oldUrl;
            }
        }
        if ($evidence !== null && array_key_exists('metadata', $data)) {
            $removed = [...$removed, ...array_diff(
                $this->mediaService->extractMetadataImageUrls($oldMetadata),
                $this->mediaService->extractMetadataImageUrls($saved->metadata),
            )];
        }
        $this->mediaService->deleteCaseOrphans($saved->case_id, $removed);

        return $saved;
    }

    private function mediaUrlsMatch(string $first, ?string $second): bool
    {
        if ($second === null) {
            return false;
        }

        if ($first === $second) {
            return true;
        }

        $firstPath = parse_url($first, PHP_URL_PATH);
        $secondPath = parse_url($second, PHP_URL_PATH);
        $firstHost = parse_url($first, PHP_URL_HOST);
        $secondHost = parse_url($second, PHP_URL_HOST);

        if (is_string($firstHost) && is_string($secondHost) && strtolower($firstHost) !== strtolower($secondHost)) {
            return false;
        }

        $firstHasHost = is_string($firstHost);
        $secondHasHost = is_string($secondHost);
        if ($firstHasHost !== $secondHasHost) {
            $absoluteHost = $firstHasHost ? $firstHost : $secondHost;
            $configuredHost = parse_url((string) config('app.url'), PHP_URL_HOST);
            if (! is_string($configuredHost) || strtolower($absoluteHost) !== strtolower($configuredHost)) {
                return false;
            }
        }

        return is_string($firstPath) && is_string($secondPath) && $firstPath === $secondPath;
    }
}
