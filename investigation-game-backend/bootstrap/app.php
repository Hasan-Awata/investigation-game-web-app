<?php

use Illuminate\Auth\AuthenticationException;
use Illuminate\Database\Eloquent\ModelNotFoundException;
use Illuminate\Foundation\Application;
use Illuminate\Foundation\Configuration\Exceptions;
use Illuminate\Foundation\Configuration\Middleware;
use Illuminate\Http\Exceptions\HttpResponseException;
use Illuminate\Http\Request;
use Illuminate\Validation\ValidationException;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Exception\AccessDeniedHttpException;
use Symfony\Component\HttpKernel\Exception\HttpExceptionInterface;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;

return Application::configure(basePath: dirname(__DIR__))
    ->withRouting(
        api: __DIR__.'/../routes/api.php',
        commands: __DIR__.'/../routes/console.php',
        health: '/up',
        then: fn () => require __DIR__.'/../routes/assets.php',
    )
    ->withBroadcasting(__DIR__.'/../routes/channels.php', ['prefix' => 'api', 'middleware' => ['auth:sanctum']])
    ->withMiddleware(function (Middleware $middleware): void {
        $middleware->append(\App\Http\Middleware\PrivatePaymentResponses::class);
    })
    ->withExceptions(function (Exceptions $exceptions): void {
        $exceptions->report(function (\Throwable $exception) {
            if (!app()->isProduction()) {
                return null;
            }

            // Exception messages and arguments may contain SQL bindings or provider secrets.
            \Illuminate\Support\Facades\Log::error('Application operation failed.', [
                'exception_class' => $exception::class,
                'source' => basename($exception->getFile()),
                'line' => $exception->getLine(),
            ]);

            return false;
        });
        $exceptions->shouldRenderJsonWhen(function ($request, \Throwable $e) {
            return $request->is('api', 'api/*') || $request->expectsJson();
        });

        $exceptions->render(function (\Throwable $e, Request $request) {
            if ($e instanceof \App\Exceptions\InsufficientExperience) {
                return response()->json([
                    'error' => 'INSUFFICIENT_XP',
                    'message' => $e->getMessage(),
                    'required_xp' => $e->requiredXp,
                ], 403);
            }

            $expectsJson = $request->is('api', 'api/*') || $request->expectsJson();
            $production = app()->isProduction();
            if ($production) {
                $status = $e instanceof HttpExceptionInterface ? $e->getStatusCode() : 500;
                if ($status >= 500 && !$e instanceof ValidationException && !$e instanceof AuthenticationException
                    && !$e instanceof HttpResponseException) {
                    $headers = $e instanceof HttpExceptionInterface ? $e->getHeaders() : [];

                    return $expectsJson
                        ? response()->json(['message' => 'Server Error'], $status, $headers)
                        : response('Server Error', $status, $headers);
                }
            }

            if (!$expectsJson) {
                return null;
            }

            if ($e instanceof ValidationException) {
                return response()->json([
                    'error' => 'Validation Failed',
                    'message' => $e->getMessage(),
                    'errors' => $e->errors(),
                ], $e->status);
            }

            if ($e instanceof ModelNotFoundException) {
                return response()->json([
                    'error' => 'Not Found',
                    'message' => 'The requested resource could not be found.',
                ], 404);
            }

            if ($e instanceof NotFoundHttpException) {
                return response()->json([
                    'error' => 'Not Found',
                    'message' => $production || $e->getMessage() === ''
                        ? 'The requested resource could not be found.'
                        : $e->getMessage(),
                ], 404);
            }

            if ($e instanceof AuthenticationException) {
                return response()->json([
                    'error' => 'Unauthenticated',
                    'message' => $e->getMessage() ?: 'Authentication is required to perform this action.',
                ], 401);
            }

            if ($e instanceof AccessDeniedHttpException) {
                return response()->json([
                    'error' => 'Forbidden',
                    'message' => $e->getMessage() ?: 'You do not have permission to perform this action.',
                ], 403);
            }

            if ($production && $e instanceof HttpExceptionInterface) {
                $status = $e->getStatusCode();

                return response()->json([
                    'message' => Response::$statusTexts[$status] ?? 'Request failed.',
                ], $status, $e->getHeaders());
            }

            return null;
        });
    })->create();
