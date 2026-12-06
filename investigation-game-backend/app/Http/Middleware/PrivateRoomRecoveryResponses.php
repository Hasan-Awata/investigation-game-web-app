<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

final class PrivateRoomRecoveryResponses
{
    public function handle(Request $request, Closure $next): Response
    {
        $response = $next($request);
        if ($request->is('api/rooms/*/changes', 'api/rooms/*/sync')) {
            $response->headers->set('Cache-Control', 'private, no-store');
        }

        return $response;
    }
}
