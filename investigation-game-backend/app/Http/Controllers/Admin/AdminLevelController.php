<?php

namespace App\Http\Controllers\Admin;

use App\Http\Controllers\Controller;
use App\Http\Requests\Admin\StoreLevelRequest;
use App\Http\Requests\Admin\UpdateLevelRequest;
use App\Models\Level;
use App\Services\LevelAuthoring;
use Illuminate\Http\JsonResponse;

class AdminLevelController extends Controller
{
    public function __construct(private readonly LevelAuthoring $authoring) {}

    public function store(StoreLevelRequest $request): JsonResponse
    {
        $validated = $request->validated();
        $level = $this->authoring->create([
            'zone_id' => $validated['zone_id'],
            'title' => $validated['title'],
            'details' => $validated['details'],
            'order_index' => $validated['order_index'],
            'is_initial' => $request->boolean('is_initial'),
            'presentation_type' => $validated['presentation_type'],
        ], $request->file('image'));

        return response()->json(['message' => 'Level created successfully.', 'level' => $level], 201);
    }

    public function update(UpdateLevelRequest $request, Level $level): JsonResponse
    {
        $validated = $request->validated();
        $updateData = [
            'zone_id' => $validated['zone_id'],
            'title' => $validated['title'],
            'details' => $validated['details'],
            'order_index' => $validated['order_index'],
            'is_initial' => $request->boolean('is_initial'),
            'presentation_type' => $validated['presentation_type'],
        ];

        $level = $this->authoring->update($level, $updateData, $request->file('image'));

        return response()->json(['message' => 'Level updated successfully.', 'level' => $level], 200);
    }

    public function destroy(Level $level): JsonResponse
    {
        $this->authoring->deleteLevel($level);

        return response()->json(['message' => 'Level deleted.'], 200);
    }
}
