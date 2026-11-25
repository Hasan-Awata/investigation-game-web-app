<?php

namespace App\Http\Controllers\Admin;

use App\Http\Controllers\Controller;
use App\Http\Requests\Admin\EvidenceRequest;
use App\Models\Evidence;
use App\Models\GameCase;
use App\Services\Case\EvidenceTemplateMedia;
use App\Services\MediaService;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Validation\ValidationException;
use Throwable;

class AdminEvidenceController extends Controller
{
    public function __construct(private readonly MediaService $mediaService, private readonly EvidenceTemplateMedia $templateMedia) {}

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

    public function destroy(Evidence $evidence): JsonResponse
    {
        $image = $evidence->getRawOriginal('img_url');
        $audio = $evidence->getRawOriginal('audio_url');
        $metadata = $evidence->metadata;

        DB::transaction(fn () => $evidence->delete());

        $this->mediaService->delete($image);
        $this->mediaService->delete($audio);
        $this->mediaService->cleanupOrphanedMetadataImages($metadata, null);

        return response()->json(['message' => 'Evidence deleted.'], 200);
    }

    private function saveWithMedia(EvidenceRequest $request, array $data, ?Evidence $evidence = null): Evidence
    {
        $created = [];
        $oldUrls = [];
        $oldMetadata = null;
        $local = $request->boolean('store_locally');
        try {
            $saved = DB::transaction(function () use ($request, $data, $local, $evidence, &$created, &$oldUrls, &$oldMetadata) {
                $case = GameCase::query()->lockForUpdate()->findOrFail($data['case_id']);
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
                        $data[$column] = $this->mediaService->store($request->file($file), $case->title, 'Evidences', $local, $case->id, $created);
                    } elseif ($evidence === null) {
                        $data[$column] = $request->filled($column) ? $request->input($column) : null;
                    } elseif ($request->boolean($clear) || ($request->exists($column) && $request->input($column) === null)) {
                        $data[$column] = null;
                    } elseif ($request->filled($column) && ! $this->mediaUrlsMatch($request->input($column), $oldUrl)) {
                        $data[$column] = $request->input($column);
                    }
                    if (isset($data[$column])) {
                        $reference = MediaService::privateReference($data[$column], $case->id);
                        if ($reference && $this->mediaService->localPath($reference)) {
                            $data[$column] = $reference;
                        } elseif ($oldUrl === null || $scopeChanged || ! $this->mediaUrlsMatch($data[$column], $oldUrl)) {
                            throw ValidationException::withMessages([$column => 'Upload a file or select existing media from this case.']);
                        }
                    } elseif ($oldUrl !== null && ($scopeChanged ?? false) && ! array_key_exists($column, $data)) {
                        throw ValidationException::withMessages([$column => 'Replace or clear case media before moving this evidence.']);
                    }
                }
                if (isset($data['metadata']['template'])) {
                    $data['metadata'] = $this->templateMedia->resolve($data['metadata'], $case, $request->file('template_images', []), $local, $created);
                }
                if (isset($data['metadata']['url'])) {
                    $url = $data['metadata']['url'];
                    $reference = is_string($url) ? MediaService::privateReference($url, $case->id) : null;
                    if ($reference && $this->mediaService->localPath($reference)) {
                        $data['metadata']['url'] = $reference;
                    } elseif (($scopeChanged ?? false) || $url !== ($oldMetadata['url'] ?? null)) {
                        throw ValidationException::withMessages(['metadata.url' => 'Select existing media from this case.']);
                    }
                }
                if ($evidence === null) {
                    return Evidence::create($data);
                }
                $evidence->update($data);

                return $evidence;
            });
        } catch (Throwable $exception) {
            if ($created !== []) {
                try {
                    DB::transaction(function () use ($data, $created) {
                        // Serialize orphan cleanup with uploads that can reuse the same content hash.
                        GameCase::query()->lockForUpdate()->find($data['case_id']);
                        foreach ($created as $url) {
                            $this->mediaService->delete($url);
                        }
                    });
                } catch (Throwable $cleanupError) {
                    Log::warning('Failed to clean up media after an evidence save failed.', ['exception_class' => $cleanupError::class]);
                }
            }
            throw $exception;
        }

        foreach ($oldUrls as $column => $oldUrl) {
            if ($oldUrl !== null && $saved->getRawOriginal($column) !== $oldUrl) {
                $this->mediaService->delete($oldUrl);
            }
        }
        if ($evidence !== null && array_key_exists('metadata', $data)) {
            $this->mediaService->cleanupOrphanedMetadataImages($oldMetadata, $saved->metadata);
        }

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
            if (!is_string($configuredHost) || strtolower($absoluteHost) !== strtolower($configuredHost)) {
                return false;
            }
        }

        return is_string($firstPath) && is_string($secondPath) && $firstPath === $secondPath;
    }
}
