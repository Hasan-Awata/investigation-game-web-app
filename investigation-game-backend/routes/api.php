<?php

use Illuminate\Http\Request;
use Illuminate\Support\Facades\Route;
use App\Http\Controllers\AuthController;
use App\Http\Controllers\CaseController;
use App\Http\Controllers\GameRoomController;
use App\Http\Controllers\VoteController;
use App\Http\Controllers\InvestigationRequestController;
use App\Http\Controllers\SuspectVerdictController;
use App\Http\Controllers\Admin\AdminCaseController;
use App\Http\Controllers\Admin\AdminCatalogController;
use App\Http\Controllers\Admin\AdminZoneController;
use App\Http\Controllers\Admin\AdminLevelController;
use App\Http\Controllers\Admin\AdminEvidenceController;
use App\Http\Controllers\Admin\AdminQuestionController;
use App\Http\Controllers\Admin\AdminCharacterController;
use App\Http\Controllers\Admin\AdminInvestigationRequestController;
use App\Http\Middleware\IsAdmin;
use App\Http\Middleware\EnsureRoomParticipant;

Route::get('/login', function () {
    return response()->json(['error' => 'Unauthenticated', 'message' => 'Session expired. Please log in again.'], 401);
})->name('login');

// Public Authentication Routes
Route::post('/register', [AuthController::class, 'register'])->middleware('throttle:auth-register');
Route::post('/login', [AuthController::class, 'login'])->middleware('throttle:auth-login');

// Protected Gameplay Routes
Route::middleware('auth:sanctum')->group(function () {

    Route::get('/user', function (Request $request) {
        return $request->user();
    });

    Route::post('/logout', [AuthController::class, 'logout']);

    // Case Discovery
    Route::prefix('orders')->controller(\App\Http\Controllers\BuyerOrderController::class)
        ->middleware('cache.headers:private;no_store')->group(function () {
            Route::get('/', 'index');
            Route::get('/{order}', 'show');
            Route::get('/{order}/history', 'history');
            Route::get('/{order}/qr', 'qr');
            Route::middleware('throttle:30,1')->group(function () {
                Route::post('/', 'store');
                Route::post('/{order}/claims', 'claim');
                Route::post('/{order}/claims/{claim}/corrections', 'correct')->whereNumber('claim');
                Route::post('/{order}/messages', 'message');
            });
        });

    Route::get('/cases', [CaseController::class, 'index']);
    Route::get('/cases/{case}', [CaseController::class, 'show'])->whereNumber('case');
    Route::get('/case-media/{case}/{asset}', [\App\Http\Controllers\CaseMediaController::class, 'player'])
        ->whereNumber('case')->middleware('throttle:case-media');

    // Room Management
    Route::get('/rooms/resumable', [GameRoomController::class, 'resumable']);
    Route::post('/rooms', [GameRoomController::class, 'store']);
    Route::post('/rooms/restart', [GameRoomController::class, 'restart']);
    Route::post('/rooms/join', [GameRoomController::class, 'join'])->middleware('throttle:room-join');

    // Room-scoped gameplay routes: participant-only (IDOR guard)
    Route::middleware([EnsureRoomParticipant::class])->group(function () {
        Route::post('/rooms/{room}/leave', [GameRoomController::class, 'leave']);
        Route::delete('/rooms/{room}/members/{membership}', [GameRoomController::class, 'removeParticipant'])
            ->whereNumber('membership');
        Route::get('/rooms/{room}', [GameRoomController::class, 'show']);

        // Core Gameplay Loop
        Route::middleware('throttle:room-vote')->group(function () {
            Route::post('/rooms/{room}/questions/{question}/vote', [VoteController::class, 'store']);
            Route::delete('/rooms/{room}/questions/{question}/vote', [VoteController::class, 'clear']);
        });
        Route::post('/rooms/{room}/levels/{level}/start', [GameRoomController::class, 'startLevel']);
        Route::post('/rooms/{room}/encounter-groups/{group}/join', [GameRoomController::class, 'joinEncounterGroup']);
        Route::post('/rooms/{room}/inspect', [GameRoomController::class, 'inspect']);
        Route::post('/rooms/{room}/suspects/submit', [SuspectVerdictController::class, 'store']);
        Route::post('/rooms/{room}/investigate', [InvestigationRequestController::class, 'store']);
    });

    // Admin Dashboard Routes (Protected by auth:sanctum from outer group + IsAdmin middleware)
    Route::post('/admin/session', [\App\Http\Controllers\Admin\AdminSessionController::class, 'store'])
        ->middleware([IsAdmin::class, 'throttle:admin-verification']);

    Route::middleware([IsAdmin::class, \App\Http\Middleware\RequireAdminGrant::class])->prefix('admin')->group(function () {
        Route::prefix('payments')->controller(\App\Http\Controllers\Admin\AdminPaymentController::class)
            ->middleware(\App\Http\Middleware\RequirePaymentOperator::class)
            ->group(function () {
                Route::get('/', 'index');
                Route::get('/{order}', 'show')->whereUlid('order');
                Route::middleware('throttle:60,1')->group(function () {
                    Route::post('/{order}/claims/{claim}/preview', 'preview')->whereUlid('order')->whereNumber('claim');
                    Route::post('/{order}/claims/{claim}/decision', 'decision')->whereUlid('order')->whereNumber('claim');
                    Route::post('/{order}/claims/{claim}/refunds', 'refund')->whereUlid('order')->whereNumber('claim');
                    Route::post('/{order}/messages', 'message')->whereUlid('order');
                    Route::post('/{order}/telegram/{action}', 'telegram')->whereUlid('order')
                        ->whereIn('action', ['retry', 'reconcile', 'resend']);
                });
            });
        Route::get('/case-media/{case}/{asset}', [\App\Http\Controllers\CaseMediaController::class, 'admin'])
            ->whereNumber('case')->middleware('throttle:case-media');
        // GET (Fetch) Granular Endpoints
        Route::get('/cases', [AdminCaseController::class, 'index']);
        Route::get('/cases/{case}/export', [AdminCaseController::class, 'export']);
        Route::get('/cases/{case}/zones', [AdminCatalogController::class, 'zones']);
        Route::get('/cases/{case}/levels', [AdminCatalogController::class, 'caseLevels']);
        Route::get('/zones/{zone}/levels', [AdminCatalogController::class, 'zoneLevels']);
        Route::get('/cases/{case}/evidences', [AdminCatalogController::class, 'evidences']);
        Route::get('/cases/{case}/characters', [AdminCatalogController::class, 'characters']);
        Route::get('/cases/{case}/investigation-requests', [AdminCatalogController::class, 'investigationRequests']);
        Route::get('/cases/{case}/location-choices', [AdminCatalogController::class, 'locationChoices']);
        Route::get('/levels/{level}/questions', [AdminCatalogController::class, 'questions']);
        Route::get('/levels/{level}/choices', [AdminCatalogController::class, 'choices']);

        // POST (Create)
        Route::post('/cases', [AdminCaseController::class, 'store']);
        Route::post('/cases/import', [AdminCaseController::class, 'import']);
        Route::post('/zones', [AdminZoneController::class, 'store']);
        Route::post('/levels', [AdminLevelController::class, 'store']);
        Route::post('/evidences', [AdminEvidenceController::class, 'store']);
        Route::post('/questions', [AdminQuestionController::class, 'store']);
        Route::post('/characters', [AdminCharacterController::class, 'store']);
        Route::post('/investigation-requests', [AdminInvestigationRequestController::class, 'store']);

        // Media assets owned by a document block rather than an evidence column

        // PUT (Update)
        Route::put('/cases/{case}', [AdminCaseController::class, 'update']);
        Route::put('/zones/{zone}', [AdminZoneController::class, 'update']);
        Route::put('/levels/{level}', [AdminLevelController::class, 'update']);
        Route::put('/evidences/{evidence}', [AdminEvidenceController::class, 'update']);
        Route::put('/questions/{question}', [AdminQuestionController::class, 'update']);
        Route::put('/characters/{character}', [AdminCharacterController::class, 'update']);
        Route::put('/investigation-requests/{investigationRequest}', [AdminInvestigationRequestController::class, 'update']);

        // DELETE (Destroy)
        Route::delete('/cases/{case}', [AdminCaseController::class, 'destroy']);
        Route::delete('/zones/{zone}', [AdminZoneController::class, 'destroy']);
        Route::delete('/levels/{level}', [AdminLevelController::class, 'destroy']);
        Route::delete('/evidences/{evidence}', [AdminEvidenceController::class, 'destroy']);
        Route::delete('/questions/{question}', [AdminQuestionController::class, 'destroy']);
        Route::delete('/characters/{character}', [AdminCharacterController::class, 'destroy']);
        Route::delete('/investigation-requests/{investigationRequest}', [AdminInvestigationRequestController::class, 'destroy']);
    });
});
