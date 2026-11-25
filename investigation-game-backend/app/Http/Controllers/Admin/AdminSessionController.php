<?php

namespace App\Http\Controllers\Admin;

use App\Services\AdminVerification;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

final class AdminSessionController
{
    public function store(Request $request, AdminVerification $verification): JsonResponse
    {
        $validated = $request->validate([
            'password' => ['required', 'string', 'max:1024'],
            'code' => ['required', 'string', 'max:64'],
        ]);
        $grant = $verification->issue($request->user(), $validated['password'], $validated['code']);

        return $grant === null
            ? response()->json(['message' => 'Administrator verification failed.'], 422)
            : response()->json($grant, 200, ['Cache-Control' => 'no-store']);
    }
}
